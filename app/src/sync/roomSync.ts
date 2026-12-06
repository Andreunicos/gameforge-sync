import { collection, deleteDoc, doc, onSnapshot, runTransaction, writeBatch } from "firebase/firestore";
import { db } from "../firebase";
import { addDeleteHistory } from "../history";
import { logActivity } from "../rooms";
import { countWrite } from "../usage";
import { MAX_BIG_BYTES, blobDocId, utf8Bytes } from "../bigfile";
import { putFile, readBig } from "./fileStore";
import type { Author, Presence, RemoteFile } from "../types";
import { FileSession, fileDocId, type SaveStatus } from "./session";
import { PresenceChannel } from "./presence";

const EDIT_ACTIVITY_EVERY_MS = 3 * 60_000;

export interface RoomSyncState {
  files: RemoteFile[];
  loaded: boolean;
  active: string | null;
  statuses: Record<string, SaveStatus>;
  people: Presence[];
  error: string | null;
}

export interface Toast {
  kind: "info" | "warn" | "error";
  text: string;
}

/**
 * Tudo que acontece dentro de uma sala: escuta os arquivos no Firestore,
 * mantém um editor por arquivo aberto, presença/cursores e o feed de atividade.
 */
export class RoomSync {
  private remote = new Map<string, RemoteFile>();
  /** Versão de cada arquivo grande que está sendo montada agora. */
  private bigWanted = new Map<string, number>();
  /** Arquivos grandes sendo montados antes da sala ficar pronta. */
  private firstBig: Promise<void>[] = [];
  private sessions = new Map<string, FileSession>();
  private lastEditActivity = new Map<string, number>();
  private unsubFiles: () => void;
  private presence: PresenceChannel;
  private listeners = new Set<() => void>();
  private changeListeners = new Set<(path: string) => void>();
  private remoteListeners = new Set<(path: string, file: RemoteFile | null) => void>();
  private loadedWaiters: (() => void)[] = [];
  state: RoomSyncState = { files: [], loaded: false, active: null, statuses: {}, people: [], error: null };
  onToast: (t: Toast) => void = () => {};

  constructor(
    readonly roomId: string,
    readonly author: Author,
    color: string,
    private readOnly: boolean,
  ) {
    this.unsubFiles = onSnapshot(
      collection(db, "rooms", roomId, "files"),
      { includeMetadataChanges: true }, // para saber quando o retrato do cache foi confirmado pelo servidor
      (snap) => {
        const changes = snap.docChanges();
        for (const ch of changes) {
          const f = { id: ch.doc.id, ...ch.doc.data() } as RemoteFile;
          if (ch.type === "removed") {
            this.bigWanted.delete(f.path);
            this.apply(f.path, null);
          } else if (f.parts) {
            const p = this.loadBig(f);
            if (!this.state.loaded) this.firstBig.push(p);
          } else {
            this.bigWanted.delete(f.path);
            this.apply(f.path, f);
          }
        }
        if (this.state.loaded) {
          if (changes.length) this.publish();
          return;
        }
        // O primeiro retrato pode vir do cache em disco (velho): a sala só fica "pronta" (pasta do Claude, backups)
        // com o do servidor, e com os arquivos grandes montados.
        if (snap.metadata.fromCache) return;
        const big = this.firstBig.splice(0);
        if (big.length) void Promise.all(big).then(() => this.publish());
        else this.publish();
      },
      (e) => this.set({ error: e.message }),
    );

    this.presence = new PresenceChannel(
      roomId,
      { uid: author.uid, name: author.name, color },
      (people) => {
        this.set({ people });
        this.refreshCursors();
      },
    );
  }

  private apply(path: string, f: RemoteFile | null) {
    if (f) this.remote.set(path, f);
    else this.remote.delete(path);
    this.sessions.get(path)?.onRemote(f);
    this.remoteListeners.forEach((l) => l(path, f));
    this.changeListeners.forEach((l) => l(path));
  }

  /** Arquivo grande: busca os pedaços e só então entrega (se ninguém gravou outra versão nesse meio-tempo). */
  private async loadBig(f: RemoteFile) {
    this.bigWanted.set(f.path, f.version);
    try {
      const content = await readBig(this.roomId, f);
      if (content === null || this.bigWanted.get(f.path) !== f.version) return;
      this.apply(f.path, { ...f, content });
      if (this.state.loaded) this.publish();
    } catch (e) {
      this.onToast({ kind: "error", text: `Não deu para baixar ${f.path}: ${e instanceof Error ? e.message : e}` });
    }
  }

