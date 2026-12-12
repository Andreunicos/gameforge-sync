// Botão BUILD: gera o jogo da sala para Web (.html, na hora, aqui mesmo) e para Android/Windows/Linux
// na fábrica de builds (repositório privado Andreunicos/gameforge-builds, GitHub Actions).
//
// Fluxo da nuvem: grava o jogo num branch build/<jogo>-<hora> → dispara o workflow → acompanha cada
// plataforma → baixa os arquivos da release para <pasta da sala>\builds\<data> → abre a pasta.
// O token (fine-grained, só daquele repositório) fica em secrets/github no Firestore, que as regras
// só deixam as contas autorizadas lerem.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { join } from "@tauri-apps/api/path";
import { readFile, writeFile } from "@tauri-apps/plugin-fs";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type DocumentReference,
  type Timestamp,
} from "firebase/firestore";
import { db } from "./firebase";
import type { OptOptions, OptResult } from "./optimize";
import { isDevFile } from "./optimize";
import { optimizeInWorker, type OptRun } from "./optimizeRun";
import { packExe, pcPlan } from "./pcbuild";
import { buildPreview, findEntry } from "./preview";
import { roomSlug } from "./sync/folderMirror";
import { countWrite } from "./usage";
import type { Author, RemoteFile, Room } from "./types";

const REPO = "Andreunicos/gameforge-builds";
const API = `https://api.github.com/repos/${REPO}`;

export type Target = "web" | "windows-pc" | "android-apk" | "android-aab" | "windows" | "linux";

export const TARGETS: { id: Target; label: string; hint: string; minutes: string }[] = [
  { id: "web", label: "Web (.html)", hint: "Um arquivo só que abre no navegador + pasta para hospedar", minutes: "na hora" },
  { id: "windows-pc", label: "Windows (.exe)", hint: "Montado no seu PC: um .exe só, portátil", minutes: "segundos" },
  { id: "android-apk", label: "Android (.apk)", hint: "Instala direto no celular", minutes: "~8 min" },
  { id: "android-aab", label: "Android (.aab)", hint: "Para enviar à Play Store", minutes: "~8 min" },
  { id: "windows", label: "Windows com instalador (nuvem)", hint: "Compilado no GitHub: instalador + portátil", minutes: "~6 min" },
  { id: "linux", label: "Linux", hint: ".AppImage + .deb", minutes: "~6 min" },
];

const JOB_OF: Record<Exclude<Target, "web" | "windows-pc">, string> = {
  "android-apk": "android",
  "android-aab": "android",
  windows: "windows",
  linux: "linux",
};

export interface BuildRecord {
  id: string;
  targets: Target[];
  version: string;
  by: Author;
  ts?: Timestamp;
  status: "running" | "success" | "partial" | "failure";
  tag?: string;
  runId?: number;
  files?: { name: string; size: number }[];
}

export type JobState = "fila" | "compilando" | "pronto" | "erro" | "pulado";

export interface BuildState {
  phase: "idle" | "otimizando" | "enviando" | "compilando" | "baixando" | "pronto" | "erro" | "cancelado";
  /** Clicou em cancelar: para no próximo passo. */
  canceling?: boolean;
  targets: Target[];
  jobs: Partial<Record<"web" | "pc" | "android" | "windows" | "linux", JobState>>;
  startedAt: number;
  dir?: string;
  files: { name: string; size: number }[];
  error?: string;
  runUrl?: string;
  /** Progresso da etapa Otimizar. */
  opt?: { done: number; total: number; label: string };
  /** Resultado da otimização (tamanho antes → depois, tempo, avisos). */
  report?: Pick<OptResult, "before" | "after" | "ms" | "warnings" | "libs" | "bundledPages" | "minified">;
  /** A otimização falhou: oferece gerar sem otimizar. */
  offerPlain?: boolean;
}

// ── estado por sala (o build continua mesmo fechando o painel) ────────────

const states = new Map<string, BuildState>();
const listeners = new Set<() => void>();
const IDLE: BuildState = { phase: "idle", targets: [], jobs: {}, startedAt: 0, files: [] };

