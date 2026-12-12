/**
 * Etapa "Otimizar" do BUILD: minifica e junta o jogo (texto, em memória) antes do Web e da fábrica.
 * Só otimização: nada de ofuscação, bloqueio ou criptografia. Roda num Web Worker (optimizeWorker.ts);
 * aqui fica a lógica pura (esbuild e fetch entram por parâmetro, para testar em Node).
 *
 * HEURÍSTICA clássico × módulo (por página .html):
 *  - `<script src>` / inline SEM type=module = script clássico (compartilha globais com os outros).
 *    NUNCA vira módulo: cada arquivo só é minificado, sem renomear nomes globais de nível superior
 *    (o esbuild não renomeia o topo quando não há bundle/format). A ordem e os arquivos continuam os mesmos.
 *  - `<script type="module">` (com src ou inline) = módulo: todos os módulos da página vão para UM build
 *    (esbuild, bundle + splitting) com um plugin que lê os arquivos da sala; o index.html é reescrito
 *    para apontar para os arquivos gerados e os módulos absorvidos saem do pacote (a não ser que outro
 *    arquivo cite o nome deles, ex.: new Worker("x.js")).
 *  - .css: minificado. JSON, imagens, sons e o resto: intactos.
 *
 * BIBLIOTECAS EXTERNAS: só https e só destes hosts (LIB_HOSTS), até LIB_MAX por arquivo, com tempo limite.
 *  - `import ... from "https://cdn..."` ou "pacote" (via importmap da página): entram DENTRO do bundle.
 *  - `<script src="https://cdn...">` e `<link rel=stylesheet href="https://cdn...">`: baixados para _libs/<host>/<caminho>
 *    e a referência reescrita (o jogo roda offline). Falhou? Aviso e segue sem embutir.
 */
import { parser } from "@lezer/javascript";
import type * as EB from "esbuild-wasm";
import { resolvePath } from "./preview";

export const LIB_HOSTS = ["cdn.jsdelivr.net", "unpkg.com", "cdnjs.cloudflare.com"];
export const LIB_MAX = 5_000_000;
export const LIB_TIMEOUT_MS = 20_000;

export interface OptFile {
  path: string;
  content: string;
}
export interface OptOptions {
  /** Gera .map dos bundles/arquivos (só para a pasta local de builds). */
  sourcemap: boolean;
}
export interface OptDeps {
  esbuild: Pick<typeof EB, "transform" | "build">;
  fetchFn?: typeof fetch;
  progress?: (done: number, total: number, label: string) => void;
  cancelled?: () => boolean;
}
export interface OptResult {
  files: OptFile[];
  maps: { name: string; content: string }[];
  warnings: string[];
  before: number;
  after: number;
  ms: number;
  libs: { url: string; size: number }[];
  /** Páginas com módulos juntados / arquivos clássicos só minificados. */
  bundledPages: number;
  minified: number;
}

export class OptError extends Error {}

/** Anotações e ferramentas do time: ficam na sala, nunca vão dentro do jogo (vale para todo BUILD). */
export const isDevFile = (path: string) => /\.(md|py|ps1|sh|bat|cmd)$/i.test(path) || /^(docs|tools)\//i.test(path);

// Texto entre crases que é shader (GLSL) ou CSS/HTML: o minificador não mexe nele, e os comentários iriam junto.
const GLSL = /\bgl_[A-Z]|\bvoid\s+main\b|#include <|\b(uniform|varying)\s+\w+\s+\w+|\b(float|vec[234])\s+\w+\s*[=;]|\bvec[234]\s*\(/;
const CSS_HTML = /[{][^{}]*[a-z-]+\s*:[^{}]*[}]|<\/[a-z]+>/i;

function cleanText(text: string) {
  const glsl = GLSL.test(text);
  if (!glsl && !CSS_HTML.test(text)) return text;
  // Comentário que contém um ${…} (\0) fica: tirar mudaria o que o código avalia.
  const drop = (m: string, keep = "") => (m.includes("\0") ? m : keep);
  let out = text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, (m) => drop(m, " "));
  // "//" só é comentário no shader; no CSS/HTML faz parte de endereço.
  if (glsl) out = out.replace(/(^|[\s;{}),])(\/\/[^\n]*)/gm, (m, before: string, c: string) => (c.includes("\0") ? m : before));
  return out;
}