  private publish() {
    const files = [...this.remote.values()].sort((a, b) => a.path.localeCompare(b.path));
    let active = this.state.active;
    if (!this.state.loaded && !active) {
      active = files.find((f) => f.path === "index.html")?.path ?? files[0]?.path ?? null;
    }
    this.set({ files, loaded: true, active });
    this.loadedWaiters.splice(0).forEach((w) => w());
  }

  // ── assinatura para o React ─────────────────────────────────────────────

  subscribe(l: () => void) {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  }

  /** Avisa quando o conteúdo de qualquer arquivo muda (local ou remoto) — usado pelo preview. */
  onContentChange(l: (path: string) => void) {
    this.changeListeners.add(l);
    return () => {
      this.changeListeners.delete(l);
    };
  }

  /** Cada versão nova de arquivo que chega do Firebase (null = apagado) — usado pela pasta do Claude. */
  onRemoteFile(l: (path: string, file: RemoteFile | null) => void) {
    this.remoteListeners.add(l);
    return () => {
      this.remoteListeners.delete(l);
    };
  }

  /** Resolve quando a primeira lista de arquivos da sala chegou. */
  whenLoaded(): Promise<void> {
    if (this.state.loaded) return Promise.resolve();
    return new Promise((r) => this.loadedWaiters.push(r));
  }

  remoteFiles(): RemoteFile[] {
    return [...this.remote.values()];
  }

  /** A pasta do Claude avisa que está ligada e onde ele mexeu por último (vira 🤖 para todos). */
  setClaude(on: boolean, file: string | null = null) {
    this.presence.setClaude(on, file);
  }

  /** Sala Unreal: o que esta pessoa tem selecionado no editor / o servidor do Multi-User que ela hospeda. */
  setUnreal(patch: Pick<Presence, "ue"> | Pick<Presence, "mue">) {
    this.presence.setUnreal(patch);
  }

