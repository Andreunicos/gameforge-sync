// Ajudantes de disco da pasta do Claude e do espelho de sons/imagens (sem Tauri: testáveis no Node).

/** Junta caminho sem ir ao Rust: o join de @tauri-apps/api/path é uma chamada IPC, e aqui roda centenas de vezes ao ligar. */
export function pjoin(dir: string, ...parts: string[]) {
  return [dir.replace(/[\\/]+$/, ""), ...parts].join(dir.includes("\\") ? "\\" : "/");
}

/** `fn` em cada item, no máximo `n` ao mesmo tempo (ler/gravar centenas de arquivos um por um deixava "Ligar Claude" lento). */
export async function eachLimit<T>(items: T[], n: number, fn: (x: T) => Promise<unknown>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

export const DISK_PARALLEL = 8;
