// Web Worker da etapa Otimizar: o esbuild-wasm roda aqui, longe da thread da tela.
// O .wasm sai do próprio bundle do app (Vite ?url): nada de CDN de terceiros.
import * as esbuild from "esbuild-wasm/esm/browser";
import wasmURL from "esbuild-wasm/esbuild.wasm?url";
import { optimizeFiles, type OptFile, type OptOptions } from "./optimize";

let ready: Promise<void> | undefined;

self.onmessage = async (e: MessageEvent<{ files: OptFile[]; opts: OptOptions }>) => {
  try {
    ready ??= esbuild.initialize({ wasmURL, worker: false });
    await ready;
    const result = await optimizeFiles(e.data.files, e.data.opts, {
      esbuild,
      progress: (done, total, label) => self.postMessage({ type: "progress", done, total, label }),
    });
    self.postMessage({ type: "done", result });
  } catch (err) {
    self.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