/** Tira os comentários que estão dentro de textos entre crases (shaders, CSS e HTML montados no código). */
export function stripStringComments(js: string) {
  if (!js.includes("`")) return js;
  const edits: [number, number, string][] = [];
  parser.parse(js).iterate({
    enter(n) {
      if (n.name !== "TemplateString") return;
      const holes: string[] = [];
      let body = "";
      let last = n.from + 1;
      for (let c = n.node.firstChild; c; c = c.nextSibling) {
        if (c.name !== "Interpolation") continue;
        body += `${js.slice(last, c.from)}\0${holes.push(js.slice(c.from, c.to)) - 1}\0`;
        last = c.to;
      }
      body += js.slice(last, n.to - 1);
      // Só textos de várias linhas: numa linha só não há onde o comentário terminar.
      if (!body.includes("\n")) return;
      const clean = cleanText(body);
      if (clean === body) return;
      edits.push([n.from + 1, n.to - 1, clean.replace(/\0(\d+)\0/g, (_, i: string) => holes[+i])]);
      return false;
    },
  });
  let out = "";
  let last = 0;
  for (const [from, to, text] of edits) {
    out += js.slice(last, from) + text;
    last = to;
  }
  return out + js.slice(last);
}

const enc = new TextEncoder();
const bytes = (s: string) => enc.encode(s).length;

