// Arquivos que toda sala recebe. Curtos de propósito: o Claude Code lê o CLAUDE.md
// em toda conversa, então cada linha aqui custa token em toda tarefa.
// (Mantenha igual a gfs/src/templates.ts.)

// Script do editor Unreal que manda a seleção para o app (só o app; o gfs não cria arquivos de Content/).
import UE_PRESENCE_PY from "../ue/gameforge_presence.py?raw";

/** Hash (FNV-1a, fim de linha LF) das versões antigas do gameforge_presence.py: a pasta do Claude troca o script da sala
 * pelo novo só se ele ainda é uma delas, intacta (nunca por cima de um script que alguém mexeu). */
export const OLD_UE_PRESENCE = [0xab50e001, 0xb3a2a58e]; // v0.3.1, v0.3.9
export function textHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

// .claude/settings.json da pasta da sala (só neste PC, não sincroniza). Nomes conferidos na doc do Claude Code
// (code.claude.com/docs/en/permissions e settings-reference): "/x" = relativo à pasta do projeto; Read também vale para Grep/Glob.
const CLAUDE_DENY = ["/.gfs/base/**", "/.gfs/backup/**", "/builds/**"].flatMap((p) => [`Read(${p})`, `Edit(${p})`]);

/** Mescla as regras da sala no settings.json atual sem apagar nada. null = não precisa mudar (ou o arquivo não é um JSON que dá para mexer). */
export function mergeClaudeSettings(current: string | null, kind: string | undefined): string | null {
  let cfg: unknown;
  try {
    cfg = current === null || !current.trim() ? {} : JSON.parse(current);
  } catch {
    return null;
  }
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
  if (!isObj(cfg)) return null;
  const perms = cfg.permissions ?? {};
  if (!isObj(perms) || (perms.deny !== undefined && !Array.isArray(perms.deny))) return null;
  const deny = (perms.deny as unknown[] | undefined) ?? [];
  let changed = current === null;
  for (const r of CLAUDE_DENY) {
    if (!deny.includes(r)) {
      deny.push(r);
      changed = true;
    }
  }
  cfg.permissions = { ...perms, deny };
  if (kind === "unreal") {
    const on = cfg.enabledMcpjsonServers ?? [];
    const off = cfg.disabledMcpjsonServers;
    if (!Array.isArray(on)) return null;
    // Quem recusou o servidor de propósito (disabledMcpjsonServers) continua recusando.
    if (!on.includes("unreal-mcp") && !(Array.isArray(off) && off.includes("unreal-mcp"))) {
      cfg.enabledMcpjsonServers = [...on, "unreal-mcp"];
      changed = true;
    }
  }
  return changed ? JSON.stringify(cfg, null, 2) + "\n" : null;
}

export const UE_INIT_PY = `# Roda sozinho quando o editor Unreal abre este projeto. Pode acrescentar o seu código abaixo.
# GameForge Sync: manda para o app o que você seleciona e modifica no editor (presença e reserva automática).
import gameforge_presence  # noqa: F401
`;

// Linha da regra de ideias/bugs sobre imagens (o app também a acrescenta em salas que já têm a regra sem ela).
export const IMG_RULE = "- Item com `🖼 .gfs/bugs/x.jpg`: veja a imagem (Read) como referência; ela some sozinha quando você apagar o item.\n";

// Bloco do CLAUDE.md que manda ler o MODELOS.md primeiro (o app também o acrescenta em salas que ainda não têm).
export const MODELOS_RULE = "## Primeiro passo (OBRIGATÓRIO)\n- Antes de QUALQUER tarefa, leia MODELOS.md e siga: ele diz se você faz sozinho (Sonnet) ou delega a Opus/Haiku. É assim que a sala economiza token.\n";

