/**
 * Monta o HTML do preview a partir dos arquivos da sala.
 *
 * O jogo roda num iframe em sandbox SEM allow-same-origin: não enxerga o login,
 * o Firebase nem nada do app. Por isso tudo é embutido no próprio HTML:
 * - <script src> e <link rel=stylesheet> que apontam para arquivos da sala viram inline;
 * - módulos ES viram data: URLs (os imports relativos são reescritos);
 * - imagens/sons resolvem pelo <base href> = URL dos assets da sala (GitHub Pages);
 * - localStorage vira memória (o sandbox bloqueia o de verdade);
 * - console e erros são enviados ao app por postMessage.
 */

export interface PreviewInput {
  paths: string[];
  contentOf(path: string): string | undefined;
  assetsBase: string;
  /** Página escolhida no preview; sem ela (ou se sumiu da sala), vale o index.html. */
  entry?: string | null;
  /** localStorage da sala, o mesmo em todas as páginas enquanto o preview está aberto. */
  storage?: Record<string, string>;
  /** Build "Web .html": um arquivo só que roda sozinho (sem o console/localStorage do preview). */
  standalone?: boolean;
  /** Preview começa mudo (o botão 🔇 da barra; muda depois por postMessage `{__gfsMute}`). */
  muted?: boolean;
}

export function findEntry(paths: string[]): string | null {
  return paths.find((p) => p === "index.html") ?? paths.find((p) => p.endsWith("/index.html")) ?? paths.find((p) => /\.html?$/i.test(p)) ?? null;
}

function dirOf(path: string) {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i + 1);
}

/** Resolve "../js/a.js" relativo a "src/game.js" → "js/a.js". Devolve null para URLs absolutas. */
export function resolvePath(from: string, spec: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(spec) || spec.startsWith("//")) return null;
  const clean = spec.split(/[?#]/)[0];
  const parts = (clean.startsWith("/") ? clean.slice(1) : dirOf(from) + clean).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p && p !== ".") out.push(p);
  }
  return out.join("/");
}

// Raiz falsa quando a sala não tem assets publicados: só serve para os links entre páginas resolverem.
const FAKE_ROOT = "https://sala.gameforge.invalid/";

/**
 * console.log/info/warn que vão ao app por segundo; o resto só conta (game loop com console.log a cada quadro mandava
 * 60+ postMessage/s, cada um com JSON.stringify no jogo e uma renderização da lista no app = FPS caindo). Erros passam sempre.
 */
export const CONSOLE_PER_SEC = 50;

