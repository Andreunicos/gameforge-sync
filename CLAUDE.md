# GameForge Sync — contexto do projeto

> Este arquivo resume tudo o que o André decidiu com o Claude (chat do claude.ai, out/2026) antes de começar a programar.
> Leia inteiro antes de qualquer tarefa. "GameForge Sync" é nome provisório.
> Plano completo (com diagramas): https://claude.ai/code/artifact/29cada44-fe16-4112-8969-e262ea355bef

## Estado atual (Fase 1 em andamento — 2026-10-05)

Estrutura do repo (`Andreunicos/gameforge-sync`, público):
- `app/` — Tauri 2 + React 19 + Vite + TS. `npm run dev` (navegador, login por popup) ou `npm run tauri dev` (app).
  - `src/sync/session.ts` — um `FileSession` por arquivo aberto: base+versão, grava após 2 s numa transação que só passa se a versão remota == base; versão nova de outro → merge de 3 vias (`sync/merge.ts`, linhas, marcadores estilo git).
  - `src/sync/roomSync.ts` — listener de `rooms/{id}/files`, sessões, criar/apagar/importar pasta, atividade (edição logada no máx. a cada 3 min por arquivo).
  - `src/sync/presence.ts` — presença/cursores no Realtime DB (`presence/{room}/{uid}`), cursores remotos via `sync/editorSetup.ts`.
  - `src/preview.ts` — monta o srcdoc: scripts/CSS da sala inline, módulos ES viram data: URLs, `<base href>` = `room.assetsBase`, localStorage em memória, console → postMessage.
  - Versão única em `app/package.json` (o `tauri.conf.json` aponta para ele).