export const ROOM_MODELOS_MD = `# MODELOS.md — qual modelo usa em cada tarefa

> Leia ANTES de toda tarefa neste projeto. Objetivo: gastar menos token sem perder qualidade.

Você não troca o modelo da sessão sozinho, mas troca DELEGANDO: use a ferramenta Agent com o campo \`model\`
("opus" ou "haiku") e passe o pedido completo (arquivos, o que quer, regras do CLAUDE.md). Peça de volta só um resumo curto.

## Classifique a tarefa e escolha
- **Normal → Sonnet (padrão).** Faça você mesmo. Bug comum, feature pequena ou média, ajuste de tela, refatoração local, lógica de jogo em geral.
- **Complexa e difícil → Opus.** Delegue com \`model: "opus"\`. Só quando for MESMO pesada: arquitetura nova, bug que resiste a tentativas,
  mexe em vários sistemas ao mesmo tempo, algoritmo ou balanceamento difícil, redesign grande. Opus não economiza token: ele entra pela qualidade.
- **Boba → Haiku.** Delegue com \`model: "haiku"\` só para troca simples e sem lógica: renomear, trocar texto, cor ou número, corrigir typo,
  ou mudança mecânica repetida em vários arquivos. Nunca use Haiku para lógica, nem para algo que exija entender o jogo.

## Regras
- Em dúvida: Sonnet. Suba para Opus se o Sonnet já falhou 2 vezes na mesma coisa.
- Delegar tem custo de partida (o subagente começa sem contexto). Se você já leu o arquivo e a troca é uma edição só, faça você mesmo, mesmo sendo boba.
- Se a sessão já roda no modelo certo (ex.: já está em Opus), não delegue. Se o usuário pediu um modelo, siga o pedido dele.
- Diga ao usuário em UMA linha o que escolheu, ex.: "Modelo: Sonnet (tarefa normal)".
`;

// Linha do CLAUDE.md HTML5 sobre os erros do preview (o app também a acrescenta em salas antigas).
export const CONSOLE_RULE = "- Algo falhou no jogo (erro, tela preta, travou)? Leia .gfs/CONSOLE.md: os últimos erros do preview do app (só com o app aberto).\n";

// Seção de ideias/bugs (igual nos CLAUDE.md de todos os tipos de sala; o BugsPanel também a usa).
export const BUGS_SECTION = `## Ideias e bugs (OBRIGATÓRIO)
- No começo de TODA tarefa, leia IDEIAS_E_BUGS.md (lista que os testadores mandam pelo app). Se tiver itens, trate-os junto com o pedido.
- Quando um item estiver feito e conferido, APAGUE a linha dele do arquivo (não marque, apague). O que não resolveu fica.
${IMG_RULE}`;

export const ROOM_CLAUDE_MD = `# Sala do GameForge Sync — regras para o Claude

Esta pasta é uma sala compartilhada: outras pessoas e os Claudes delas editam este jogo AO MESMO TEMPO.
Com o app GameForge Sync aberto, a pasta sincroniza sozinha: o que você salva aparece para todos em segundos,
e o que os outros mudam aparece aqui. Não precisa rodar nenhum comando.

${MODELOS_RULE}
${BUGS_SECTION}
## Como trabalhar
- Mexa só no necessário. Ache o trecho com busca e leia só ele (não leia arquivos inteiros à toa).
- Antes de abrir um arquivo, consulte .gfs/MAPA.md (funções com nome@linha): ache o nome e leia só aquelas linhas.
- Se uma edição falhar porque o arquivo mudou, leia de novo só aquele trecho: foi alguém da sala.
- Achou marcadores <<<<<<< ======= >>>>>>> num arquivo: é conflito. Junte as duas versões e apague os marcadores.
${CONSOLE_RULE}
## Nunca
- Desfazer ou reescrever código de outra pessoa sem perguntar.
- Apagar arquivos (peça ao dono da sala).
- Mexer em arquivos fora do que foi pedido.

## Saber mais
- Visão do jogo e decisões: GAME.md (leia só quando a tarefa depender de design).
- Imagens e sons NÃO ficam na sala: estão no repositório do jogo no GitHub.
- App fechado? Use \`gfs pull\` antes e \`gfs push "o que fez"\` depois.
`;

export const ROOM_GAME_MD = `# GAME.md — visão do jogo

> Árbitro das decisões de design: em dúvida, siga o que está aqui. Mantenha curto.

## O jogo
- Gênero:
- Plataforma: (celular em pé / PC / os dois)
- Ideia em 1 frase:

## Estilo de código
- Arquivos: index.html + JS separado por assunto (player.js, enemies.js, ui.js…)

## Decisões já tomadas
-
`;

// ── Salas de Roblox (Rojo) ───────────────────────────────────────────────────
// A sala é o JOGO; cada mapa/local (Lobby, Arena…) é uma pasta com o próprio default.project.json e o próprio `rojo serve` (uma porta cada).

