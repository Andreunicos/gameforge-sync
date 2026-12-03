# GameForge Sync: conta ao app o que esta pessoa tem aberto e selecionado no editor, e o que ela modificou
# e ainda não salvou. O app mostra para a sala (presença) e reserva sozinho o que foi modificado.
# Em tempo real: salva sozinho o que ficou modificado e troca, com o editor aberto, o que chegou dos outros.
# Roda sozinho ao abrir o editor (o init_unreal.py do projeto importa este módulo). Troca de arquivo guarda cópia em .gfs/backup.
# O Python do editor não tem evento de "seleção mudou": lê a cada 2 s (custa pouco) e só grava o arquivo quando
# algo muda, mais um sinal de vida a cada 10 s (sem sinal por 30 s o app entende que o editor fechou).
import json
import os
import shutil
import time

import unreal


def _room_gfs():
    # O projeto (pasta do .uproject) é a pasta da sala ou uma subpasta dela até 2 níveis: a .gfs da sala (a que tem
    # state.json) fica nele ou até 2 pastas acima. Não sobe mais que isso (a ~/.gfs do gfs não é sala: não tem state.json).
    d = os.path.normpath(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_dir()))
    for _ in range(3):
        if os.path.isfile(os.path.join(d, ".gfs", "state.json")):
            return os.path.join(d, ".gfs")
        d = os.path.dirname(d)
    return ""


_GFS = _room_gfs()
_OUT = os.path.join(_GFS, "ue-presence.json")
_EVERY = 2.0
_BEAT = 10.0
_MAX = 20  # seleção e modificados: o bastante para mostrar, sem encher a presença
_st = {"next": 0.0, "beat": 0.0, "last": None, "err": False}


def _pkg(obj):
    # Com One File Per Actor o pacote do ator é o arquivo dele em __ExternalActors__ (não o do mapa).
    try:
        return obj.get_package().get_name()
    except Exception:
        return obj.get_outermost().get_name()


def _in_session():
    # Multi-User: em sessão, o que outra pessoa muda também aparece como modificado aqui (a transação remota chama
    # Modify()), então o app não reserva sozinho. Sem o plugin (AttributeError) ou qualquer erro: fora de sessão.
    try:
        st = unreal.MultiUserClientStatics.get_multi_user_connection_status_detail()
        return st == unreal.MultiUserConnectionStatus.CONNECTED
    except Exception:
        return False


def _snapshot():
    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem).get_selected_level_actors()
    # l = nome que a pessoa vê, p = pacote (arquivo) do ator, n = caminho único do ator (mapa sem OFPA: todos no mesmo pacote)
    sel = [{"l": a.get_actor_label(), "p": _pkg(a), "n": a.get_path_name()} for a in list(actors)[:_MAX]]
    utils = unreal.EditorLoadingAndSavingUtils
    names = set(p.get_name() for p in list(utils.get_dirty_map_packages()) + list(utils.get_dirty_content_packages()))
    # Só o que é do projeto (/Game): plugins e pacotes temporários (/Temp, /Engine) ficam de fora.
    dirty = sorted(n for n in names if n.startswith("/Game/"))
    return {"map": _pkg(world) if world else "", "sel": sel, "dirty": dirty[:_MAX], "more": max(0, len(dirty) - _MAX), "mu": _in_session()}


def _write(data):
    tmp = _OUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(tmp, _OUT)  # o app nunca lê um arquivo pela metade


# ── tempo real: salvar sozinho e receber o que chegou, com o editor aberto ──
_SAVE_AFTER = 8.0  # modificado há este tempo = salva (salvar é o que envia para os outros)
_dirty_since = {}


def _dirty_packages():
    U = unreal.EditorLoadingAndSavingUtils
    pk = list(U.get_dirty_map_packages()) + list(U.get_dirty_content_packages())
    return {p.get_name(): p for p in pk if p.get_name().startswith("/Game/")}


def _busy():
    # Testando o jogo (PIE) ou numa sessão do Multi-User: não salva nem troca nada.
    return unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).is_in_play_in_editor() or _in_session()