  private set(patch: Partial<RoomSyncState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  // ── arquivos ────────────────────────────────────────────────────────────

  /** Texto atual de um arquivo: o do editor se estiver aberto, senão o do Firebase. */
  contentOf(path: string): string | undefined {
    return this.sessions.get(path)?.text ?? this.remote.get(path)?.content;
  }

  paths(): string[] {
    return [...this.remote.keys()];
  }

  session(path: string): FileSession {
    let s = this.sessions.get(path);
    if (!s) {
      s = new FileSession(path, this.remote.get(path) ?? null, this.readOnly, {
        roomId: this.roomId,
        author: this.author,
        onStatus: (p, status, detail) => {
          // "editando" chega a cada tecla: só avisa a tela quando o status muda (senão a sala inteira re-renderiza por tecla).
          if (this.state.statuses[p] !== status) this.set({ statuses: { ...this.state.statuses, [p]: status } });
          if (status === "error" && detail) this.onToast({ kind: "error", text: `Erro ao gravar ${p}: ${detail}` });
          if (status === "too-big" && detail) this.onToast({ kind: "error", text: detail });
        },
        onLocalEdit: (p) => this.changeListeners.forEach((l) => l(p)),
        onCursor: (p, line, col) => {
          if (p === this.state.active) this.presence.move(p, line, col);
        },
        onSaved: (p, created) => void this.noteSaved(p, created),
        onConflict: (p, n, who) =>
          this.onToast({
            kind: "warn",
            text: `Conflito em ${p}: você e ${who} mudaram as mesmas linhas (${n}x). Escolha a versão entre os marcadores <<<<<<< e >>>>>>> e apague os marcadores.`,
          }),
      });
      this.sessions.set(path, s);
      this.refreshCursors();
    }
    return s;
  }

  open(path: string) {
    const prev = this.state.active ? this.sessions.get(this.state.active) : undefined;
    if (prev && prev.path !== path) void prev.flush();
    this.set({ active: path });
    const s = this.session(path);
    const head = s.view.state.selection.main.head;
    const line = s.view.state.doc.lineAt(head);
    this.presence.move(path, line.number, head - line.from);
    this.refreshCursors();
  }

  async createFile(path: string, content = "") {
    path = normalizePath(path);
    if (!path) throw new Error("Nome de arquivo inválido.");
    if (this.remote.has(path)) throw new Error(`${path} já existe.`);
    await this.writeWhole(path, content);
    await logActivity(this.roomId, this.author, { kind: "create", file: path, summary: `criou ${path}` });
    this.open(path);
  }

  /** Acrescenta `text` ao fim do arquivo (cria com `header` na frente se ainda não existir). `unless`: não faz nada se o arquivo já contém isso. */
  async appendToFile(path: string, text: string, header = "", unless?: string) {
    const open = this.sessions.get(path);
    if (open) {
      // Arquivo aberto no editor: entra como edição local (passa pelo merge normal).
      const d = open.view.state.doc;
      if (unless && d.toString().includes(unless)) return;
      const nl = d.length && d.sliceString(d.length - 1) !== "\n" ? "\n" : "";
      open.view.dispatch({ changes: { from: d.length, insert: nl + text } });
      return;
    }
    const ref = doc(db, "rooms", this.roomId, "files", fileDocId(path));
    let writes = 0;
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const cur = snap.exists() ? (snap.data().content as string) : header;
      if (unless && cur.includes(unless)) return;
      const nl = cur && !cur.endsWith("\n") ? "\n" : "";
      const version = snap.exists() ? (snap.data().version as number) + 1 : 1;
      writes = putFile(tx, this.roomId, path, cur + nl + text, version, this.author, snap);
    });
    countWrite(writes);
  }

  async deleteFile(path: string) {
    const s = this.sessions.get(path);
    if (s) {
      s.destroy();
      this.sessions.delete(path);
    }
    // Guarda o último conteúdo no histórico antes de apagar (dá para restaurar depois).
    const last = this.remote.get(path);
    if (last) await addDeleteHistory(this.roomId, path, last.content, last.version, this.author).catch(() => {});
    if (last?.parts) {
      const batch = writeBatch(db);
      for (let i = 0; i < last.parts; i++) batch.delete(doc(db, "rooms", this.roomId, "blobs", blobDocId(fileDocId(path), i)));
      await batch.commit();
      countWrite(last.parts);
    }
    await deleteDoc(doc(db, "rooms", this.roomId, "files", fileDocId(path)));
    countWrite();
    await logActivity(this.roomId, this.author, { kind: "delete", file: path, summary: `apagou ${path}` });
    if (this.state.active === path) this.set({ active: null });
  }

  /** Importa vários arquivos de uma vez (pasta do jogo). Sobrescreve os que já existem. */
  async importFiles(files: { path: string; content: string }[], onProgress: (done: number) => void) {
    let done = 0;
    const skipped: string[] = [];
    for (const f of files) {
      const path = normalizePath(f.path);
      if (utf8Bytes(f.content) > MAX_BIG_BYTES) {
        skipped.push(path);
        continue;
      }
      const open = this.sessions.get(path);
      if (open) {
        // Arquivo aberto: entra como edição local (passa pelo merge normal).
        open.view.dispatch({ changes: { from: 0, to: open.view.state.doc.length, insert: f.content } });
      } else {
        await this.writeWhole(path, f.content);
      }
      onProgress(++done);
    }
    await logActivity(this.roomId, this.author, {
      kind: "import",
      summary: `importou ${done} arquivo${done === 1 ? "" : "s"}`,
    });
    return skipped;
  }

  /** Grava um arquivo inteiro sem passar pelo editor (criar/importar). */
  private async writeWhole(path: string, content: string) {
    const ref = doc(db, "rooms", this.roomId, "files", fileDocId(path));
    let writes = 0;
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const version = snap.exists() ? (snap.data().version as number) + 1 : 1;
      writes = putFile(tx, this.roomId, path, content, version, this.author, snap);
    });
    countWrite(writes);
  }

  private async noteSaved(path: string, created: boolean) {
    const now = Date.now();
    if (created) {
      await logActivity(this.roomId, this.author, { kind: "create", file: path, summary: `criou ${path}` });
      return;
    }
    if (now - (this.lastEditActivity.get(path) ?? 0) < EDIT_ACTIVITY_EVERY_MS) return;
    this.lastEditActivity.set(path, now);
    await logActivity(this.roomId, this.author, { kind: "edit", file: path, summary: `está mexendo em ${path}` });
  }

  // ── cursores ────────────────────────────────────────────────────────────

  private refreshCursors() {
    for (const s of this.sessions.values()) {
      s.setRemoteCursors(
        this.state.people
          .filter((p) => p.uid !== this.author.uid && p.file === s.path)
          .map((p) => ({ uid: p.uid, name: p.name, color: p.color, line: p.line, col: p.col })),
      );
    }
  }

  /** Grava agora o que os editores ainda esperavam a pausa de 2 s para gravar (janela fechando). */
  async flush() {
    await Promise.all([...this.sessions.values()].map((s) => s.flush().catch(() => {})));
  }

  async close() {
    await Promise.all([...this.sessions.values()].map((s) => s.flush().catch(() => {})));
    this.unsubFiles();
    this.presence.leave();
    for (const s of this.sessions.values()) s.destroy();
    this.sessions.clear();
    this.listeners.clear();
    this.changeListeners.clear();
    this.remoteListeners.clear();
  }
}

export function normalizePath(p: string): string {
  return p
    .replace(/\\/g, "/")
    .split("/")
    .filter((s) => s && s !== ".")
    .join("/")
    .trim();
}