export const ROOM_CLAUDE_MD_ROBLOX = `# Sala do GameForge Sync (Roblox) — regras para o Claude

Esta pasta é uma sala compartilhada de um jogo de Roblox: outras pessoas e os Claudes delas editam AO MESMO TEMPO.
Com o app GameForge Sync aberto, a pasta sincroniza sozinha e cada local (mapa) tem um servidor do Rojo ligado pelo app,
que manda para o Roblox Studio tudo o que você salva. Não precisa rodar nenhum comando.

${MODELOS_RULE}
${BUGS_SECTION}
## Como trabalhar (Roblox / Luau)
- Cada LOCAL (mapa/place do Roblox) é uma pasta na raiz, ex.: Lobby/, Arena/. Dentro dela: default.project.json (Rojo) e src/.
- src/server (ServerScriptService), src/client (StarterPlayerScripts), src/shared (ReplicatedStorage). Escolha o local certo antes de criar arquivo.
- Nome do arquivo define o tipo: *.server.luau = Script, *.client.luau = LocalScript, *.luau = ModuleScript; init.luau na pasta = a pasta vira o script.
- Só mexa no default.project.json para criar um mapeamento novo. Local novo: peça à pessoa para criar pelo botão 🧩 Rojo do app.
- Mapa, workspace e objetos criados no Studio NÃO ficam aqui: só o código. Não invente instâncias que o Studio não tem.
- Servidor decide, cliente só mostra: nunca confie em dados vindos do cliente (RemoteEvent/RemoteFunction validam tudo no servidor).
- Você não roda o jogo: o teste é no Studio (Play). Peça à pessoa o erro do Output em vez de adivinhar.
- Mexa só no necessário. Ache o trecho com busca e leia só ele. Antes de abrir um arquivo, consulte .gfs/MAPA.md (nome@linha).
- Se uma edição falhar porque o arquivo mudou, leia de novo só aquele trecho: foi alguém da sala.
- Achou marcadores <<<<<<< ======= >>>>>>> num arquivo: é conflito. Junte as duas versões e apague os marcadores.

## Nunca
- Desfazer ou reescrever código de outra pessoa sem perguntar.
- Apagar arquivos (peça ao dono da sala).
- Mexer em arquivos fora do que foi pedido.

## Saber mais
- Visão do jogo e decisões: GAME.md (leia só quando a tarefa depender de design).
`;

export const ROOM_GAME_MD_ROBLOX = `# GAME.md — visão do jogo (Roblox)

> Árbitro das decisões de design: em dúvida, siga o que está aqui. Mantenha curto.

## O jogo
- Gênero:
- Ideia em 1 frase:
- Monetização (gamepasses, produtos):

## Locais (mapas / places)
- (um por pasta: o que cada um é e como o jogador vai de um ao outro)

## Decisões já tomadas
-
`;

// ── Salas de Unreal Engine ───────────────────────────────────────────────────
// O projeto (a pasta do .uproject) fica na raiz da sala ou numa subpasta: o código (texto) sincroniza com merge; Content/ (binário) vem por fora
// e é protegido por reservas (rooms/{id}/claims/assets), que o app escreve em .gfs/ASSETS.md.

// Bloco do CLAUDE.md Unreal sobre o MCP do editor (o app também o acrescenta em salas Unreal que ainda não têm).
export const UNREAL_MCP_RULE = `## Editor pelo MCP (servidor unreal-mcp)
- O botão 🔌 Conectar Unreal do app abre o editor com o MCP oficial e escreve o .mcp.json. Ferramenta sem resposta = editor fechado: peça para abrir.
- Comece pelas ferramentas de leitura. Uma chamada por vez (o editor executa uma de cada vez). Nada em lote nem Save All sem a pessoa pedir.
- "Isto aqui" da sua pessoa = a seleção dela (linha VOCÊ em "Agora no editor" do .gfs/ASSETS.md).
- O que você muda pelo MCP fica sem salvar no editor da sua pessoa até ela (ou você, se ela pedir) salvar.
`;

