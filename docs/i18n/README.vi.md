<div align="center">

<img src="../brand/app-icon.svg" alt="Logo Tasker" width="96" />

# Tasker

Trình quản lý dự án tự lưu trữ (self-hosted) với tác vụ, cột mốc, bản phát hành, sổ thiết kế và ghi chú.<br />
Có ứng dụng web, máy tính và Android gốc vẫn hoạt động khi không có kết nối mạng.<br />
Làm việc một mình? Từ bản phát hành tiếp theo, ứng dụng máy tính cũng sẽ chạy mà không cần máy chủ.

[![Latest release](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![License: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**Tải xuống:** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#chạy-máy-chủ-của-bạn)

[Tất cả bản tải xuống](#tải-xuống) · [Chạy máy chủ của bạn](#chạy-máy-chủ-của-bạn) · [Tính năng](#tính-năng) · [Tác nhân AI](#tác-nhân-ai) · [Ảnh chụp màn hình](#ảnh-chụp-màn-hình) · [Phát triển](#phát-triển)

**Ngôn ngữ:** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Bahasa Indonesia](README.id.md) · [العربية](README.ar.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · [Türkçe](README.tr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Italiano](README.it.md) · Tiếng Việt · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Video ra mắt Tasker: từ đoạn chat stream đến ứng dụng hoàn chỉnh" width="288" />

</div>

Hãy sao lưu dữ liệu trước khi cập nhật.

![Kế hoạch của một dự án: bản phát hành, cột mốc và các tác vụ](../screenshots/web-plan.png)

Máy chủ gồm hai container với hai tệp SQLite và chạy được trên Raspberry Pi. Giao diện web dùng React, máy chủ dùng
Node với Hono, chỉnh sửa trực tiếp dùng Rust, ứng dụng máy tính dùng Electron và ứng dụng Android dùng Kotlin với Compose.

## Bắt đầu nhanh

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

Mở `http://localhost:3000` và tạo tài khoản đầu tiên; tài khoản đó sẽ trở thành quản trị viên. Để cài đặt trên máy khác, dùng
image dựng sẵn và TLS, hãy xem [Chạy máy chủ của bạn](#chạy-máy-chủ-của-bạn).

## Tính năng

### Lập kế hoạch

- Cột mốc và tác vụ lồng nhau sâu tùy thích, kèm trạng thái, độ ưu tiên, nhãn và đánh dấu
- Bản phát hành với các kênh để đánh dấu hoàn thành và nhật ký thay đổi (changelog) tự tạo từ các tác vụ đã xong
- Kế hoạch dưới dạng danh sách hoặc thẻ, cây kỹ năng và dòng thời gian dự báo theo tốc độ làm việc của bạn
- Phụ thuộc giữa tác vụ, cột mốc và bản phát hành, hiển thị dưới dạng đồ thị
- Tìm kiếm (`/` hoặc Ctrl+K), hoàn tác và thùng rác để khôi phục hoặc dọn sạch chỉ với một nút bấm

### Viết nội dung

- Sổ thiết kế bên cạnh các tác vụ: các mục được đánh số, nguyên tắc cốt lõi, bảng thuật ngữ, câu hỏi mở, quyết định và danh mục;
  xuất ra PDF hoặc Markdown
- Các trang ghi chú lồng nhau có liên kết tới tác vụ (`$142`); mở trang bên cạnh kế hoạch, mở tác vụ bên cạnh trang
- Markdown hỗ trợ danh sách kiểm tra, hình ảnh, tệp và bản vẽ Excalidraw
- Sơ đồ viết bằng văn bản (Mermaid): lưu đồ, kiến trúc, trình tự, cơ sở dữ liệu và nhiều loại khác, nằm trong thẻ riêng có
  thư mục; tác nhân AI cũng có thể viết chúng
- Địa chỉ web tự động thành liên kết, kèm bản xem trước của trang đích

### Làm việc nhóm

- Chia sẻ dự án (chọn dự án con nào mà liên kết hoặc người được thêm có thể thấy) hoặc từng trang riêng lẻ, và đặt lại thành riêng tư; tối đa 200 người có thể cùng viết trên một trang cùng lúc
- Thay đổi hiển thị trên mọi thiết bị đang mở mà không cần tải lại trang
- Đăng nhập bằng email và mật khẩu, Google, GitHub hoặc Microsoft, và liên kết chúng vào một tài khoản

### Mã hóa và sao lưu

- Dự án được mã hóa: văn bản, hình ảnh và tệp được lưu trữ niêm phong. Mọi thứ đều hoạt động trong đó trừ "Hỏi AI"
- Sao lưu toàn bộ máy chủ theo lịch trình, kèm thông báo khi sao lưu thất bại ([docs/BACKUP.md](../BACKUP.md))
- Lưu giữ dự án trong kho lưu trữ GitHub của riêng bạn, riêng tư hoặc công khai, dạng đọc được hoặc mã hóa, và khôi phục lại từ đó
  ([docs/GITHUB.md](../GITHUB.md))

## Tác nhân AI

Tasker có điểm cuối MCP. Claude Code, Antigravity, Codex, GitHub Copilot, OpenCode và các công cụ khác hoạt động với dự án, trang,
tác vụ, bản phát hành, sổ thiết kế và tệp, đồng thời có hướng dẫn để chuyển cả một thư mục vào. Lệnh sẵn dùng cho
từng tác nhân nằm trong **Cài đặt, Tác nhân AI**.

[Plugin tác nhân Tasker](../../agent-plugin/README.md) bổ sung hook khởi động phiên. Nó cung cấp cho
tác nhân các quy tắc để ghi kế hoạch, tác vụ, quyết định và tài liệu vào Tasker. Trong Claude Code:

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### Câu lệnh mẫu để bắt đầu

Hãy kết nối điểm cuối MCP trước. Sau đó mở tác nhân của bạn trong kho lưu trữ và dán một trong các câu lệnh này. Cả hai đều đã được chạy thử với Claude
Sonnet trên một kho lưu trữ ví dụ nhỏ, không dùng plugin.

**Thiết lập dự án**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**Chuyển dự án hiện có vào Tasker**

Tác nhân sẽ hiển thị kế hoạch của nó trước. Trả lời "yes" hoặc nêu những điểm cần thay đổi.

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

Ngoài ra còn có "Hỏi AI" trong trình soạn thảo, sử dụng dịch vụ do quản trị viên của bạn chọn,
[plugin Godot](https://github.com/tomate-salat/godot-tasker) của tác giả gốc và tính năng nhập từ tệp xuất CSV của Codecks.

## Ảnh chụp màn hình

Mọi dữ liệu trong hình đều là dữ liệu giả lập (`pnpm demo`).

**Web và máy tính**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="Tổng quan: công việc đang thực hiện bên cạnh các trang mới nhất" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="Giao diện sáng: kế hoạch với một trang bên cạnh" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="Cây kỹ năng" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="Dòng thời gian kèm dự báo" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="Sổ thiết kế: các mục theo mức độ hoàn thiện" />
  <img src="../screenshots/web-note.png" width="49%" alt="Trang ghi chú với danh sách kiểm tra và bảng" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android: tổng quan" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android: kế hoạch" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android: dòng thời gian" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android: sổ thiết kế" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android: dự án" />
</p>

## Tải xuống

| Nền tảng | Tải xuống | Yêu cầu |
| --- | --- | --- |
| Windows | [Trình cài đặt (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 trở lên, 64-bit |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 trở lên |
| Máy chủ | [Docker images](#chạy-máy-chủ-của-bạn) | amd64 hoặc arm64 |

Các phiên bản cũ hơn và ghi chú phát hành nằm trong [Releases](https://github.com/aiyu-ayaan/tasker/releases). Ứng dụng Android
sẽ hỏi địa chỉ máy chủ của bạn trong lần khởi chạy đầu tiên.

### Có hoặc không có máy chủ

Từ bản phát hành sau 0.0.1-alpha.5 trở đi, ứng dụng máy tính sẽ hỏi bạn muốn sử dụng theo cách nào ở lần khởi chạy đầu tiên. Từ phiên bản đó trở về trước
cần phải có máy chủ.

| | Trên máy tính này | Với máy chủ |
| --- | --- | --- |
| Dành cho | Một người, không cần tài khoản | Nhiều người |
| Dữ liệu của bạn | Trong một thư mục trên máy tính này | Trên máy chủ |
| Tác vụ, kế hoạch, trang, sơ đồ, sổ thiết kế | Có | Có |
| AI, đồng bộ GitHub, tác nhân qua MCP | Có, thiết lập trong Cài đặt | Có, AI và GitHub do quản trị viên thiết lập |
| Chia sẻ, cùng viết, web và Android | Không | Có |
| Sao lưu tự động | Không: đóng Tasker và sao chép thư mục của nó (menu Máy chủ, "Mở thư mục dữ liệu của máy tính này") | Có |

Bạn có thể thay đổi lựa chọn này sau trong menu Máy chủ. Dự án không tự động chuyển từ chế độ này sang chế độ kia.

### Cập nhật

Các ứng dụng kiểm tra bản phát hành mới khi khởi động và cài đặt sau khi bạn xác nhận (AppImage, trình cài đặt Windows và
APK). Tắt tính năng này, hoặc chọn kênh alpha, beta hoặc stable, trong phần Cài đặt. Ứng dụng web chỉ thông báo rằng máy chủ
có phiên bản mới hơn.

### Máy tính Linux (x86_64)

Cài đặt hoặc cập nhật, không cần quyền root:

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

Lệnh này lấy bản phát hành stable mới nhất, nếu không có thì lấy beta, rồi đến alpha.

```bash
# ... | sh -s -- --channel alpha    every build
# ... | sh -s -- --check            show the installed and newest version
# ... | sh -s -- --uninstall        remove it; settings are kept
```

Nếu khởi động chậm, hãy cài đặt `fuse3`.

### Windows

Tải xuống [trình cài đặt](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) và chạy nó.

### Android (8.0 trở lên)

Tải xuống [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) và cho phép cài đặt. Những phần chưa được thử nghiệm được
liệt kê trong [issue #4](https://github.com/aiyu-ayaan/tasker/issues/4).

## Chạy máy chủ của bạn

Máy chủ gồm hai image, dành cho amd64 và arm64 (chạy được trên Raspberry Pi):
`ghcr.io/aiyu-ayaan/tasker` và `ghcr.io/aiyu-ayaan/tasker-live`.

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

Đặt `LIVE_SECRET` (`openssl rand -hex 32`) trong `.env`. Để sử dụng các image đã phát hành,
hãy thêm `docker-compose.override.yml`:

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

Mở `http://<host>:3000` và tạo tài khoản đầu tiên: tài khoản đó sẽ trở thành quản trị viên. Hãy làm ngay sau khi khởi động,
vì trước thời điểm đó bất kỳ ai truy cập được máy chủ đều có thể tạo.

| Biến trong `.env` | Mặc định | Chức năng |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | Ứng dụng, cổng duy nhất người dùng cần |
| `LIVE_PORT` | 3001 | Máy chủ live, chỉ truy cập được từ chính máy này |
| `TASKER_INSECURE_COOKIE` | 0 | `1` cho phép đăng nhập qua http thông thường |
| `BACKUP_KEY` | không có | Mã hóa các bản sao lưu. Không có nó thì không có bản sao lưu. Hãy giữ ở một nơi thứ hai |
| `SERVER_KEY` | do máy chủ tạo | Niêm phong khóa của các dự án mã hóa và của các nhà cung cấp AI trong cơ sở dữ liệu |

<details>
<summary><b>Sao lưu, mã hóa, AI, reverse proxy và chạy không cần Docker</b></summary>

**Sao lưu** trong `/admin`, Sao lưu: một tệp zip mã hóa duy nhất chứa mọi thứ, theo lịch trình, tới thư mục, S3, WebDAV hoặc Google
Drive, kèm thông báo qua Telegram, ntfy, Gotify, Discord, Slack hoặc webhook. Cần có `BACKUP_KEY`. Cách thiết lập,
khôi phục và chuyển sang máy chủ khác: [docs/BACKUP.md](../BACKUP.md). Mọi người cũng có thể giữ từng dự án riêng lẻ trong một
kho lưu trữ GitHub của riêng mình, ở dạng đọc được hoặc mã hóa: [docs/GITHUB.md](../GITHUB.md). Không cần Postgres hay Redis.

Các dự án được mã hóa mở được trên mọi thiết bị mà người dùng đăng nhập, vì máy chủ giữ khóa của chúng. Nó niêm phong các khóa đó bằng
`SERVER_KEY`, hoặc bằng tệp `server.key` nằm cạnh cơ sở dữ liệu. Ai chỉ có cơ sở dữ liệu sẽ không đọc được gì;
ai có cả hai, hoặc vận hành máy chủ, sẽ đọc được. Nếu mất khóa đó, các dự án mã hóa sẽ không thể mở lại được nữa. Các bản sao lưu
từ bảng quản trị có chứa khóa này, được mã hóa bằng `BACKUP_KEY`.

**AI** bị tắt cho đến khi quản trị viên thiết lập trong `/admin`: chọn một trong khoảng 290 dịch vụ (OpenAI, Anthropic,
Google, NVIDIA, OpenRouter, OpenCode Zen, Ollama và các dịch vụ khác, hoặc bất kỳ địa chỉ nào dùng giao thức của OpenAI), nhập
khóa, chọn mô hình từ danh sách kèm giá và quy định số lần mọi người được hỏi mỗi ngày. Khi có nhiều dịch vụ, dịch vụ tiếp theo sẽ trả lời nếu một dịch vụ gặp lỗi. Chỉ khi đó
"Hỏi AI" mới xuất hiện trong trình soạn thảo. Văn bản được hỏi và tiêu đề trang của nó sẽ gửi tới dịch vụ đó; văn bản của các dự án mã hóa không bao giờ được gửi đi.
Cùng trang đó hiển thị số token mà mỗi người đã sử dụng.

**Truy cập từ mọi nơi** qua reverse proxy có TLS (Caddy, nginx, Cloudflare Tunnel). Proxy phải chuyển tiếp
WebSockets cho `/live`; nginx cần các header `Upgrade` và `Connection`. Nếu không có máy chủ live, không đệm (buffer)
`/api/events`.

Cookie đăng nhập yêu cầu https (localhost được miễn). Với `TASKER_INSECURE_COOKIE=1`, mật khẩu và phiên làm việc truyền đi
không được mã hóa, vì vậy chỉ dùng trên mạng bạn tin cậy.

**Không dùng Docker:** chạy `pnpm build`, sau đó `pnpm start` với `NODE_ENV=production` và `DATABASE_PATH` trên ổ đĩa
lưu trữ bền vững. Để cùng viết trực tiếp, hãy chạy thêm chương trình từ `live/` với cùng `LIVE_SECRET`, và trỏ Tasker tới đó bằng
`LIVE_URL` (mặc định `http://127.0.0.1:3001`). Hình ảnh được lưu cạnh cơ sở dữ liệu, hoặc lên bộ nhớ tương thích S3 thông qua các biến
`AWS_*`.

</details>

## Cách mọi thứ kết hợp với nhau

![Ứng dụng web, máy tính, Android và các công cụ giao tiếp với máy chủ Tasker, nơi lưu dữ liệu trong SQLite và thư mục hoặc S3, chuyển phần viết trực tiếp sang máy chủ Rust và chỉ kết nối dịch vụ khác nếu bạn thiết lập](../architecture.svg)

- **Một địa chỉ duy nhất.** Ứng dụng và công cụ chỉ giao tiếp với máy chủ Tasker. Máy chủ chuyển phần viết trực tiếp sang máy chủ Rust, nơi
  trình duyệt không bao giờ kết nối trực tiếp.
- **Nhẹ nhàng khi chạy.** Hai container và hai tệp SQLite. Mọi thứ trong khung nét đứt đều là tùy chọn.

## Những gì chạy ở chế độ nền

Không ai phải khởi động hay theo dõi bất kỳ thứ gì trong số này. Nó bắt đầu cùng máy chủ hoặc ứng dụng và tự tiếp tục lại sau khi khởi động lại hoặc
mất kết nối, trừ những trường hợp được nêu khác.

![Bốn hàng: hàng đợi trong ứng dụng từ lúc chạm đến máy chủ và quay lại, sao lưu theo lịch trình tới mọi nơi, dự án thay đổi chờ đến lượt gửi lên GitHub và các bộ hẹn giờ của máy chủ](../background.svg)

<details>
<summary><b>Chi tiết về hàng đợi, sao lưu, GitHub và bộ hẹn giờ</b></summary>

### Hàng đợi trong ứng dụng

Những gì bạn làm hiển thị trên màn hình ngay lập tức; ứng dụng gửi chúng từ một hàng đợi, lần lượt từng mục, theo đúng thứ tự bạn đã thao tác.
Trên web và máy tính, đó là tạo, sửa, di chuyển, sắp xếp, nhóm, lưu trữ, xóa và hoàn tác. Android cũng làm tương tự.

| Điều gì xảy ra | Ứng dụng làm gì |
| --- | --- |
| Máy chủ chấp nhận | Không có gì thêm để hiển thị. Khi hàng đợi trống, ứng dụng tải trạng thái hiện tại một lần |
| Không có kết nối, hoặc máy chủ đang khởi động | Thông báo trạng thái, giữ yêu cầu lại và thử lại sau 2 giây, rồi 4, 8 giây cho đến tối đa một phút; gửi ngay khi có kết nối lại |
| Máy chủ từ chối | Mục đó được hoàn lại, kèm thông báo nêu lý do |
| Phản hồi bị mất trên đường truyền | Ứng dụng hỏi lại với cùng khóa và máy chủ trả lời mà không thực hiện hai lần |
| Người khác sửa một phần khác trên cùng tác vụ | Cả hai thay đổi đều được giữ. Trong văn bản và nhãn, chúng được gộp lại |
| Người khác sửa cùng một phần | Thay đổi của họ được giữ lại, và một thông báo báo cho bạn biết |
| Bạn nhấn Hoàn tác trước khi gửi đi | Yêu cầu bị xóa khỏi hàng đợi; máy chủ không hề hay biết |
| Bạn nhấn Hoàn tác sau khi đã gửi | Thao tác quay lại cũng đi qua hàng đợi |

Không nằm trong hàng đợi: hình ảnh và thư mục của chúng, bản vẽ, nhân bản, chuyển đổi và khôi phục từ kho lưu trữ. Chúng
đợi cho đến khi hàng đợi trống và cần có kết nối.

Hàng đợi và một bản sao dữ liệu của bạn được lưu trên thiết bị: ứng dụng mở được khi không có kết nối, và những gì đang chờ
vẫn còn nguyên khi đóng ứng dụng. Trong trình duyệt chạy http thông thường, các dự án được mã hóa sẽ không có trong bản sao đó.

### Sao lưu máy chủ

Máy chủ kiểm tra lịch trình mỗi 30 giây. Mỗi lần chỉ chạy một tác vụ sao lưu hoặc khôi phục. Nếu máy chủ bị tắt vào thời điểm
đã lên lịch, nó sẽ tạo một bản sao lưu ngay khi hoạt động trở lại. Mọi nơi bạn đã thêm đều nhận được một bản sao, các bản cũ bị xóa theo
số lượng bạn chọn, và các kênh thông báo của bạn nhận được tin nhắn. Xem thêm trong [docs/BACKUP.md](../BACKUP.md).

### Dự án trên GitHub

Chỉ có máy chủ mới gửi lên GitHub, ứng dụng không bao giờ làm việc này, để hai thiết bị không tạo cùng một commit hai lần. Máy chủ kiểm tra mỗi
phút một lần xem dự án nào đến hạn và gửi từng dự án một.

- **Khi nào:** mỗi giờ, 6 giờ hoặc mỗi ngày, sau 10, 25 hoặc 100 thay đổi, hoặc chỉ khi bạn nhấn Đồng bộ ngay.
- **Không bao giờ quá thường xuyên:** một dự án tự động gửi tối đa 15 phút một lần, bằng nút bấm tối đa 2 phút một lần, và
  mỗi người ghi tối đa 300 mục mỗi giờ. Điều này giúp GitHub không coi bạn là spammer.
- **Sau khi gặp lỗi:** đợi 15 phút, rồi 30 phút, rồi một giờ, tối đa lên tới một ngày.

Xem thêm trong [docs/GITHUB.md](../GITHUB.md).

### Bộ hẹn giờ trực tiếp trên máy chủ

| Tác vụ | Tần suất |
| --- | --- |
| Gõ phím gửi tới mọi người trong cùng văn bản | gom trong 50 ms |
| Con trỏ của những người khác | gom trong 100 ms |
| Văn bản đang được viết được lưu vào cơ sở dữ liệu chính | 2 giây sau phím cuối cùng, chậm nhất là sau 10 giây |
| Tín hiệu duy trì trên các kết nối đang mở | mỗi 25 giây |
| Đóng kết nối của những người đã đăng xuất | mỗi 15 giây |
| Đối chiếu hình ảnh với thư mục hoặc S3 | ngay sau khi có thay đổi, và mỗi 5 phút đối với các mục bị lỗi |
| Lịch trình sao lưu | mỗi 30 giây |
| GitHub: kiểm tra mục đến hạn | mỗi phút |

Để theo dõi máy chủ từ bên ngoài, hãy gọi `/api/health` trên Tasker; máy chủ live trả lời trên `/health`, chỉ từ chính
máy đó.

</details>

## Tài khoản và bảo mật

<details>
<summary><b>Đăng ký, vai trò, mật khẩu và khóa tạm thời</b></summary>

- Bất kỳ ai kết nối được tới máy chủ đều có thể tạo tài khoản, cho đến khi quản trị viên đóng đăng ký trong `/admin`.
- Mọi người chỉ thấy dự án của riêng mình và các dự án được chia sẻ. Quản trị viên thấy thêm danh sách người dùng và
  cài đặt hình ảnh.
- Mật khẩu được lưu dưới dạng băm Argon2id, phiên đăng nhập dưới dạng cookie HttpOnly (90 ngày nếu chọn "Duy trì đăng nhập").
- Vai trò cao nhất được áp dụng sẽ có hiệu lực: xem, sửa (thay đổi, thêm và bỏ vào thùng rác những gì bên trong) hoặc chủ sở hữu (chia sẻ, bỏ
  dự án vào thùng rác, xóa vĩnh viễn). Các trang tuân theo dự án của chúng và các trang cấp trên.
- Người không có tài khoản tối đa chỉ có thể sửa văn bản của trang được chia sẻ, không bao giờ sửa được tác vụ.
- Có thể liên kết Google, GitHub hoặc Microsoft vào một tài khoản sẵn có, kể cả khi dùng email khác: ở lần đăng nhập đầu tiên
  bằng mật khẩu của tài khoản đó, hoặc sau này trong phần cài đặt. Hai tài khoản không bao giờ bị gộp chỉ vì trùng email.
- Mã truy cập (access token) không bao giờ có nhiều quyền hơn người tạo ra nó, và ban đầu không có quyền nào: những gì tác nhân AI được phép đọc,
  tạo, sửa hoặc xóa được thiết lập theo từng dự án trong Cài đặt, Tác nhân AI. Tác nhân có thể yêu cầu quyền truy cập tại đó.
- Dữ liệu sử dụng và phản hồi đang tắt. Nếu có máy chủ [Dwell](https://github.com/aiyu-ayaan/Dwell) của riêng bạn, bạn có thể bật
  chúng trong `/admin`. Mỗi người đều được hỏi trước và có thể tắt dữ liệu sử dụng trong phần cài đặt, cho tất cả thiết bị của họ
  cùng lúc. Tiêu đề, văn bản, tên và email không bao giờ được gửi đi, và các dự án mã hóa không bị thống kê bất cứ thứ gì.
- Đăng nhập bị khóa 15 phút sau 10 lần thử sai. Một địa chỉ IP có thể tạo 5 tài khoản mỗi giờ.
- Quên mật khẩu: quản trị viên tạo một liên kết dùng một lần trong `/admin`. Đối với mật khẩu của chính quản trị viên, lệnh
  `docker compose exec tasker node dist/server/index.js reset-password` sẽ in ra liên kết đó.
- **Nâng cấp từ phiên bản một tài khoản:** tài khoản của bạn trở thành quản trị viên và giữ nguyên toàn bộ dự án.
  Hãy sao lưu cơ sở dữ liệu trước; phiên bản cũ hơn sẽ không thể mở lại cơ sở dữ liệu sau khi nâng cấp.

</details>

## Phát triển

Cần Node 22+, pnpm (`corepack enable`) và Rust để chạy tính năng chỉnh sửa trực tiếp.

```bash
pnpm install
cp .env.example .env
pnpm dev                  # open http://localhost:5173
```

`pnpm demo` khởi chạy với dữ liệu mẫu (năm dự án, khoảng 5.000 tác vụ) trong cơ sở dữ liệu riêng. Đăng nhập bằng
`demo@example.com` / `demo-password-1234`. Nếu không có cargo, hãy chạy máy chủ live trong Docker bằng `pnpm dev:live`.

| Lệnh | Mục đích |
| --- | --- |
| `pnpm check` | Kiểm tra kiểu dữ liệu |
| `pnpm test` | Chạy kiểm thử; phần kiểm thử máy chủ live cần `cargo build` trong `live/`, nếu không sẽ bị bỏ qua |
| `pnpm loadtest` | 200 người trong một trang; cần `cargo build --release` trong `live/` |
| `pnpm build` / `pnpm start` | Biên dịch bản chính thức và chạy |
| `pnpm desktop` / `pnpm desktop:dist` | Chạy / đóng gói ứng dụng máy tính |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | Tạo / áp dụng migration |

Ứng dụng Android nằm trong `android/`; xem [android/README.md](../../android/README.md). Cách tạo bản phát hành nằm trong
[docs/RELEASE.md](../RELEASE.md).

**Dịch thuật:** toàn bộ văn bản web nằm trong [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json) (27 ngôn ngữ trong `src/shared/i18n/` và `android/`); chuyển ngôn ngữ trong **Cài đặt, Ngôn ngữ**.

## Đóng góp

Báo lỗi và ý tưởng luôn được hoan nghênh tại [issues](https://github.com/aiyu-ayaan/tasker/issues). Kế hoạch được công khai trên
[bảng phát triển](https://github.com/users/aiyu-ayaan/projects/4). Thay đổi được gửi qua pull request; hãy chạy
`pnpm check` và `pnpm test` trước.

## Xây dựng dựa trên Tasker của tomate_salat

Tasker được tạo ra bởi [**tomate_salat**](https://github.com/tomate-salat). Ý tưởng và cốt lõi của ứng dụng là
của họ: kế hoạch với các bản phát hành và cột mốc, cây kỹ năng, dòng thời gian với dự báo, đồ thị phụ thuộc,
sổ thiết kế, bản vẽ, điểm cuối MCP và [plugin Godot](https://github.com/tomate-salat/godot-tasker).
Họ đã xây dựng nó như một công cụ tập trung, được chăm chút kỹ lưỡng cho một nhà phát triển độc lập và chia sẻ dưới giấy phép MIT, điều đó
đã giúp nhánh (fork) này ra đời. Xin cảm ơn. Nếu bạn thích những gì bạn thấy ở đây, hãy ghé thăm dự án của họ.

<details>
<summary><b>Những gì nhánh (fork) này đã bổ sung</b></summary>

Nhánh này lấy công cụ dành cho một người đó và mở rộng ra cho nhiều người cùng nhiều thiết bị hơn.

| | Bản gốc | Nhánh này |
| --- | --- | --- |
| Người dùng | Một tài khoản, có chủ đích | Tài khoản cho nhiều người, mỗi người có dự án riêng |
| Chia sẻ | Không | Một dự án hoặc một trang, với mọi người, mọi tài khoản hoặc bất kỳ ai có liên kết; xem hoặc sửa |
| Ngôn ngữ | Tiếng Đức | Tiếng Anh, với toàn bộ văn bản giao diện web nằm trong một tệp |
| Ứng dụng khách | Web | Web, máy tính (Linux, Windows) và ứng dụng Android gốc cho điện thoại và máy tính bảng |
| Ghi chú | Mô tả tác vụ và sổ thiết kế | Thêm các trang lồng nhau với menu `/`, cột, hộp chú thích, công thức và nhiều thứ khác |
| Viết cùng nhau | Đồng bộ giữa các tab và thiết bị | Nhiều người cùng viết trong một văn bản, kèm con trỏ; chỉnh sửa ngoại tuyến được gộp lại |
| Dự án | Phẳng | Các dự án con, mỗi dự án có biểu tượng riêng; dùng cho tác vụ, ghi chú hoặc cả hai; mã hóa nếu muốn |
| Lưu trữ | `npm`, lưu trữ trên Railway | Docker image cho amd64 và arm64, `pnpm` |
| Phát hành | Chạy từ mã nguồn | Trình cài đặt, APK đã ký và image từ GitHub Actions |

</details>

## Giấy phép

[MIT](../../LICENSE). Tác phẩm gốc © 2026 [tomate_salat](https://github.com/tomate-salat).
