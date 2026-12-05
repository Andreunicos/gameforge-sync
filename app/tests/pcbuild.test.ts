import { describe, expect, it } from "vitest";
import { pcPlan } from "../src/pcbuild";

const meta = { name: 'Meu Jogo: "X"', slug: "meu-jogo-x", appId: "com.bringmestudio.meujogox", version: "1.0.2", entry: "index.html" };
const index = { path: "index.html", content: "<p>" };

describe("build do Windows no PC", () => {
  it("sem Steam: casca simples, jogo em game/ e nome de arquivo limpo", () => {
    const p = pcPlan([index, { path: "js/a.js", content: "1" }], meta);
    expect(p.downloads).toEqual([["shell.exe", "Meu Jogo X.exe"]]);
    expect(p.writes.map((w) => w.name)).toEqual(["game/index.html", "game/js/a.js", "game.json"]);
    expect(JSON.parse(p.writes[2].content)).toMatchObject({ appId: meta.appId, version: "1.0.2", overlay: false });
  });
  it("com steam.json: casca da Steam + DLL, App ID no game.json", () => {
    const p = pcPlan([index, { path: "steam.json", content: '{"appId":480}' }], meta);
    expect(p.downloads.map((d) => d[0])).toEqual(["shell-steam.exe", "steam_api64.dll"]);
    expect(JSON.parse(p.writes.at(-1)!.content).steamAppId).toBe(480);
    expect(() => pcPlan([index, { path: "steam.json", content: "{}" }], meta)).toThrow("appId");
  });
  it("página inicial diferente vira atalho; sem página nenhuma é erro", () => {
    const p = pcPlan([{ path: "jogo.html", content: "x" }], { ...meta, entry: "jogo.html" });
    expect(p.writes.find((w) => w.name === "game/index.html")!.content).toContain('"jogo.html"');
    expect(() => pcPlan([{ path: "a.js", content: "" }], meta)).toThrow("index.html");
  });
});
