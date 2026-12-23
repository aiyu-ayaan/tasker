# Encrypted projects

Issue #19. The content of a project is encrypted on the device; the server stores only ciphertext.

Changed on 2026-12-23: the server now holds the keys as well. Before, only people's devices could open them, with a
recovery key. That kept the server itself out, but a new device showed nothing until somebody typed that key. Notes
have to open wherever one signs in, so encryption now protects what is stored: the database and its backups. It does
not protect from whoever runs the server.

## Rule

Encryption takes no feature away. Writing in one text together, cursors, pictures, sharing, search, the gallery,
undo and agents all go on working in an encrypted project. Where the server does something today by reading a text,
a client does it instead.

## Keys

- Every encrypted project has a random AES-256-GCM key.
- The server keeps it in `sealed_key`, sealed with its own key: `SERVER_KEY`, or the file `server.key` beside the
  database (`src/server/secrets.ts`). Without that key nobody can open the texts.
- `/api/bootstrap` hands it to everybody who may open the project, also to a guest with a link. Clients keep it in
  memory only.
- Encrypting a project encrypts its sub-projects too, each with its own key.
- Needs HTTPS or localhost, because browsers offer WebCrypto only there.

## Sealed text

`tsk1.<project>.<iv and ciphertext>{<what it refers to>}`

- It can stand inside a longer string, because the server puts titles into sentences.
- The braces hold, readable, the numbers (`$142`) and the addresses of pictures and files in the text. With them the
  gallery, the titles of archived references, pages shared alone, and copying or deleting pictures work unchanged.
  They tell the server which items are linked, as dependencies already do, but not what is written.
- A label is always sealed to the same string, because the server compares labels. It can tell which tasks share one.
- Also readable: status, dates, order, nesting, colours, sizes, who wrote when.

## Writing together

The live server stops looking into the documents of encrypted projects. It keeps sealed updates in order, confirms
and relays them. What needs the text, it gives to one of the people who may write there, one job at a time:

- build the document from the text when there is none yet,
- merge a text that was changed elsewhere,
- hand in the document and its text after a pause in the writing.

A result counts only for the job it was given for, and only if the text is still the one it started from. So two
devices never build the same document twice. The one who did the job gets its own result back like everybody else.
Cursors are positions without text and stay as they are.

## Turning it on and off

1. A backup is downloaded.
2. Writing in the project is held, and the live server hands in what it still has.
3. The device encrypts every text, decrypts it again and compares.
4. All of it is stored in one transaction. If a text is missing or has changed since, nothing changes.
5. The old documents leave `live.db`, and freed pages are wiped.

This includes the archive, the trash, the history of sections and drawings.

## Pictures and files

- The device seals the bytes, the preview and the name. The content hash that finds duplicates becomes a keyed one:
  otherwise the server could recognise a picture it knows.
- Each row says which project's key its bytes are sealed with. That may differ from its project for a while: after
  encryption was turned on or off, and after a move copied a picture. Every state in between can be read, so a device
  of somebody who may write there converts them one by one, and goes on later if it is interrupted.
- New uploads have to be sealed at once. Names of folders are texts and change together with the other texts.
- A service worker opens what `<img>`, players and downloads ask for. It asks the page for the key each time it starts
  and stores none. Sealed bytes are not cached as unchangeable, because they change when encryption is turned off.
- Service workers and the encryption of browsers need HTTPS or localhost. Elsewhere the screens say so.

## What the server refuses

Readable text for an encrypted project, and sealed text for any other. An old client cannot leak anything, and one
that has not heard yet that encryption was turned off cannot store something nobody can read.

Moving items into or out of an encrypted project works if the request brings their texts sealed for the project they
go to. Without them the server refuses the move.

## Agents

Built as `src/bridge`: one file, `tasker-mcp.cjs`, served with the web client and run with Node.js on the person's
computer. It uses the web client's own requests, so there is one place that seals and opens. A token reaches the
routes behind the tools under `/mcp/api` (`BRIDGE` in `src/server/mcp.ts`), and nothing that shares or purges.

## Android

`engine/seal` holds the same format, field rules,
keys and moves as the web, and `LiveSocket.kt` the same sealed documents, including the jobs that store a text. Pictures
and files are opened by `OpenFiles`, an interceptor of the HTTP client; what the app keeps in its own cache is readable.
Drawings come as SVG, always on white, because the server cannot draw them. Turning encryption on and off is done on
the web, and so is giving moved pictures their new key.

## Steps

1. Format and keys
2. Storage of keys, limits for longer texts, refusal of readable text
3. Live server and clients: writing together
4. Web and desktop: reading and writing, and what the server did by reading (checklists, copies, archive search)
5. Turning it on and off
6. Pictures and files
7. Bridge for agents
8. Android