/** Roda antes do jogo: console → app, localStorage único da sala, navegação entre páginas → app. */
export function shim(storage: Record<string, string>, root: string, muted: boolean) {
  return `(function(S,ROOT,MUTE){
var post=function(m){m.__gfs=1;try{parent.postMessage(m,'*')}catch(e){}};
var B=0,T=0,D=0;function drop(){post({level:'warn',text:'… '+D+' mensagens do console não mostradas aqui (o jogo escreveu mais de ${CONSOLE_PER_SEC} por segundo)'});D=0}
var P=function(level,args){var n=Date.now();if(n-T>=1000){T=n;B=0}if(level!=='error'&&++B>${CONSOLE_PER_SEC}){if(!D++)setTimeout(drop,1000);return}post({level:level,text:Array.prototype.map.call(args,function(a){try{return a instanceof Error?(a.stack||a.message):(typeof a==='object'?JSON.stringify(a):String(a))}catch(e){return String(a)}}).join(' ')})};
['log','info','warn','error'].forEach(function(l){var o=console[l];console[l]=function(){P(l,arguments);return o.apply(console,arguments)}});
addEventListener('error',function(e){if(e.message)P('error',[e.message+(e.lineno?' (linha '+e.lineno+')':'')])},true);
addEventListener('unhandledrejection',function(e){var r=e.reason;P('error',['Promise rejeitada: '+(r&&r.message||r)])});
function M(d,sync){var tell=function(k,v){if(sync)post({store:[k,v]})};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[k]=String(v);tell(String(k),String(v))},removeItem:function(k){delete d[k];tell(String(k),null)},clear:function(){Object.keys(d).forEach(function(k){tell(k,null)});d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}
try{window.localStorage.length}catch(e){try{Object.defineProperty(window,'localStorage',{value:M(S,true)});Object.defineProperty(window,'sessionStorage',{value:M({},false)})}catch(_){}}
function page(u){try{var x=new URL(u,document.baseURI),h=x.origin+x.pathname;if(h.indexOf(ROOT)!==0)return null;var p=decodeURIComponent(h.slice(ROOT.length));if(p===''||p.slice(-1)==='/')p+='index.html';return /[.]html?$/i.test(p)?p:null}catch(e){return null}}
function go(u){var p=page(u);if(p)post({nav:p});else location.href=u}
window.__gfsLoc={get href(){return location.href},set href(u){go(String(u))},assign:function(u){go(String(u))},replace:function(u){go(String(u))}};
document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href]');if(!a||(a.target&&a.target!=='_self'))return;var p=page(a.href);if(p){e.preventDefault();post({nav:p})}},true);
if(window.navigation)navigation.addEventListener('navigate',function(e){if(e.hashChange||e.navigationType==='reload'||e.navigationType==='traverse')return;var p=page(e.destination.url);if(p&&e.cancelable){e.preventDefault();post({nav:p})}});
var mu=!!MUTE,gains=[],els=[];
function media(){var l=els.slice();try{Array.prototype.forEach.call(document.querySelectorAll('audio,video'),function(e){if(l.indexOf(e)<0)l.push(e)})}catch(e){}return l}
function setMute(v){mu=!!v;gains.forEach(function(g){g.gain.value=mu?0:1});media().forEach(function(e){if(mu){if(e.__gm===undefined)e.__gm=e.muted;e.muted=true}else if(e.__gm!==undefined){e.muted=e.__gm;e.__gm=undefined}})}
addEventListener('message',function(e){if(e.source===parent&&e.data&&typeof e.data.__gfsMute==='boolean')setMute(e.data.__gfsMute)});
['AudioContext','webkitAudioContext'].forEach(function(n){var C=window[n];if(!C||(n[0]==='w'&&C===window.AudioContext))return;var d=Object.getOwnPropertyDescriptor(C.prototype,'destination');if(!d||!d.get)return;var W=new WeakMap();Object.defineProperty(C.prototype,'destination',{configurable:true,get:function(){var g=W.get(this);if(!g){g=this.createGain();g.gain.value=mu?0:1;g.connect(d.get.call(this));W.set(this,g);gains.push(g)}return g}})});
var play=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){if(els.indexOf(this)<0)els.push(this);if(mu){if(this.__gm===undefined)this.__gm=this.muted;this.muted=true}return play.apply(this,arguments)};
if(mu)addEventListener('DOMContentLoaded',function(){setMute(true)});
})(${JSON.stringify(storage).replace(/</g, "\u003c")},${JSON.stringify(root)},${muted ? "true" : "false"});`;
}

