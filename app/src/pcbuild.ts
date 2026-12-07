// Build do Windows no próprio PC: o jogo é gravado no FIM da casca pronta (release shell-windows-2 da fábrica),
// que o lê ao abrir. Nada é compilado aqui e sai um .exe só. Formato (o mesmo do shell.rs da fábrica):
//   [casca][gzip do JSON {name, version, appId, steamAppId?, overlay?, files}][tamanho u64 LE]["GFSGAME1"]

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
  const map = Object.fromEntries(files.map((f) => [f.path, f.content]));
  // A casca sempre abre index.html (mesmo atalho do scripts/prepare.mjs da fábrica).
  if (!("index.html" in map)) {
    if (!(meta.entry in map)) throw new Error("O jogo precisa de um index.html (ou da página inicial escolhida no preview).");
    map["index.html"] = `<!doctype html><meta charset="utf-8"><script>location.replace(${JSON.stringify(meta.entry)})</script>`;
  }
  const game = { name: meta.name, version: meta.version, appId: meta.appId, steamAppId: steam?.appId, overlay: steam?.overlay === true, files: map };
  const exe = `${meta.name.replace(/[<>:"/\|?*]/g, "").replace(/[. ]+$/, "").trim() || meta.slug}.exe`;
  return { game, exe, shell: steam ? "shell-steam.exe" : "shell.exe" };
}

export async function packExe(shell: Uint8Array, game: object): Promise<Uint8Array> {
  const zipped = new Blob([JSON.stringify(game)]).stream().pipeThrough(new CompressionStream("gzip"));
  const gz = new Uint8Array(await new Response(zipped).arrayBuffer());
  const out = new Uint8Array(shell.length + gz.length + 16);
  out.set(shell, 0);
  out.set(gz, shell.length);
  new DataView(out.buffer).setBigUint64(shell.length + gz.length, BigInt(gz.length), true);
  out.set(new TextEncoder().encode("GFSGAME1"), out.length - 8);
  return out;
}