export const ROOM_CLAUDE_MD_UNREAL = `# Sala do GameForge Sync (Unreal Engine 5.8.1) — regras para o Claude

Esta pasta tem um projeto Unreal 5.8.1 compartilhado: outras pessoas e os Claudes delas mexem AO MESMO TEMPO.
A pasta do projeto é a que tem o .uproject (esta ou uma subpasta); Source/, Config/ e Content/ ficam ao lado dele.
Com o app GameForge Sync aberto, o CÓDIGO sincroniza sozinho em segundos: Source/, Config/, *.uproject, Plugins/*/Source,
Content/Python, shaders .usf/.ush. NÃO sincronizam por aqui: Content/ (.uasset/.umap), Binaries/, Intermediate/, Saved/, DerivedDataCache/.

${MODELOS_RULE}
${BUGS_SECTION}
## Assets (.uasset/.umap): reserva OBRIGATÓRIA
- Binário não tem merge: duas pessoas no mesmo asset = alguém perde trabalho.
- Antes de criar, salvar, mover, renomear ou apagar QUALQUER coisa de Content/ (pelo editor, por ferramenta MCP, por script Python), leia .gfs/ASSETS.md.
- Reservado por outra pessoa (ou selecionado por ela no editor, seção "Agora no editor"): não toque, avise.
- Sem reserva: com o editor conectado (🔌) e o app aberto, o que for modificado nele é reservado sozinho por 30 min. Trabalho longo ou pasta inteira: peça à pessoa para reservar no botão 🔒 Unreal.
- .gfs/ASSETS.md só vale com o app aberto. App fechado = não mexa em asset.
- Nunca abra nem "conserte" .uasset/.umap como texto.

${UNREAL_MCP_RULE}
## Como trabalhar (C++ / Python / INI)
- Código em texto tem merge automático: não precisa reservar. Mexa só no necessário; consulte .gfs/MAPA.md (nome@linha) e leia só aquelas linhas.
- Mudou .h (UCLASS/UPROPERTY/UFUNCTION), .Build.cs, .Target.cs ou criou arquivo C++: precisa recompilar com o editor fechado (Live Coding não pega). Avise a pessoa.
- Config/*.ini: mude só a chave necessária, na seção certa. Default*.ini vale para todos.
- Você não roda o editor nem o jogo: peça à pessoa o erro do Output Log ou da compilação em vez de adivinhar.
- Se uma edição falhar porque o arquivo mudou, leia de novo só aquele trecho: foi alguém da sala.
- Achou marcadores <<<<<<< ======= >>>>>>> num arquivo: é conflito. Junte as duas versões e apague os marcadores.

## Nunca
- Nada destrutivo: apagar ou limpar pastas (Content, Binaries, Intermediate, Saved, DerivedDataCache), git clean/reset, Fix Up Redirectors, resave, migrar ou renomear assets em lote.
- Compilar, empacotar ou rodar scripts que mexem no projeto inteiro sem a pessoa pedir.
- Desfazer ou reescrever código de outra pessoa sem perguntar.
- Apagar arquivos (peça ao dono da sala).
- Mexer em arquivos fora do que foi pedido.

## Saber mais
- Visão do jogo e decisões: GAME.md (leia só quando a tarefa depender de design).
`;

export const ROOM_GAME_MD_UNREAL = `# GAME.md — visão do jogo (Unreal Engine 5.8.1)

> Árbitro das decisões de design: em dúvida, siga o que está aqui. Mantenha curto.

## O jogo
- Gênero:
- Plataforma: (PC / console / celular)
- Ideia em 1 frase:

## Projeto
- Módulo principal (Source/<Nome>):
- O que é C++ e o que é Blueprint:
- Mapas (Content/Maps) e quem cuida de cada um:
- Como o Content/ (binários) chega a cada pessoa: (Diversion / Perforce / Git LFS / zip)
- Multi-User Editing: quem hospeda o servidor e por qual rede (local / VPN):

## Decisões já tomadas
-
`;

/**
 * Presença do editor (o que cada um seleciona/modifica) no Content/Python do projeto Unreal (`project` = pasta do .uproject
 * relativa à sala, "" = raiz): é dali que o editor roda o init_unreal.py ao abrir. Se o projeto já tem o init_unreal.py
 * dele, a sala não sobrescreve: a pessoa acrescenta a linha `import gameforge_presence`.
 */
export function ueScripts(project: string): [path: string, text: string][] {
  const pre = project ? `${project}/` : "";
  return [
    [`${pre}Content/Python/init_unreal.py`, UE_INIT_PY],
    [`${pre}Content/Python/gameforge_presence.py`, UE_PRESENCE_PY],
  ];
}

