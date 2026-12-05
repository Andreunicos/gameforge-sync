// Build do Windows no próprio PC: o que gravar ao lado da casca pronta (release shell-windows da fábrica).
// A casca lê o game.json e a pasta game/ ao abrir; nada é compilado aqui.

export interface PcMeta {
  name: string;
  slug: string;
  appId: string;
  version: string;
  entry: string;
}

export function pcPlan(files: { path: string; content: string }[], meta: PcMeta) {
  let steam: { appId: number; overlay?: boolean } | null = null;
  const steamJson = files.find((f) => f.path === "steam.json");
  if (steamJson) {
    steam = JSON.parse(steamJson.content) as { appId: number; overlay?: boolean };
    if (!Number.isInteger(steam.appId) || steam.appId <= 0) throw new Error('steam.json precisa de {"appId": número}');
  }
  const writes = files.map((f) => ({ name: `game/${f.path}`, content: f.content }));
  // A casca sempre abre index.html (mesmo atalho do scripts/prepare.mjs da fábrica).
  const has = (p: string) => files.some((f) => f.path === p);
  if (meta.entry !== "index.html" && !has("index.html") && has(meta.entry)) {
    writes.push({ name: "game/index.html", content: `<!doctype html><meta charset="utf-8"><script>location.replace(${JSON.stringify(meta.entry)})</script>` });
  } else if (!has("index.html")) {
    throw new Error("O jogo precisa de um index.html (ou da página inicial escolhida no preview).");
  }
  const game = { name: meta.name, version: meta.version, appId: meta.appId, steamAppId: steam?.appId, overlay: steam?.overlay === true };
  writes.push({ name: "game.json", content: JSON.stringify(game, null, 2) });
  const exe = `${meta.name.replace(/[<>:"/\\|?*]/g, "").replace(/[. ]+$/, "").trim() || meta.slug}.exe`;
  /** [nome do arquivo na release, nome ao gravar] */
  const downloads: [string, string][] = steam
    ? [["shell-steam.exe", exe], ["steam_api64.dll", "steam_api64.dll"]]
    : [["shell.exe", exe]];
  return { writes, downloads, exe };
}
