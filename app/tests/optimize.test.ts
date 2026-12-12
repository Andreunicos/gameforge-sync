// Etapa "Otimizar o build": minificar/juntar sem mudar o comportamento. esbuild-wasm roda em Node nos testes.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import vm from "node:vm";
import * as esbuild from "esbuild-wasm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { isDevFile, stripStringComments, LIB_HOSTS, OptError, downloadLib, libPath, optimizeFiles, type OptFile, type OptResult } from "../src/optimize";

beforeAll(async () => {
  await esbuild.initialize({});
});

const run = (files: OptFile[], fetchFn?: typeof fetch, sourcemap = false) => optimizeFiles(files, { sourcemap }, { esbuild, fetchFn });
const get = (r: OptResult, p: string) => r.files.find((f) => f.path === p)?.content ?? "";
const fakeFetch = (table: Record<string, string | number>): typeof fetch =>
  (async (url: string) => {
    const v = table[String(url)];
    if (v === undefined) return new Response("nope", { status: 404 });
    if (typeof v === "number") return new Response("x", { status: 200, headers: { "content-length": String(v) } });
    return new Response(v, { status: 200 });
  }) as unknown as typeof fetch;

/** Roda os <script> clássicos da página, em ordem, num mesmo contexto (como o navegador). */
function runClassic(r: OptResult, page: string) {
  const ctx = vm.createContext({ out: [] as unknown[] });
  const html = get(r, page);
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    const src = /src="([^"]+)"/.exec(m[1])?.[1];
    vm.runInContext(src ? get(r, src.split("?")[0]) : m[2], ctx);
  }
  return ctx.out as unknown[];
}

const classicSite: OptFile[] = [
  { path: "index.html", content: `<!doctype html><html><head><style>\n  body {  margin: 0;  color: #ff0000; }\n</style></head><body>\n<script src="js/a.js?v=1"></script>\n<script src="js/b.js"></script>\n<script>out.push(total + helper(2)); // inline\n</script></body></html>` },
  { path: "js/a.js", content: `// biblioteca global\nvar total = 10;\nfunction helper(n) {\n  const veryLongLocalName = n * 2;\n  return veryLongLocalName;\n}\nlet counter = 5;\nclass Thing { get v() { return counter; } }\n` },
  { path: "js/b.js", content: `out.push(helper(total) + new Thing().v);\ncounter = 7;\nout.push(new Thing().v);\n` },
  { path: "data.json", content: `{ "a": 1 }` },
];

describe("scripts clássicos (globais compartilhados)", () => {
  it("só minifica: mesmos arquivos, globais de nível superior intactos, mesmo resultado", async () => {
    const r = await run(classicSite);
    expect(r.bundledPages).toBe(0);
    expect(r.files.map((f) => f.path).sort()).toEqual(classicSite.map((f) => f.path).sort());
    expect(get(r, "js/a.js")).toContain("function helper");
    expect(get(r, "js/a.js")).toContain("total");
    expect(get(r, "js/a.js")).not.toContain("veryLongLocalName");
    expect(get(r, "data.json")).toBe(`{ "a": 1 }`);
    expect(runClassic(r, "index.html")).toEqual(runClassic({ files: classicSite } as OptResult, "index.html"));
    expect(runClassic(r, "index.html")).toEqual([25, 7, 14]);
    expect(r.after).toBeLessThan(r.before);
  });
  it("minifica o CSS inline e o script inline sem apagar nada do jogo", async () => {
    const html = get(await run(classicSite), "index.html");
    expect(html).toContain("margin:0");
    expect(html).not.toContain("  body {");
    expect(html).toContain(`<script src="js/a.js?v=1"></script>`);
  });
  it("$& no código minificado não vira texto do replace", async () => {
    const r = await run([{ path: "index.html", content: `<script>var s = "a$&b"; out.push(s);</script>` }]);
    expect(runClassic(r, "index.html")).toEqual(["a$&b"]);
  });
});