/** Bloco do CLAUDE.md da sala Unreal quando o projeto está numa subpasta (o app acrescenta uma vez). */
export const ueProjectRule = (project: string) =>
  `## Pasta do projeto\n- O projeto Unreal desta sala está em ${project}/ (o .uproject, Source/, Config/ e Content/ ficam lá). Content/..., Source/... e Config/... destas regras e do .gfs/ASSETS.md = ${project}/Content/..., ${project}/Source/..., ${project}/Config/...\n`;

// ── Salas Godot 4.x ──────────────────────────────────────────────────────────
// O projeto (a pasta do project.godot = res://) fica na raiz da sala ou numa subpasta: texto sincroniza com merge por linha;
// imagens/sons (binário) chegam por Git/zip. Cenas são texto frágil: reservas por cena (claims) e regras de edição mínima.

export const GODOT_VERSION = "4.7";

// Regras Godot (o CLAUDE.md da sala Godot e o bloco que "Converter para Godot" acrescenta ao CLAUDE.md de uma sala HTML5).
export const GODOT_RULES = `## Godot pela linha de comando
- A pasta do projeto é a do project.godot (esta ou uma subpasta): res:// = essa pasta. Versão: config/features do project.godot (todos iguais).
- Executável: o que o app achou (🎮 Godot → Verificar mostra o caminho) ou $GODOT_BIN.
- Mudou imagem, som ou criou recurso/cena: rode \`godot --headless --path <projeto> --import\` antes de rodar ou exportar.
- Conferir erros sem janela: \`godot --headless --path <projeto> --quit-after 60\` (erros de script/cena saem no terminal).
- Ver a tela: peça à pessoa 🎮 Godot → Capturar tela; o PNG vai para .gfs/frames/ (abra com Read). Saída do jogo aberto pelo app: .gfs/godot-run.log; do export Web: .gfs/godot-export.log.
- Arquivos em UTF-8 SEM BOM (com BOM o projeto não carrega). No PowerShell 5.1 não use Set-Content -Encoding utf8.

## Cenas (.tscn/.tres): edite o mínimo
- Cada [ext_resource]/[sub_resource] tem id único no arquivo: nunca repita, renumere ou reordene seções.
- Não mexa em load_steps no cabeçalho [gd_scene ...] (é só dica de progresso; duas pessoas mudando = conflito na 1ª linha).
- Mude só as linhas necessárias: o merge é por linha, reescrever a cena inteira = conflito com quem mexer junto.
- Prefira lógica em script .gd (@export, código no _ready) a editar .tscn à mão. Nó novo: no fim do arquivo, com o parent certo.
- Uma pessoa por cena: antes de mexer em .tscn/.tres leia .gfs/CENAS.md. Reservada por outro = não toque. Sem reserva: peça à sua pessoa para reservar (🎮 Godot → Reservas).
- O .uid ao lado do script (player.gd.uid) vai junto com ele: não apague nem edite.
- Achou <<<<<<< ======= >>>>>>>: é conflito e a Godot NÃO abre o arquivo assim. Junte as duas versões, apague os marcadores e confira os ids.
- Nunca edite .godot/, arquivos .import nem builds/ (gerados pela Godot e pelo app).
`;

/** Content/ da sala Unreal pelo app (assets.ts): salas novas e antigas ganham no fim do CLAUDE.md. */
export const UNREAL_CONTENT_RULE = `## Content pela sala (vale mais que qualquer "não sincroniza" acima)
- Com o app aberto, o que você SALVA em Content/ (.uasset, .umap e fontes de arte, até 25 MB por arquivo) vai sozinho para os outros PCs. Arquivo novo chega com o Unreal deles aberto; atualização de arquivo que eles já têm entra com o Unreal aberto (o mapa reabre).
- Apagar, renomear e mover NÃO propagam (o nome antigo continua nos outros). Evite fazer em lote.
- Binário não tem merge: se dois salvam o mesmo asset, fica o mais novo. Continue lendo .gfs/ASSETS.md antes de mexer.
- Espaço grátis é curto (1 GB no total): não gere arquivos grandes sem a sua pessoa pedir.
`;