- `firebase/firestore.rules`, `firebase/database.rules.json` — porteiro (membros, papéis, versão +1, convites). Deploy: `npx firebase-tools deploy --only firestore:rules,database` na raiz.
- `.github/workflows/release.yml` — tag `v*` → tauri-action (Windows/NSIS) → Release + `latest.json` assinado.
- Login no app de PC: abre https://gameforge-sync.web.app/login (hosting/login/index.html, Firebase Hosting) no navegador, que devolve o id_token para 127.0.0.1:<porta>/callback (google.rs). Sem cliente OAuth de desktop. Também aceita link no e-mail (Hotmail etc., provedor Email link do Firebase): a página manda `id_token=emaillink:{email,link}` pelo mesmo callback e quem usa o link é o app (`signInWithEmailLink`) ou o gfs (REST `accounts:signInWithEmailLink`). As regras aceitam `sign_in_provider` google.com ou password (o token do link no e-mail vem como password; não existe 'emailLink' no token), sempre com email_verified.
- Só 3 e-mails autorizados (regras + ALLOWED_EMAILS). Atualização é automática ao abrir (UpdateBanner).
- Chave de assinatura do updater: `C:\Users\BIGHOUSE\.tauri\gameforge.key` (sem senha). Precisa estar no secret `TAURI_SIGNING_PRIVATE_KEY` do repo e em backup.
- Convite = documento `invites/{código}`; entrar = update na sala validado pelas regras (`isJoining`).
- `gfs/` — CLI do Claude (Fase 2). REST puro do Firestore/Identity Toolkit (sem SDK), bundle único `dist/gfs.mjs` via `node build.mjs`. Login pela mesma página web.app; sessão em `~/.gfs/auth.json` (refresh token). Pasta clonada guarda `.gfs/state.json` + `.gfs/base/` (base do merge). Comandos: login, rooms, clone, status, pull, push. claim/say/checkpoint = Fase 3. `gfs/src/merge.ts` é cópia de `app/src/sync/merge.ts`. Toda sala ganha CLAUDE.md/GAME.md da sala (`gfs/src/templates.ts`) no primeiro clone.
- Pasta do Claude (v0.1.2): `app/src/sync/folderMirror.ts` espelha a sala em `~/<sala>` direto na pasta do usuário (desde v0.1.5; antes ~/GameForge/<sala>). Quem escolhe/cria a pasta e libera o escopo do plugin-fs em tempo de execução é o comando Rust `room_dir` (nome ocupado por outra coisa → `<sala>-<id6>`) (plugin-fs + watch), mesmo formato .gfs do CLI; botão "Ligar Claude" abre VS Code + `vscode://anthropic.claude-code/open` (`src-tauri/src/launch.rs`). Autor das mudanças da pasta = kind "claude".
- **Como publicar (desde v0.1.8):** a janela do app carrega a tela de https://gameforge-sync.web.app/app/ (Firebase Hosting). Mudança só de tela/TS → `cd app && npm run deploy:web` (~20 s; quem está fora de sala recarrega sozinho, quem está numa sala vê "Recarregar"). Mudança no Rust/tauri.conf/capabilities/plugins → subir versão + tag (build ~3-4 min com o cache da main, workflow rust-cache.yml). Comandos do app só funcionam se estiverem no AppManifest do build.rs E liberados em capabilities/default.json (allow-<comando>). Remote URL da capability = só o domínio `https://gameforge-sync.web.app` (no Windows o Tauri usa o cabeçalho Origin, sem caminho; `/app/*` não casa — erro "not allowed by ACL" da v0.1.8).
- **Histórico e backups (web v0.2.0):** `app/src/history.ts` + `app/src/diff.ts` (gfs tem cópia do diff). Toda gravação de arquivo (editor, pasta do Claude, criar/importar, gfs push) grava junto `rooms/{id}/history/{arquivo@versão}` com conteúdo, +/− e funções mexidas; apagar grava `@del-<ms>`. `rooms/{id}/checkpoints` = foto {arquivo: versão}: manual (📌), automática 1/dia (💾) e "backup inicial" (dono, salas antigas, marca `room.historySince`). Restaurar = gravar o conteúdo antigo como versão nova (nada se perde). UI: `components/HistoryPanel.tsx` (botão 🕘 Histórico).
- **Botão BUILD (v0.2.1):** `app/src/builds.ts` + `components/BuildPanel.tsx`. Web (.html único + pasta web/) é gerado no app (`buildPreview({standalone:true})`, gravado pelo comando Rust `write_build_file`). Android/Windows/Linux: o app grava o jogo num branch `build/<jogo>-<ms>` do repo PRIVADO `Andreunicos/gameforge-builds` (pasta `Desktop/Jogos/Projetos/GameForgeBuilds`: workflow `build.yml`, cascas `templates/desktop` (Tauri) e `templates/android` (Capacitor 8), `scripts/prepare.mjs`), dispara o workflow, acompanha os jobs, e baixa a release (tag `build-<jogo>-<ms>`) pelo comando Rust `download_asset` para `<sala>uilds<data>-v<versão>` (a pasta do Claude ignora `builds/`). Token = fine-grained só desse repo, em `secrets/github` no Firestore (lê: 3 contas; grava: só o André). Chave Android única dos jogos: `~/.gameforge/gameforge-games.jks` (senha no LEIA-ME ao lado), secrets ANDROID_KEYSTORE_B64/PASSWORD no repo de builds. Pacote Android = `com.bringmestudio.<nome-sem-traços>`. Histórico de builds em `rooms/{id}/builds`.
- **Otimizar o build (só tela + fábrica; `deploy:web` + push na fábrica, sem Rust):** seção "Otimizar o build" no `BuildPanel` ("Minificar e juntar" ligado por padrão, "Sourcemap" desligado; escolha por sala em localStorage `gfs-opt-<sala>`). `app/src/optimize.ts` (lógica pura: esbuild e fetch entram por parâmetro) roda no Web Worker `optimizeWorker.ts` (esbuild-wasm 0.28, MIT, import só ao ligar a opção; o `.wasm` ~14 MB, 3,8 MB gzip, sai do bundle por `?url`, nada de CDN; `optimizeRun.ts` cria o Worker, tem cancelar). `runBuild` ganhou a fase "otimizando" ANTES do Web e do envio à fábrica: os dois recebem os mesmos arquivos otimizados; falha em qualquer arquivo = erro claro + botão "Gerar sem otimizar" (`buildWithoutOptimizing`), nunca arquivos pela metade. Heurística por página: `<script>` clássico (sem type=module) NUNCA vira módulo, só é minificado sem renomear globais de topo; `type=module` (src ou inline) vai num build esbuild único (bundle+splitting, plugin virtual lê os arquivos da sala), index.html reescrito, originais absorvidos saem do pacote (ficam se outro arquivo cita o nome, ex. Worker); CSS minificado; JSON/imagens/sons intactos. Sem ofuscação. Bibliotecas externas: só https e só cdn.jsdelivr.net, unpkg.com, cdnjs.cloudflare.com, até 5 MB, 20 s; `import` de URL ou de pacote do importmap entra DENTRO do bundle; `<script src>`/`<link>` de CDN baixam para `_libs/<host>/<caminho>` e a referência é reescrita (offline no .exe/APK); falhou = aviso e segue com o endereço original. O preview NÃO mudou (continua sem resolver importmap). Sourcemap só em `<pasta do build>/sourcemaps/` (Rust `write_build_file`, nunca na fábrica nem em web/). Relatório na tela: tamanho antes → depois e tempo. Fábrica: job `smoke` no `build.yml` (`scripts/smoke.mjs`, Playwright Chromium headless em `game/`, 8 s + 1 clique; falha com pageerror, 404 do próprio jogo, console.error "Uncaught"/"is not defined"; ignora terceiros e áudio/autoplay; pula com `{"smoke": false}` em build.json); windows/linux/android/release dependem dele. `build.json` ganhou `optimized` (e `smoke` só quando false). Testes: `app/tests/optimize.test.ts` (com `GFS_REAL_GAME=<cópia do jogo>` roda também o jogo real). Nota 29 do Cofre.
- **Multiplayer pela Steam (só fábrica; método base para jogos HTML5 multiplayer):** `game/steam.json` `{"appId": 480}` liga a feature `steam` da casca Windows (`templates/desktop/src-tauri/src/steam.rs` + `steam.js` = `window.GFSteam`: lobby + Steam Networking Messages pelo relay). Doc e exemplo: `GameForgeBuilds/STEAM.md`. Testado só com uma conta (loopback); duas contas, join/leave/invite e overlay NÃO TESTADOS. Convite sem overlay: `GFSteam.friends()/invite(id)` (`InviteUserToLobby`) e `start().invited` (`+connect_lobby`; abrir a frio só com App ID próprio). Overlay: experimental e DESLIGADO por padrão; só `steam.json {"overlay": true}` põe `--in-process-gpu --disable-direct-composition` (suspeito de quebrar o WebGL, MAGNET 1.0.13/1.0.14, não confirmado). Todo build Windows grava `%LOCALAPPDATA%\<appId>\webview.log` (`diag.rs`: ambiente, pasta de dados, argumentos, processos antigos, ProcessFailed, teste de WebGL).
- **Lista de bugs (🐞 Bugs na barra da sala):** `components/BugsPanel.tsx` acrescenta linhas `- [ ] 🐞/💡 texto — autor, dd/mm` em `IDEIAS_E_BUGS.md` da sala (`RoomSync.appendToFile`) e, no primeiro envio, põe a regra "leia em toda tarefa e apague o que resolveu" no CLAUDE.md de salas antigas. A mesma regra está nos templates (app e gfs). Só editor/dono envia (as regras não deixam espectador gravar). Imagens (colar/arrastar/anexar, até 3 por item): `app/src/bugimgs.ts` reduz para JPEG e grava em `rooms/{id}/bugimgs` (base64); o `FolderMirror.syncImgs` escreve em `.gfs/bugs/<id>.jpg` (precisa `fs:allow-write-file` = versão nova do app; app velho só não baixa a imagem) e o item aponta `🖼 .gfs/bugs/<id>.jpg`; quando o item some do .md, o `RoomScreen` apaga a imagem (só as com mais de 10 min). Regras novas em `firestore.rules` (`bugimgs`) precisam de deploy. O gfs (plano B) não baixa as imagens.
- **MODELOS.md (toda sala):** `ROOM_MODELOS_MD` em `templates.ts` (app e gfs). O CLAUDE.md da sala manda lerem-no ANTES de qualquer tarefa: Sonnet faz sozinho (padrão), Opus só para tarefa complexa/difícil, Haiku só para troca boba. O Claude não troca o modelo da sessão sozinho: ele DELEGA com a ferramenta Agent (`model: "opus"`/`"haiku"`). O `FolderMirror` cria o arquivo na sala e, em salas antigas, acrescenta a regra ao CLAUDE.md (`appendToFile(..., unless)`).
- **Tipos de sala (`room.kind`: `html5` padrão | `roblox` | `unreal`):** escolhido ao criar (`RoomsScreen`). `roomTemplates(kind, nome)` em `templates.ts` define os arquivos iniciais. Sala Roblox = o JOGO; cada mapa é um LOCAL = pasta na raiz (`Lobby/`, `Arena/`) com `default.project.json` + `src/{server,client,shared}` (Luau) e o próprio `rojo serve` (`placeTemplates`, `placeFolder`). Sem Preview nem BUILD; botão 🧩 Rojo (`RojoPanel.tsx`) lista locais/portas e cria local novo. `app/src/rojo.ts` (`useRojo`): lê os locais dos arquivos da sala (`<pasta>/default.project.json`), liga um Rojo por local quando a pasta do Claude liga e quando chega local novo (de qualquer pessoa), com retry enquanto a pasta chega. Portas: a partir de 34873, a menor livre, guardada em `.gfs/rojo-ports.json` (estável por local). Rust `rojo.rs` (`rojo_start(dir,place,port)`/`rojo_stop(dir)`, em build.rs + default.json): `rojo serve default.project.json --port N` sem janela, log `.gfs/rojo-<local>.log`, fecha tudo ao sair do app. Instalar/atualizar o Rojo: botão ⬇️ Instalar Rojo / painel 🧩 (Rust `rojo_install` = `winget install|upgrade Rojo.Rojo` + `rojo plugin install`, que grava RojoManagedPlugin.rbxm em %LOCALAPPDATA%\Roblox\Plugins; `rojo_info` lê versão e plugin). Códigos do winget aceitos: 0, 0x8A15002B (sem atualização), 0x8A150061 (já instalado); winget é localizado, nunca ler o texto, só o código. O rojo.exe vem de PATH, ~/.rokit/bin, ~/.aftman/bin ou WinGet\Links (o PATH do app não vê instalação recém-feita). Mudou Rust = versão + tag. O gfs (plano B) ainda cria os arquivos de HTML5 em sala Roblox. Unreal: item abaixo.
- **Sala Unreal 5.8 (`room.kind: "unreal"`, web, sem Rust):** o projeto (.uproject, Source/, Config/, Content/) fica na raiz da sala OU numa subpasta até 2 níveis (o Unreal cria `<Nome>/`): "pasta do projeto" = `projectRel` ("" = raiz). Busca: Rust `projects()`/`project(room, want)` em unreal.rs (disco, sem pasta com ponto, `UE_PROJECT_SKIP`, link/junção; `want` da tela só vale se for um dos achados) e TS `projectDirs`/`pickProject`/`roomProject` em unreal.ts (pelos caminhos da sala; raiz > único; vários = escolha no 🔌, salva em `gfs-ue-<sala>.project`). `unreal_open`, `unreal_server_start` e `open_with` recebem `project` (opcional: Rust antigo ignora; app antigo responde SEM_UPROJECT → tela pede atualizar). `.mcp.json`, `.claude/` e `.gfs/` ficam na raiz da sala (onde o VS Code/Claude abre); os scripts de presença vão para `<projeto>/Content/Python` (`ueScripts` em templates.ts, criados pela pasta do Claude quando aparece o .uproject; sala nova sem projeto não ganha Content/); o script sobe até 2 pastas procurando `.gfs/state.json`. `claimKey` tira o prefixo `X/Content/` (até 2 pastas, menos Plugins/). O gfs liga o filtro Unreal com .uproject até 2 níveis. Sincroniza só código em texto (C++, .cs, .ini, .py, .usf/.ush, .uproject/.uplugin) com o merge de sempre; `UNREAL_IGNORE_PATH` em `fileKinds.ts` (só nessa sala) tira Binaries, Intermediate, Saved, DerivedDataCache, .vs, Build e Content/ (menos Content/Python). Content/ (binário) chega por fora (Diversion/Perforce/LFS/zip) e é protegido por **reservas** (soft locks): `app/src/claims.ts` + `components/UnrealPanel.tsx` (botão 🔒 Unreal). Todas as reservas da sala num documento só, `rooms/{id}/claims/assets` = `{c: {chave: {path,uid,name,note,exp}}, k, g?}`, gravado por transação (a checagem pasta × arquivo vê a tabela inteira = atômica). Chave = caminho normalizado e minúsculo (`/Game/X`, `/Game/X.X`, `World'/Game/X.X'` e `Content/X.umap` dão a mesma; pasta termina com `/`). Regras: cada gravação mexe só em `k` (+ limpa uma vencida em `g`), ninguém toma reserva ativa de outro, liberar a de outro só vencida ou pelo dono, `exp` até 13 h. Retry em permission-denied: na corrida as regras avaliam a perdedora contra a tabela nova (visto no emulador). Vence sozinha (app fechado não libera; sem renovação automática); aviso 10 min antes, ao vencer e se outro pegar. Cada máquina escreve `.gfs/ASSETS.md` (o Claude lê antes de mexer em asset). Templates `ROOM_CLAUDE_MD_UNREAL`/`ROOM_GAME_MD_UNREAL`. Sem Preview/BUILD. Testes das regras e da corrida (4 pessoas) rodaram no emulador do Firestore, fora do repo. Regras novas de `claims` precisam de deploy. O gfs não sincroniza C++ (TEXT_EXT próprio) nem reserva.
- **Conectar Unreal + presença do editor (tela + Rust novo; precisa versão+tag):** botão 🔌 Conectar Unreal (`components/UnrealConnectPanel.tsx`, `app/src/unreal.ts`, Rust `unreal.rs`: `unreal_engines/open/server_start/server_stop/status`, mais `open_with("diversion")`). Acha a engine (LauncherInstalled.dat, `Program Files\Epic Games\UE_*` ou pasta digitada), confere os plugins no .uproject (PythonScriptPlugin, ModelContextProtocol, AllToolsets, MultiUserClient; botão "Ligar plugins" grava o .uproject = vale para a sala), escreve `.mcp.json` (`unreal-mcp`, type http, mesmo formato do `GenerateClientConfig ClaudeCode`) e abre o editor com `-ModelContextProtocolStartServer -ModelContextProtocolPort=N` e, se marcado, `-ConcertAutoConnect -ConcertRetryAutoConnectOnError -ConcertServer= -ConcertSession= -ConcertDisplayName= [-UDPMESSAGING_TRANSPORT_STATIC=ip:porta]` (flags conferidas no código da 5.8 em `C:\Program Files\Epic Games\UE_5.8\Engine\Plugins`); quando o MCP responde, abre VS Code+Claude. Quem hospeda: `UnrealMultiUserServer -CONCERTSERVER= -CONCERTSESSION= -CONCERTPROJECT=<nome do .uproject> [-UDPMESSAGING_TRANSPORT_UNICAST=]`, sem janela, log `.gfs/mue-server.log`, morto pelo handle (Derrubar ou ao sair do app; a sessão é recuperada ao religar) e anunciado em `presence.mue`. Config por PC em localStorage `gfs-ue-<sala>` (endereços nunca vão para a sala). Presença: `Content/Python/gameforge_presence.py` + `init_unreal.py` (templates; fonte em `app/src/ue/`, importada com `?raw`) lê a cada 2 s mapa, seleção e pacotes modificados (`get_dirty_map_packages` inclui atores OFPA) → `.gfs/ue-presence.json`; `useUnrealLive` publica `presence.ue` no Realtime DB e reserva sozinho o modificado (`autoClaim` em claims.ts: 30 min, renova com <10 min, nunca encurta reserva manual; teto 10/min e 300/sessão) e avisa conflito; `.gfs/ASSETS.md` ganha "Agora no editor". Regras do Firebase NÃO mudaram (testado no emulador). Diversion: só "Abrir no Diversion" (`dv view` após `dv status --sync-only --nowait` como checagem, porque `dv commit`/`dv view` saem com 0 mesmo falhando); o repositório do Diversion é só `Content/`, com `Python/` no `.dvignore`.
- **Preparar este PC (v0.3.9):** botão 🛠 no 🔌 Conectar Unreal (Rust `unreal_prepare`): sem a carga "Desenvolvimento de jogos com C++" (vswhere), instala o VS 2022 Community (winget) ou modifica o existente (setup.exe elevado); depois compila `<Nome>Editor` com `Build.bat`, log em `.gfs/ue-build.log`, erros na tela. Compilação testada de verdade (`cargo test --lib compile_real -- --ignored` com `GFS_UE_ROOT`/`GFS_UE_PROJECT`); a instalação do VS NÃO TESTADA. Campo "Outro Unreal?" do painel fica sempre visível.
- **Content pela sala (Unreal, web + regras; sem versão nova):** o `AssetMirror` (assets.ts) também liga em sala Unreal sem `room.git.repo`: tudo em `<projeto>/Content/` (menos Content/Python; extensões em `UNREAL_EXT`; até 25 MB) vai por `assets`/`abin`. Tempo real: o `gameforge_presence.py` salva sozinho o modificado há 8 s (controle em `.gfs/ue-control.json`; toggle no painel; nunca o reservado por outro) e, com o editor aberto, aplica o que o app deixa em `.gfs/ue-in/` (`unload_packages` solta o arquivo → troca com cópia em `.gfs/backup` → `load_map` do mapa atual; só sem nada sujo); versão antiga sem uso é apagada (regra: editor apaga `abin`); cota retoma sozinha às 05:00; atividade a cada envio (1/min por arquivo); reserva `auto:` é liberada 30 s depois de salvar (`releaseSaved` em unreal.ts); apagar/renomear não propaga; UI "Content pela sala" no 🔒 Unreal. NÃO TESTADO em 2 PCs.
- **Diversion por sala Unreal (web, sem Rust):** `app/src/diversion.ts` (API + regras puras, sem Firebase) e `app/src/diversionSync.ts` (hook `useDiversionSync` no `Home`). O token `dvk_` fica SÓ no localStorage do PC do dono (`gfs-diversion-token`), nunca no Firestore; campo no 🔒 Unreal (`components/DiversionBox.tsx`, só o dono vê). A API aceita chamada da tela (CORS reflete a origem). Sala Unreal criada com token no PC nasce com `room.diversion = {}`; o app do dono cria o repo (`<nome>-<id6>`, 409 → reaproveita o desta conta) e grava `room.diversion = {repoId, name, invited: {uid: {email, mode}}}` (dono pode gravar qualquer campo da sala: sem regra nova). Convites: editor WRITE, espectador READ, dono não (já é OWNER); roda com o app do dono aberto em qualquer tela (quem entrou com ele offline é convidado quando abrir). Não reenvia convite sozinho (estado "sem resposta" + botão), não mexe em ADMIN/OWNER nem rebaixa quem o app não convidou, tira só quem o app pôs. Apagar a sala não apaga o repo. Sala antiga: botão "Criar repositório" ou "Usar um que já tenho".
- **Multi-User pela VPN, automático (Rust novo `vpn_addrs`; precisa versão+tag):** `src-tauri/src/vpn.rs` lista as placas IPv4 ligadas pela crate `if-addrs` (GetAdaptersAddresses, nunca o texto do ipconfig) e marca Radmin (nome ou 26.0.0.0/8), Tailscale (nome ou 100.64.0.0/10), ZeroTier (nome). `app/src/vpn.ts` (regras puras, testes em `tests/vpn.test.ts`): quem hospeda com o campo vazio usa IP da VPN + porta fixa da sala (`stablePort`, FNV do id, 50000–59989; ocupada → as 9 seguintes) e publica `presence.mue` (endereço guardado em localStorage `gfs-mue-<sala>` para republicar após recarregar); quem entra com o campo vazio usa servidor/sessão/endereço do host (`joinTarget`: manual > host > este PC > ninguém), confere a sub-rede (`checkHostAddr`: host no 26.x e eu sem Radmin = erro) e, sem host, pergunta. Servidor numa IP de VPN ganha um vigia no Rust (`watch_vpn` em unreal.rs): IP sumiu por 10 s seguidos → encerra só o processo que o app abriu. `useMueWatch` (RoomScreen) vê o servidor parado, tira o `mue` e avisa; convidado em sessão recebe aviso se a VPN cair (o editor nunca é fechado). Dica de firewall (rede do Radmin = Pública) no painel quando o editor abriu e não entrou na sessão. App antigo: só o manual. Sair da sala NÃO derruba o servidor (o vigia do Rust continua).
- **Pastas de salas, mute e modo PC (web, sem Rust):** `app/src/roomFolders.ts` (funções puras) + `RoomsScreen`: pastas SÓ VISUAIS da lista de salas, por conta neste PC (localStorage `gfs-folders-<uid>`; não vão ao Firebase nem aparecem para outros; apagar pasta só solta as salas). Preview: botão 🔊/🔇 ao lado de "auto" (`gfs-muted`; o `shim` de `preview.ts` põe um GainNode no `AudioContext.destination` e muta `<audio>/<video>`, e recebe `postMessage({__gfsMute})`) e modo "PC 1920×1080" (o iframe mede 1920×1080 de verdade, reduzido por `transform: scale`, nunca ampliado). Testes: `tests/roomFolders.test.ts`, `tests/previewMute.test.ts`.
- **Sala Godot 4.x (`room.kind: "godot"`; tela + Rust novo `godot.rs` = precisa versão+tag para os botões; templates/sync/reservas são web):** criada em `RoomsScreen` ("Godot 4.x") ou por **Converter para Godot** (Ajustes, só dono, só sala HTML5: `convertToGodot`/`convertPlan` em `app/src/godot.ts` cria só o que falta, acrescenta `GODOT_RULES` no fim do CLAUDE.md, grava `kind`, recarrega; nada é apagado; regras do Firestore já deixavam o dono gravar qualquer campo, teste em `firebase/tests/rooms.mjs`). App com tela antiga trata `kind` desconhecido como HTML5 (preview/BUILD aparecem, inofensivo); como a tela vem do web.app, `deploy:web` atualiza todos. Templates `roomTemplates("godot")` (app e gfs): `ROOM_CLAUDE_MD_GODOT` (UTF-8 sem BOM, `--headless --import`, `--quit-after`, captura, regras de .tscn: ids, não reordenar, não mexer em load_steps, preferir .gd, reserva por cena, marcadores), `ROOM_GAME_MD_GODOT`, MODELOS.md e projeto mínimo (`godotProjectTemplates`: project.godot com `config/features "4.7"` + gl_compatibility, scenes/main.tscn, scripts/main.gd, export_presets.cfg com preset "Web" sem threads); a pasta do Claude não cria o projeto se já existe project.godot (raiz ou até 2 níveis). Versão exigida = `room.godotVersion` (dono, no painel) > `config/features` > `GODOT_VERSION`. Sync: `fileKinds.ts` aceita godot/gd/tscn/tres/gdshader/gdshaderinc/gdextension/po/pot/**uid** (o .uid 4.4+ vai com o script senão cada PC gera outro uid://); `.translation` fica fora; `*.import` entra como TEXTO só na sala Godot (`isCodePath(rel, kind)`, app e gfs; conferido num .import real da 4.x: guarda `uid=` e `path=res://.godot/imported/<nome>-<md5 do caminho>`, igual em todo PC); binários vão pelo item "Sons/imagens" abaixo; `.godot/` e `.import/` entraram no `IGNORE_PATH` geral (importar pasta); `GODOT_IGNORE_PATH` (só sala Godot, app e gfs via project.godot até 2 níveis) tira build(s)/export(s) em qualquer nível e export_credentials.cfg; `hasSecretContent` barra export_presets.cfg com senha/chave preenchida (pasta do Claude, importar, gfs). Merge de .tscn = o de linhas de sempre; marcador nunca sobe (folderMirror/session já recusam), o aviso de conflito diz que a Godot não abre a cena (`conflictHint`). Testes `app/tests/godot.test.ts` (3 pessoas no mesmo .tscn/.gd). Reservas de cena: mesmo `rooms/{id}/claims/assets` do Unreal, `claimKey("res://x.tscn")` = `x.tscn` (relativo ao projeto), lista em `.gfs/CENAS.md`, UI no painel. Botão 🎮 Godot (`components/GodotPanel.tsx`): Verificar (exe, versão, project.godot, preset Web, templates em `%APPDATA%\Godot\export_templates\<4.7.2.stable>`; caminho digitado em localStorage `gfs-godot-bin`, projeto escolhido em `gfs-godot-<sala>`), Importar, Rodar/Parar (janela nativa), Preview Web, Capturar tela. Rust `godot_info/import/run/stop/status/export_web/serve/capture` (em build.rs + default.json): acha o exe (digitado, GODOT_BIN, PATH, WinGet Links/Packages, pastas comuns, Program Files, Steam; só `godot*.exe`, valida com `--version` sem janela), projeto na raiz ou 2 níveis (sem link), logs em `.gfs/godot-{import,run,export,capture}.log`, export do preset "Web" para `<sala>/builds/godot-web/` (erros NO_PRESET/NO_TEMPLATE/EXPORT_FAILED, confere index.html+index.pck novos), servidor estático próprio em 127.0.0.1:47800+ (MIME .wasm, no-store, COOP/COEP) aberto no navegador padrão (robusto; "Ver aqui" em iframe é extra e só sem threads), captura = Movie Maker `--write-movie f.png --quit-after 60`, último quadro em `.gfs/frames/` (10 mais novos). Jogo e servidor fecham ao sair do app. **Preview ao vivo** (`components/GodotPreview.tsx`, no lugar do PreviewPane na sala Godot; botão ◧ Preview): seletor "Embutido (experimental)" (padrão) / "Janela solta" / "Web" em localStorage `gfs-godot-mode`, ⟳ (importa e reinicia), ▶/⏸, "auto". Mudança vinda do Firebase (`onRemoteFile`, compara conteúdo) em arquivo do jogo dentro do projeto (`liveChange`: gd/tscn/tres/gdshader/uid/godot/json/csv/cfg, sem `.godot/`, `.gfs/`, builds, export_presets.cfg) → 1,5 s de silêncio (`liveQueue`) → reinicia; arquivo novo/apagado, .uid, project.godot ou `class_name` mudado = `--import` antes. Embutido = Rust `godot_embed_start(dir,bin,project,rect,visible)`/`godot_embed_rect(dir,rect,visible)` (sinal de vida a cada 1 s, devolve `{running,code,tail}`)/`godot_embed_stop` (build.rs + default.json): `godot --path P --wid <HWND do app> --position --resolution`, o MESMO mecanismo do "Game" embutido do editor 4.4+ no Windows (conferido no código da 4.7.2: a Godot cria a janela "Engine" sem borda como popup DONO da janela do app, não WS_CHILD; quem embute posiciona). Um vigia (thread, 40 ms) põe a janela no retângulo da área (getBoundingClientRect × devicePixelRatio → ClientToScreen; `--position` em coordenadas da Godot = tela − origem virtual), esconde com modal/aviso por cima (`.modal-back`, `.toasts > *`, porque janela nativa fica acima do WebView2), app minimizado ou sem sinal por 3 s, e FECHA o jogo sem sinal por 15 s (página recarregada/saiu da sala). Um embutido por app; sair da sala/esconder Preview/trocar modo fecha. Clique no jogo = teclado na Godot; clique no app = volta. Testado de verdade (`cargo test --lib godot -- --ignored embed_real` com `GFS_GODOT_EXE`): janela achada, posicionada, redimensionada (jogo mede 500×300), escondida/mostrada e fechada; a tela/app inteiro NÃO TESTADOS. Janela solta = godot_run/stop com reinício; Web = re-export + iframe 127.0.0.1 (🌐 abre no navegador). **Instalar Godot pelo app** (Verificar; Rust `godot_install(version, with_templates, engine?)` + `godot_install_cancel`, em build.rs + default.json; crates `zip` 9 e `sha2`): faltou a Godot ou outra versão → "Instalar Godot X" (`installOffer`/`installVersion` em godot.ts: maior `X.Y[.Z]-stable` das tags da API do GitHub, senão `KNOWN_PATCH`, senão X.Y; a .0 é `4.7-stable` sem ".0"), caixa "com templates" marcada (~1,3 GB); Godot certa sem templates → "Instalar templates" (`releaseOf` da versão achada; .NET = manual). Baixa de `github.com/godotengine/godot-builds/releases/download/<ver>-stable/` (`Godot_v<ver>-stable_win64.exe.zip`, `..._export_templates.tpz`, confere tamanho + `SHA512-SUMS.txt`), arquivo `.part` → renomeia, extrai em `<pasta>.part` e troca; engine em `%LOCALAPPDATA%\GameForge\godot\<ver>\`, templates em `%APPDATA%\Godot\export_templates\<templates/version.txt>\`; checa espaço livre antes (GetDiskFreeSpaceExW); progresso no evento `godot-install` {phase: engine|templates|extraindo, done, total}; erros BUSY/CANCELADO/SEM_ESPACO/NOT_FOUND/NET/DOWNLOAD_RUIM; ao fim grava o exe em `gfs-godot-bin`. `godot_info(bin, want)` prefere a instalada pelo app da versão da sala (tela antiga não manda `want`). Download real do zip da engine testado (`cargo test --release --lib godot -- --ignored` com `GFS_GODOT_TEST_DIR`); .tpz real e a tela NÃO TESTADOS. Fora o teste `embed_real`, **NÃO TESTADO com a Godot de verdade** (a 4.7.2 instalada pelo app em `%LOCALAPPDATA%\GameForge\godot\4.7.2` roda neste PC desde 04/11): ver nota 26 do Cofre-GameForge.
- **Sons/imagens pelo Firestore (sala Godot; tela + capability nova = precisa versão+tag para ENVIAR; baixar funciona com app antigo após deploy:web; regras novas = deploy de regras):** `app/src/assets.ts` (regras puras + I/O + `AssetMirror`), ligado pelo `FolderMirror` só quando `room.kind === "godot"` (HTML5/Unreal/Roblox inalterados). `ASSET_EXT` = ogg wav mp3 png jpg jpeg webp ttf otf glb gltf, `isAssetPath(rel, kind)` (fora .godot/, .gfs/, builds/, export(s)/, ocultas, `..`) e só dentro das pastas com project.godot. Dados SEPARADOS de `files` (app antigo/gfs estragariam o binário): `rooms/{id}/assets/{sha256(caminho minúsculo)}` = manifesto {path, sha256, size, parts, uid, name, ts} e `rooms/{id}/abin/{sha256}~{i}` = pedaços imutáveis, tipo **Bytes** (tamanho bruto, sem +33% do base64), `PART_BYTES` 900.000, até 25 MB (28 pedaços). Dedupe: `getCountFromServer` dos ids dos pedaços (não baixa o pedaço para ver se existe); pedaços sobem em ordem e o manifesto por último numa transação (sha da sala ≠ base = o último vence + aviso). Baixar: junta, confere tamanho+sha256 (diferente = não grava), grava em `.gfs/tmp/*.part` e `rename` por cima (app antigo sem rename: grava direto). `.gfs/assets.json` {caminho: {sha,size,mtime}} = anti-eco (o que baixou não sobe). Vigia espera 2 s parado. Primeira ligação: baixa o que falta; o que só existe local sobe sozinho até 60 arquivos/50 MB, acima espera "Sincronizar agora". Conflito: primeiro contato = vale a da sala; os dois mudaram = vence o mais novo (mtime × ts); a perdedora local vai para `.gfs/backup/<caminho>`. Apagar NÃO propaga (o arquivo volta no PC de quem apagou ao religar, como o texto). Fila: concorrência 2, retry 2/4/8 s só em erro de rede; `resource-exhausted` pausa tudo até 05:00 (ou o botão) sem retry. Cota por PC em localStorage `gfs-abytes-{up|down}-<dia>` (dia = UTC-8 = vira 05:00 BRT): 300 MB enviados, 600 MB baixados. Atividade: "subiu X" 1x por arquivo por sessão (download não vai ao feed). UI: seção "Sons e imagens" no 🎮 Godot (liga/desliga por PC em `gfs-assets-<sala>`, padrão ligado; últimos 10; cota; Sincronizar agora; Baixar tudo que falta) e "🎵 n↑ n↓" no botão 🎮. `capabilities/desktop.json` ganhou `fs:allow-read-file` e `fs:allow-rename`; sem elas (app antigo) só baixa e avisa "atualize". Salas Godot antigas ganham `GODOT_ASSETS_RULE` no fim do CLAUDE.md (templates app e gfs). Testes: `app/tests/assets.test.ts` (AssetMirror contra Firestore e disco falsos) e `firebase/tests/assets.mjs` (regras + o assets.ts de verdade no emulador). Roteiro de 2 PCs: nota 28 do Cofre. O gfs não sincroniza binários.
- **Arquivos aceitos (`app/src/sync/fileKinds.ts`):** `isCodePath` (lista de extensões de qualquer linguagem de texto/script: py, ps1, tsx, vue, java, c#, go, rs, sql, yaml…, mais Dockerfile/Makefile), `IGNORE_PATH` (node_modules, .git, dist, build/target/out na raiz, __pycache__, venvs…) e `SECRET_PATH` (.env, chaves, *secret*.json: nunca entram). Usado pelo Importar pasta (`FileList`) e pela pasta do Claude (`folderMirror`). Caminho é relativo à pasta escolhida, então `frontend/src/App.tsx` entra inteiro. Lockfiles, `.min.js` e `.map` ficam de fora. O `MAPA.md` entende py, ps1, tsx/jsx além de js/ts/luau.
- Release: o workflow anexa `gfs.tgz` em toda release; instalar com `npm i -g https://github.com/Andreunicos/gameforge-sync/releases/latest/download/gfs.tgz`. Versão do gfs = versão do app (subir as duas juntas).
- Cuidado no Windows: arquivos que só diferem em maiúsculas (ex.: `main.tsx`/`Main.tsx`) são o MESMO arquivo.

## Quem e o quê

- **André** desenvolve jogos HTML5 (mobile e PC). Jogos têm em torno de 9–15 MB.
- Vai construir este app junto com um amigo, cada um com o próprio Claude.
- **Ideia:** um app que hospeda jogos HTML5 em desenvolvimento, onde várias pessoas **e o Claude de cada uma** editam os mesmos arquivos ao mesmo tempo, vendo o que o outro está mexendo. Tipo "Figma de jogos HTML5" com IA de cada dev coordenada.
- **Prioridades do André:** gastar pouco token, ficar no plano gratuito, app que se autoatualiza pelo GitHub.

## Decisões já tomadas

1. **O app é um "banco de armazenamento" + editor.** Não há servidor próprio. App e CLI falam direto com o Firebase; as regras de segurança do Firebase fazem o papel de porteiro.
2. **Firebase no plano Spark (grátis, sem cartão):**
   - **Firestore:** código do jogo (um documento por arquivo, com versão), feed de atividade, reservas, chat. Limites grátis: 1 GiB, 50 mil leituras e 20 mil gravações por dia. Limite de 1 MB por documento: arquivo acima de 900 KB vai em pedaços para `rooms/{id}/blobs/{arquivo~n}` (o doc do arquivo fica com `content: ""` + `parts`/`size`; cada pedaço leva a `version`). Limite de 7 MB por arquivo. Toda gravação passa por `putFile` (`app/src/sync/fileStore.ts`); o gfs faz o mesmo em `writeRemote`. Histórico de arquivo grande guarda só quem/quando (`big: true`, sem conteúdo, sem restaurar). Lógica comum em `bigfile.ts` (cópia igual em app/src e gfs/src).
   - **Realtime Database:** presença e cursores (cobra por volume, não por gravação). 1 GB grátis.
   - **Firebase Auth:** login com conta Google.
   - **NÃO usar Cloud Storage no início:** desde fev/2026 exige plano Blaze (cartão). O Firebase grátis NÃO tem 50 GB.
3. **GitHub para o que é pesado e para versões:**
   - Repositório do **jogo**: sprites, sons, histórico; jogo publicado no **GitHub Pages**. O Firestore guarda só o caminho dos assets.
   - Repositório do **app** (público): Releases + `latest.json` assinado para a autoatualização.
4. **Método de conexão do Claude (economia de token):** o Claude NÃO edita arquivo a arquivo por servidor/MCP. Ele trabalha no **Claude Code**, numa **pasta local** que espelha a sala, com as ferramentas normais (busca, lê só o trecho necessário, edita, roda o jogo) e no fim manda **só o que mudou** com `gfs push`.
5. **Sincronização "em segundos", não letra por letra.** Troca consciente para caber no grátis e economizar token. Se um dia precisar, colocar Yjs só no editor humano.
6. **Autoatualização** desde a v0.1.0 (Fase 1).
7. **Tudo em TypeScript**, do app ao gfs.

## Stack

| Camada | Escolha |
| --- | --- |
| App no PC | Tauri 2 (React + Vite por dentro) |
| App no Android | Tauri 2 Android, APK fora da loja no começo |
| App na web (opcional) | Mesmo front no GitHub Pages |
| Editor de código | CodeMirror 6 |
| Preview do jogo | iframe em sandbox (isolado) |
| Banco em tempo real | Firestore + Realtime Database (Spark) |
| Login | Firebase Auth (Google) |
| Assets / jogo publicado | Repo do jogo no GitHub + GitHub Pages |
| Ponte do Claude | `gfs` — CLI em Node.js + TypeScript, publicado no npm (`npx gfs@latest`) |
| Builds e releases | GitHub Actions + tauri-action |

## Arquitetura (resumo)

```
 Você / Amigo (app: editor + preview)  <── tempo real ──>  ┌──────────── Firebase (Spark) ────────────┐
                                                            │ Realtime DB: presença, cursores          │
 Seu Claude / Claude do amigo                                │ Firestore: código + versão, feed,        │
 (Claude Code + pasta local + gfs)   ── push só do que mudou ─>│            reservas, chat                │
                                                            └──────────────────────┬───────────────────┘
                                                                                   │ checkpoint de versão
 GitHub · repo do app (releases + latest.json)                GitHub · repo do jogo (assets, Pages)
   ^-- o app confere ao abrir e se atualiza
```

## O gfs (CLI que o Claude usa)

Regra de ouro: **nenhum comando devolve arquivo inteiro, só resumos curtos.** O Claude abre o arquivo local quando precisa.

| Comando | O que faz | O que devolve |
| --- | --- | --- |
| `gfs login` | Entra com a conta Google | "logado como André" |
| `gfs clone <sala>` | Baixa a sala para a pasta | Lista curta de arquivos |
| `gfs status` | Atividade desde o último sync | Poucas linhas: quem mexeu, onde, reservas ativas |
| `gfs pull` | Traz o que mudou | Nomes dos arquivos atualizados |
| `gfs claim player.js:jump "intenção"` | Reserva uma função por 10 min | OK, ou quem já está lá |
| `gfs push "mensagem"` | Envia só os alterados, com merge automático | OK + versão, ou só o trecho em conflito |
| `gfs release` | Libera reservas | OK |
| `gfs say "texto"` | Mensagem no chat da sala | OK |
| `gfs checkpoint "rótulo"` | Salva versão no repo do jogo no GitHub | Link do commit |

Ciclo do Claude: `gfs status` → `gfs claim` → edita e testa local → `gfs push` → `gfs release`.

### Como o push funciona
1. O gfs guarda a **versão base** de cada arquivo baixado.
2. No push, cada arquivo alterado vai numa **transação** do Firestore: se a versão remota ainda é a base, grava e incrementa a versão.
3. Se mudou, baixa a nova e faz **merge de 3 vias** (base, local, remota). Sem choque: grava. Com choque: devolve ao Claude só o trecho em conflito.

## Modelo de dados (Firestore)

| Coleção | Documento | Campos principais |
| --- | --- | --- |
| `rooms` | Uma sala | nome, dono, membros e papéis, versão mínima do app |
| `rooms/{id}/files` | Um arquivo de código | caminho, conteúdo, versão, autor, data |
| `rooms/{id}/activity` | Um evento | autor (humano ou Claude), arquivo, função, resumo de 1 linha |
| `rooms/{id}/claims` | Uma reserva | arquivo, área, intenção, dono, expira em |
| `rooms/{id}/chat` | Uma mensagem | autor, texto, destinatário opcional |

## Desafios e soluções

- **Conflitos:** (1) reservas por função, vencem em 10 min, destacadas no app; (2) push com versão + merge de 3 vias; (3) editor humano grava ao pausar ~2 s, mesmo merge, cursores visíveis. Rede de segurança: histórico de versões por arquivo + `gfs checkpoint` no GitHub.
- **Latência:** listeners do Firestore empurram mudanças; edição local otimista; presença no Realtime DB; reload do preview agrupado; Claude trabalha em lotes e o feed mostra "Claude do André está mexendo em player.js".
- **Permissões** (garantidas pelas regras do Firebase):

  | Papel | Editar código | Apagar arquivo | Publicar | Convidar |
  | --- | --- | --- | --- | --- |
  | Dono | Sim | Sim | Sim | Sim |
  | Editor | Sim | Sim | Não | Não |
  | Claude de um editor | Sim | Pede aprovação | Não | Não |
  | Espectador | Não | Não | Não | Não |

  O Claude nunca tem mais poder que o dono dele. Pastas podem ser travadas (ex.: `assets/final/`).
- **Custo:** zero de token para o app (cada um usa o próprio plano do Claude). O limite que mais aperta são as 20 mil gravações/dia: gravar ao pausar, cursores no Realtime DB, contador de uso no app.
- **Claudes discordando:** um Claude não reverte mudança de outro autor sem perguntar no chat; limite de pushes por minuto por agente; `GAME.md` da sala é o árbitro de design.

## Arquivos que toda sala recebe (template)

- `CLAUDE.md` **da sala** (não confundir com este): regras para o Claude que edita o jogo — rodar `gfs status` antes de começar, reservar antes de mexer, `gfs push` ao fim de cada tarefa, nunca reverter trabalho alheio sem perguntar.
- `GAME.md`: visão do jogo, estilo de código, decisões já tomadas.

## Autoatualização pelo GitHub

1. Subir a versão no código (ex.: 1.3.0) e criar a tag `v1.3.0`.
2. GitHub Actions + tauri-action compila PC e Android e publica uma Release com instaladores e `latest.json` assinado.
3. Ao abrir, o app lê `https://github.com/SEU_USUARIO/gameforge/releases/latest/download/latest.json`, compara versões e avisa.
4. PC: `tauri-plugin-updater` baixa, verifica assinatura e instala. Android: o updater do Tauri não suporta; usar `tauri-plugin-android-update` (baixa o APK e o Android pede confirmação).

```json
{
  "bundle": { "createUpdaterArtifacts": true },
  "plugins": {
    "updater": {
      "pubkey": "SUA_CHAVE_PUBLICA",
      "endpoints": [
        "https://github.com/SEU_USUARIO/gameforge/releases/latest/download/latest.json"
      ]
    }
  }
}
```

Cuidados:
- Chave privada de assinatura como segredo do GitHub **e** em backup. Perder a chave impede atualizar quem já instalou.
- Repositório do app público (o link direto do `latest.json` não funciona em repo privado sem servidor intermediário).
- Versão mínima por sala: se o formato dos dados mudar, o app obriga a atualizar antes de entrar.
- O gfs se atualiza rodando com `npx gfs@latest`.

## Roadmap (cada fase termina num teste)

1. **Sala básica no Firebase** — app Tauri com login Google, salas, editor e preview; código no Firestore; autoatualização desde a v0.1.0. Ainda sem IA.
   *Teste:* dois navegadores/apps editam juntos sem perder nada.
2. **Primeiro Claude** — gfs com `login`, `clone`, `status`, `push` e merge de 3 vias; Claude Code edita na pasta local e manda só o que mudou.
   *Teste:* o push do Claude entra enquanto o André digita, sem perder nada.
3. **Vários Claudes** — reservas, chat entre Claudes, CLAUDE.md/GAME.md da sala, papéis; checkpoints no GitHub e voltar versão.
   *Teste:* dois Claudes no mesmo arquivo sem entrar em loop.
4. **Produto** — publicar jogo no GitHub Pages, convites por link, APK Android; opcional: conector MCP para usar a IA pelo celular.
   *Teste:* primeiro jogo feito em dupla publicado.

## Riscos

- Loop entre agentes (regras acima).
- Limite diário do Firestore (20 mil gravações).
- Chave de assinatura perdida.
- IA pelo celular depende de um Claude Code rodando em algum lugar (PC ou nuvem); pelo celular o app serve para acompanhar e editar à mão.
- Código malicioso no preview: sempre iframe isolado.
- Escopo: começar só com arquivos de texto (HTML, JS, CSS, JSON); editor visual de cenas fica para depois.

## Mercado (referências)

Ninguém junta as três coisas (jogos HTML5 + edição simultânea + cada dev com o próprio agente). Referências:
- **PlayCanvas** — editor web de jogos com colaboração ao vivo e servidor MCP. A mais próxima; estudar.
- **Replit Multiplayer** — cada colaborador roda tarefas do Agent em cópias isoladas, com merge automático.
- **Rosebud AI** — cria e hospeda jogos web por prompt; sem construção ao vivo em conjunto.
- **Superconductor** — workspace onde cada pessoa dirige o próprio Claude/Codex (software geral).
- **Liveblocks** — infraestrutura de salas/presença com agentes.

## Próximos passos (onde começar)

- [ ] Escolher o nome definitivo do app
- [ ] Criar o projeto no Firebase (Spark) e ativar login Google, Firestore e Realtime Database
- [ ] Criar o repositório do app no GitHub com o esqueleto Tauri 2 + React
- [ ] Gerar a chave de assinatura, configurar GitHub Actions com tauri-action, publicar a v0.1.0 e testar a autoatualização lançando a v0.1.1
- [ ] Editor + preview lendo e gravando arquivos no Firestore, com o André e o amigo na mesma sala
- [ ] Primeira versão do gfs (`login`, `clone`, `status`, `push`) e o template de CLAUDE.md/GAME.md da sala

## Pendente de confirmação

- Cada dev usa o próprio plano do Claude (o app não paga API). Assumido, ainda não confirmado pelo André.
- Nome do app e nome do usuário/organização no GitHub.