describe("módulos ES", () => {
  const site: OptFile[] = [
    { path: "index.html", content: `<!doctype html><body><script type="module" src="src/main.js"></script></body>` },
    { path: "src/main.js", content: `import { double } from "./util.js";\nimport cfg from "./cfg.json";\nglobalThis.__r = double(cfg.n);\n` },
    { path: "src/util.js", content: `export function double(value) { return value * 2; }\n` },
    { path: "src/cfg.json", content: `{"n": 21}` },
  ];
  it("2 arquivos viram 1 bundle que executa; index reescrito; originais saem", async () => {
    const r = await run(site);
    expect(r.bundledPages).toBe(1);
    const html = get(r, "index.html");
    const src = /src="([^"]+)"/.exec(html)![1];
    expect(src).toMatch(/^src\/main-.*\.js$/);
    expect(r.files.some((f) => f.path === "src/util.js")).toBe(false);
    const code = get(r, src);
    expect(code).not.toContain("import ");
    await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
    expect((globalThis as { __r?: number }).__r).toBe(42);
  });
  it("mantém o original se outro arquivo cita o nome (ex.: Worker)", async () => {
    const r = await run([...site, { path: "w.js", content: `new Worker("src/util.js")` }]);
    expect(r.files.some((f) => f.path === "src/util.js")).toBe(true);
  });
  it("sourcemap só sai em maps (nunca nos arquivos do jogo)", async () => {
    const r = await run(site, undefined, true);
    expect(r.maps.length).toBeGreaterThan(0);
    expect(r.files.every((f) => !f.path.endsWith(".map") && !f.content.includes("sourceMappingURL"))).toBe(true);
    expect((await run(site)).maps).toEqual([]);
  });
  it("módulo inline também entra no bundle", async () => {
    const r = await run([
      { path: "index.html", content: `<script type="module">import {a} from "./a.js"; globalThis.__i = a;</script>` },
      { path: "a.js", content: `export const a = 5;` },
    ]);
    expect(get(r, "index.html")).toMatch(/<script type="module" src="index\.inline1-.*\.js"><\/script>/);
  });
});

describe("import() com caminho montado", () => {
  it("import(`./lang/${x}.js`) entra no bundle sem listar pasta", async () => {
    const r = await run([
      { path: "index.html", content: '<script type="module" src="src/i18n.js"></script>' },
      { path: "src/i18n.js", content: "export const load = async (l) => (await import(`./lang/${l}.js`)).default; globalThis.load = load;" },
      { path: "src/lang/pt.js", content: 'export default "ola-pt";' },
      { path: "src/lang/en.js", content: 'export default "hello-en";' },
    ]);
    const all = r.files.map((f) => f.content).join("\n");
    expect(all).toContain("ola-pt");
    expect(all).toContain("hello-en");
    expect(r.warnings).toEqual([]);
  });
});

describe("o que não vai no jogo", () => {
  it("anotações e ferramentas ficam de fora", () => {
    expect(["GDD.md", "CLAUDE.md", "docs/a.png", "tools/x.mjs", "a/b.py"].filter((p) => !isDevFile(p))).toEqual([]);
    expect(["index.html", "steam.json", "src/tools/a.js", "src/docs.js", "lang/pt.txt"].filter(isDevFile)).toEqual([]);
  });
  it("tira comentários dentro de textos de shader e CSS, sem tocar em endereço nem em ${}", () => {
    const shader = "const s=`\nuniform float t; // tempo\n// linha inteira\nvec3 p = v; /* bloco */\nfloat n = ${N}.0; // usa ${N}\n`;";
    expect(stripStringComments(shader)).toBe("const s=`\nuniform float t; \n\nvec3 p = v;  \nfloat n = ${N}.0; // usa ${N}\n`;");
    const css = "el.innerHTML=`<style>\n/* nota */\na{background:url(//cdn/x.png)}\n</style>`;";
    expect(stripStringComments(css)).toBe("el.innerHTML=`<style>\n \na{background:url(//cdn/x.png)}\n</style>`;");
    const text = 'const u="http://x.com/a; // nao";const m=`fala: // isto\ne /* isto */ fica`;';
    expect(stripStringComments(text)).toBe(text);
  });
  it("TypeScript que sobrou não vai para o jogo", async () => {
    const r = await run([{ path: "index.html", content: "<p>" }, { path: "src/types.ts", content: "/** nota */ export interface A {}" }]);
    expect(r.files.map((f) => f.path)).toEqual(["index.html"]);
  });
  it("comentário de HTML e de código somem no build", async () => {
    const r = await run([{ path: "index.html", content: "<!-- segredo --><script>/* nota */ var x = 1; // outra\n</script>" }]);
    expect(r.files[0].content).not.toMatch(/segredo|nota|outra/);
  });
});