export const UNREAL_SAVE_RULE = `## Salve a cada passo (a sala é em tempo real)
- Trabalhando pelo Unreal (unreal-mcp), SALVE os assets e o mapa que VOCÊ modificou ao fim de cada passo pequeno, sem esperar a tarefa inteira nem pedir. Só salvando o arquivo vai para os outros PCs e a reserva é liberada.
- Salve só o que você mesmo mudou. Se já havia mudança não salva da sua pessoa no mesmo asset, pergunte antes.
`;

export const STEAM_RULE = `## Multiplayer pela Steam (método base do GameForge; se houver outra seção igual acima, vale esta)
- Para multiplayer, use window.GFSteam (lobby + rede pelo relay da Steam). Liga com um steam.json {"appId": 480} na raiz; só existe no .exe do Windows gerado pelo BUILD (no preview e no navegador é undefined: o jogo tem que checar).
- await GFSteam.start() -> {me}; createLobby(5) / joinLobby(id) -> {id, host, members}; send(peer, Uint8Array, {reliable, channel 0-3}); on("message"|"join"|"leave"|"fail"|"invite", e => {e.id, e.channel, e.data}).
- IDs são texto. Convide por dentro do jogo: friends() -> [{id,name,online,playing}] e invite(id) (precisa estar num lobby); quem aceita com o jogo aberto recebe o evento invite (chame joinLobby(e.id)); se abriu pelo convite, start() traz {invited}. Digitar o lobby.id também funciona (precisam ser amigos na Steam). Confiável até 512 KB; não confiável até ~1200 bytes. Não dependa do overlay.
`;

/** Sons/imagens pelo app (assets.ts). Salas Godot antigas ganham esta seção no fim do CLAUDE.md (pasta do Claude). */
export const GODOT_ASSETS_RULE = `## Sons, imagens, fontes e modelos (vale mais que qualquer "não sincroniza" acima)
- Com o app aberto, .ogg .wav .mp3 .png .jpg .webp .ttf .otf .glb .gltf que você colocar dentro da pasta do projeto Godot sobem sozinhos para os outros PCs (até 25 MB por arquivo; prefira .ogg para som e música). O .import ao lado (som.ogg.import) vai junto como texto: não edite.
- Não renomeie nem mova sons/imagens em massa: cada arquivo renomeado sobe de novo e o nome antigo continua nos outros PCs (apagar não propaga).
- Você não ouve áudio: ao criar ou trocar um som, diga à sua pessoa o nome do arquivo, a duração e onde ele toca, para ela ouvir e avaliar.
`;

export const ROOM_CLAUDE_MD_GODOT = `# Sala do GameForge Sync (Godot 4.x) — regras para o Claude

Esta pasta tem um projeto Godot compartilhado: outras pessoas e os Claudes delas mexem AO MESMO TEMPO.
Com o app GameForge Sync aberto, o TEXTO sincroniza sozinho em segundos (.gd, .tscn, .tres, .gdshader, project.godot,
export_presets.cfg, .uid, .json, .md, .import...); sons, imagens, fontes e modelos também (veja abaixo). NÃO sincronizam: .godot/ e builds/.

${MODELOS_RULE}
${BUGS_SECTION}
${GODOT_RULES}
${GODOT_ASSETS_RULE}
## Como trabalhar
- Mexa só no necessário; consulte .gfs/MAPA.md (nome@linha) e leia só aquelas linhas.
- Se uma edição falhar porque o arquivo mudou, leia de novo só aquele trecho: foi alguém da sala.

## Nunca
- Desfazer ou reescrever código de outra pessoa sem perguntar.
- Apagar arquivos (peça ao dono da sala).
- Mexer em arquivos fora do que foi pedido.

## Saber mais
- Visão do jogo e decisões: GAME.md (leia só quando a tarefa depender de design).
`;

export const ROOM_GAME_MD_GODOT = `# GAME.md — visão do jogo (Godot 4.x)

> Árbitro das decisões de design: em dúvida, siga o que está aqui. Mantenha curto.

## O jogo
- Gênero:
- Plataforma: (PC / Web / celular)
- Ideia em 1 frase:

## Projeto
- Versão da Godot (todos iguais): ${GODOT_VERSION}
- Renderizador: gl_compatibility (igual na Web e no .exe)
- Cenas principais e quem cuida de cada uma:
- Como imagens e sons chegam a cada pessoa: pelo app (sobem sozinhos, até 25 MB por arquivo)

## Decisões já tomadas
-
`;