/** Valida e baixa uma biblioteca. Lança erro com o motivo (host, tamanho, rede). */
export async function downloadLib(url: string, fetchFn: typeof fetch = fetch): Promise<string> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("endereço inválido");
  }
  if (u.protocol !== "https:") throw new Error("só https");
  if (!LIB_HOSTS.includes(u.hostname)) throw new Error(`host não permitido (${u.hostname})`);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), LIB_TIMEOUT_MS);
  try {
    const res = await fetchFn(u.href, { signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > LIB_MAX) throw new Error("maior que 5 MB");
    const buf = await res.arrayBuffer();
    if (buf.byteLength > LIB_MAX) throw new Error("maior que 5 MB");
    return new TextDecoder().decode(buf);
  } catch (e) {
    if (ctl.signal.aborted) throw new Error("tempo esgotado");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Caminho local de uma biblioteca baixada. */
export function libPath(url: string) {
  const u = new URL(url);
  return `_libs/${u.hostname}${u.pathname}`.replace(/[:*?"<>|\\]/g, "_");
}

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "");

/** Caminho de `to` visto de dentro da pasta de `fromFile`. */
function relFrom(fromFile: string, to: string) {
  const a = dirOf(fromFile).split("/").filter(Boolean);
  const b = to.split("/");
  while (a.length && b.length > 1 && a[0] === b[0]) {
    a.shift();
    b.shift();
  }
  return "../".repeat(a.length) + b.join("/");
}

const TOKEN = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>|<link\b[^>]*>/gi;

function getAttr(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}
function setAttr(attrs: string, name: string, value: string) {
  const re = new RegExp(`((?:^|\\s)${name}\\s*=\\s*)(?:"[^"]*"|'[^']*'|[^\\s>]+)`, "i");
  return re.test(attrs) ? attrs.replace(re, `$1"${value}"`) : `${attrs} ${name}="${value}"`;
}
const dropAttr = (attrs: string, name: string) =>
  attrs.replace(new RegExp(`\\s${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+))?`, "gi"), "");

interface Tok {
  text: string;
  kind: "comment" | "script" | "style" | "link";
  attrs: string;
  body: string;
}
function tokens(html: string): Tok[] {
  return [...html.matchAll(TOKEN)].map((m) => {
    const t = m[0];
    if (t.startsWith("<!--")) return { text: t, kind: "comment", attrs: "", body: "" };
    const kind = /^<script/i.test(t) ? "script" : /^<style/i.test(t) ? "style" : "link";
    const open = /^<\w+([^>]*)>/.exec(t)![1];
    const body = kind === "link" ? "" : t.slice(t.indexOf(">") + 1, t.toLowerCase().lastIndexOf("</"));
    return { text: t, kind, attrs: open, body };
  });
}

/**
 * `import(`./lang/${x}.js`)` faria o esbuild listar a pasta no disco (no app não há disco: "Cannot read directory").
 * Vira um switch com os arquivos da sala que casam, e todos entram no bundle.
 */
function expandDynamicImports(code: string, importer: string, paths: string[]) {
  return code.replace(/\bimport\(\s*`(\.{1,2}\/[^`$]*)\$\{([^{}`]*)\}([^`$]*)`\s*\)/g, (_, head: string, expr: string, tail: string) => {
    const cases = paths
      .map((p) => relFrom(importer, p))
      .map((r) => (r.startsWith("../") ? r : `./${r}`))
      .filter((r) => r.length >= head.length + tail.length && r.startsWith(head) && r.endsWith(tail))
      .map((r) => `case ${JSON.stringify(r)}: return import(${JSON.stringify(r)});`);
    return `((p) => { switch (p) { ${cases.join(" ")} default: return Promise.reject(new Error("módulo não encontrado: " + p)); } })(\`${head}\${${expr}}${tail}\`)`;
  });
}

const isJsType = (t: string | null) => t === null || t === "" || /^(text|application)\/(x-)?(java|ecma)script$/i.test(t) || t === "module";

export async function optimizeFiles(input: OptFile[], opts: OptOptions, deps: OptDeps): Promise<OptResult> {
  const t0 = Date.now();
  const { esbuild } = deps;
  const fetchFn = deps.fetchFn ?? fetch;
  const warnings: string[] = [];
  const warn = (m: string) => warnings.includes(m) || warnings.push(m);
  const maps: OptResult["maps"] = [];
  const libs: OptResult["libs"] = [];
  const out = new Map(input.map((f) => [f.path, f.content]));
  const before = input.reduce((n, f) => n + bytes(f.content), 0);
  let done = 0;
  let total = 1;
  const step = (label: string) => {
    if (deps.cancelled?.()) throw new OptError("Cancelado.");
    deps.progress?.(done++, total, label);
  };
  const fail = (what: string, e: unknown): never => {
    const er = (e as { errors?: { text: string; location?: { line: number } | null }[] }).errors?.[0];
    const msg = er ? `${er.text}${er.location ? ` (linha ${er.location.line})` : ""}` : e instanceof Error ? e.message : String(e);
    const hint = /Cannot read directory/.test(msg) ? ' Há um import() de caminho montado com "+": troque por import(`./pasta/${nome}.js`).' : "";
    throw new OptError(`Não consegui otimizar ${what}: ${msg}${hint}`);
  };

  // download com cache (uma tentativa por endereço; falha vira aviso uma vez)
  const libCache = new Map<string, Promise<string | null>>();
  const lib = (url: string) => {
    let p = libCache.get(url);
    if (!p) {
      p = downloadLib(url, fetchFn).then(
        (t) => {
          libs.push({ url, size: bytes(t) });
          return t;
        },
        (e) => {
          warn(`Biblioteca ${url} não foi embutida (${e instanceof Error ? e.message : e}). O jogo usa o endereço original.`);
          return null;
        },
      );
      libCache.set(url, p);
    }
    return p;
  };

  const pages = [...out.keys()].filter((p) => /\.html?$/i.test(p));
  const jsFiles = [...out.keys()].filter((p) => /\.(m?js)$/i.test(p) && !/\.min\.m?js$/i.test(p));
  const cssFiles = [...out.keys()].filter((p) => /\.css$/i.test(p) && !/\.min\.css$/i.test(p));
  total = pages.length + jsFiles.length + cssFiles.length + 1;

  const absorbed = new Set<string>();
  let bundledPages = 0;
  const finalHtml = new Map<string, string>();
  const newFiles = new Map<string, string>(); // bundles, chunks e libs

  // ── 1) páginas: módulos viram bundle; libs externas clássicas baixam; inline minifica ──
  for (const page of pages) {
    step(page);
    const html = out.get(page)!;
    const toks = tokens(html);
    let importmap: Record<string, string> = {};
    const virtual = new Map<string, string>(); // módulos inline viram arquivos virtuais
    const entries: string[] = [];
    const entryOf = new Map<Tok, string>();
    let n = 0;
    for (const t of toks) {
      if (t.kind !== "script") continue;
      const type = getAttr(t.attrs, "type");
      if (type === "importmap") {
        try {
          importmap = (JSON.parse(t.body).imports ?? {}) as Record<string, string>;
        } catch {
          warn(`${page}: importmap inválido, ignorei.`);
        }
        continue;
      }
      if (type !== "module") continue;
      const src = getAttr(t.attrs, "src");
      let path: string | null;
      if (src) {
        path = resolvePath(page, src);
        if (path === null) {
          warn(`${page}: módulo externo ${src} ficou como está.`);
          continue;
        }
        if (!out.has(path)) {
          warn(`${page}: não achei ${path} na sala.`);
          continue;
        }
      } else {
        path = `${dirOf(page)}${page.slice(dirOf(page).length).replace(/\.html?$/i, "")}.inline${++n}.js`;
        virtual.set(path, t.body);
      }
      entries.push(path);
      entryOf.set(t, path);
    }

    let built = new Map<string, string>(); // entrada → caminho de saída
    let keepImportmap = false;
    if (entries.length) {
      const read = (p: string) => virtual.get(p) ?? out.get(p);
      const resolveMap = (spec: string): string | null => {
        if (importmap[spec]) return importmap[spec];
        const k = Object.keys(importmap)
          .filter((x) => x.endsWith("/") && spec.startsWith(x))
          .sort((a, b) => b.length - a.length)[0];
        return k ? importmap[k] + spec.slice(k.length) : null;
      };
      const plugin: EB.Plugin = {
        name: "gfs",
        setup(b) {
          const toLib = async (url: string) => {
            const text = await lib(url);
            if (text === null) {
              keepImportmap = true;
              return { path: url, external: true };
            }
            return { path: url, namespace: "lib" };
          };
          b.onResolve({ filter: /.*/ }, async (a) => {
            const spec = a.path;
            if (a.kind === "entry-point") return { path: spec, namespace: "gfs" };
            if (/^https?:\/\//i.test(spec)) return toLib(spec);
            const fromLib = a.namespace === "lib";
            const relative = spec.startsWith(".") || spec.startsWith("/");
            if (fromLib && relative) return toLib(new URL(spec, a.importer).href);
            if (relative) {
              const t = resolvePath(a.importer, spec) ?? spec;
              const hit = [t, `${t}.js`, `${t}.mjs`, `${t}/index.js`].find((c) => read(c) !== undefined);
              if (!hit) return { errors: [{ text: `não achei "${spec}" (importado por ${a.importer})` }] };
              return { path: hit, namespace: "gfs" };
            }
            const mapped = resolveMap(spec);
            if (mapped) {
              if (/^https?:\/\//i.test(mapped)) return toLib(mapped);
              const t = resolvePath(page, mapped);
              if (t && read(t) !== undefined) return { path: t, namespace: "gfs" };
            }
            warn(`${page}: "${spec}" não foi resolvido; o jogo precisa do importmap original.`);
            keepImportmap = true;
            return { path: spec, external: true };
          });
          b.onLoad({ filter: /.*/, namespace: "gfs" }, (a) => ({
            contents: expandDynamicImports(read(a.path) ?? "", a.path, [...out.keys()].filter((p) => /\.(m?js|ts|json)$/i.test(p))),
            loader: /\.json$/i.test(a.path) ? "json" : /\.tsx?$/i.test(a.path) ? "ts" : "js",
          }));
          b.onLoad({ filter: /.*/, namespace: "lib" }, async (a) => ({
            contents: (await lib(a.path)) ?? "",
            loader: /\.json(\?|$)/i.test(a.path) ? "json" : "js",
          }));
        },
      };
      let r: EB.BuildResult;
      try {
        r = await esbuild.build({
          entryPoints: entries.map((e) => ({ in: e, out: e.replace(/\.[^./]+$/, "") })),
          bundle: true,
          splitting: true,
          format: "esm",
          write: false,
          minify: true,
          outdir: "/__gfs_out",
          entryNames: "[dir]/[name]-[hash]",
          chunkNames: "_chunks/[name]-[hash]",
          sourcemap: opts.sourcemap ? "external" : false,
          metafile: true,
          logLevel: "silent",
          plugins: [plugin],
        });
      } catch (e) {
        fail(`os módulos de ${page}`, e);
      }
      r = r!;
      const rel = (p: string) => p.replace(/\\/g, "/").replace(/^(?:.*\/)?__gfs_out\//, "");
      for (const o of r.outputFiles ?? []) {
        const name = rel(o.path);
        if (name.endsWith(".map")) maps.push({ name, content: o.text });
        else newFiles.set(name, /\.m?js$/.test(name) ? stripStringComments(o.text) : o.text);
      }
      for (const [file, o] of Object.entries(r.metafile!.outputs)) {
        if (o.entryPoint) built.set(o.entryPoint.replace(/^gfs:/, ""), rel(file));
      }
      for (const k of Object.keys(r.metafile!.inputs)) if (k.startsWith("gfs:") && out.has(k.slice(4))) absorbed.add(k.slice(4));
      bundledPages++;
    }

    // reescreve a página
    let res = "";
    let last = 0;
    let i = 0;
    for (const m of html.matchAll(TOKEN)) {
      const t = toks[i++];
      res += html.slice(last, m.index);
      last = m.index! + m[0].length;
      res += await rewriteToken(t);
    }
    res += html.slice(last);
    finalHtml.set(page, res);

    async function rewriteToken(t: Tok): Promise<string> {
      if (t.kind === "comment") return "";
      if (t.kind === "style") {
        if (/\btype\s*=\s*["']?(?!text\/css)/i.test(t.attrs)) return t.text;
        const css = await minCss(t.body, `${page} <style>`, true);
        return t.text.replace(t.body, () => css);
      }
      if (t.kind === "link") {
        const href = getAttr(t.attrs, "href");
        if (!href || !/stylesheet/i.test(getAttr(t.attrs, "rel") ?? "") || !/^https:\/\//i.test(href)) return t.text;
        const text = await lib(href);
        if (text === null) return t.text;
        const p = libPath(href);
        newFiles.set(p, text);
        const a = dropAttr(dropAttr(setAttr(t.attrs, "href", relFrom(page, p)), "integrity"), "crossorigin");
        return t.text.replace(t.attrs, () => a);
      }
      // script
      const type = getAttr(t.attrs, "type");
      if (type === "importmap") return built.size && !keepImportmap ? "" : t.text;
      if (!isJsType(type)) return t.text;
      const src = getAttr(t.attrs, "src");
      if (type === "module") {
        const entry = entryOf.get(t);
        const outPath = entry ? built.get(entry) : undefined;
        if (!outPath) return t.text;
        const a = dropAttr(setAttr(t.attrs, "src", relFrom(page, outPath)), "integrity");
        return `<script${a}></script>`;
      }
      if (src) {
        if (!/^https:\/\//i.test(src)) return t.text;
        const text = await lib(src);
        if (text === null) return t.text;
        const p = libPath(src);
        newFiles.set(p, text);
        return `<script${dropAttr(dropAttr(setAttr(t.attrs, "src", relFrom(page, p)), "integrity"), "crossorigin")}></script>`;
      }
      if (!t.body.trim()) return t.text;
      try {
        const m = await esbuild.transform(t.body, { minify: true, loader: "js", legalComments: "inline" });
        const code = m.code.replace(/<\/script/gi, "<\\/script");
        return t.text.replace(t.body, () => code);
      } catch (e) {
        warn(`${page}: um <script> inline não foi minificado (${(e as Error).message.split("\n")[0]}).`);
        return t.text;
      }
    }
  }

  async function minCss(code: string, what: string, soft = false) {
    try {
      return (await esbuild.transform(code, { minify: true, loader: "css", legalComments: "inline" })).code.trim();
    } catch (e) {
      if (soft) {
        warn(`${what} não foi minificado.`);
        return code;
      }
      return fail(what, e);
    }
  }

  // ── 2) arquivos soltos: .js clássico e .css ───────────────────────────────
  let minified = 0;
  // O original de um módulo absorvido sai do pacote, a não ser que outro arquivo cite o nome dele (ex.: new Worker("x.js")).
  const keptText = [...finalHtml.values(), ...[...out].filter(([p]) => !absorbed.has(p) && /\.m?js$/i.test(p)).map(([, c]) => c)].join("\n");
  const dropped = new Set([...absorbed].filter((p) => !keptText.includes(p.split("/").pop()!)));

  const result = new Map<string, string>();
  for (const [p, c] of out) {
    // TypeScript que sobrou não roda no navegador (o que era usado entrou no bundle): só levaria comentários.
    if (dropped.has(p) || /\.tsx?$/i.test(p)) continue;
    if (finalHtml.has(p)) {
      result.set(p, finalHtml.get(p)!);
      continue;
    }
    if (jsFiles.includes(p) || cssFiles.includes(p)) {
      step(p);
      try {
        if (cssFiles.includes(p)) result.set(p, await minCss(c, p));
        else {
          const m = await esbuild.transform(c, { minify: true, loader: "js", legalComments: "inline", sourcefile: p, sourcemap: opts.sourcemap ? "external" : false });
          result.set(p, stripStringComments(m.code));
          if (opts.sourcemap && m.map) maps.push({ name: `${p}.map`, content: m.map });
        }
        minified++;
      } catch (e) {
        fail(p, e);
      }
    } else result.set(p, c);
  }
  for (const [p, c] of newFiles) result.set(p, c);
  deps.progress?.(total, total, "pronto");

  const files = [...result].map(([path, content]) => ({ path, content }));
  return { files, maps, warnings, before, after: files.reduce((n, f) => n + bytes(f.content), 0), ms: Date.now() - t0, libs, bundledPages, minified };
}
