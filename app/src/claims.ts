// Reservas de assets (soft locks) das salas Unreal. Binário não tem merge: quem vai mexer num .uasset/.umap
// (ou numa pasta de Content/) reserva antes, e o app de todo mundo mostra e escreve em .gfs/ASSETS.md.
//
// Todas as reservas da sala ficam num documento só (rooms/{id}/claims/assets, mapa chave → reserva): assim uma
// transação vê a tabela inteira e a checagem de sobreposição (pasta × arquivo dentro dela) é atômica entre 5 pessoas.
// As regras do Firestore garantem que cada gravação mexe numa chave só (`k`, mais uma vencida em `g` para limpar)
// e que ninguém toma uma reserva ativa de outra pessoa.
import { useEffect, useState } from "react";
import { Timestamp, doc, onSnapshot, runTransaction } from "firebase/firestore";
import { join } from "@tauri-apps/api/path";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { db } from "./firebase";
import { countWrite } from "./usage";
import type { Author } from "./types";

export interface Claim {
  key: string;
  path: string;
  uid: string;
  name: string;
  note: string;
  exp: number;
}

interface Entry {
  path: string;
  uid: string;
  name: string;
  note: string;
  exp: Timestamp;
}

export const MAX_HOURS = 12; // as regras aceitam até 13 h (1 h de folga para relógio adiantado)
const GC_AFTER_MS = 60 * 60_000; // reserva vencida há 1 h some na próxima gravação (dá tempo do dono ver o aviso)
const ref = (roomId: string) => doc(db, "rooms", roomId, "claims", "assets");

/**
 * Chave única de um asset ou pasta, igual para todas as formas de escrever o mesmo asset:
 * Content/Maps/Arena.umap, /Game/Maps/Arena, /Game/Maps/Arena.Arena e a referência copiada no editor
 * (World'/Game/Maps/Arena.Arena') e, com o projeto numa subpasta, TesteUnreal/Content/Maps/Arena.umap.
 * Pasta termina com / (ou /*). Minúsculas: no Windows é o mesmo arquivo.
 */
export function claimKey(input: string): { key: string; path: string } | null {
  let p = input.trim().replace(/\\/g, "/");
  p = /'([^']+)'/.exec(p)?.[1] ?? p.replace(/^"|"$/g, "");
  // Sala Godot: res://cenas/fase1.tscn = cenas/fase1.tscn (relativo à pasta do projeto; sem a regra do Content/ do Unreal).
  const res = /^res:\/\//i.test(p);
  if (res) p = p.slice(6);
  const folder = /\/\*?$/.test(p);
  p = p.replace(/\/\*?$/, "");
  if (/^\/Game(\/|$)/i.test(p)) p = "Content" + p.slice(5).replace(/\.[^/]*$/, ""); // tira o .NomeDoObjeto
  let parts = p.split("/").filter((s) => s && s !== ".");
  if (!parts.length || parts.includes("..")) return null;
  // Projeto numa subpasta da sala (TesteUnreal/Content/X.umap): a chave é a mesma de Content/X.umap e /Game/X.
  // Até 2 pastas antes, como a busca do projeto; Plugins/P/Content é de plugin (/P/, não /Game): fica como está.
  const c = parts.findIndex((s) => s.toLowerCase() === "content");
  if (!res && (c === 1 || c === 2) && parts[0].toLowerCase() !== "plugins") parts = parts.slice(c);
  const path = parts.join("/") + (folder ? "/" : "");
  const key = (folder ? path : path.replace(/\.(uasset|umap)$/i, "")).toLowerCase();
  return key.length <= 300 ? { key, path } : null;
}

const covers = (a: string, b: string) => a === b || (a.endsWith("/") && b.startsWith(a)) || (b.endsWith("/") && a.startsWith(b));

// Com One File Per Actor os atores do mapa /Game/X ficam em /Game/__ExternalActors__/X/ e os objetos em __ExternalObjects__/X/
// (ExternalPackageHelper.cpp da 5.8): reservar o mapa, ou a pasta dele, cobre esses arquivos também.
// Só contra chaves de verdade: a pasta externa de Maps/Arena não pode bater com a de Maps/Arena/Texturas/T_x (pasta comum ao lado do mapa).
const EXTERNAL = ["__externalactors__/", "__externalobjects__/"];
function externals(k: string): string[] {
  const rest = k.startsWith("content/") ? k.slice(8) : "";
  if (!rest || EXTERNAL.some((e) => rest.startsWith(e))) return [];
  const dir = rest.endsWith("/") ? rest : rest + "/";
  return EXTERNAL.map((e) => `content/${e}${dir}`);
}

/** Uma reserva cobre a outra? (mesma chave, uma é pasta e a outra está dentro dela, ou é ator/objeto externo de um mapa reservado) */
export const overlaps = (a: string, b: string) =>
  covers(a, b) || externals(a).some((x) => covers(x, b)) || externals(b).some((y) => covers(a, y));

const toClaims = (c: Record<string, Entry>): Claim[] =>
  Object.entries(c).map(([key, e]) => ({ key, path: e.path, uid: e.uid, name: e.name, note: e.note, exp: e.exp.toMillis() }));

export const hhmm = (ms: number) =>
  new Date(ms).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Grava a tabela mexendo só em `k` e, se houver, limpando UMA reserva vencida há tempo (o que as regras aceitam). */
function write(c: Record<string, Entry>, k: string, now: number) {
  const g = Object.keys(c).find((x) => x !== k && c[x].exp.toMillis() < now - GC_AFTER_MS);
  if (g) delete c[g];
  return g ? { c, k, g } : { c, k };
}

