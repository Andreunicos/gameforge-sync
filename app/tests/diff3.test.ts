import { describe, expect, it } from "vitest";
import * as orig from "node-diff3";
import { diff3Merge, diffComm } from "../src/diff3";
import { diffStats } from "../src/diff";

// Gerador determinístico com muita linha repetida (o caso que deixava o LCS original cúbico).
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}
const POOL = ["}", "", "  }", "return x;", "a", "b", "c", "d", "e", "f", "g"];
function lines(r: () => number, n: number) {
  return Array.from({ length: n }, () => POOL[Math.floor(r() * POOL.length)]);
}
function mutate(r: () => number, src: string[]) {
  const out = src.slice();
  for (let k = Math.floor(r() * 4); k >= 0; k--) {
    const i = Math.floor(r() * (out.length + 1));
    const op = r();
    if (op < 0.33) out.splice(i, 1);
    else if (op < 0.66) out.splice(i, 0, POOL[Math.floor(r() * POOL.length)]);
    else out[i] = "novo" + Math.floor(r() * 3);
  }
  return out;
}

describe("diff3 rápido = node-diff3", () => {
  it("diffComm e diff3Merge dão o mesmo resultado em 3.000 casos aleatórios", () => {
    const r = rng(42);
    for (let t = 0; t < 3000; t++) {
      const o = lines(r, Math.floor(r() * 40));
      const a = mutate(r, o);
      const b = mutate(r, o);
      expect(diffComm(o, a)).toEqual(orig.diffComm(o, a));
      expect(diff3Merge(a, o, b)).toEqual(orig.diff3Merge(a, o, b));
    }
  });

  it("diffStats (sem o início/fim iguais) conta as mesmas linhas +/− que o diff inteiro", () => {
    const r = rng(7);
    for (let t = 0; t < 2000; t++) {
      const o = lines(r, Math.floor(r() * 40));
      const a = mutate(r, o);
      let added = 0;
      let removed = 0;
      for (const p of orig.diffComm(o.join("\n").split("\n"), a.join("\n").split("\n"))) if (!p.common) (added += p.buffer2.length), (removed += p.buffer1.length);
      const s = diffStats(o.join("\n"), a.join("\n"));
      expect([s.added, s.removed]).toEqual([added, removed]);
    }
  });

  it("arquivo de 6.000 linhas com linhas repetidas: diff e merge em menos de 200 ms (o original levava ~3 s)", () => {
    const src = Array.from({ length: 6000 }, (_, i) => (i % 12 === 0 ? `function f${i}() {` : i % 12 === 11 ? "}" : i % 12 === 5 ? "" : `  const v${i} = ${i};`));
    const a = src.slice();
    a[3000] += " x";
    const b = src.slice();
    b[10] = "mudou";
    const t = performance.now();
    diffStats(src.join("\n"), a.join("\n"));
    const m = diff3Merge(a, src, b);
    expect(performance.now() - t).toBeLessThan(200);
    expect(m.every((x) => x.ok)).toBe(true);
  });
});