// O iframe não tem origem própria, então o navegador não avisa quando o jogo troca de página.
// Por isso "location.href = x", "location = x", "location.assign(x)" e "location.replace(x)" passam por __gfsLoc.
const LOC_SET_RE = /(?<![\w$.])(?:(?:window|document|self|globalThis)\s*\.\s*)?location(?:\s*\.\s*href)?\s*=(?!=)/g;
const LOC_CALL_RE = /(?<![\w$.])(?:(?:window|document|self|globalThis)\s*\.\s*)?location\s*\.\s*(assign|replace)\s*\(/g;
export const rewriteNav = (code: string) => code.replace(LOC_SET_RE, "__gfsLoc.href=").replace(LOC_CALL_RE, "__gfsLoc.$1(");

const IMPORT_RE =
  /(\bimport\s*(?:[\w*${}\s,]+?\s*from\s*)?|\bexport\s*[\w*${}\s,]+?\s*from\s*|\bimport\s*\(\s*)(['"])([^'"\n]+)\2/g;

export function buildPreview(input: PreviewInput): { html: string; warnings: string[] } {
  const warnings: string[] = [];
  const entry = (input.entry && input.paths.includes(input.entry) ? input.entry : null) ?? findEntry(input.paths);
  if (!entry) {
    return {
      html: `<!doctype html><body style="font-family:system-ui;color:#a3b0bf;background:#0e131a;display:grid;place-items:center;height:100vh;margin:0"><p style="text-align:center;padding:20px">O jogo aparece aqui quando a sala tiver um <b style="color:#ff6a2b">index.html</b>.</p></body>`,
      warnings,
    };
  }

  // Preview: cada módulo vira UM data: URL no importmap da página e os imports apontam para uma chave curta (gfs://m/caminho).
  // Sem isso o URL de cada módulo era copiado dentro de todo módulo que o importa (jogo de 22 MB de JS virava 64 MB de página).
  // Build standalone mantém o formato antigo (data: URL dentro do importador), que não depende de importmap.
  const useMap = !input.standalone;
  const imap: Record<string, string> = {};
  const moduleCache = new Map<string, string>();
  // Nome solto ("three", "@x/y", "three/addons/..."): quem resolve é o importmap do index.html, que continua na página.
  let mapKeys: string[] = [];
  const isBare = (spec: string) => !/^(\.{0,2}\/|[a-z][a-z0-9+.-]*:|\/\/)/i.test(spec);
  const mapped = (spec: string) => mapKeys.some((k) => k === spec || (k.endsWith("/") && spec.startsWith(k)));
  const moduleUrl = (path: string, stack: string[]): string | null => {
    const cached = moduleCache.get(path);
    if (cached) return cached;
    const code = input.contentOf(path);
    if (code === undefined) return null;
    if (stack.includes(path)) {
      warnings.push(`Import circular em ${path}: o preview não resolve ciclos entre módulos.`);
      return null;
    }
    const key = "gfs://m/" + path.split("/").map((x) => encodeURIComponent(x)).join("/").replace(/'/g, "%27");
    if (useMap) moduleCache.set(path, key); // marcado antes de ler os imports: ciclo entre módulos passa a funcionar
    const rewritten = rewriteNav(code).replace(IMPORT_RE, (all, head: string, q: string, spec: string) => {
      if (isBare(spec)) {
        if (!mapped(spec)) warnings.push(`${path}: "${spec}" não está no importmap do index.html.`);
        return all;
      }
      const target = resolvePath(path, spec);
      if (target === null) return all;
      const url = moduleUrl(target, [...stack, path]);
      if (!url) {
        warnings.push(`${path}: não achei "${spec}" na sala.`);
        return all;
      }
      return `${head}${q}${url}${q}`;
    });
    // encodeURIComponent não escapa ' : sem o replace, um import com aspas simples quebra quando o módulo tem apóstrofo.
    const url = "data:text/javascript;charset=utf-8," + encodeURIComponent(rewritten + `\n//# sourceURL=${path}`).replace(/'/g, "%27");
    if (useMap) {
      imap[key] = url;
      return key;
    }
    moduleCache.set(path, url);
    return url;
  };

  const doc = new DOMParser().parseFromString(input.contentOf(entry) ?? "", "text/html");
  try {
    for (const s of Array.from(doc.querySelectorAll('script[type="importmap"]'))) mapKeys.push(...Object.keys(JSON.parse(s.textContent ?? "{}").imports ?? {}));
  } catch {
    /* importmap inválido: o navegador mostra o erro */
  }

  for (const s of Array.from(doc.querySelectorAll("script[src]"))) {
    const target = resolvePath(entry, s.getAttribute("src")!);
    if (target === null) continue; // CDN etc.: deixa como está
    const isModule = s.getAttribute("type") === "module";
    if (isModule) {
      const url = moduleUrl(target, []);
      if (url && useMap) {
        s.removeAttribute("src");
        s.textContent = `import "${url}";`;
      } else if (url) s.setAttribute("src", url);
      else warnings.push(`index: não achei ${target} na sala.`);
      continue;
    }
    const code = input.contentOf(target);
    if (code === undefined) {
      if (!input.assetsBase) warnings.push(`Script ${target} não está na sala.`);
      continue;
    }
    s.removeAttribute("src");
    s.textContent = code.replace(/<\/script/gi, "<\\/script") + `\n//# sourceURL=${target}`;
  }

  // Módulos inline com imports relativos
  for (const s of Array.from(doc.querySelectorAll('script[type="module"]:not([src])'))) {
    s.textContent = rewriteNav(s.textContent ?? "").replace(IMPORT_RE, (all, head: string, q: string, spec: string) => {
      if (isBare(spec)) return all;
      const target = resolvePath(entry, spec);
      const url = target === null ? null : moduleUrl(target, []);
      return url ? `${head}${q}${url}${q}` : all;
    });
  }

  for (const s of Array.from(doc.querySelectorAll("script:not([src])"))) {
    if (s.getAttribute("type") !== "module") s.textContent = rewriteNav(s.textContent ?? "");
  }
  for (const el of Array.from(doc.querySelectorAll("*"))) {
    for (const at of Array.from(el.attributes)) if (/^on/i.test(at.name)) at.value = rewriteNav(at.value);
  }

  for (const l of Array.from(doc.querySelectorAll('link[rel="stylesheet"][href]'))) {
    const target = resolvePath(entry, l.getAttribute("href")!);
    if (target === null) continue;
    const code = input.contentOf(target);
    if (code === undefined) continue;
    const style = doc.createElement("style");
    style.textContent = code + `\n/*# sourceURL=${target} */`;
    l.replaceWith(style);
  }

  const head = doc.head;
  if (input.standalone) {
    if (input.assetsBase) {
      const base = doc.createElement("base");
      base.href = input.assetsBase.replace(/\/?$/, "/") + dirOf(entry);
      head.prepend(base);
    }
    return { html: "<!doctype html>\n" + doc.documentElement.outerHTML, warnings };
  }
  const root = input.assetsBase ? input.assetsBase.replace(/\/?$/, "/") : FAKE_ROOT;
  const base = doc.createElement("base");
  base.href = root + dirOf(entry);
  head.prepend(base);
  const pre = doc.createElement("script");
  pre.textContent = shim(input.storage ?? {}, root, !!input.muted);
  head.prepend(pre);
  if (Object.keys(imap).length) {
    // junta no importmap do próprio jogo (se houver) ou cria um logo depois do shim, antes de qualquer módulo
    const own = doc.querySelector('script[type="importmap"]:not([src])');
    let cfg: { imports?: Record<string, string> } = {};
    try {
      cfg = JSON.parse(own?.textContent ?? "{}");
    } catch {
      /* importmap inválido: o navegador já mostra o erro; o preview segue com o dele */
    }
    cfg.imports = { ...(cfg.imports ?? {}), ...imap };
    const map = own ?? doc.createElement("script");
    map.setAttribute("type", "importmap");
    map.textContent = JSON.stringify(cfg);
    if (!own) pre.after(map);
  }

  return { html: "<!doctype html>\n" + doc.documentElement.outerHTML, warnings };
}

export interface ConsoleError {
  text: string;
  /** Primeira vez nesta execução do preview (ms). */
  at: number;
  /** Repetiu depois da primeira vez (sem contar quantas: assim o arquivo não muda a cada repetição). */
  again: boolean;
}

export const CONSOLE_MAX = 30;

/**
 * .gfs/CONSOLE.md da pasta do Claude: os erros do preview desde o último recarregamento, o mais recente primeiro.
 * Sem horário de geração nem contagem: o texto só muda quando aparece erro novo (o app só grava quando muda).
 */
export function consoleMd(errors: ConsoleError[], dropped = false): string {
  const hm = (ms: number) => new Date(ms).toLocaleTimeString("pt-BR");
  const rows = [...errors]
    .sort((a, b) => b.at - a.at)
    .map((e) => `- ${hm(e.at)}${e.again ? " (repetiu)" : ""} ${e.text.replace(/\s*\n\s*/g, " ⏎ ")}`);
  return `# Console do preview (erros)
Gerado pelo app GameForge Sync (não edite; não sincroniza). Erros do jogo no preview do app desde o último recarregamento.
Só vale com o app aberto e o preview ligado. Corrigiu? O preview recarrega sozinho e esta lista recomeça.

${rows.length ? rows.join("\n") : "Nenhum erro desde o último recarregamento do preview."}${dropped ? `\n- … e mais erros diferentes (só os ${CONSOLE_MAX} primeiros aparecem)` : ""}
`;
}
