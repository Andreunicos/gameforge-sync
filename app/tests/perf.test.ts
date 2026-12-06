// Correções de desempenho: limite de mensagens do console no preview e leitura/gravação em paralelo da pasta do Claude.
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { CONSOLE_PER_SEC, shim } from "../src/preview";
import { eachLimit, pjoin } from "../src/sync/fsUtil";

function runShim() {
  const posts: { level?: string; text?: string }[] = [];
  const timers: (() => void)[] = [];
  const fakeConsole = { log() {}, info() {}, warn() {}, error() {} };
  const win: Record<string, unknown> = {
    console: fakeConsole,
    parent: { postMessage: (m: { level?: string; text?: string }) => posts.push(m) },
    addEventListener() {},
    setTimeout: (f: () => void) => timers.push(f),
    document: { baseURI: "https://x.invalid/", addEventListener() {}, querySelectorAll: () => [] },
    HTMLMediaElement: function () {},
    location: {},
  };
  (win.HTMLMediaElement as { prototype: object }).prototype = { play() {} };
  win.window = win;
  const ctx = vm.createContext({ ...win, URL, WeakMap, Object, Array, JSON, String, Error, Date, decodeURIComponent });
  vm.runInContext(shim({}, "https://x.invalid/", false), ctx);
  return { console: fakeConsole, posts, timers };
}

describe("console do preview", () => {
  it(`manda no máximo ${CONSOLE_PER_SEC} console.log por segundo, avisa quantos ficaram de fora e erros sempre passam`, () => {
    const { console: c, posts, timers } = runShim();
    for (let i = 0; i < 500; i++) c.log("quadro", i);
    c.error("deu ruim");
    expect(posts.filter((p) => p.level === "log")).toHaveLength(CONSOLE_PER_SEC);
    expect(posts.some((p) => p.level === "error" && p.text === "deu ruim")).toBe(true);
    expect(timers).toHaveLength(1);
    timers[0]();
    expect(posts.at(-1)).toMatchObject({ level: "warn" });
    expect(posts.at(-1)!.text).toContain(String(500 - CONSOLE_PER_SEC));
  });
});

describe("pasta do Claude", () => {
  it("eachLimit roda todos, nunca mais que n ao mesmo tempo", async () => {
    let now = 0;
    let max = 0;
    const done: number[] = [];
    await eachLimit([...Array(30).keys()], 4, async (i) => {
      max = Math.max(max, ++now);
      await new Promise((r) => setTimeout(r, i % 3));
      now--;
      done.push(i);
    });
    expect(max).toBe(4);
    expect(done.sort((a, b) => a - b)).toEqual([...Array(30).keys()]);
    await eachLimit([], 4, async () => {
      throw new Error("não roda");
    });
  });

  it("pjoin usa a barra da pasta", () => {
    expect(pjoin("C:\\Users\\a\\sala", ".gfs", "base", "js", "a.js")).toBe("C:\\Users\\a\\sala\\.gfs\\base\\js\\a.js");
    expect(pjoin("/home/a/sala/", "js", "a.js")).toBe("/home/a/sala/js/a.js");
  });
});
