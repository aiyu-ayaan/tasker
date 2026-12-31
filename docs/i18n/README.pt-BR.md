<div align="center">

<img src="../brand/app-icon.svg" alt="Logotipo do Tasker" width="96" />

# Tasker

Um gerenciador de projetos auto-hospedado com tarefas, marcos, lançamentos, um livro de design e notas.<br />
Possui aplicativos web, desktop e Android nativo que continuam funcionando sem conexão.<br />
Trabalhando sozinho? O aplicativo de desktop também funcionará sem servidor, a partir do próximo lançamento.

[![Último lançamento](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![Licença: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**Download:** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#execute-seu-servidor)

[Todos os downloads](#download) · [Execute seu servidor](#execute-seu-servidor) · [Recursos](#recursos) · [Agentes de IA](#agentes-de-ia) · [Capturas de tela](#capturas-de-tela) · [Desenvolvimento](#desenvolvimento)

**Idiomas:** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · Português (Brasil) · [Bahasa Indonesia](README.id.md) · [العربية](README.ar.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · [Türkçe](README.tr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Italiano](README.it.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Vídeo de lançamento do Tasker: de um chat ao vivo ao aplicativo finalizado" width="288" />

</div>

Faça backup dos seus dados antes de atualizar.

![O plano de um projeto: um lançamento, seu marco e tarefas](../screenshots/web-plan.png)

O servidor é composto por dois contêineres com dois arquivos SQLite e roda em um Raspberry Pi. O cliente web é React, o servidor é
Node com Hono, a edição ao vivo é Rust, o aplicativo desktop é Electron e o aplicativo Android é Kotlin com Compose.

## Início rápido

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

Abra `http://localhost:3000` e crie a primeira conta; ela se torna o administrador. Para outra máquina, imagens prontas
e TLS, consulte [Execute seu servidor](#execute-seu-servidor).

## Recursos

### Planejamento

- Marcos e tarefas aninhados na profundidade que desejar, com status, prioridade, rótulos e marcas
- Lançamentos com canais para marcar e um changelog gerado a partir das tarefas concluídas
- Plano em lista ou cartões, árvore de habilidades e uma linha do tempo que faz previsões com base no seu ritmo
- Dependências entre tarefas, marcos e lançamentos, exibidas como um grafo
- Busca (`/` ou Ctrl+K), desfazer e uma lixeira para restaurar ou esvaziar com um botão

### Escrita

- Um livro de design ao lado das tarefas: seções numeradas, pilares, glossário, perguntas abertas, decisões e catálogos;
  exporte como PDF ou Markdown
- Páginas de notas aninhadas com links para tarefas (`$142`); uma página abre ao lado do plano, uma tarefa ao lado da página
- Markdown com listas de verificação, imagens, arquivos e desenhos do Excalidraw
- Diagramas escritos como texto (Mermaid): fluxogramas, arquitetura, sequências, bancos de dados e mais, em uma aba própria com
  pastas; agentes de IA também podem escrevê-los
- Endereços viram links, com uma pré-visualização da página por trás deles

### Trabalho em equipe

- Compartilhe projetos (escolhendo quais subprojetos um link ou pessoa adicionada vê) ou páginas individuais, e torne-os privados novamente; até 200 pessoas podem escrever em uma página ao mesmo tempo
- As alterações aparecem em todos os dispositivos abertos sem recarregar
- Entre com e-mail e senha, Google, GitHub ou Microsoft, e conecte-os a uma única conta

### Criptografia e backups

- Projetos criptografados: textos, imagens e arquivos são armazenados selados. Tudo funciona neles, exceto «Ask AI»
- Backups de todo o servidor agendados, com aviso quando algum falha ([docs/BACKUP.md](../BACKUP.md))
- Um projeto no seu próprio repositório do GitHub, privado ou público, legível ou criptografado, e sincronizado de volta de lá
  ([docs/GITHUB.md](../GITHUB.md))

## Agentes de IA

O Tasker tem um endpoint MCP. Claude Code, Antigravity, Codex, GitHub Copilot, OpenCode e outros funcionam com projetos, páginas,
tarefas, lançamentos, o livro de design e arquivos, e há um guia para mover uma pasta inteira para dentro. O comando pronto para
cada agente está em **Settings, AI agents**.

O [plugin de agente do Tasker](../../agent-plugin/README.md) adiciona um hook de início de sessão. Ele dá ao
agente as regras para escrever planos, tarefas, decisões e documentos no Tasker. No Claude Code:

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### Prompts para começar

Conecte o endpoint MCP primeiro. Depois abra seu agente no repositório e cole um destes. Ambos foram executados com Claude
Sonnet em um pequeno repositório de exemplo, sem o plugin.

**Configurar um projeto**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**Mover um projeto existente para o Tasker**

O agente mostra seu plano primeiro. Responda «yes» ou diga o que mudar.

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

Também há o «Ask AI» no editor, com o serviço escolhido pelo seu administrador, o
[plugin do Godot](https://github.com/tomate-salat/godot-tasker) do autor original e uma importação a partir da exportação CSV do Codecks.

## Capturas de tela

Todos os dados nas imagens são fictícios (`pnpm demo`).

**Web e desktop**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="Visão geral: trabalho em andamento ao lado das páginas mais recentes" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="Tema claro: o plano com uma página ao lado" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="Árvore de habilidades" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="Linha do tempo com previsão" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="Livro de design: seções por maturidade" />
  <img src="../screenshots/web-note.png" width="49%" alt="Uma página de notas com lista de verificação e tabela" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android: visão geral" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android: plano" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android: linha do tempo" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android: livro de design" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android: projetos" />
</p>

## Download

| Plataforma | Download | Requisitos |
| --- | --- | --- |
| Windows | [Instalador (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 ou mais recente, 64 bits |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 ou mais recente |
| Servidor | [Imagens Docker](#execute-seu-servidor) | amd64 ou arm64 |

Versões anteriores e notas de lançamento estão em [Releases](https://github.com/aiyu-ayaan/tasker/releases). O aplicativo Android
pede o endereço do seu servidor na primeira inicialização.

### Com ou sem servidor

A partir do lançamento após 0.0.1-alpha.5, o aplicativo de desktop pergunta na primeira inicialização como você quer usá-lo. Até essa versão
ele precisa de um servidor.

| | Neste computador | Com um servidor |
| --- | --- | --- |
| Para | Uma pessoa, sem conta | Várias pessoas |
| Seus dados | Em uma pasta neste computador | No servidor |
| Tarefas, plano, páginas, diagramas, livro de design | Sim | Sim |
| IA, sincronização com GitHub, agentes via MCP | Sim, configurado em Settings | Sim, IA e GitHub configurados pelo administrador |
| Compartilhamento, escrita conjunta, web e Android | Não | Sim |
| Backups automáticos | Não: feche o Tasker e copie a pasta dele (menu Server, «Open the data folder of this computer») | Sim |

Você pode mudar isso depois no menu Server. Os projetos não passam de um para o outro sozinhos.

### Atualizações

Os aplicativos procuram novos lançamentos ao iniciar e os instalam após sua confirmação (o AppImage, o instalador do Windows e o
APK). Desative isso, ou escolha o canal alpha, beta ou stable, em Settings. O aplicativo web apenas informa que o servidor
tem uma versão mais nova.

### Desktop Linux (x86_64)

Instale ou atualize sem root:

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

Ele baixa o lançamento stable mais recente; senão beta; senão alpha.

```bash
# ... | sh -s -- --channel alpha    every build
# ... | sh -s -- --check            show the installed and newest version
# ... | sh -s -- --uninstall        remove it; settings are kept
```

Se iniciar devagar, instale o `fuse3`.

### Windows

Baixe o [instalador](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) e execute-o.

### Android (8.0 ou mais recente)

Baixe o [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) e permita a instalação. O que ainda não foi testado está
listado na [issue #4](https://github.com/aiyu-ayaan/tasker/issues/4).

## Execute seu servidor

O servidor vem em duas imagens, para amd64 e arm64 (funciona em um Raspberry Pi):
`ghcr.io/aiyu-ayaan/tasker` e `ghcr.io/aiyu-ayaan/tasker-live`.

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

Defina `LIVE_SECRET` (`openssl rand -hex 32`) no `.env`. Para usar as imagens
publicadas, adicione `docker-compose.override.yml`:

```yaml
services:
  tasker:
    image: ghcr.io/aiyu-ayaan/tasker:latest
    pull_policy: always
  live:
    image: ghcr.io/aiyu-ayaan/tasker-live:latest
    pull_policy: always
```

```bash
docker compose up -d            # without the override file: docker compose up -d --build
```

Abra `http://<host>:3000` e crie a primeira conta: ela se torna o administrador. Faça isso logo após iniciar,
porque até lá qualquer pessoa que alcançar o servidor pode fazê-lo.

| Variável no `.env` | Padrão | O que faz |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | O aplicativo, a única porta de que as pessoas precisam |
| `LIVE_PORT` | 3001 | O servidor ao vivo, acessível apenas desta máquina |
| `TASKER_INSECURE_COOKIE` | 0 | `1` permite login via http simples |
| `BACKUP_KEY` | nenhuma | Criptografa os backups. Sem ela não há backups. Guarde-a em um segundo lugar |
| `SERVER_KEY` | criada pelo servidor | Sela as chaves dos projetos criptografados e dos provedores de IA no banco de dados |

<details>
<summary><b>Backups, criptografia, IA, proxy reverso e execução sem Docker</b></summary>

**Backup** em `/admin`, Backups: um zip criptografado de tudo, agendado, para uma pasta, S3, WebDAV ou Google
Drive, com aviso no Telegram, ntfy, Gotify, Discord, Slack ou um webhook. Precisa de `BACKUP_KEY`. Como configurar,
restaurar e mover para outro servidor: [docs/BACKUP.md](../BACKUP.md). Qualquer pessoa também pode manter projetos individuais em um
repositório próprio no GitHub, legível ou criptografado: [docs/GITHUB.md](../GITHUB.md). Não precisa de Postgres nem Redis.

Projetos criptografados abrem em qualquer dispositivo em que alguém faça login, porque o servidor guarda suas chaves. Ele as sela com
`SERVER_KEY`, ou com o arquivo `server.key` ao lado do banco de dados. Quem tem apenas o banco de dados não lê nada;
quem tem ambos, ou roda o servidor, lê. Se essa chave for perdida, os projetos criptografados não podem mais ser abertos. Backups
do painel de administração a contêm, criptografada com `BACKUP_KEY`.

**A IA** fica desligada até que um administrador a configure em `/admin`: escolha um dos cerca de 290 serviços (OpenAI, Anthropic,
Google, NVIDIA, OpenRouter, OpenCode Zen, Ollama e outros, ou qualquer endereço que fale o protocolo da OpenAI), insira
uma chave, escolha um modelo na lista com preços e defina quantas vezes por dia as pessoas podem perguntar. Com vários serviços, o próximo responde quando um falha. Só então
«Ask AI» aparece no editor. O texto sobre o qual alguém pergunta e o título da página vão para esse serviço; textos de projetos criptografados nunca vão.
A mesma página mostra quantos tokens cada pessoa usou.

**Acesse de qualquer lugar** através de um proxy reverso com TLS (Caddy, nginx, Cloudflare Tunnel). Ele precisa repassar
WebSockets para `/live`; o nginx precisa dos cabeçalhos `Upgrade` e `Connection`. Sem um servidor ao vivo, não faça buffer de
`/api/events`.

Cookies de login exigem https (localhost é isento). Com `TASKER_INSECURE_COOKIE=1`, senhas e sessões trafegam
sem criptografia, então use apenas em uma rede confiável.

**Sem Docker:** `pnpm build`, depois `pnpm start` com `NODE_ENV=production` e `DATABASE_PATH` em um disco
persistente. Para escrita conjunta, execute também o programa de `live/` com o mesmo `LIVE_SECRET`, e aponte o Tasker para ele com
`LIVE_URL` (padrão `http://127.0.0.1:3001`). As imagens ficam ao lado do banco de dados, ou em armazenamento compatível com S3 através das
variáveis `AWS_*`.

</details>

## Como tudo se encaixa

![Aplicativos web, desktop e Android e ferramentas conversam com o servidor do Tasker, que guarda seus dados em SQLite e uma pasta ou S3, repassa a escrita ao vivo para um servidor Rust e só acessa outros serviços se você os configurar](../architecture.svg)

- **Um endereço.** Aplicativos e ferramentas falam apenas com o servidor do Tasker. Ele repassa a escrita ao vivo ao servidor Rust, que
  os navegadores nunca acessam diretamente.
- **Leve para rodar.** Dois contêineres e dois arquivos SQLite. Tudo dentro da caixa tracejada é opcional.

## O que roda em segundo plano

Ninguém precisa iniciar ou vigiar nada disso. Começa com o servidor ou o aplicativo e retoma após um reinício ou uma
perda de conexão, exceto onde o texto disser o contrário.

![Quatro linhas: a fila nos aplicativos do toque ao servidor e de volta, backups do agendamento para cada destino, projetos alterados esperando a vez e indo para o GitHub, e os temporizadores do servidor](../background.svg)

<details>
<summary><b>Fila, backups, GitHub e temporizadores em detalhes</b></summary>

### A fila nos aplicativos

O que você faz aparece na tela imediatamente; o aplicativo envia de uma fila, um após o outro, na ordem em que você fez.
Na web e no desktop isso inclui criar, editar, mover, ordenar, agrupar, arquivar, excluir e desfazer. O Android faz o mesmo.

| O que acontece | O que o aplicativo faz |
| --- | --- |
| O servidor aceita | Nada mais a ver. Assim que a fila esvazia, o aplicativo carrega o estado atual uma vez |
| Sem conexão, ou o servidor está iniciando | Ele informa isso, guarda a solicitação e tenta novamente após 2 segundos, depois 4, 8 e assim por diante até um minuto; imediatamente quando a conexão volta |
| O servidor recusa | A entrada volta, com uma mensagem dizendo o porquê |
| A resposta se perde no caminho | O aplicativo pergunta novamente com a mesma chave, e o servidor responde sem fazer duas vezes |
| Outra pessoa alterou outra coisa na mesma tarefa | Ambas as alterações permanecem. Em textos e rótulos elas são mescladas |
| Outra pessoa alterou a mesma coisa | A dela permanece, e uma mensagem avisa |
| Você pressiona Desfazer antes de ser enviado | É removido da fila; o servidor nunca fica sabendo |
| Você pressiona Desfazer depois | O caminho de volta também passa pela fila |

Fora da fila: imagens e suas pastas, desenhos, duplicar, converter e restaurar do arquivo. Eles
esperam até que a fila esteja vazia e precisam de conexão.

A fila e uma cópia dos seus dados ficam no dispositivo: o aplicativo abre sem conexão, e o que ainda aguarda
sobrevive ao fechamento. Em um navegador sobre http simples, projetos criptografados ficam fora dessa cópia.

### Backups do servidor

O servidor verifica o agendamento a cada 30 segundos. Um backup ou restauração roda por vez. Se o servidor estava desligado no
horário planejado, ele faz um backup quando volta. Cada local que você adicionou recebe uma cópia, os antigos são apagados conforme o
número escolhido, e seus canais recebem uma mensagem. Mais em [docs/BACKUP.md](../BACKUP.md).

### Projetos no GitHub

Somente o servidor envia ao GitHub, nunca os aplicativos, para que dois dispositivos não façam o mesmo commit duas vezes. Ele verifica uma vez por
minuto o que está pendente e envia um projeto por vez.

- **Quando:** a cada hora, 6 horas ou dia, após 10, 25 ou 100 alterações, ou apenas quando você pressiona Sync now.
- **Nunca com muita frequência:** um projeto vai sozinho no máximo a cada 15 minutos, com o botão no máximo a cada 2 minutos, e
  cada pessoa escreve no máximo 300 itens por hora. Isso evita que o GitHub o confunda com um spammer.
- **Após um erro:** espera 15 minutos, depois 30, depois uma hora, até um dia.

Mais em [docs/GITHUB.md](../GITHUB.md).

### Temporizadores ao vivo no servidor

| O quê | Com que frequência |
| --- | --- |
| A digitação vai para todos no mesmo texto | coletada por 50 ms |
| Cursores dos outros | coletados por 100 ms |
| Um texto que está sendo escrito é salvo no banco principal | 2 segundos após a última tecla, no máximo após 10 |
| Sinal de vida em conexões abertas | a cada 25 segundos |
| Conexões de pessoas que saíram são fechadas | a cada 15 segundos |
| Imagens são conferidas com sua pasta ou S3 | logo após uma alteração, e a cada 5 minutos para o que falhou |
| Agendamento de backups | a cada 30 segundos |
| GitHub: o que está pendente | a cada minuto |

Para monitorar um servidor de fora, consulte `/api/health` no Tasker; o servidor ao vivo responde em `/health`, apenas da mesma
máquina.

</details>

## Conta e segurança

<details>
<summary><b>Cadastro, funções, senhas e bloqueio</b></summary>

- Qualquer pessoa que alcançar o servidor pode criar uma conta, até que o administrador feche o cadastro em `/admin`.
- Cada pessoa vê apenas seus próprios projetos e os compartilhados. O administrador vê adicionalmente a lista de pessoas e as
  configurações de imagem.
- Senhas são armazenadas como hashes Argon2id, sessões como cookies HttpOnly (90 dias com «Keep me signed in»).
- A função mais alta aplicável vence: view, edit (alterar, adicionar e enviar para a lixeira o que está dentro) ou owner (compartilhar, enviar o
  projeto para a lixeira, excluir permanentemente). Páginas seguem seu projeto e as páginas acima delas.
- Pessoas sem conta podem no máximo alterar o texto de uma página compartilhada, nunca tarefas.
- Google, GitHub ou Microsoft podem ser conectados a uma conta existente, mesmo com outro e-mail: no primeiro login
  com sua senha, ou depois nas configurações. Duas contas nunca são unidas apenas porque o e-mail é o mesmo.
- Um token de acesso nunca tem mais direitos que a pessoa que o criou, e começa sem nenhum: o que um agente de IA pode ler,
  criar, editar ou excluir é definido por projeto em Settings, AI agents. Agentes podem pedir acesso lá.
- Dados de uso e feedback estão desligados. Com um servidor [Dwell](https://github.com/aiyu-ayaan/Dwell) próprio você pode ativá-los
  em `/admin`. Cada pessoa é consultada antes e pode desativar os dados de uso nas configurações, para todos os seus dispositivos
  de uma vez. Títulos, textos, nomes e e-mails nunca são enviados, e de projetos criptografados nada é contado.
- O login bloqueia por 15 minutos após 10 tentativas malsucedidas. Um endereço pode criar 5 contas por hora.
- Senha esquecida: o administrador cria um link de uso único em `/admin`. Para a própria senha do
  administrador, `docker compose exec tasker node dist/server/index.js reset-password` imprime esse link.
- **Vindo da versão com uma conta:** sua conta se torna o administrador e mantém todos os seus projetos.
  Faça backup do banco de dados primeiro; a versão mais antiga não consegue abri-lo depois.

</details>

## Desenvolvimento

Precisa de Node 22+, pnpm (`corepack enable`) e, para edição ao vivo, Rust.

```bash
pnpm install
cp .env.example .env
pnpm dev                  # open http://localhost:5173
```

`pnpm demo` inicia com dados de exemplo (cinco projetos, cerca de 5.000 tarefas) em seu próprio banco de dados. Entre com
`demo@example.com` / `demo-password-1234`. Sem cargo, execute o servidor ao vivo no Docker com `pnpm dev:live`.

| Comando | Finalidade |
| --- | --- |
| `pnpm check` | Verificação de tipos |
| `pnpm test` | Testes; os do servidor ao vivo precisam de `cargo build` em `live/`, senão são ignorados |
| `pnpm loadtest` | 200 pessoas em uma página; precisa de `cargo build --release` em `live/` |
| `pnpm build` / `pnpm start` | Build e execução de produção |
| `pnpm desktop` / `pnpm desktop:dist` | Executar / empacotar o aplicativo de desktop |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | Criar / aplicar migrações |

O aplicativo Android está em `android/`; veja [android/README.md](../../android/README.md). Como os lançamentos são feitos está em
[docs/RELEASE.md](../RELEASE.md).

**Traduzindo:** todo o texto da web está em [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json) (27 idiomas em `src/shared/i18n/` e `android/`); troque de idioma em **Settings, Language**.

## Contribuindo

Relatos de bugs e ideias são bem-vindos como [issues](https://github.com/aiyu-ayaan/tasker/issues). O plano é público no
[quadro de desenvolvimento](https://github.com/users/aiyu-ayaan/projects/4). Alterações passam por pull request; execute
`pnpm check` e `pnpm test` primeiro.

## Construído sobre o Tasker de tomate_salat

O Tasker foi criado por [**tomate_salat**](https://github.com/tomate-salat). A ideia e o coração do aplicativo são
dele: o plano com lançamentos e marcos, a árvore de habilidades, a linha do tempo com sua previsão, o grafo de dependências,
o livro de design, desenhos, o endpoint MCP e o [plugin do Godot](https://github.com/tomate-salat/godot-tasker).
Ele o construiu como uma ferramenta focada e bem pensada para um desenvolvedor solo e o compartilhou sob a licença MIT, que foi
o que tornou este fork possível. Obrigado. Se você gostar do que vê aqui, dê uma olhada no trabalho dele.

<details>
<summary><b>O que este fork adicionou</b></summary>

Este fork pega aquela ferramenta para uma pessoa e a abre para várias pessoas e mais dispositivos.

| | O original | Este fork |
| --- | --- | --- |
| Pessoas | Uma conta, deliberadamente | Contas para várias pessoas, cada uma com seus próprios projetos |
| Compartilhamento | Nenhum | Um projeto ou uma página, com pessoas, todas as contas ou qualquer pessoa com o link; visualizar ou editar |
| Idioma | Alemão | Inglês, com todo o texto da interface web em um arquivo |
| Clientes | Web | Web, desktop (Linux, Windows) e um aplicativo Android nativo para celulares e tablets |
| Notas | Descrições de tarefas e o livro de design | Também páginas aninhadas com um menu `/`, colunas, destaques, equações e mais |
| Escrita conjunta | Abas e dispositivos mantidos em sincronia | Várias pessoas em um texto, com cursores; edições feitas offline são mescladas |
| Projetos | Planos | Subprojetos, cada um com seu próprio ícone; para tarefas, notas ou ambos; criptografados se desejar |
| Hospedagem | `npm`, hospedado no Railway | Imagens Docker para amd64 e arm64, `pnpm` |
| Lançamentos | Executar a partir do código-fonte | Instaladores, um APK assinado e imagens pelo GitHub Actions |

</details>

## Licença

[MIT](../../LICENSE). Trabalho original © 2026 [tomate_salat](https://github.com/tomate-salat).
