<div align="center">

<img src="../brand/app-icon.svg" alt="Logotipo de Tasker" width="96" />

# Tasker

Un gestor de proyectos autoalojado con tareas, hitos, lanzamientos, un libro de diseño y notas.<br />
Tiene aplicaciones web, de escritorio y nativa de Android que siguen funcionando sin conexión.<br />
¿Trabajas solo? La aplicación de escritorio también funcionará sin servidor, a partir del próximo lanzamiento.

[![Último lanzamiento](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![Licencia: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**Descargar:** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#ejecuta-tu-servidor)

[Todas las descargas](#descargar) · [Ejecuta tu servidor](#ejecuta-tu-servidor) · [Características](#características) · [Agentes de IA](#agentes-de-ia) · [Capturas de pantalla](#capturas-de-pantalla) · [Desarrollo](#desarrollo)

**Idiomas:** [English](../../README.md) · [हिन्दी](README.hi.md) · Español · [Português (Brasil)](README.pt-BR.md) · [Bahasa Indonesia](README.id.md) · [العربية](README.ar.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · [Türkçe](README.tr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Italiano](README.it.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Vídeo de lanzamiento de Tasker: de un chat en directo a la aplicación terminada" width="288" />

</div>

Haz una copia de seguridad de tus datos antes de actualizar.

![El plan de un proyecto: un lanzamiento, su hito y tareas](../screenshots/web-plan.png)

El servidor consta de dos contenedores con dos archivos SQLite y funciona en una Raspberry Pi. El cliente web es React, el servidor es
Node con Hono, la edición en vivo es Rust, la aplicación de escritorio es Electron y la aplicación de Android es Kotlin con Compose.

## Inicio rápido

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

Abre `http://localhost:3000` y crea la primera cuenta; se convierte en el administrador. Para otra máquina, imágenes listas
y TLS, consulta [Ejecuta tu servidor](#ejecuta-tu-servidor).

## Características

### Planificación

- Hitos y tareas anidados tan profundo como quieras, con estado, prioridad, etiquetas y marcas
- Lanzamientos con canales para marcar y un registro de cambios generado a partir de las tareas terminadas
- Plan como lista o tarjetas, árbol de habilidades y una línea de tiempo que hace pronósticos según tu ritmo
- Dependencias entre tareas, hitos y lanzamientos, mostradas como un grafo
- Búsqueda (`/` o Ctrl+K), deshacer y una papelera para restaurar o vaciar con un botón

### Escritura

- Un libro de diseño junto a las tareas: secciones numeradas, pilares, glosario, preguntas abiertas, decisiones y catálogos;
  exportar como PDF o Markdown
- Páginas de notas anidadas con enlaces a tareas (`$142`); una página se abre junto al plan, una tarea junto a la página
- Markdown con listas de verificación, imágenes, archivos y dibujos de Excalidraw
- Diagramas escritos como texto (Mermaid): diagramas de flujo, arquitectura, secuencias, bases de datos y más, en su propia pestaña con
  carpetas; los agentes de IA también pueden escribirlos
- Las direcciones se convierten en enlaces, con una vista previa de la página detrás de ellos

### Trabajo en equipo

- Comparte proyectos (eligiendo qué subproyectos ve un enlace o una persona añadida) o páginas individuales, y hazlos privados de nuevo; hasta 200 personas pueden escribir en una página a la vez
- Los cambios se muestran en cada dispositivo abierto sin recargar
- Inicia sesión con correo y contraseña, Google, GitHub o Microsoft, y conéctalos a una sola cuenta

### Cifrado y copias de seguridad

- Proyectos cifrados: los textos, imágenes y archivos se guardan sellados. Todo funciona en ellos excepto «Ask AI»
- Copias de seguridad de todo el servidor de forma programada, con un aviso cuando falla alguna ([docs/BACKUP.md](../BACKUP.md))
- Un proyecto en tu propio repositorio de GitHub, privado o público, legible o cifrado, y de vuelta desde allí
  ([docs/GITHUB.md](../GITHUB.md))

## Agentes de IA

Tasker tiene un endpoint MCP. Claude Code, Antigravity, Codex, GitHub Copilot, OpenCode y otros funcionan con proyectos, páginas,
tareas, lanzamientos, el libro de diseño y archivos, y hay una guía para mover toda una carpeta adentro. El comando listo para
cada agente está en **Settings, AI agents**.

El [plugin de agente de Tasker](../../agent-plugin/README.md) añade un hook de inicio de sesión. Le da al
agente las reglas para escribir planes, tareas, decisiones y documentos en Tasker. En Claude Code:

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### Prompts para empezar

Conecta primero el endpoint MCP. Luego abre tu agente en el repositorio y pega uno de estos. Ambos se ejecutaron con Claude
Sonnet en un pequeño repositorio de ejemplo, sin el plugin.

**Configurar un proyecto**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**Mover un proyecto existente a Tasker**

El agente muestra su plan primero. Responde «yes» o indica qué cambiar.

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

También hay «Ask AI» en el editor, con el servicio que elija tu administrador, el
[plugin de Godot](https://github.com/tomate-salat/godot-tasker) del autor original, y una importación desde la exportación CSV de Codecks.

## Capturas de pantalla

Todos los datos de las imágenes son ficticios (`pnpm demo`).

**Web y escritorio**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="Resumen: trabajo en curso junto a las últimas páginas" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="Tema claro: el plan con una página al lado" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="Árbol de habilidades" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="Línea de tiempo con pronóstico" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="Libro de diseño: secciones por madurez" />
  <img src="../screenshots/web-note.png" width="49%" alt="Una página de notas con lista de verificación y tabla" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android: resumen" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android: plan" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android: línea de tiempo" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android: libro de diseño" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android: proyectos" />
</p>

## Descargar

| Plataforma | Descarga | Requisitos |
| --- | --- | --- |
| Windows | [Instalador (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 o posterior, 64 bits |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 o posterior |
| Servidor | [Imágenes Docker](#ejecuta-tu-servidor) | amd64 o arm64 |

Las versiones anteriores y notas de lanzamiento están en [Releases](https://github.com/aiyu-ayaan/tasker/releases). La aplicación de Android
pregunta la dirección de tu servidor al iniciarse por primera vez.

### Con o sin servidor

A partir del lanzamiento posterior a 0.0.1-alpha.5, la aplicación de escritorio pregunta al iniciarse por primera vez cómo quieres usarla. Hasta esa versión
necesita un servidor.

| | En este equipo | Con un servidor |
| --- | --- | --- |
| Para | Una persona, sin cuenta | Varias personas |
| Tus datos | En una carpeta en este equipo | En el servidor |
| Tareas, plan, páginas, diagramas, libro de diseño | Sí | Sí |
| IA, sincronización con GitHub, agentes por MCP | Sí, configurado en Settings | Sí, IA y GitHub configurados por el administrador |
| Compartir, escribir juntos, web y Android | No | Sí |
| Copias de seguridad automáticas | No: cierra Tasker y copia su carpeta (menú Server, «Open the data folder of this computer») | Sí |

Puedes cambiar esto más adelante en el menú Server. Los proyectos no se mueven de un modo a otro por sí solos.

### Actualizaciones

Las aplicaciones buscan nuevos lanzamientos al iniciar y los instalan tras tu confirmación (el AppImage, el instalador de Windows y el
APK). Desactiva eso, o elige el canal alpha, beta o stable, en Settings. La aplicación web solo avisa de que el servidor
tiene una versión más nueva.

### Escritorio en Linux (x86_64)

Instala o actualiza sin root:

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

Toma el lanzamiento stable más reciente; si no hay, beta; si no, alpha.

```bash
# ... | sh -s -- --channel alpha    every build
# ... | sh -s -- --check            show the installed and newest version
# ... | sh -s -- --uninstall        remove it; settings are kept
```

Si inicia lento, instala `fuse3`.

### Windows

Descarga el [instalador](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) y ejecútalo.

### Android (8.0 o posterior)

Descarga el [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) y permite su instalación. Lo que aún no se ha probado está
listado en el [issue #4](https://github.com/aiyu-ayaan/tasker/issues/4).

## Ejecuta tu servidor

El servidor viene en dos imágenes, para amd64 y arm64 (funciona en una Raspberry Pi):
`ghcr.io/aiyu-ayaan/tasker` y `ghcr.io/aiyu-ayaan/tasker-live`.

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

Configura `LIVE_SECRET` (`openssl rand -hex 32`) en `.env`. Para usar las imágenes
publicadas, añade `docker-compose.override.yml`:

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

Abre `http://<host>:3000` y crea la primera cuenta: se convierte en el administrador. Hazlo justo después de iniciar,
porque hasta entonces cualquiera que alcance el servidor puede hacerlo.

| Variable en `.env` | Predeterminado | Qué hace |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | La aplicación, el único puerto que necesita la gente |
| `LIVE_PORT` | 3001 | El servidor en vivo, accesible solo desde esta máquina |
| `TASKER_INSECURE_COOKIE` | 0 | `1` permite iniciar sesión sobre http plano |
| `BACKUP_KEY` | ninguno | Cifra las copias de seguridad. Sin ella no hay copias. Guárdala en un segundo lugar |
| `SERVER_KEY` | creada por el servidor | Sella las claves de los proyectos cifrados y de los proveedores de IA en la base de datos |

<details>
<summary><b>Copias de seguridad, cifrado, IA, proxy inverso y ejecución sin Docker</b></summary>

**Copias de seguridad** en `/admin`, Backups: un zip cifrado de todo, de forma programada, hacia una carpeta, S3, WebDAV o Google
Drive, con un aviso en Telegram, ntfy, Gotify, Discord, Slack o un webhook. Necesita `BACKUP_KEY`. Cómo configurarlo,
restaurar y mover a otro servidor: [docs/BACKUP.md](../BACKUP.md). Todo el mundo también puede guardar proyectos individuales en un
repositorio propio en GitHub, legible o cifrado: [docs/GITHUB.md](../GITHUB.md). No se necesita ni Postgres ni Redis.

Los proyectos cifrados se abren en cada dispositivo en el que alguien inicia sesión, porque el servidor guarda sus claves. Las sella con
`SERVER_KEY`, o con el archivo `server.key` junto a la base de datos. Quien solo tiene la base de datos no puede leer nada;
quien tiene ambos, o ejecuta el servidor, sí puede. Si esa clave se pierde, los proyectos cifrados no se podrán abrir nunca más. Las copias de seguridad
desde el panel de administración la contienen, cifrada con `BACKUP_KEY`.

**La IA** está desactivada hasta que un administrador la configura en `/admin`: elige uno de unos 290 servicios (OpenAI, Anthropic,
Google, NVIDIA, OpenRouter, OpenCode Zen, Ollama y otros, o cualquier dirección que hable el protocolo de OpenAI), introduce
una clave, elige un modelo de la lista con precios y define cuántas veces al día puede preguntar la gente. Con varios servicios, el siguiente responde cuando uno falla. Solo entonces
aparece «Ask AI» en el editor. El texto sobre el que alguien pregunta y el título de su página van a ese servicio; los textos de proyectos cifrados nunca van.
La misma página muestra cuántos tokens ha usado cada persona.

**Accede desde cualquier lugar** a través de un proxy inverso con TLS (Caddy, nginx, Cloudflare Tunnel). Tiene que reenviar
WebSockets para `/live`; nginx necesita las cabeceras `Upgrade` y `Connection`. Sin servidor en vivo, no hagas buffering de
`/api/events`.

Las cookies de inicio de sesión requieren https (localhost está exento). Con `TASKER_INSECURE_COOKIE=1`, las contraseñas y sesiones viajan
sin cifrar, así que úsalo solo en una red de confianza.

**Sin Docker:** `pnpm build`, luego `pnpm start` con `NODE_ENV=production` y `DATABASE_PATH` en un disco
persistente. Para escribir juntos, ejecuta también el programa desde `live/` con el mismo `LIVE_SECRET`, y apunta Tasker hacia él con
`LIVE_URL` (predeterminado `http://127.0.0.1:3001`). Las imágenes van junto a la base de datos, o a un almacenamiento compatible con S3 mediante las
variables `AWS_*`.

</details>

## Cómo encaja todo

![Las aplicaciones web, de escritorio y Android y las herramientas hablan con el servidor de Tasker, que guarda sus datos en SQLite y una carpeta o S3, pasa la escritura en vivo a un servidor Rust y solo se conecta a otros servicios si los configuras](../architecture.svg)

- **Una sola dirección.** Las aplicaciones y herramientas hablan solo con el servidor de Tasker. Este pasa la escritura en vivo al servidor Rust, al que
  los navegadores nunca acceden directamente.
- **Poco que ejecutar.** Dos contenedores y dos archivos SQLite. Todo lo que está dentro del recuadro discontinuo es opcional.

## Qué se ejecuta en segundo plano

Nadie tiene que iniciar ni vigilar nada de esto. Empieza con el servidor o la aplicación y se reanuda tras un reinicio o una
pérdida de conexión, salvo donde el texto indique lo contrario.

![Cuatro filas: la cola en las aplicaciones desde el toque hasta el servidor y de vuelta, copias de seguridad desde la programación a cada destino, proyectos cambiados esperando su turno y yendo a GitHub, y los temporizadores del servidor](../background.svg)

<details>
<summary><b>Cola, copias de seguridad, GitHub y temporizadores en detalle</b></summary>

### La cola en las aplicaciones

Lo que haces se muestra en la pantalla al instante; la aplicación lo envía desde una cola, uno tras otro, en el orden en que lo hiciste.
En la web y el escritorio eso incluye crear, editar, mover, ordenar, agrupar, archivar, eliminar y deshacer. Android hace lo mismo.

| Qué ocurre | Qué hace la aplicación |
| --- | --- |
| El servidor lo acepta | No hay nada más que ver. Una vez que la cola está vacía, la aplicación carga el estado actual una vez |
| Sin conexión, o el servidor está iniciando | Lo indica, guarda la solicitud y reintenta tras 2 segundos, luego 4, 8 y así hasta un minuto; de inmediato cuando vuelve la conexión |
| El servidor lo rechaza | La entrada vuelve, con un mensaje que explica por qué |
| La respuesta se pierde por el camino | La aplicación vuelve a preguntar con la misma clave y el servidor responde sin hacerlo dos veces |
| Alguien más cambió otra cosa en la misma tarea | Ambos cambios permanecen. En textos y etiquetas se fusionan |
| Alguien más cambió lo mismo | Permanece lo suyo, y un mensaje lo indica |
| Pulsas Deshacer antes de que se enviara | Se saca de la cola; el servidor nunca se entera |
| Pulsas Deshacer después | El camino de vuelta también pasa por la cola |

Fuera de la cola: imágenes y sus carpetas, dibujos, duplicar, convertir y restaurar desde el archivo. Esperan
hasta que la cola esté vacía y necesitan conexión.

La cola y una copia de tus datos se guardan en el dispositivo: la aplicación abre sin conexión, y lo que sigue esperando
sobrevive al cierre. En un navegador sobre http plano, los proyectos cifrados quedan fuera de esa copia.

### Copias de seguridad del servidor

El servidor revisa la programación cada 30 segundos. Se ejecuta una copia de seguridad o restauración a la vez. Si el servidor estaba apagado a la
hora planificada, hace una copia al volver. Cada destino que añadiste recibe una copia, las antiguas se borran según el
número que elegiste, y tus canales reciben un aviso. Más en [docs/BACKUP.md](../BACKUP.md).

### Proyectos en GitHub

Solo el servidor envía a GitHub, nunca las aplicaciones, para que dos dispositivos no hagan el mismo commit dos veces. Comprueba una vez por
minuto qué toca y envía un proyecto cada vez.

- **Cuándo:** cada hora, 6 horas o día, tras 10, 25 o 100 cambios, o solo cuando pulsas Sync now.
- **Nunca demasiado seguido:** un proyecto va por sí solo como máximo cada 15 minutos, con el botón como máximo cada 2 minutos, y
  cada persona escribe como máximo 300 cosas por hora. Esto evita que GitHub te tome por spammer.
- **Tras un error:** espera 15 minutos, luego 30, luego una hora, hasta un día.

Más en [docs/GITHUB.md](../GITHUB.md).

### Temporizadores en vivo del servidor

| Qué | Con qué frecuencia |
| --- | --- |
| La escritura va a todos en el mismo texto | recopilada durante 50 ms |
| Cursores de los demás | recopilados durante 100 ms |
| Un texto que se está escribiendo se guarda en la base de datos principal | 2 segundos después de la última tecla, como máximo tras 10 |
| Señal de vida en conexiones abiertas | cada 25 segundos |
| Se cierran las conexiones de quienes cerraron sesión | cada 15 segundos |
| Las imágenes se emparejan con su carpeta o S3 | poco después de un cambio, y cada 5 minutos para lo que falló |
| Programación de copias de seguridad | cada 30 segundos |
| GitHub: qué toca enviar | cada minuto |

Para vigilar un servidor desde fuera, consulta `/api/health` en Tasker; el servidor en vivo responde en `/health`, solo desde la misma
máquina.

</details>

## Cuenta y seguridad

<details>
<summary><b>Registro, roles, contraseñas y bloqueo</b></summary>

- Cualquiera que alcance el servidor puede crear una cuenta, hasta que el administrador cierre el registro en `/admin`.
- Cada persona ve solo sus propios proyectos y los compartidos. El administrador ve además la lista de personas y la
  configuración de imágenes.
- Las contraseñas se guardan como hashes Argon2id y las sesiones como cookies HttpOnly (90 días con «Keep me signed in»).
- Gana el rol más alto que aplique: view, edit (cambiar, añadir y enviar a la papelera lo que hay dentro) u owner (compartir, enviar el
  proyecto a la papelera, eliminar para siempre). Las páginas siguen a su proyecto y a las páginas por encima de ellas.
- Las personas sin cuenta pueden como máximo cambiar el texto de una página compartida, nunca tareas.
- Google, GitHub o Microsoft pueden conectarse a una cuenta existente, incluso con otro correo: en el primer inicio de sesión
  con su contraseña, o más tarde en los ajustes. Dos cuentas nunca se unen solo porque el correo sea el mismo.
- Un token de acceso nunca tiene más derechos que la persona que lo creó, y empieza sin ninguno: lo que un agente de IA puede leer,
  crear, editar o eliminar se configura por proyecto en Settings, AI agents. Los agentes pueden pedir acceso allí.
- Los datos de uso y comentarios están desactivados. Con un servidor [Dwell](https://github.com/aiyu-ayaan/Dwell) propio puedes activarlos
  en `/admin`. Se pregunta primero a cada persona y puede desactivar los datos de uso en los ajustes, para todos sus dispositivos
  a la vez. Nunca se envían títulos, textos, nombres ni correos, y de los proyectos cifrados no se cuenta nada.
- El inicio de sesión se bloquea 15 minutos tras 10 intentos fallidos. Una dirección puede crear 5 cuentas por hora.
- Contraseña olvidada: el administrador crea un enlace de un solo uso en `/admin`. Para la propia contraseña del
  administrador, `docker compose exec tasker node dist/server/index.js reset-password` imprime un enlace así.
- **Si vienes de la versión con una sola cuenta:** tu cuenta pasa a ser el administrador y conserva todos sus proyectos.
  Haz una copia de seguridad de la base de datos primero; la versión anterior no podrá abrirla después.

</details>

## Desarrollo

Necesita Node 22+, pnpm (`corepack enable`) y, para edición en vivo, Rust.

```bash
pnpm install
cp .env.example .env
pnpm dev                  # open http://localhost:5173
```

`pnpm demo` inicia con datos de ejemplo (cinco proyectos, unas 5.000 tareas) en su propia base de datos. Inicia sesión con
`demo@example.com` / `demo-password-1234`. Sin cargo, ejecuta el servidor en vivo en Docker con `pnpm dev:live`.

| Comando | Propósito |
| --- | --- |
| `pnpm check` | Comprobación de tipos |
| `pnpm test` | Pruebas; las del servidor en vivo necesitan `cargo build` en `live/`, de lo contrario se omiten |
| `pnpm loadtest` | 200 personas en una página; necesita `cargo build --release` en `live/` |
| `pnpm build` / `pnpm start` | Compilación y ejecución de producción |
| `pnpm desktop` / `pnpm desktop:dist` | Ejecutar / empaquetar la aplicación de escritorio |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | Crear / aplicar migraciones |

La aplicación de Android está en `android/`; consulta [android/README.md](../../android/README.md). Cómo se hacen los lanzamientos está en
[docs/RELEASE.md](../RELEASE.md).

**Traducir:** todo el texto web está en [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json) (27 idiomas en `src/shared/i18n/` y `android/`); cambia de idioma en **Settings, Language**.

## Contribuir

Los reportes de errores e ideas son bienvenidos como [issues](https://github.com/aiyu-ayaan/tasker/issues). El plan es público en el
[tablero de desarrollo](https://github.com/users/aiyu-ayaan/projects/4). Los cambios van mediante pull request; ejecuta
`pnpm check` y `pnpm test` primero.

## Construido sobre el Tasker de tomate_salat

Tasker fue creado por [**tomate_salat**](https://github.com/tomate-salat). La idea y el corazón de la aplicación son
suyos: el plan con lanzamientos e hitos, el árbol de habilidades, la línea de tiempo con su pronóstico, el grafo de dependencias,
el libro de diseño, los dibujos, el endpoint MCP y el [plugin de Godot](https://github.com/tomate-salat/godot-tasker).
Lo construyó como una herramienta enfocada y bien pensada para un desarrollador en solitario y lo compartió bajo la licencia MIT, que es
lo que hizo posible este fork. Gracias. Si te gusta lo que ves aquí, visita su trabajo.

<details>
<summary><b>Qué añadió este fork</b></summary>

Este fork toma esa herramienta para una sola persona y la abre a varias personas y más dispositivos.

| | El original | Este fork |
| --- | --- | --- |
| Personas | Una cuenta, deliberadamente | Cuentas para varias personas, cada una con sus propios proyectos |
| Compartir | Ninguno | Un proyecto o una página, con personas, todas las cuentas o cualquiera con el enlace; ver o editar |
| Idioma | Alemán | Inglés, con todo el texto de la interfaz web en un archivo |
| Clientes | Web | Web, escritorio (Linux, Windows) y una aplicación nativa de Android para teléfonos y tabletas |
| Notas | Descripciones de tareas y el libro de diseño | También páginas anidadas con un menú `/`, columnas, llamadas, ecuaciones y más |
| Escribir juntos | Pestañas y dispositivos sincronizados | Varias personas en un texto, con cursores; las ediciones hechas sin conexión se fusionan |
| Proyectos | Planos | Subproyectos, cada uno con su propio icono; para tareas, notas o ambos; cifrados si quieres |
| Alojamiento | `npm`, alojado en Railway | Imágenes Docker para amd64 y arm64, `pnpm` |
| Lanzamientos | Ejecutar desde el código fuente | Instaladores, un APK firmado e imágenes desde GitHub Actions |

</details>

## Licencia

[MIT](../../LICENSE). Obra original © 2026 [tomate_salat](https://github.com/tomate-salat).