export const buildState = (roomId: string) => states.get(roomId) ?? IDLE;
export function onBuild(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
function set(roomId: string, patch: Partial<BuildState>) {
  states.set(roomId, { ...buildState(roomId), ...patch });
  listeners.forEach((l) => l());
}

// ── GitHub ────────────────────────────────────────────────────────────────

export async function buildToken(): Promise<string> {
  const d = await getDoc(doc(db, "secrets", "github"));
  const t = d.exists() ? (d.data().token as string) : "";
  if (!t) throw new Error("A fábrica de builds ainda não tem token. O André precisa colar o token em Ajustes → Builds.");
  return t;
}

export async function saveBuildToken(token: string, by: Author) {
  await setDoc(doc(db, "secrets", "github"), { token: token.trim(), by, ts: serverTimestamp() });
  countWrite();
}

async function gh<T = Record<string, unknown>>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path.startsWith("http") ? path : API + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (res.status === 204) return {} as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data as { message?: string }).message ?? res.statusText;
    if (res.status === 401) throw new Error("Token de build inválido ou vencido. O André precisa gerar outro (Ajustes → Builds).");
    if (res.status === 403 || res.status === 404) throw new Error(`O token de build não tem acesso à fábrica (${msg}).`);
    throw new Error(`GitHub: ${msg}`);
  }
  return data as T;
}

/** Pacote Android do jogo: com.bringmestudio.<nome sem traços>. Trocar depois impede atualizar na Play Store. */
export function appIdFor(room: Room) {
  let id = roomSlug(room.name).replace(/-/g, "");
  if (!/^[a-z]/.test(id)) id = "g" + id;
  return `com.bringmestudio.${id.slice(0, 40)}`;
}

export function nextVersion(last?: string) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(last ?? "");
  return m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : "1.0.0";
}