/** Transação na tabela: `fn` muda a tabela lida agora e devolve a chave mexida (null = nada a gravar). */
async function update(roomId: string, fn: (c: Record<string, Entry>, now: number) => string | null) {
  for (let i = 0; ; i++) {
    try {
      const wrote = await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref(roomId));
        const c = { ...((snap.data()?.c as Record<string, Entry> | undefined) ?? {}) };
        const now = Date.now();
        const k = fn(c, now);
        if (k === null) return false;
        tx.set(ref(roomId), write(c, k, now));
        return true;
      });
      if (wrote) countWrite();
      return;
    } catch (e) {
      // Duas gravações ao mesmo tempo: as regras avaliam a que perdeu contra a tabela que a outra acabou de gravar e
      // recusam (permission-denied) em vez de pedir nova tentativa (visto no emulador). Tentar de novo relê a tabela.
      if (i >= 3 || (e as { code?: string }).code !== "permission-denied") throw e;
      await new Promise((r) => setTimeout(r, 100 + Math.random() * 400));
    }
  }
}

/** Reserva (ou renova, se já é sua) um asset ou pasta. Erro se outra pessoa tem algo que se sobrepõe. */
export async function claimAsset(roomId: string, me: Author, input: string, note: string, hours: number) {
  const k = claimKey(input);
  if (!k) throw new Error("Caminho inválido. Ex.: Content/Maps/Arena.umap, /Game/Blueprints/BP_Player ou Content/Maps/ (pasta).");
  const ms = Math.min(Math.max(hours, 0.25), MAX_HOURS) * 3600_000;
  await update(roomId, (c, now) => {
    const other = toClaims(c).find((x) => x.uid !== me.uid && x.exp > now && overlaps(x.key, k.key));
    if (other) throw new Error(`${other.path} está reservado por ${other.name} até ${hhmm(other.exp)}. Fale com ${other.name}.`);
    c[k.key] = { path: k.path, uid: me.uid, name: me.name.slice(0, 80), note: note.trim().slice(0, 200), exp: Timestamp.fromMillis(now + ms) };
    return k.key;
  });
}

/**
 * Reserva automática (o editor marcou o asset como modificado; ver unreal.ts): curta, e só grava se você ainda não tem
 * uma reserva que cubra o asset com mais de 10 min de folga (nunca encurta uma reserva manual sua).
 * Devolve a reserva de outra pessoa que impede, se houver. Mesmas regras do Firestore da reserva manual.
 */
export async function autoClaim(roomId: string, me: Author, input: string, note: string, ms: number): Promise<Claim | null> {
  const k = claimKey(input);
  if (!k) return null;
  let other = null as Claim | null;
  await update(roomId, (c, now) => {
    const all = toClaims(c);
    other = all.find((x) => x.uid !== me.uid && x.exp > now && overlaps(x.key, k.key)) ?? null;
    if (other || all.some((x) => x.uid === me.uid && x.exp > now + 10 * 60_000 && overlaps(x.key, k.key))) return null;
    const old = c[k.key];
    c[k.key] = {
      path: k.path,
      uid: me.uid,
      name: me.name.slice(0, 80),
      note: (old?.uid === me.uid && old.note ? old.note : note).slice(0, 200),
      exp: Timestamp.fromMillis(now + Math.min(ms, MAX_HOURS * 3600_000)),
    };
    return k.key;
  });
  return other;
}

/** Libera uma reserva (a sua, uma vencida, ou qualquer uma se você é o dono da sala; as regras conferem). */
export async function releaseAsset(roomId: string, key: string) {
  await update(roomId, (c) => {
    if (!c[key]) return null;
    delete c[key];
    return key;
  });
}

/** Tabela viva de reservas (com as vencidas) e um relógio que anda a cada 30 s para elas vencerem na tela. */
export function useClaims(roomId: string, enabled: boolean) {
  const [list, setList] = useState<Claim[]>([]);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!enabled) return;
    const off = onSnapshot(
      ref(roomId),
      (s) => setList(toClaims((s.data()?.c as Record<string, Entry> | undefined) ?? {})),
      (e) => console.warn("reservas:", e),
    );
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      off();
      window.clearInterval(t);
    };
  }, [roomId, enabled]);
  return { list, now };
}

/**
 * .gfs/ASSETS.md: o que o Claude lê antes de mexer em asset. Sem horário de geração: só muda quando as reservas
 * ou a seleção no editor (`live`, de unreal.ts) mudam.
 */
export function assetsMd(claims: Claim[], meUid: string, now: number, live = "", project = ""): string {
  const act = claims.filter((c) => c.exp > now).sort((a, b) => a.path.localeCompare(b.path));
  const rows = act.map(
    (c) =>
      `- ${c.path} — ${c.uid === meUid ? "VOCÊ (pode mexer)" : `${c.name} (NÃO mexa)`} · até ${hhmm(c.exp)}${c.note ? ` · ${c.note.replace(/\s+/g, " ")}` : ""}`,
  );
  return `# Reservas de assets (Content/)
Gerado pelo app GameForge Sync (não edite; não sincroniza). Caminho terminado em / = pasta: vale para tudo dentro.
Só mexa em asset reservado para VOCÊ. Sem reserva: peça à pessoa para reservar no botão 🔒 Unreal do app.
"auto:" = o app reservou sozinho porque a pessoa modificou o asset no editor (liberada 30 s depois de salvar; sem salvar, vence em 30 min).
Se o app estiver fechado, esta lista está velha: não mexa em asset.
${project ? `O projeto está em ${project}/: Content/... abaixo = ${project}/Content/... nesta pasta.\n` : ""}
${rows.length ? rows.join("\n") : "Nenhuma reserva ativa."}
${live}`;
}

export async function writeAssetsMd(dir: string, md: string) {
  await writeTextFile(await join(dir, ".gfs", "ASSETS.md"), md);
}