describe("falhas", () => {
  it("erro de sintaxe vira OptError claro com o arquivo", async () => {
    const bad = [{ path: "index.html", content: `<script src="a.js"></script>` }, { path: "a.js", content: `function (` }];
    await expect(run(bad)).rejects.toBeInstanceOf(OptError);
    await expect(run(bad)).rejects.toThrow(/a\.js/);
  });
  it("módulo que importa arquivo que não existe falha com o nome", async () => {
    const bad = [
      { path: "index.html", content: `<script type="module" src="m.js"></script>` },
      { path: "m.js", content: `import "./sumiu.js";` },
    ];
    await expect(run(bad)).rejects.toThrow(/sumiu\.js/);
  });
  it("cancelar interrompe", async () => {
    await expect(optimizeFiles(classicSite, { sourcemap: false }, { esbuild, cancelled: () => true })).rejects.toThrow(/Cancelado/);
  });
});

describe("bibliotecas externas", () => {
  afterEach(() => vi.useRealTimers());
  it("downloadLib: sucesso, 404, tamanho, host e protocolo", async () => {
    const f = fakeFetch({
      "https://cdn.jsdelivr.net/a.js": "ok()",
      "https://cdn.jsdelivr.net/big.js": 6_000_000,
      "https://unpkg.com/x.js": "x",
    });
    expect(await downloadLib("https://cdn.jsdelivr.net/a.js", f)).toBe("ok()");
    await expect(downloadLib("https://cdn.jsdelivr.net/zz.js", f)).rejects.toThrow(/404/);
    await expect(downloadLib("https://cdn.jsdelivr.net/big.js", f)).rejects.toThrow(/5 MB/);
    await expect(downloadLib("https://evil.example.com/a.js", f)).rejects.toThrow(/host não permitido/);
    await expect(downloadLib("http://unpkg.com/x.js", f)).rejects.toThrow(/https/);
    expect(LIB_HOSTS).toEqual(["cdn.jsdelivr.net", "unpkg.com", "cdnjs.cloudflare.com"]);
  });
  it("downloadLib: tempo esgotado", async () => {
    vi.useFakeTimers();
    const hang = ((_u: string, init: RequestInit) =>
      new Promise((_r, rej) => init.signal!.addEventListener("abort", () => rej(new Error("abort"))))) as unknown as typeof fetch;
    const p = downloadLib("https://unpkg.com/x.js", hang);
    const check = expect(p).rejects.toThrow(/tempo esgotado/);
    await vi.advanceTimersByTimeAsync(20_001);
    await check;
  });
  it("<script src=cdn> é baixado para _libs e a referência reescrita; falha só avisa", async () => {
    const files = [
      { path: "index.html", content: `<script src="https://cdn.jsdelivr.net/npm/peerjs@1/dist/peerjs.min.js" integrity="sha384-x" crossorigin="anonymous"></script><script src="https://unpkg.com/falha.js"></script><script src="https://evil.example.com/a.js"></script>` },
    ];
    const r = await run(files, fakeFetch({ "https://cdn.jsdelivr.net/npm/peerjs@1/dist/peerjs.min.js": "var Peer=1;" }));
    const html = get(r, "index.html");
    expect(html).toContain(`src="_libs/cdn.jsdelivr.net/npm/peerjs@1/dist/peerjs.min.js"`);
    expect(html).not.toContain("integrity");
    expect(get(r, "_libs/cdn.jsdelivr.net/npm/peerjs@1/dist/peerjs.min.js")).toBe("var Peer=1;");
    expect(html).toContain("https://unpkg.com/falha.js");
    expect(html).toContain("https://evil.example.com/a.js");
    expect(r.warnings.join("\n")).toMatch(/falha\.js.*404/);
    expect(r.warnings.join("\n")).toMatch(/host não permitido/);
    expect(r.libs).toHaveLength(1);
    expect(libPath("https://unpkg.com/a@1/b.js")).toBe("_libs/unpkg.com/a@1/b.js");
  });
  it("importmap + import bare: a lib entra DENTRO do bundle (offline) e o importmap some", async () => {
    const files = [
      { path: "index.html", content: `<script type="importmap">{"imports":{"tiny":"https://cdn.jsdelivr.net/npm/tiny@1/index.js"}}</script><script type="module" src="main.js"></script>` },
      { path: "main.js", content: `import { v } from "tiny"; globalThis.__t = v + 1;` },
    ];
    const f = fakeFetch({
      "https://cdn.jsdelivr.net/npm/tiny@1/index.js": `export { v } from "./inner.js";`,
      "https://cdn.jsdelivr.net/npm/tiny@1/inner.js": `export const v = 41;`,
    });
    const r = await run(files, f);
    const html = get(r, "index.html");
    expect(html).not.toContain("importmap");
    const code = get(r, /src="([^"]+)"/.exec(html)![1]);
    expect(code).not.toContain("jsdelivr");
    await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
    expect((globalThis as { __t?: number }).__t).toBe(42);
  });
  it("lib que falha: avisa, não quebra e mantém o importmap", async () => {
    const files = [
      { path: "index.html", content: `<script type="importmap">{"imports":{"tiny":"https://cdn.jsdelivr.net/npm/tiny@1/index.js"}}</script><script type="module" src="main.js"></script>` },
      { path: "main.js", content: `import { v } from "tiny"; globalThis.__t = v;` },
    ];
    const r = await run(files, fakeFetch({}));
    expect(r.warnings.join("\n")).toContain("não foi embutida");
    expect(get(r, "index.html")).toContain("importmap");
  });
});