function stamp(version: string) {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}-v${version}`;
}

// ── histórico de builds da sala ───────────────────────────────────────────

export function watchBuilds(roomId: string, cb: (b: BuildRecord[]) => void) {
  return onSnapshot(query(collection(db, "rooms", roomId, "builds"), orderBy("ts", "desc"), limit(10)), (snap) =>
    cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as BuildRecord)),
  );
}

// ── o build ───────────────────────────────────────────────────────────────

export interface BuildParams {
  room: Room;
  files: Pick<RemoteFile, "path" | "content">[];
  targets: Target[];
  version: string;
  entry: string | null;
  by: Author;
  /** Etapa Otimizar (minificar e juntar). Ausente = gera como está. */
  optimize?: OptOptions | null;
  /** false = a fábrica pula o teste de carregamento (build.json {"smoke": false}). */
  smoke?: boolean;
}

async function roomBuildDir(room: Room, version: string) {
  const roomDir = await invoke<string>("room_dir", { slug: roomSlug(room.name), roomId: room.id });
  return join(roomDir, "builds", stamp(version));
}

function webExport(p: Pick<BuildParams, "room" | "files" | "entry">) {
  const byPath = new Map(p.files.map((f) => [f.path, f.content]));
  const entry = p.entry && byPath.has(p.entry) ? p.entry : findEntry([...byPath.keys()]);
  return buildPreview({ paths: [...byPath.keys()], contentOf: (x) => byPath.get(x), assetsBase: p.room.assetsBase, entry, standalone: true });
}

/** Navegador: só o Web, baixado como arquivo. */
function downloadInBrowser(name: string, html: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

const running = new Map<string, OptRun>();
const lastParams = new Map<string, BuildParams>();

const canceled = new Set<string>();

/** Cancela em qualquer fase e modo: o runBuild para no próximo passo (e derruba o workflow, se já houver). */
export function cancelBuild(roomId: string) {
  canceled.add(roomId);
  running.get(roomId)?.cancel();
  set(roomId, { canceling: true });
}

/** Depois de uma falha na otimização: gera do jeito de antes. */
export function buildWithoutOptimizing(roomId: string) {
  const p = lastParams.get(roomId);
  if (p) void runBuild({ ...p, optimize: null });
}

export async function runBuild(p0: BuildParams) {
  const roomId = p0.room.id;
  if (["otimizando", "enviando", "compilando", "baixando"].includes(buildState(roomId).phase)) throw new Error("Já tem um build rodando nesta sala.");
  lastParams.set(roomId, p0);
  canceled.delete(roomId);
  const check = () => {
    if (canceled.has(roomId)) throw new Error("cancelado");
  };
  /** O que já existe na nuvem e precisa ser desfeito se cancelar. */
  let remote: { token: string; branch: string; runId?: number; rec?: DocumentReference } | undefined;
  // Anotações (.md, docs/, tools/…) ficam só na sala.
  let p = { ...p0, files: p0.files.filter((f) => !isDevFile(f.path)) };
  const slug = roomSlug(p.room.name);
  const cloud = p.targets.filter((t): t is Exclude<Target, "web" | "windows-pc"> => t !== "web" && t !== "windows-pc");
  const jobs: BuildState["jobs"] = {};
  if (p.targets.includes("web")) jobs.web = "compilando";
  if (p.targets.includes("windows-pc")) jobs.pc = "fila";
  for (const t of cloud) jobs[JOB_OF[t] as "android" | "windows" | "linux"] = "fila";
  set(roomId, {
    phase: p.optimize ? "otimizando" : "enviando",
    targets: p.targets,
    jobs,
    startedAt: Date.now(),
    files: [],
    error: undefined,
    dir: undefined,
    runUrl: undefined,
    opt: undefined,
    report: undefined,
    offerPlain: false,
    canceling: false,
  });

  const files: { name: string; size: number }[] = [];
  let dir: string | undefined;
  try {
    // 0) Otimizar: minifica e junta (Worker). Os dois destinos (Web e fábrica) recebem o resultado; falha = nada pela metade.
    if (p.optimize) {
      let res: OptResult;
      try {
        const run = optimizeInWorker(p.files, p.optimize, (done, total, label) => set(roomId, { opt: { done, total, label } }));
        running.set(roomId, run);
        res = await run.promise;
      } catch (e) {
        check();
        set(roomId, { offerPlain: true });
        throw new Error(`Otimização falhou: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        running.delete(roomId);
      }
      check();
      p = { ...p, files: res.files };
      set(roomId, { phase: "enviando", opt: undefined, report: res });
      // Sourcemap: só na pasta local de builds (nunca na fábrica nem em web/).
      if (res.maps.length && isTauri()) {
        dir = await roomBuildDir(p.room, p.version);
        for (const m of res.maps) await invoke("write_build_file", { dir, name: `sourcemaps/${m.name}`, content: m.content });
      }
    }
    // 1) Web: gerado aqui, na hora.
    if (p.targets.includes("web")) {
      const { html } = webExport(p);
      if (!isTauri()) {
        downloadInBrowser(`${slug}-${p.version}.html`, html);
      } else {
        dir ??= await roomBuildDir(p.room, p.version);
        await invoke("write_build_file", { dir, name: `${slug}-${p.version}-web.html`, content: html });
        for (const f of p.files) {
          check();
          await invoke("write_build_file", { dir, name: `web/${f.path}`, content: f.content });
        }
        files.push({ name: `${slug}-${p.version}-web.html`, size: html.length }, { name: "web/ (pasta para hospedar)", size: 0 });
      }
      set(roomId, { jobs: { ...buildState(roomId).jobs, web: "pronto" }, dir, files: [...files] });
    }
    // 1b) Windows no PC: casca pronta da fábrica + os arquivos do jogo, sem compilar.
    if (p.targets.includes("windows-pc")) {
      if (!isTauri()) throw new Error("O build do Windows só pelo app instalado no PC.");
      set(roomId, { jobs: { ...buildState(roomId).jobs, pc: "compilando" } });
      const plan = pcPlan(p.files, { name: p.room.name, slug, appId: appIdFor(p.room), version: p.version, entry: p.entry ?? "index.html" });
      const token = await buildToken();
      const release = await gh<{ assets: { name: string; url: string }[] }>(token, "/releases/tags/shell-windows-2");
      const asset = release.assets.find((x) => x.name === plan.shell);
      if (!asset) throw new Error("A fábrica ainda não tem a casca pronta. Espere alguns minutos e tente de novo.");
      const roomDir = await invoke<string>("room_dir", { slug, roomId });
      dir = await join(roomDir, "builds", `${stamp(p.version)}-windows`);
      check();
      await invoke("download_asset", { url: asset.url, token, dir, name: plan.exe });
      check();
      const exe = await join(dir, plan.exe);
      const packed = await packExe(await readFile(exe), plan.game);
      await writeFile(exe, packed);
      files.push({ name: plan.exe, size: packed.length });
      set(roomId, { jobs: { ...buildState(roomId).jobs, pc: "pronto" }, dir, files: [...files] });
    }
    check();
    if (!cloud.length) {
      set(roomId, { phase: "pronto", dir });
      if (dir && p.targets.includes("windows-pc")) void invoke("reveal_build", { dir }).catch(() => {});
      return;
    }
    if (!isTauri()) throw new Error("Android, Windows e Linux só pelo app instalado no PC.");

    // 2) Nuvem: grava o jogo num branch e dispara o workflow.
    const token = await buildToken();
    const branch = `build/${slug}-${Date.now()}`;
    const tag = branch.replace(/\//g, "-");
    const main = await gh<{ object: { sha: string } }>(token, "/git/ref/heads/main");
    const base = await gh<{ tree: { sha: string } }>(token, `/git/commits/${main.object.sha}`);
    const meta = { name: p.room.name, slug, appId: appIdFor(p.room), version: p.version, entry: p.entry ?? "index.html", optimized: !!p.optimize, ...(p.smoke === false ? { smoke: false } : {}) };
    // Um blob por arquivo: a árvore com o conteúdo inline estoura o limite do GitHub ("input too large") em jogos de vários MB.
    // Poucas requisições (o GitHub bloqueia rajadas: "secondary rate limit"): arquivos grandes viram blob, os pequenos vão
    // inline em lotes de ~900 KB, e cada lote é uma árvore encadeada na anterior.
    const all = [...p.files.map((f) => ({ path: `game/${f.path}`, content: f.content })), { path: "build.json", content: JSON.stringify(meta, null, 2) }];
    const big = all.filter((f) => f.content.length > 300_000);
    const batches: { path: string; mode: string; type: string; content?: string; sha?: string }[][] = [[]];
    let size = 0;
    for (const f of all.filter((x) => x.content.length <= 300_000)) {
      if (size + f.content.length > 900_000) {
        batches.push([]);
        size = 0;
      }
      batches[batches.length - 1].push({ path: f.path, mode: "100644", type: "blob", content: f.content });
      size += f.content.length;
    }
    for (const f of big) {
      check();
      const b = await gh<{ sha: string }>(token, "/git/blobs", { method: "POST", body: JSON.stringify({ content: f.content, encoding: "utf-8" }) });
      batches[0].push({ path: f.path, mode: "100644", type: "blob", sha: b.sha });
      await sleep(400);
    }
    let baseTree = base.tree.sha;
    let tree = { sha: baseTree };
    for (const entries of batches) {
      check();
      if (!entries.length) continue;
      tree = await gh<{ sha: string }>(token, "/git/trees", { method: "POST", body: JSON.stringify({ base_tree: baseTree, tree: entries }) });
      baseTree = tree.sha;
      await sleep(400);
    }
    const commit = await gh<{ sha: string }>(token, "/git/commits", {
      method: "POST",
      body: JSON.stringify({ message: `Build ${p.room.name} ${p.version} (${p.by.name})`, tree: tree.sha, parents: [main.object.sha] }),
    });
    check();
    await gh(token, "/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }) });
    remote = { token, branch };
    check();
    const disp = await gh<{ workflow_run_id?: number }>(token, "/actions/workflows/build.yml/dispatches", {
      method: "POST",
      body: JSON.stringify({ ref: branch, inputs: { targets: cloud.join(",") }, return_run_details: true }),
    });

    let runId = disp.workflow_run_id;
    for (let i = 0; !runId && i < 20; i++) {
      await sleep(3000);
      const runs = await gh<{ workflow_runs: { id: number }[] }>(token, `/actions/runs?branch=${encodeURIComponent(branch)}&per_page=1`);
      runId = runs.workflow_runs[0]?.id;
    }
    if (!runId) throw new Error("A fábrica não começou o build. Tente de novo.");
    remote.runId = runId;
    check();
    set(roomId, { phase: "compilando", runUrl: `https://github.com/${REPO}/actions/runs/${runId}` });

    const rec = await addDoc(collection(db, "rooms", roomId, "builds"), {
      targets: p.targets,
      version: p.version,
      by: p.by,
      status: "running",
      tag,
      runId,
      ts: serverTimestamp(),
    });
    countWrite();
    remote.rec = rec;

    // 3) Acompanha cada plataforma.
    let conclusion = "";
    let smokeFailed = false;
    for (;;) {
      for (let i = 0; i < 10; i++) {
        check();
        await sleep(1000);
      }
      const [run, jobList] = await Promise.all([
        gh<{ status: string; conclusion: string | null }>(token, `/actions/runs/${runId}`),
        gh<{ jobs: { name: string; status: string; conclusion: string | null }[] }>(token, `/actions/runs/${runId}/jobs`),
      ]);
      const next = { ...buildState(roomId).jobs };
      for (const j of jobList.jobs) {
        if (j.name === "smoke" && j.conclusion === "failure") smokeFailed = true;
        if (!["android", "windows", "linux"].includes(j.name)) continue;
        const k = j.name as "android" | "windows" | "linux";
        if (!(k in next)) continue;
        next[k] =
          j.status !== "completed"
            ? j.status === "in_progress"
              ? "compilando"
              : "fila"
            : j.conclusion === "success"
              ? "pronto"
              : j.conclusion === "skipped"
                ? "pulado"
                : "erro";
      }
      set(roomId, { jobs: next });
      if (run.status === "completed") {
        conclusion = run.conclusion ?? "";
        break;
      }
    }

    // 4) Baixa o que ficou pronto.
    set(roomId, { phase: "baixando" });
    dir ??= await roomBuildDir(p.room, p.version);
    let assets: { name: string; size: number; url: string }[] = [];
    try {
      assets = (await gh<{ assets: { name: string; size: number; url: string }[] }>(token, `/releases/tags/${encodeURIComponent(tag)}`)).assets;
    } catch {
      /* nenhuma plataforma terminou */
    }
    for (const a of assets) {
      check();
      await invoke("download_asset", { url: a.url, token, dir, name: a.name });
      files.push({ name: a.name, size: a.size });
      set(roomId, { files: [...files], dir });
    }
    await gh(token, `/git/refs/heads/${branch}`, { method: "DELETE" }).catch(() => {});

    const failed = Object.values(buildState(roomId).jobs).includes("erro");
    const status: BuildRecord["status"] = !assets.length ? "failure" : failed || conclusion !== "success" ? "partial" : "success";
    await updateDoc(rec, { status, files: files.filter((f) => f.size > 0) }).catch(() => {});
    if (status === "failure")
      throw new Error(
        smokeFailed
          ? "O teste de carregamento do jogo falhou (erro do jogo ao abrir: exceção, arquivo faltando ou \"is not defined\"). Veja o log do job smoke no link do GitHub; build.json {\"smoke\": false} pula o teste."
          : "Nenhuma plataforma compilou. Veja o motivo no link do GitHub.",
      );
    set(roomId, { phase: "pronto", dir });
    if (dir) void invoke("reveal_build", { dir }).catch(() => {});
  } catch (e) {
    if (!canceled.has(roomId)) {
      set(roomId, { phase: "erro", error: e instanceof Error ? e.message : String(e), files: [...files] });
      return;
    }
    let error: string | undefined;
    if (remote) {
      const { token, branch, runId, rec } = remote;
      if (runId) {
        // 409 = o workflow já tinha terminado.
        await gh(token, `/actions/runs/${runId}/cancel`, { method: "POST" }).catch((x) => {
          error = `Parei de acompanhar, mas a nuvem não confirmou o cancelamento: ${x instanceof Error ? x.message : String(x)}`;
        });
      }
      await gh(token, `/git/refs/heads/${branch}`, { method: "DELETE" }).catch(() => {});
      if (rec) await updateDoc(rec, { status: "failure" }).catch(() => {});
    }
    set(roomId, { phase: "cancelado", error, files: [...files], opt: undefined });
  }
}

/** Baixa de novo um build antigo da sala (outra pessoa pode ter feito). */
export async function downloadOld(room: Room, b: BuildRecord) {
  if (!b.tag) throw new Error("Esse build não tem arquivos.");
  const token = await buildToken();
  const dir = await roomBuildDir(room, b.version);
  const rel = await gh<{ assets: { name: string; url: string }[] }>(token, `/releases/tags/${encodeURIComponent(b.tag)}`);
  for (const a of rel.assets) await invoke("download_asset", { url: a.url, token, dir, name: a.name });
  await invoke("reveal_build", { dir });
}

export const revealBuild = (dir: string) => invoke("reveal_build", { dir });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
