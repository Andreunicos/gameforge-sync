import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { CONSOLE_MAX, buildPreview, consoleMd, findEntry, type ConsoleError } from "../preview";
import type { RoomSync } from "../sync/roomSync";
import type { Room } from "../types";

type Device = "free" | "phone" | "landscape" | "pc";

/** Tamanho que o jogo enxerga no modo PC (a moldura é reduzida por transform, sem mudar o que o jogo mede). */
const PC_W = 1920;
const PC_H = 1080;

/** Proporção de um celular moderno (altura ÷ largura em pé). */
const PHONE_RATIO = 19.5 / 9;
const FRAME_GAP = 28; // espaço em volta da moldura do celular

/** Maior tamanho de celular que cabe no palco, mantendo a proporção. */
function phoneSize(device: Device, w: number, h: number) {
  if (device === "free" || device === "pc") return null;
  const ratio = device === "phone" ? 1 / PHONE_RATIO : PHONE_RATIO; // largura ÷ altura
  const aw = Math.max(0, w - FRAME_GAP * 2);
  const ah = Math.max(0, h - FRAME_GAP * 2);
  const width = Math.min(aw, ah * ratio);
  return { width: Math.floor(width), height: Math.floor(width / ratio) };
}
interface LogLine {
  level: string;
  text: string;
}

// Junta várias mudanças seguidas num reload só, para o jogo não piscar a cada tecla.
const RELOAD_DEBOUNCE_MS = 1500;

// Anotações, ferramentas e arquivos de apoio nunca entram no jogo do preview: mexer neles não reinicia o jogo.
const NOT_GAME = /\.(md|txt|py|ps1|sh|bat|cmd)$|^(docs|tools|traducao|\.gfs)\//i;

