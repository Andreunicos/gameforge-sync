import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { packExe, pcPlan } from "../src/pcbuild";

const meta = { name: 'Meu Jogo: "X"', slug: "meu-jogo-x", appId: "com.bringmestudio.meujogox", version: "1.0.2", entry: "index.html" };
const index = { path: "index.html", content: "<p>" };

describe("build do Windows no PC", () => {
  it("sem Steam: casca simples e nome de arquivo limpo", () => {
    const p = pcPlan([index, { path: "js/a.js", content: "1" }], meta);
    expect(p).toMatchObject({ shell: "shell.exe", exe: "Meu Jogo X.exe" });
    expect(p.game).toMatchObject({ appId: meta.appId, version: "1.0.2", overlay: false, files: { "js/a.js": "1" } });
  });
  it("com steam.json: casca da Steam e App ID", () => {
    const p = pcPlan([index, { path: "steam.json", content: '{"appId":480}' }], meta);
    expect(p.shell).toBe("shell-steam.exe");
    expect(p.game.steamAppId).toBe(480);
    expect(() => pcPlan([index, { path: "steam.json", content: "{}" }], meta)).toThrow("appId");
  });
  it("página inicial diferente vira atalho; sem página nenhuma é erro", () => {
    const p = pcPlan([{ path: "jogo.html", content: "x" }], { ...meta, entry: "jogo.html" });
    expect(p.game.files["index.html"]).toContain('"jogo.html"');
    expect(() => pcPlan([{ path: "a.js", content: "" }], meta)).toThrow("index.html");
  });
  it("anexa o jogo no fim da casca", async () => {
    const shell = new TextEncoder().encode("MZ casca");
    const game = { files: { "index.html": "olá ".repeat(100) } };
    const out = await packExe(shell, game);
    expect(out.slice(0, shell.length)).toEqual(shell);
    expect(new TextDecoder().decode(out.slice(-8))).toBe("GFSGAME1");
    const len = Number(new DataView(out.buffer).getBigUint64(out.length - 16, true));
    expect(len).toBe(out.length - shell.length - 16);
    expect(JSON.parse(gunzipSync(out.slice(shell.length, shell.length + len)).toString())).toEqual(game);
  });
});