// Jogo real (somente leitura): GFS_REAL_GAME=<pasta copiada>. Também grava a saída em GFS_REAL_OUT para o teste no navegador.
const REAL = process.env.GFS_REAL_GAME;
describe.skipIf(!REAL || !existsSync(REAL))("jogo real", () => {
  it("minifica o jogo inteiro e o comportamento fica (relatório de tamanhos)", async () => {
    const files: OptFile[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        if (n.startsWith(".")) continue;
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(html|js|css|json|svg|md)$/i.test(n) && !/\.md$/.test(n)) files.push({ path: relative(REAL!, p).replace(/\\/g, "/"), content: readFileSync(p, "utf8") });
      }
    };
    walk(REAL!);
    const r = await run(files);
    console.log(
      `REAL: ${files.length} arquivos, ${(r.before / 1e6).toFixed(2)} MB -> ${(r.after / 1e6).toFixed(2)} MB (${Math.round((1 - r.after / r.before) * 100)}% menor), ${r.ms} ms, minificados ${r.minified}, páginas com módulos ${r.bundledPages}, avisos ${r.warnings.length}`,
    );
    expect(r.after).toBeLessThan(r.before);
    expect(r.files.length).toBe(files.length);
    if (process.env.GFS_REAL_OUT) {
      const { mkdirSync, writeFileSync } = await import("node:fs");
      for (const f of r.files) {
        const p = join(process.env.GFS_REAL_OUT, f.path);
        mkdirSync(join(p, ".."), { recursive: true });
        writeFileSync(p, f.content);
      }
    }
  }, 600_000);
});