/** `onConsole`: texto do .gfs/CONSOLE.md (erros desde o último recarregamento), só quando ele muda. */
// memo: a sala re-renderiza a cada mudança de presença; o preview só quando as props (sala, onConsole) mudam.
export const PreviewPane = memo(function PreviewPane({ sync, room, onConsole }: { sync: RoomSync; room: Room; onConsole?: (md: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [auto, setAuto] = useState(true);
  const [device, setDevice] = useState<Device>("free");
  const [logs, setLogs] = useState<LogLine[]>([]);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [full, setFull] = useState(false);
  const [muted, setMuted] = useState(() => {
    try {
      return localStorage.getItem("gfs-muted") === "1";
    } catch {
      return false;
    }
  });
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    try {
      localStorage.setItem("gfs-muted", next ? "1" : "0");
    } catch {
      /* sem storage: vale só nesta sessão */
    }
    frame.current?.contentWindow?.postMessage({ __gfsMute: next }, "*");
  };

  // Mede o palco sempre que ele muda de tamanho (janela, tela cheia, esconder console…).
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setStage({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === stageRef.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stageRef.current?.requestFullscreen().catch(() => {});
  };
  const size = phoneSize(device, stage.w, stage.h);
  // Modo PC: o iframe mede 1920×1080 de verdade e é encolhido para caber no palco (nunca ampliado).
  const pcScale = Math.max(0.05, Math.min(1, (stage.w - (full ? 0 : FRAME_GAP * 2)) / PC_W, (stage.h - (full ? 0 : FRAME_GAP * 2)) / PC_H));
  const pcStyle =
    device === "pc"
      ? ({
          position: "absolute",
          width: PC_W,
          height: PC_H,
          transform: `scale(${pcScale})`,
          transformOrigin: "0 0",
          left: (stage.w - PC_W * pcScale) / 2,
          top: (stage.h - PC_H * pcScale) / 2,
        } as const)
      : undefined;
  // Só a lista de arquivos: presença/cursores e "editando…" mudam o estado da sala várias vezes por segundo e não mexem no preview.
  const files = useSyncExternalStore(
    (l) => sync.subscribe(l),
    () => sync.state.files,
  );
  // O preview roda o jogo inteiro como um site: começa na página inicial e segue os links do próprio jogo.
  const pages = files.map((f) => f.path).filter((p) => /[.]html?$/i.test(p)).sort();
  const startKey = `gfs-start-${room.id}`;
  const [start, setStart] = useState<string | null>(() => {
    try {
      return localStorage.getItem(startKey);
    } catch {
      return null;
    }
  });
  const home = start && pages.includes(start) ? start : findEntry(pages);
  const [current, setCurrent] = useState<string | null>(null);
  const entry = current && pages.includes(current) ? current : home;
  const storage = useRef<Record<string, string>>({}); // localStorage do jogo, igual em todas as páginas
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  const chooseStart = (p: string) => {
    setStart(p);
    setCurrent(null);
    try {
      localStorage.setItem(startKey, p);
    } catch {
      /* sem storage: vale só nesta sessão */
    }
  };
  const timer = useRef<number | undefined>(undefined);
  const swapTimer = useRef<number | undefined>(undefined);
  const pendingLogs = useRef<LogLine[]>([]);
  const logTimer = useRef<number | undefined>(undefined);
  const autoRef = useRef(auto);
  autoRef.current = auto;

  // Erros desta execução do jogo para o .gfs/CONSOLE.md do Claude (repetido não conta de novo: game loop com erro não vira spam).
  const errs = useRef(new Map<string, ConsoleError>());
  const dropped = useRef(false);
  const lastMd = useRef<string | null>(null);
  const mdTimer = useRef<number | undefined>(undefined);
  const onConsoleRef = useRef(onConsole);
  onConsoleRef.current = onConsole;
  const flushConsole = useCallback(() => {
    window.clearTimeout(mdTimer.current);
    mdTimer.current = window.setTimeout(() => {
      const md = consoleMd([...errs.current.values()], dropped.current);
      if (md === lastMd.current || !onConsoleRef.current) return;
      lastMd.current = md;
      onConsoleRef.current(md);
    }, 1500);
  }, []);
  const noteError = (text: string) => {
    const key = text.slice(0, 500);
    const e = errs.current.get(key);
    if (e) {
      if (e.again) return;
      e.again = true;
    } else if (errs.current.size >= CONSOLE_MAX) {
      if (dropped.current) return;
      dropped.current = true;
    } else {
      errs.current.set(key, { text: key, at: Date.now(), again: false });
    }
    flushConsole();
  };
  const noteErrorRef = useRef(noteError);
  noteErrorRef.current = noteError;

  const reload = useCallback(() => {
    const { html, warnings } = buildPreview({
      paths: sync.paths(),
      contentOf: (p) => sync.contentOf(p),
      assetsBase: room.assetsBase,
      entry,
      storage: storage.current,
      muted: mutedRef.current,
    });
    pendingLogs.current = [];
    setLogs(warnings.map((text) => ({ level: "warn", text })));
    errs.current.clear();
    dropped.current = false;
    flushConsole();
    if (frame.current) frame.current.srcdoc = html;
  }, [sync, room.assetsBase, entry, flushConsole]);

  // Troca do jogo: esvazia o iframe antes (o jogo antigo para e solta a memória/GPU) e só depois monta o novo.
  const swap = useCallback(() => {
    if (frame.current) frame.current.srcdoc = "";
    window.clearTimeout(swapTimer.current);
    swapTimer.current = window.setTimeout(reload, 60);
  }, [reload]);

  useEffect(() => {
    reload();
    const off = sync.onContentChange((path) => {
      if (!autoRef.current || NOT_GAME.test(path)) return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(swap, RELOAD_DEBOUNCE_MS);
    });
    return () => {
      off();
      window.clearTimeout(timer.current);
      window.clearTimeout(swapTimer.current);
    };
  }, [sync, reload, swap]);

  useEffect(() => () => window.clearTimeout(mdTimer.current), []);

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || !e.data?.__gfs) return;
      const d = e.data;
      if (Array.isArray(d.store)) {
        const [k, v] = d.store as [string, string | null];
        if (v === null) delete storage.current[k];
        else storage.current[k] = v;
        return;
      }
      if (typeof d.nav === "string") {
        if (pagesRef.current.includes(d.nav)) setCurrent(d.nav);
        else setLogs((l) => [...l, { level: "warn", text: `O jogo tentou abrir ${d.nav}, mas essa página não existe na sala.` }]);
        return;
      }
      if (d.level === "error") noteErrorRef.current(String(d.text));
      // Junta as linhas e desenha o console no máximo ~5x/s (uma renderização por console.log roubava quadros do jogo).
      pendingLogs.current.push({ level: String(d.level), text: String(d.text) });
      if (logTimer.current === undefined) {
        logTimer.current = window.setTimeout(() => {
          logTimer.current = undefined;
          const add = pendingLogs.current.splice(0);
          setLogs((l) => [...l, ...add].slice(-200));
        }, 200);
      }
    };
    window.addEventListener("message", on);
    return () => {
      window.removeEventListener("message", on);
      window.clearTimeout(logTimer.current);
    };
  }, []);

  const errors = logs.filter((l) => l.level === "error").length;

  return (
    <section className="preview-col">
      <div className="preview-bar">
        <button
          className="ghost icon"
          onClick={() => {
            if (current && current !== home) setCurrent(null);
            else swap();
          }}
          title="Recomeçar o jogo da página inicial"
        >
          ⟳
        </button>
        <label className="row small muted" title="Recarregar sozinho quando alguém mexer no código">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> auto
        </label>
        <button className="ghost icon" onClick={toggleMute} title={muted ? "Som do jogo desligado: clique para ligar" : "Desligar o som do jogo (só aqui no preview)"}>
          {muted ? "🔇" : "🔊"}
        </button>
        <span className="grow" />
        {entry && entry !== home && <span className="small muted ellipsis" title="Página em que o jogo está agora">▸ {entry}</span>}
        {pages.length > 1 && (
          <select
            value={home ?? ""}
            onChange={(e) => chooseStart(e.target.value)}
            title="Página inicial do jogo (por onde o preview começa)"
            style={{ background: "var(--bg)", border: "1px solid var(--line)", borderRadius: 6, padding: "3px 6px", maxWidth: 160 }}
          >
            {pages.map((p) => (
              <option key={p} value={p}>
                Início: {p}
              </option>
            ))}
          </select>
        )}
        <select
          value={device}
          onChange={(e) => setDevice(e.target.value as Device)}
          style={{ background: "var(--bg)", border: "1px solid var(--line)", borderRadius: 6, padding: "3px 6px" }}
        >
          <option value="free">Tela livre</option>
          <option value="phone">Celular em pé</option>
          <option value="landscape">Celular deitado</option>
          <option value="pc">PC 1920×1080</option>
        </select>
        <button className="ghost icon" onClick={toggleFull} title="Tela cheia (Esc para sair)">
          ⛶
        </button>
      </div>
      <div
        className={`preview-stage ${device}${full ? " full" : ""}`}
        ref={stageRef}
        onDoubleClick={(e) => e.target === e.currentTarget && toggleFull()}
      >
        {full && (
          <button className="exit-full" onClick={toggleFull} title="Sair da tela cheia (Esc)">
            ✕ sair da tela cheia
          </button>
        )}
        <iframe
          ref={frame}
          style={size ? { width: size.width, height: size.height } : pcStyle}
          title="Preview do jogo"
          sandbox="allow-scripts allow-pointer-lock allow-popups allow-forms allow-modals"
          allow="autoplay; fullscreen; gamepad"
        />
      </div>
      {logs.length > 0 && (
        <div className="console">
          <div className="console-head">
            <span>
              Console {errors > 0 && <b style={{ color: "#ff9aa5" }}>· {errors} erro{errors > 1 ? "s" : ""}</b>}
            </span>
            <button className="ghost small" onClick={() => setLogs([])}>
              limpar
            </button>
          </div>
          {logs.map((l, i) => (
            <div key={i} className={l.level}>
              {l.text}
            </div>
          ))}
        </div>
      )}
    </section>
  );
});