/** Projeto Godot mínimo que roda e exporta para Web (pasta `dir` relativa à sala, "" = raiz). */
export function godotProjectTemplates(name: string, dir = ""): [path: string, text: string][] {
  const pre = dir ? `${dir}/` : "";
  return [
    [
      `${pre}project.godot`,
      `; Engine configuration file.
config_version=5

[application]

config/name=${JSON.stringify(name)}
run/main_scene="res://scenes/main.tscn"
config/features=PackedStringArray("${GODOT_VERSION}", "GL Compatibility")

[rendering]

renderer/rendering_method="gl_compatibility"
renderer/rendering_method.mobile="gl_compatibility"
`,
    ],
    [
      `${pre}scenes/main.tscn`,
      `[gd_scene format=3]

[ext_resource type="Script" path="res://scripts/main.gd" id="1_main"]

[node name="Main" type="Node2D"]
script = ExtResource("1_main")

[node name="Label" type="Label" parent="."]
offset_left = 40.0
offset_top = 40.0
text = "GameForge + Godot"
`,
    ],
    [`${pre}scripts/main.gd`, `extends Node2D\n\n\nfunc _ready() -> void:\n\tprint("Main pronto")\n`],
    [
      `${pre}export_presets.cfg`,
      `[preset.0]

name="Web"
platform="Web"
runnable=true
export_filter="all_resources"
include_filter=""
exclude_filter=""
export_path=""

[preset.0.options]

variant/extensions_support=false
variant/thread_support=false
`,
    ],
  ];
}

/** Nome de pasta seguro para um local: sem acento, espaço ou símbolo (vira o nome do projeto Rojo). */
export function placeFolder(name: string): string {
  return name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9_-]+/g, "") || "Local";
}

const robloxProject = (name: string) =>
  JSON.stringify(
    {
      name,
      tree: {
        $className: "DataModel",
        ReplicatedStorage: { $path: "src/shared", $ignoreUnknownInstances: true },
        ServerScriptService: { $path: "src/server", $ignoreUnknownInstances: true },
        StarterPlayer: { StarterPlayerScripts: { $path: "src/client", $ignoreUnknownInstances: true } },
      },
    },
    null,
    2,
  ) + "\n";

/** Arquivos de um local novo (um projeto Rojo na pasta `<folder>/`). */
export function placeTemplates(folder: string): [path: string, text: string][] {
  const hi = (side: string) => `print(${JSON.stringify(`[${folder}] ${side} pronto`)})\n`;
  return [
    [`${folder}/default.project.json`, robloxProject(folder)],
    [`${folder}/src/server/Main.server.luau`, hi("servidor")],
    [`${folder}/src/client/Main.client.luau`, hi("cliente")],
    [`${folder}/src/shared/Config.luau`, "return {}\n"],
  ];
}

/** Arquivos que a sala nova ganha, conforme o tipo (undefined = HTML5, as salas antigas). */
export function roomTemplates(kind: string | undefined, roomName: string): [path: string, text: string][] {
  if (kind === "roblox") {
    return [
      ["CLAUDE.md", ROOM_CLAUDE_MD_ROBLOX],
      ["GAME.md", ROOM_GAME_MD_ROBLOX],
      ["MODELOS.md", ROOM_MODELOS_MD],
      ...placeTemplates(placeFolder(roomName)),
    ];
  }
  if (kind === "unreal") {
    // Os scripts do editor (ueScripts) só entram quando a sala já tem o projeto: vão para o Content/Python DELE.
    return [
      ["CLAUDE.md", ROOM_CLAUDE_MD_UNREAL],
      ["GAME.md", ROOM_GAME_MD_UNREAL],
      ["MODELOS.md", ROOM_MODELOS_MD],
    ];
  }
  if (kind === "godot") {
    return [
      ["CLAUDE.md", ROOM_CLAUDE_MD_GODOT],
      ["GAME.md", ROOM_GAME_MD_GODOT],
      ["MODELOS.md", ROOM_MODELOS_MD],
      ...godotProjectTemplates(roomName),
    ];
  }
  return [
    ["CLAUDE.md", ROOM_CLAUDE_MD],
    ["GAME.md", ROOM_GAME_MD],
    ["MODELOS.md", ROOM_MODELOS_MD],
  ];
}
