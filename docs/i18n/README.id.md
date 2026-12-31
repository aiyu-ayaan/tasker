<div align="center">

<img src="../brand/app-icon.svg" alt="Logo Tasker" width="96" />

# Tasker

Pengelola proyek self-hosted dengan tugas, milestone, rilis, buku desain, dan catatan.<br />
Tersedia aplikasi web, desktop, dan Android native yang tetap berfungsi tanpa koneksi.<br />
Bekerja sendiri? Aplikasi desktop juga akan berjalan tanpa server, mulai dari rilis berikutnya.

[![Rilis terbaru](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![Lisensi: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**Unduh:** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#jalankan-server-anda)

[Semua unduhan](#unduh) · [Jalankan server Anda](#jalankan-server-anda) · [Fitur](#fitur) · [Agen AI](#agen-ai) · [Tangkapan layar](#tangkapan-layar) · [Pengembangan](#pengembangan)

**Bahasa:** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · Bahasa Indonesia · [العربية](README.ar.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · [Türkçe](README.tr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Italiano](README.it.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Film peluncuran Tasker: dari obrolan stream hingga aplikasi jadi" width="288" />

</div>

Cadangkan data Anda sebelum memperbarui.

![Rencana sebuah proyek: rilis, milestone, dan tugas-tugasnya](../screenshots/web-plan.png)

Server terdiri dari dua kontainer dengan dua file SQLite dan berjalan di Raspberry Pi. Klien web menggunakan React, server menggunakan
Node dengan Hono, penyuntingan langsung menggunakan Rust, aplikasi desktop menggunakan Electron, dan aplikasi Android menggunakan Kotlin dengan Compose.

## Mulai cepat

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

Buka `http://localhost:3000` dan buat akun pertama; akun tersebut menjadi administrator. Untuk mesin lain, image siap pakai,
dan TLS, lihat [Jalankan server Anda](#jalankan-server-anda).

## Fitur

### Perencanaan

- Milestone dan tugas bersarang sedalam yang Anda inginkan, dengan status, prioritas, label, dan tanda
- Rilis dengan kanal untuk dicentang dan changelog yang dibuat dari tugas yang selesai
- Rencana sebagai daftar atau kartu, skill tree, dan linimasa yang memprediksi berdasarkan kecepatan Anda
- Ketergantungan antar tugas, milestone, dan rilis, ditampilkan sebagai grafik
- Pencarian (`/` atau Ctrl+K), urungkan (undo), dan tempat sampah untuk memulihkan atau mengosongkan dengan satu tombol

### Penulisan

- Buku desain di samping tugas: bagian bernomor, pilar, glosarium, pertanyaan terbuka, keputusan, dan katalog;
  ekspor sebagai PDF atau Markdown
- Halaman catatan bersarang dengan tautan ke tugas (`$142`); halaman terbuka di samping rencana, tugas di samping halaman
- Markdown dengan daftar periksa, gambar, file, dan gambar Excalidraw
- Diagram yang ditulis sebagai teks (Mermaid): diagram alir, arsitektur, urutan, basis data, dan lainnya, di tab tersendiri dengan
  folder; agen AI juga dapat menulisnya
- Alamat menjadi tautan, dengan pratinjau halaman di baliknya

### Bekerja bersama

- Bagikan proyek (memilih sub-proyek mana yang dilihat oleh tautan atau orang yang ditambahkan) atau halaman tunggal, lalu jadikan privat lagi; hingga 200 orang dapat menulis di satu halaman secara bersamaan
- Perubahan tampil di setiap perangkat yang terbuka tanpa memuat ulang
- Masuk dengan email dan kata sandi, Google, GitHub, atau Microsoft, dan hubungkan semuanya ke satu akun

### Enkripsi dan cadangan

- Proyek terenkripsi: teks, gambar, dan file disimpan tersegel. Semuanya berfungsi di dalamnya kecuali «Ask AI»
- Cadangan seluruh server sesuai jadwal, dengan pesan ketika salah satu gagal ([docs/BACKUP.md](../BACKUP.md))
- Proyek di repositori GitHub Anda sendiri, privat atau publik, terbaca atau terenkripsi, dan kembali dari sana
  ([docs/GITHUB.md](../GITHUB.md))

## Agen AI

Tasker memiliki endpoint MCP. Claude Code, Antigravity, Codex, GitHub Copilot, OpenCode, dan lainnya bekerja dengan proyek, halaman,
tugas, rilis, buku desain, dan file, serta tersedia panduan untuk memindahkan seluruh folder ke dalamnya. Perintah siap pakai untuk
setiap agen ada di **Settings, AI agents**.

[Plugin agen Tasker](../../agent-plugin/README.md) menambahkan hook mulai sesi. Ini memberi
agen aturan untuk menulis rencana, tugas, keputusan, dan dokumen ke Tasker. Di Claude Code:

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### Prompt untuk memulai

Hubungkan endpoint MCP terlebih dahulu. Lalu buka agen Anda di repositori dan tempel salah satu dari ini. Keduanya dijalankan dengan Claude
Sonnet pada repositori contoh kecil, tanpa plugin.

**Siapkan proyek**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**Pindahkan proyek yang ada ke Tasker**

Agen menampilkan rencananya terlebih dahulu. Jawab «yes» atau katakan apa yang perlu diubah.

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

Tersedia juga «Ask AI» di editor, dengan layanan yang dipilih administrator Anda,
[plugin Godot](https://github.com/tomate-salat/godot-tasker) oleh penulis asli, dan impor dari ekspor CSV Codecks.

## Tangkapan layar

Semua data dalam gambar adalah fiktif (`pnpm demo`).

**Web dan desktop**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="Ikhtisar: pekerjaan yang sedang berlangsung di samping halaman terbaru" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="Tema terang: rencana dengan halaman di sampingnya" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="Skill tree" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="Linimasa dengan perkiraan" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="Buku desain: bagian berdasarkan kematangan" />
  <img src="../screenshots/web-note.png" width="49%" alt="Halaman catatan dengan daftar periksa dan tabel" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android: ikhtisar" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android: rencana" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android: linimasa" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android: buku desain" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android: proyek" />
</p>

## Unduh

| Platform | Unduhan | Kebutuhan |
| --- | --- | --- |
| Windows | [Installer (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 atau lebih baru, 64-bit |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 atau lebih baru |
| Server | [Image Docker](#jalankan-server-anda) | amd64 atau arm64 |

Versi lama dan catatan rilis tersedia di [Releases](https://github.com/aiyu-ayaan/tasker/releases). Aplikasi Android
meminta alamat server Anda saat pertama kali dijalankan.

### Dengan atau tanpa server

Mulai rilis setelah 0.0.1-alpha.5, aplikasi desktop menanyakan saat pertama kali dijalankan bagaimana Anda ingin menggunakannya. Hingga versi tersebut
ia memerlukan server.

| | Di komputer ini | Dengan server |
| --- | --- | --- |
| Untuk | Satu orang, tanpa akun | Beberapa orang |
| Data Anda | Di folder pada komputer ini | Di server |
| Tugas, rencana, halaman, diagram, buku desain | Ya | Ya |
| AI, sinkronisasi GitHub, agen melalui MCP | Ya, diatur di Settings | Ya, AI dan GitHub diatur oleh administrator |
| Berbagi, menulis bersama, web dan Android | Tidak | Ya |
| Cadangan otomatis | Tidak: tutup Tasker dan salin foldernya (menu Server, «Open the data folder of this computer») | Ya |

Anda dapat mengubahnya nanti di menu Server. Proyek tidak berpindah dari satu mode ke mode lain secara otomatis.

### Pembaruan

Aplikasi mencari rilis baru saat dijalankan dan memasangnya setelah Anda mengonfirmasi (AppImage, installer Windows, dan
APK). Matikan fitur itu, atau pilih kanal alpha, beta, atau stable di Settings. Aplikasi web hanya memberi tahu bahwa server
memiliki versi lebih baru.

### Desktop Linux (x86_64)

Pasang atau perbarui tanpa root:

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

Skrip ini mengambil rilis stable terbaru, jika tidak ada maka beta, jika tidak ada maka alpha.

```bash
# ... | sh -s -- --channel alpha    every build
# ... | sh -s -- --check            show the installed and newest version
# ... | sh -s -- --uninstall        remove it; settings are kept
```

Jika mulai dengan lambat, pasang `fuse3`.

### Windows

Unduh [installer](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) dan jalankan.

### Android (8.0 atau lebih baru)

Unduh [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) dan izinkan pemasangannya. Hal yang belum dicoba
tercantum di [issue #4](https://github.com/aiyu-ayaan/tasker/issues/4).

## Jalankan server Anda

Server hadir dalam dua image, untuk amd64 dan arm64 (Raspberry Pi bisa digunakan):
`ghcr.io/aiyu-ayaan/tasker` dan `ghcr.io/aiyu-ayaan/tasker-live`.

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

Atur `LIVE_SECRET` (`openssl rand -hex 32`) di `.env`. Untuk menggunakan image yang sudah
dipublikasikan, tambahkan `docker-compose.override.yml`:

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

Buka `http://<host>:3000` dan buat akun pertama: akun ini menjadi administrator. Lakukan segera setelah server menyala,
karena sebelum itu siapa saja yang dapat menjangkau server bisa melakukannya.

| Variabel di `.env` | Default | Fungsinya |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | Aplikasi, satu-satunya port yang dibutuhkan pengguna |
| `LIVE_PORT` | 3001 | Server live, hanya dapat dijangkau dari mesin ini |
| `TASKER_INSECURE_COOKIE` | 0 | `1` mengizinkan masuk melalui http biasa |
| `BACKUP_KEY` | tidak ada | Mengenkripsi cadangan. Tanpanya tidak ada cadangan. Simpan di tempat kedua |
| `SERVER_KEY` | dibuat oleh server | Menyegel kunci proyek terenkripsi dan penyedia AI di basis data |

<details>
<summary><b>Cadangan, enkripsi, AI, reverse proxy, dan berjalan tanpa Docker</b></summary>

**Cadangan** di bawah `/admin`, Backups: satu zip terenkripsi dari segalanya, sesuai jadwal, ke folder, S3, WebDAV, atau Google
Drive, dengan pesan ke Telegram, ntfy, Gotify, Discord, Slack, atau webhook. Memerlukan `BACKUP_KEY`. Cara mengatur,
memulihkan, dan memindahkannya ke server lain: [docs/BACKUP.md](../BACKUP.md). Semua orang juga dapat menyimpan proyek tunggal di
repositori GitHub mereka sendiri, terbaca atau terenkripsi: [docs/GITHUB.md](../GITHUB.md). Tidak perlu Postgres maupun Redis.

Proyek terenkripsi terbuka di setiap perangkat tempat seseorang masuk, karena server menyimpan kuncinya. Ia menyegelnya dengan
`SERVER_KEY`, atau dengan file `server.key` di samping basis data. Siapa pun yang hanya memiliki basis data tidak dapat membaca apa pun;
siapa pun yang memiliki keduanya, atau menjalankan server, dapat membacanya. Jika kunci itu hilang, proyek terenkripsi tidak dapat dibuka lagi. Cadangan
dari panel admin memuatnya, terenkripsi dengan `BACKUP_KEY`.

**AI** mati hingga administrator mengaturnya di `/admin`: pilih salah satu dari sekitar 290 layanan (OpenAI, Anthropic,
Google, NVIDIA, OpenRouter, OpenCode Zen, Ollama, dan lainnya, atau alamat apa pun yang menggunakan protokol OpenAI), masukkan
kunci, pilih model dari daftar beserta harganya, dan tentukan seberapa sering orang boleh bertanya per hari. Dengan beberapa layanan, layanan berikutnya menjawab saat satu gagal. Baru setelah itu
«Ask AI» muncul di editor. Teks yang ditanyakan seseorang dan judul halamannya dikirim ke layanan tersebut; teks proyek terenkripsi tidak pernah dikirim.
Halaman yang sama menunjukkan berapa banyak token yang telah digunakan setiap orang.

**Jangkau dari mana saja** melalui reverse proxy dengan TLS (Caddy, nginx, Cloudflare Tunnel). Ia harus meneruskan
WebSockets untuk `/live`; nginx memerlukan header `Upgrade` dan `Connection`. Tanpa live server, jangan buffer
`/api/events`.

Cookie masuk memerlukan https (localhost dikecualikan). Dengan `TASKER_INSECURE_COOKIE=1`, kata sandi dan sesi dikirim
tanpa enkripsi, jadi gunakan hanya di jaringan yang Anda percaya.

**Tanpa Docker:** `pnpm build`, lalu `pnpm start` dengan `NODE_ENV=production` dan `DATABASE_PATH` di disk
persisten. Untuk menulis bersama, jalankan juga program dari `live/` dengan `LIVE_SECRET` yang sama, dan arahkan Tasker ke sana dengan
`LIVE_URL` (default `http://127.0.0.1:3001`). Gambar disimpan di samping basis data, atau ke penyimpanan kompatibel S3 melalui
variabel `AWS_*`.

</details>

## Bagaimana semuanya terhubung

![Aplikasi web, desktop, dan Android serta alat berbicara dengan server Tasker, yang menyimpan datanya di SQLite dan folder atau S3, meneruskan penulisan langsung ke server Rust, dan hanya menghubungi layanan lain jika Anda mengaturnya](../architecture.svg)

- **Satu alamat.** Aplikasi dan alat hanya berbicara dengan server Tasker. Ia meneruskan penulisan langsung ke server Rust, yang
  tidak pernah dijangkau browser secara langsung.
- **Ringan dijalankan.** Dua kontainer dan dua file SQLite. Semua yang ada di dalam kotak putus-putus bersifat opsional.

## Apa yang berjalan di latar belakang

Tidak ada yang perlu memulai atau mengawasi semua ini. Ia dimulai bersama server atau aplikasi dan berlanjut lagi setelah restart atau
koneksi terputus, kecuali jika teks menyatakan sebaliknya.

![Empat baris: antrean di aplikasi dari ketukan ke server dan kembali, cadangan dari jadwal ke setiap tempat, proyek yang berubah menunggu gilirannya dan dikirim ke GitHub, serta timer server](../background.svg)

<details>
<summary><b>Detail antrean, cadangan, GitHub, dan timer</b></summary>

### Antrean di aplikasi

Apa yang Anda lakukan langsung tampil di layar; aplikasi mengirimnya dari antrean, satu per satu, sesuai urutan Anda melakukannya.
Di web dan desktop, itu mencakup membuat, menyunting, memindah, mengurutkan, mengelompokkan, mengarsipkan, menghapus, dan mengurungkan. Android melakukan hal yang sama.

| Apa yang terjadi | Apa yang dilakukan aplikasi |
| --- | --- |
| Server menerimanya | Tidak ada lagi yang terlihat. Begitu antrean kosong, aplikasi memuat status saat ini satu kali |
| Tidak ada koneksi, atau server sedang memulai | Ia memberi tahu demikian, menyimpan permintaan, dan mencoba lagi setelah 2 detik, lalu 4, 8, dan seterusnya hingga satu menit; segera mengirim saat koneksi kembali |
| Server menolaknya | Entri kembali, dengan pesan yang menjelaskan alasannya |
| Jawaban hilang di perjalanan | Aplikasi bertanya lagi dengan kunci yang sama, dan server menjawab tanpa melakukannya dua kali |
| Orang lain mengubah hal lain pada tugas yang sama | Kedua perubahan tetap ada. Pada teks dan label, keduanya digabungkan |
| Orang lain mengubah hal yang sama | Milik mereka tetap ada, dan pesan memberi tahu demikian |
| Anda menekan Urungkan sebelum terkirim | Dihapus dari antrean; server tidak pernah mengetahuinya |
| Anda menekan Urungkan setelahnya | Jalan kembali juga melewati antrean |

Tidak masuk antrean: gambar dan foldernya, lukisan, menduplikasi, mengonversi, dan memulihkan dari arsip. Semuanya
menunggu sampai antrean kosong dan membutuhkan koneksi.

Antrean dan salinan data Anda disimpan di perangkat: aplikasi terbuka tanpa koneksi, dan apa yang masih menunggu
tetap aman saat aplikasi ditutup. Di browser melalui http biasa, proyek terenkripsi tidak dimasukkan ke salinan tersebut.

### Cadangan server

Server memeriksa jadwal setiap 30 detik. Satu proses cadangan atau pemulihan berjalan pada satu waktu. Jika server mati pada
waktu yang dijadwalkan, ia membuat satu cadangan saat kembali menyala. Setiap tempat yang Anda tambahkan mendapat salinan, yang lama dihapus sesuai
jumlah yang Anda pilih, dan kanal Anda mendapat pesan. Selengkapnya di [docs/BACKUP.md](../BACKUP.md).

### Proyek di GitHub

Hanya server yang mengirim ke GitHub, tidak pernah aplikasi, sehingga dua perangkat tidak membuat commit yang sama dua kali. Ia memeriksa sekali
semenit apa yang jatuh tempo dan mengirim satu proyek pada satu waktu.

- **Kapan:** setiap jam, 6 jam, atau hari, setelah 10, 25, atau 100 perubahan, atau hanya saat Anda menekan Sync now.
- **Tidak pernah terlalu sering:** sebuah proyek berjalan sendiri paling sering setiap 15 menit, dengan tombol paling sering setiap 2 menit, dan
  setiap orang menulis paling banyak 300 hal per jam. Ini menjaga agar GitHub tidak menganggap Anda spammer.
- **Setelah kesalahan:** ia menunggu 15 menit, lalu 30, lalu satu jam, hingga satu hari.

Selengkapnya di [docs/GITHUB.md](../GITHUB.md).

### Timer langsung di server

| Apa | Seberapa sering |
| --- | --- |
| Pengetikan dikirim ke semua orang di teks yang sama | dikumpulkan selama 50 ms |
| Kursor orang lain | dikumpulkan selama 100 ms |
| Teks yang sedang ditulis disimpan ke basis data utama | 2 detik setelah tombol terakhir, paling lambat setelah 10 |
| Tanda kehidupan pada koneksi terbuka | setiap 25 detik |
| Koneksi orang yang sudah keluar ditutup | setiap 15 detik |
| Gambar dicocokkan dengan folder atau S3-nya | segera setelah perubahan, dan setiap 5 menit untuk yang gagal |
| Jadwal cadangan | setiap 30 detik |
| GitHub: apa yang jatuh tempo | setiap menit |

Untuk memantau server dari luar, tanya `/api/health` pada Tasker; server live menjawab di `/health`, hanya dari mesin yang
sama.

</details>

## Akun dan keamanan

<details>
<summary><b>Pendaftaran, peran, kata sandi, dan penguncian</b></summary>

- Siapa pun yang dapat menjangkau server dapat membuat akun, hingga administrator menutup pendaftaran di `/admin`.
- Setiap orang hanya melihat proyeknya sendiri dan yang dibagikan. Administrator selain itu juga melihat daftar orang dan
  pengaturan gambar.
- Kata sandi disimpan sebagai hash Argon2id, sesi sebagai cookie HttpOnly (90 hari dengan «Keep me signed in»).
- Peran tertinggi yang berlaku yang menang: view, edit (mengubah, menambah, dan membuang ke sampah apa yang ada di dalam) atau owner (berbagi, membuang
  proyek ke sampah, menghapus permanen). Halaman mengikuti proyeknya dan halaman di atasnya.
- Orang tanpa akun paling banyak dapat mengubah teks halaman yang dibagikan, tidak pernah tugas.
- Google, GitHub, atau Microsoft dapat dihubungkan ke akun yang sudah ada, termasuk dengan email lain: pada saat masuk pertama kali
  dengan kata sandinya, atau nanti di pengaturan. Dua akun tidak pernah digabungkan hanya karena emailnya sama.
- Token akses tidak pernah memiliki hak lebih dari orang yang membuatnya, dan dimulai tanpa hak: apa yang boleh dibaca,
  dibuat, disunting, atau dihapus oleh agen AI diatur per proyek di Settings, AI agents. Agen dapat meminta akses di sana.
- Data penggunaan dan umpan balik mati. Dengan server [Dwell](https://github.com/aiyu-ayaan/Dwell) milik Anda sendiri, Anda dapat menyalakannya
  di `/admin`. Setiap orang ditanya terlebih dahulu dan dapat mematikan data penggunaan di pengaturan, untuk semua perangkatnya
  sekaligus. Judul, teks, nama, dan email tidak pernah dikirim, dan dari proyek terenkripsi tidak ada yang dihitung.
- Masuk terkunci selama 15 menit setelah 10 kali percobaan gagal. Satu alamat dapat membuat 5 akun per jam.
- Lupa kata sandi: administrator membuat tautan sekali pakai di `/admin`. Untuk kata sandi administrator sendiri,
  `docker compose exec tasker node dist/server/index.js reset-password` mencetak tautan seperti itu.
- **Beralih dari versi satu akun:** akun Anda menjadi administrator dan mempertahankan semua proyeknya.
  Cadangkan basis data terlebih dahulu; versi lama tidak dapat membukanya setelahnya.

</details>

## Pengembangan

Memerlukan Node 22+, pnpm (`corepack enable`), dan untuk penyuntingan langsung, Rust.

```bash
pnpm install
cp .env.example .env
pnpm dev                  # open http://localhost:5173
```

`pnpm demo` dimulai dengan data contoh (lima proyek, sekitar 5.000 tugas) di basis datanya sendiri. Masuk dengan
`demo@example.com` / `demo-password-1234`. Tanpa cargo, jalankan live server di Docker dengan `pnpm dev:live`.

| Perintah | Tujuan |
| --- | --- |
| `pnpm check` | Pemeriksaan tipe |
| `pnpm test` | Tes; tes untuk live server memerlukan `cargo build` di `live/`, jika tidak maka dilewati |
| `pnpm loadtest` | 200 orang di satu halaman; memerlukan `cargo build --release` di `live/` |
| `pnpm build` / `pnpm start` | Build dan jalankan produksi |
| `pnpm desktop` / `pnpm desktop:dist` | Jalankan / kemas aplikasi desktop |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | Buat / terapkan migrasi |

Aplikasi Android ada di `android/`; lihat [android/README.md](../../android/README.md). Cara rilis dibuat ada di
[docs/RELEASE.md](../RELEASE.md).

**Menerjemahkan:** semua teks web ada di [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json) (27 bahasa di `src/shared/i18n/` dan `android/`); ganti bahasa di **Settings, Language**.

## Berkontribusi

Laporan bug dan ide disambut baik sebagai [issues](https://github.com/aiyu-ayaan/tasker/issues). Rencananya bersifat publik di
[papan pengembangan](https://github.com/users/aiyu-ayaan/projects/4). Perubahan dilakukan melalui pull request; jalankan
`pnpm check` dan `pnpm test` terlebih dahulu.

## Dibangun di atas Tasker milik tomate_salat

Tasker dibuat oleh [**tomate_salat**](https://github.com/tomate-salat). Ide dan inti dari aplikasi ini adalah
miliknya: rencana dengan rilis dan milestone, skill tree, linimasa dengan perkiraannya, grafik ketergantungan,
buku desain, gambar, endpoint MCP, dan [plugin Godot](https://github.com/tomate-salat/godot-tasker).
Ia membangunnya sebagai alat yang terfokus dan dipikirkan matang-matang untuk pengembang solo dan membagikannya di bawah lisensi MIT, yang
memungkinkan fork ini ada. Terima kasih. Jika Anda menyukai apa yang Anda lihat di sini, kunjungi karyanya.

<details>
<summary><b>Apa yang ditambahkan fork ini</b></summary>

Fork ini mengambil alat satu orang tersebut dan membukanya untuk beberapa orang dan lebih banyak perangkat.

| | Aslinya | Fork ini |
| --- | --- | --- |
| Pengguna | Satu akun, secara sengaja | Akun untuk beberapa orang, masing-masing dengan proyeknya sendiri |
| Berbagi | Tidak ada | Sebuah proyek atau halaman, dengan orang lain, semua akun, atau siapa pun dengan tautan; lihat atau sunting |
| Bahasa | Jerman | Inggris, dengan semua teks antarmuka web dalam satu file |
| Klien | Web | Web, desktop (Linux, Windows), dan aplikasi Android native untuk ponsel dan tablet |
| Catatan | Deskripsi tugas dan buku desain | Juga halaman bersarang dengan menu `/`, kolom, callout, persamaan, dan lainnya |
| Menulis bersama | Tab dan perangkat tetap sinkron | Beberapa orang dalam satu teks, dengan kursor; suntingan yang dibuat offline digabungkan |
| Proyek | Datar | Sub-proyek, masing-masing dengan ikonnya sendiri; untuk tugas, catatan, atau keduanya; terenkripsi jika diinginkan |
| Hosting | `npm`, di-host di Railway | Image Docker untuk amd64 dan arm64, `pnpm` |
| Rilis | Jalankan dari sumber | Installer, APK bertanda tangan, dan image dari GitHub Actions |

</details>

## Lisensi

[MIT](../../LICENSE). Karya asli © 2026 [tomate_salat](https://github.com/tomate-salat).
