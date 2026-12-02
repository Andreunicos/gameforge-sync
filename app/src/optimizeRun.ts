// Chama a etapa Otimizar no Worker (só cria o Worker, e só então carrega o esbuild-wasm, quando a opção está ligada).
import type { OptFile, OptOptions, OptResult } from "./optimize";

export interface OptRun {
  promise: Promise<OptResult>;
  cancel(): void;
}

export function optimizeInWorker(files: OptFile[], opts: OptOptions, onProgress: (done: number, total: number, label: string) => void): OptRun {
  const w = new Worker(new URL("./optimizeWorker.ts", import.meta.url), { type: "module" });
  let fail: (e: Error) => void = () => {};
  const promise = new Promise<OptResult>((resolve, reject) => {
    fail = reject;
    w.onmessage = (e: MessageEvent) => {
      const m = e.data as { type: string; done: number; total: number; label: string; result: OptResult; message: string };
      if (m.type === "progress") onProgress(m.done, m.total, m.label);
      else {
        w.terminate();
        if (m.type === "done") resolve(m.result);
        else reject(new Error(m.message));
      }
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(`O otimizador não carregou (${e.message || "erro no Worker"}).`));
    };
    w.postMessage({ files, opts });
  });
  return {
    promise,
    cancel: () => {
      w.terminate();
      fail(new Error("Otimização cancelada."));
    },
  };
}