def _control():
    # Escrito pelo app a cada 2 s. Sem sinal recente (app fechado) = não salva sozinho.
    try:
        with open(os.path.join(_GFS, "ue-control.json"), encoding="utf-8") as f:
            c = json.load(f)
        return c if time.time() - c["t"] < 15 else {}
    except Exception:
        return {}


def _blocked(pkg, block):
    key = ("content/" + pkg[len("/Game/"):]).lower()
    for b in block:
        b = b.lower()
        i = b.find("content/")
        b = b[i:] if i >= 0 else b
        if key == b or (b.endswith("/") and key.startswith(b)):
            return True
    return False


def _autosave(now):
    c = _control()
    dirty = _dirty_packages()
    for name in list(_dirty_since):
        if name not in dirty:
            del _dirty_since[name]
    for name in dirty:
        _dirty_since.setdefault(name, now)
    if not c.get("autosave") or _busy():
        return
    # Reservado por outra pessoa: nunca salva por cima.
    due = [p for n, p in dirty.items() if now - _dirty_since[n] >= _SAVE_AFTER and not _blocked(n, c.get("block", []))]
    if due:
        unreal.EditorLoadingAndSavingUtils.save_packages(due, True)
        for p in due:
            _dirty_since[p.get_name()] = now  # se falhar, tenta de novo daqui a pouco


def _incoming(now):
    # O app deixa em .gfs/ue-in/<caminho na sala> a versão nova de um arquivo que já existe aqui. O Unreal segura o
    # arquivo carregado: descarrega o pacote, troca e reabre o mapa. Só quando não há nada sem salvar.
    root = os.path.join(_GFS, "ue-in")
    files = [os.path.join(d, f) for d, _, fs in os.walk(root) for f in fs]
    if not files or any(now - os.path.getmtime(f) < 3 for f in files):  # espera o lote terminar de chegar
        return
    if _busy() or _dirty_packages():
        return
    U = unreal.EditorLoadingAndSavingUtils
    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    current = _pkg(world) if world else ""
    room = os.path.dirname(_GFS)
    done = []
    for src in files:
        rel = os.path.relpath(src, root).replace("\\", "/")
        target = os.path.join(room, rel)
        stem, ext = os.path.splitext(rel)
        pkg = "/Game/" + stem.split("Content/", 1)[-1]
        try:
            if ext.lower() == ".uasset" and "__External" not in rel and os.path.isfile(target):
                U.unload_packages([unreal.load_package(pkg)])
            backup = os.path.join(_GFS, "backup", rel)
            os.makedirs(os.path.dirname(backup), exist_ok=True)
            if os.path.isfile(target):
                shutil.copy2(target, backup)
            os.replace(src, target)
            done.append(stem.split("/")[-1])
        except Exception as e:
            unreal.log_warning("GameForge Sync: não troquei " + rel + " (tento de novo): " + str(e))
    if done:
        if current.startswith("/Game/"):
            U.load_map(current)  # reabre para o mapa usar as versões novas
        unreal.log("GameForge Sync: recebido " + ", ".join(done))


def _tick(_dt):
    now = time.time()
    if now < _st["next"]:
        return
    _st["next"] = now + _EVERY
    try:
        _autosave(now)
        _incoming(now)
        snap = _snapshot()
        if snap != _st["last"] or now - _st["beat"] >= _BEAT:
            _write(dict(snap, t=int(now)))
            _st["last"] = snap
            _st["beat"] = now
    except Exception as e:
        if not _st["err"]:  # um aviso só, para não encher o Output Log
            _st["err"] = True
            unreal.log_warning("GameForge Sync (presença): " + str(e))


def _bye():
    try:
        _write({"t": int(time.time()), "off": True})
    except Exception:
        pass


# Só num projeto dentro de uma pasta de sala do GameForge; aberto de outro lugar, não faz nada.
if _GFS and not getattr(unreal, "_gameforge_presence", False):
    unreal._gameforge_presence = True  # importado de novo (reload): não registra duas vezes
    unreal.register_slate_post_tick_callback(_tick)
    unreal.register_python_shutdown_callback(_bye)
    unreal.log("GameForge Sync: presença ligada (" + _OUT + ")")
