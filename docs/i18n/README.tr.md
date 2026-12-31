<div align="center">

<img src="../brand/app-icon.svg" alt="Tasker logosu" width="96" />

# Tasker

Görevler, kilometre taşları, sürümler, tasarım kitabı ve notlar içeren kendi sunucunuzda barındırabileceğiniz bir proje yöneticisi.<br />
İnternet bağlantısı olmadan da çalışmaya devam eden web, masaüstü ve yerel Android uygulamalarına sahiptir.<br />
Tek başınıza mı çalışıyorsunuz? Masaüstü uygulaması bir sonraki sürümden itibaren sunucu olmadan da çalışacak.

[![Son sürüm](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![Lisans: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**İndir:** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#sunucunuzu-çalıştırın)

[Tüm indirmeler](#indir) · [Sunucunuzu çalıştırın](#sunucunuzu-çalıştırın) · [Özellikler](#özellikler) · [Yapay zeka ajanları](#yapay-zeka-ajanları) · [Ekran görüntüleri](#ekran-görüntüleri) · [Geliştirme](#geliştirme)

**Diller:** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Bahasa Indonesia](README.id.md) · [العربية](README.ar.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · Türkçe · [日本語](README.ja.md) · [한국어](README.ko.md) · [Italiano](README.it.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Tasker tanıtım videosu: yayın sohbetinden bitmiş uygulamaya" width="288" />

</div>

Güncellemeden önce verilerinizi yedekleyin.

![Bir projenin planı: bir sürüm, kilometre taşı ve görevler](../screenshots/web-plan.png)

Sunucu iki SQLite dosyası içeren iki konteynerden oluşur ve bir Raspberry Pi üzerinde çalışabilir. Web istemcisi React, sunucu Hono ile Node, canlı düzenleme Rust, masaüstü uygulaması Electron ve Android uygulaması Compose ile Kotlin kullanılarak geliştirilmiştir.

## Hızlı başlangıç

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

`http://localhost:3000` adresini açın ve ilk hesabı oluşturun; bu hesap yönetici olur. Başka bir makine, hazır imajlar ve TLS için [Sunucunuzu çalıştırın](#sunucunuzu-çalıştırın) bölümüne bakın.

## Özellikler

### Planlama

- Durum, öncelik, etiket ve işaretlerle istediğiniz kadar iç içe geçebilen kilometre taşları ve görevler
- İşaretlenebilir kanallara ve tamamlanan görevlerden oluşturulan değişiklik günlüğüne sahip sürümler
- Liste veya kart görünümünde plan, yetenek ağacı ve hızınıza göre tahminde bulunan zaman çizelgesi
- Grafik olarak gösterilen görev, kilometre taşı ve sürüm bağımlılıkları
- Arama (`/` veya Ctrl+K), geri alma ve tek tuşla geri yüklenebilen veya boşaltılabilen çöp kutusu

### Yazma

- Görevlerin yanında tasarım kitabı: numaralı bölümler, temel ilkeler, sözlük, açık sorular, kararlar ve kataloglar; PDF veya Markdown olarak dışa aktarma
- Görevlere bağlantılar (`$142`) içeren iç içe not sayfaları; sayfa planın yanında, görev sayfanın yanında açılır
- Kontrol listeleri, görseller, dosyalar ve Excalidraw çizimleriyle Markdown
- Metin olarak yazılan diyagramlar (Mermaid): klasörlü ayrı bir sekmede akış şemaları, mimari, sıralama, veritabanları ve daha fazlası; yapay zeka ajanları da yazabilir
- Web adresleri, arkalarındaki sayfanın önizlemesiyle bağlantıya dönüşür

### Birlikte çalışma

- Projeleri (bir bağlantının veya eklenen kişinin hangi alt projeleri göreceğini seçerek) veya tekil sayfaları paylaşma ve tekrar gizli yapma; aynı anda bir sayfada en fazla 200 kişi yazabilir
- Değişiklikler açık olan her cihazda sayfa yenilenmeden görünür
- E-posta ve şifre, Google, GitHub veya Microsoft ile giriş yapma ve bunları tek hesaba bağlama

### Şifreleme ve yedeklemeler

- Şifreli projeler: metinler, resimler ve dosyalar mühürlü olarak saklanır. "Ask AI" dışında her şey çalışır
- Zamanlanmış tüm sunucu yedeklemeleri, başarısız olduğunda bildirim gönderir ([docs/BACKUP.md](../BACKUP.md))
- Kendi GitHub deponuzda özel veya herkese açık, okunabilir veya şifreli proje tutma ve oradan geri yükleme ([docs/GITHUB.md](../GITHUB.md))

## Yapay zeka ajanları

Tasker bir MCP uç noktasına sahiptir. Claude Code, Antigravity, Codex, GitHub Copilot, OpenCode ve diğerleri projeler, sayfalar, görevler, sürümler, tasarım kitabı ve dosyalarla çalışır; ayrıca tüm bir klasörü içeri aktarma rehberi de mevcuttur. Her ajan için hazır komut **Ayarlar, Yapay zeka ajanları** altındadır.

[Tasker ajan eklentisi](../../agent-plugin/README.md) bir oturum başlangıç kancası ekler. Ajana planları, görevleri, kararları ve belgeleri Tasker'a yazma kurallarını verir. Claude Code'da:

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### Başlangıç için istemler

Önce MCP uç noktasını bağlayın. Ardından ajanınızı depoda açın ve bunlardan birini yapıştırın. Her ikisi de eklenti olmadan küçük bir örnek depoda Claude Sonnet ile çalıştırıldı.

**Bir proje kurun**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**Mevcut bir projeyi Tasker'a taşıyın**

Ajan önce planını gösterir. "yes" yanıtını verin veya neyin değişeceğini söyleyin.

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

Ayrıca düzenleyicide yöneticinizin seçtiği servisle çalışan "Ask AI", orijinal yazarın [Godot eklentisi](https://github.com/tomate-salat/godot-tasker) ve Codecks CSV dışa aktarımından içe aktarma özelliği de bulunur.

## Ekran görüntüleri

Görsellerdeki tüm veriler uydurmadır (`pnpm demo`).

**Web ve masaüstü**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="Genel bakış: devam eden işler ve en son sayfalar" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="Açık tema: yanında sayfayla plan görünümü" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="Yetenek ağacı" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="Tahminli zaman çizelgesi" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="Tasarım kitabı: olgunluğa göre bölümler" />
  <img src="../screenshots/web-note.png" width="49%" alt="Kontrol listesi ve tablolu bir not sayfası" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android: genel bakış" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android: plan" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android: zaman çizelgesi" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android: tasarım kitabı" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android: projeler" />
</p>

## İndir

| Platform | İndir | Gereksinim |
| --- | --- | --- |
| Windows | [Yükleyici (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 veya üzeri, 64-bit |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 veya üzeri |
| Sunucu | [Docker imajları](#sunucunuzu-çalıştırın) | amd64 veya arm64 |

Eski sürümler ve sürüm notları [Releases](https://github.com/aiyu-ayaan/tasker/releases) altındadır. Android uygulaması ilk açılışta sunucunuzun adresini sorar.

### Sunuculu veya sunucusuz

0.0.1-alpha.5 sonrasındaki sürümden itibaren masaüstü uygulaması ilk açılışta nasıl kullanmak istediğinizi sorar. O sürüme kadar bir sunucu gereklidir.

| | Bu bilgisayarda | Bir sunucuyla |
| --- | --- | --- |
| Kimler için | Tek kişi, hesap yok | Birden fazla kişi |
| Verileriniz | Bu bilgisayardaki bir klasörde | Sunucuda |
| Görevler, plan, sayfalar, diyagramlar, tasarım kitabı | Evet | Evet |
| Yapay zeka, GitHub eşitleme, MCP üzerinden ajanlar | Evet, Ayarlar'dan kurulur | Evet, yapay zeka ve GitHub yönetici tarafından kurulur |
| Paylaşım, birlikte yazma, web ve Android | Hayır | Evet |
| Otomatik yedeklemeler | Hayır: Tasker'ı kapatın ve klasörünü kopyalayın (Sunucu menüsü, "Bu bilgisayarın veri klasörünü aç") | Evet |

Bunu daha sonra Sunucu menüsünden değiştirebilirsiniz. Projeler birinden diğerine kendiliğinden taşınmaz.

### Güncellemeler

Uygulamalar başlangıçta yeni sürümleri kontrol eder ve onayınızdan sonra yükler (AppImage, Windows yükleyicisi ve APK). Ayarlar'dan bunu kapatabilir veya alpha, beta ya da stable kanalını seçebilirsiniz. Web uygulaması yalnızca sunucuda daha yeni bir sürüm olduğunu bildirir.

### Linux masaüstü (x86_64)

Root olmadan kurun veya güncelleyin:

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

En yeni kararlı (stable) sürümü, yoksa beta, yoksa alpha sürümünü alır.

```bash
# ... | sh -s -- --channel alpha    her derleme
# ... | sh -s -- --check            kurulu ve en yeni sürümü göster
# ... | sh -s -- --uninstall        kaldır; ayarlar korunur
```

Yavaş açılıyorsa `fuse3` paketini kurun.

### Windows

[Yükleyiciyi](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) indirin ve çalıştırın.

### Android (8.0 veya üzeri)

[APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) dosyasını indirin ve kuruluma izin verin. Henüz denenmemiş özellikler [issue #4](https://github.com/aiyu-ayaan/tasker/issues/4) içinde listelenmiştir.

## Sunucunuzu çalıştırın

Sunucu amd64 ve arm64 (Raspberry Pi çalışır) için iki imaj olarak gelir:
`ghcr.io/aiyu-ayaan/tasker` ve `ghcr.io/aiyu-ayaan/tasker-live`.

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

`.env` içinde `LIVE_SECRET` (`openssl rand -hex 32`) değerini ayarlayın. Yayınlanan imajları kullanmak için `docker-compose.override.yml` ekleyin:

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
docker compose up -d            # override dosyası olmadan: docker compose up -d --build
```

`http://<host>:3000` adresini açın ve ilk hesabı oluşturun: yönetici olur. Bunu başlattıktan hemen sonra yapın, çünkü o zamana kadar sunucuya erişebilen herkes hesap oluşturabilir.

| `.env` içindeki değişken | Varsayılan | Ne işe yarar |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | Uygulama, kullanıcıların ihtiyaç duyduğu tek port |
| `LIVE_PORT` | 3001 | Canlı sunucu, yalnızca bu makineden erişilebilir |
| `TASKER_INSECURE_COOKIE` | 0 | `1` düz http üzerinden oturum açmaya izin verir |
| `BACKUP_KEY` | yok | Yedeklemeleri şifreler. Olmadan yedek alınmaz. İkinci bir yerde saklayın |
| `SERVER_KEY` | sunucu tarafından oluşturulur | Şifreli projelerin ve yapay zeka sağlayıcılarının anahtarlarını veritabanında mühürler |

<details>
<summary><b>Yedeklemeler, şifreleme, yapay zeka, ters proxy ve Docker olmadan çalıştırma</b></summary>

`/admin`, Yedeklemeler altında **yedekleme**: her şeyin zamanlanmış tek bir şifreli zip dosyası olarak bir klasöre, S3, WebDAV veya Google Drive'a aktarılması ve Telegram, ntfy, Gotify, Discord, Slack veya webhook ile bildirim gönderilmesi. `BACKUP_KEY` gerektirir. Kurulum, geri yükleme ve başka bir sunucuya taşıma: [docs/BACKUP.md](../BACKUP.md). Herkes ayrıca tekil projeleri kendi GitHub deposunda okunabilir veya şifreli olarak saklayabilir: [docs/GITHUB.md](../GITHUB.md). Postgres veya Redis gerekmez.

Şifreli projeler kişinin oturum açtığı her cihazda açılır çünkü sunucu anahtarlarını saklar. Bunları `SERVER_KEY` ile veya veritabanının yanındaki `server.key` dosyasıyla mühürler. Yalnızca veritabanına sahip olan biri hiçbir şey okuyamaz; her ikisine sahip olan veya sunucuyu çalıştıran okuyabilir. Bu anahtar kaybolursa şifreli projeler bir daha açılamaz. Yönetici panelinden alınan yedeklemeler bunu `BACKUP_KEY` ile şifrelenmiş olarak içerir.

**Yapay zeka**, bir yönetici `/admin` altında ayarlayana kadar kapalıdır: yaklaşık 290 servisten birini seçin (OpenAI, Anthropic, Google, NVIDIA, OpenRouter, OpenCode Zen, Ollama ve diğerleri veya OpenAI protokolünü konuşan herhangi bir adres), bir anahtar girin, fiyatlı listeden bir model seçin ve kişilerin günde kaç kez soru sorabileceğini belirleyin. Birden fazla servis varsa biri başarısız olduğunda sıradaki yanıt verir. Ancak bundan sonra düzenleyicide "Ask AI" görünür. Sorulan metin ve sayfanın başlığı o servise gider; şifreli projelerin metinleri asla gitmez. Aynı sayfa her kişinin kaç token kullandığını gösterir.

TLS'li bir ters proxy (Caddy, nginx, Cloudflare Tunnel) üzerinden **her yerden erişim**. `/live` için WebSocket trafiğini iletmelidir; nginx için `Upgrade` ve `Connection` başlıkları gerekir. Canlı sunucu yoksa `/api/events` yolunu arabelleğe almayın.

Oturum açma çerezleri https gerektirir (localhost muaftır). `TASKER_INSECURE_COOKIE=1` ile parolalar ve oturumlar şifresiz iletilir, bu yüzden yalnızca güvendiğiniz bir ağda kullanın.

**Docker olmadan:** `pnpm build`, ardından kalıcı bir diskte `NODE_ENV=production` ve `DATABASE_PATH` ile `pnpm start`. Birlikte yazma için `live/` içindeki programı da aynı `LIVE_SECRET` ile çalıştırın ve `LIVE_URL` (varsayılan `http://127.0.0.1:3001`) ile Tasker'ı ona yönlendirin. Görseller veritabanının yanına veya `AWS_*` değişkenleri üzerinden S3 uyumlu depolamaya gider.

</details>

## Parçalar nasıl bir araya gelir

![Web, masaüstü ve Android uygulamaları ile araçlar Tasker sunucusuyla konuşur; sunucu verilerini SQLite ve bir klasörde veya S3'te tutar, canlı yazmayı Rust sunucusuna iletir ve yalnızca siz ayarlarsanız diğer servislere ulaşır](../architecture.svg)

- **Tek adres.** Uygulamalar ve araçlar yalnızca Tasker sunucusuyla konuşur. Canlı yazmayı Rust sunucusuna iletir; tarayıcılar ona asla doğrudan erişmez.
- **Az kaynak tüketimi.** İki konteyner ve iki SQLite dosyası. Kesikli kutudaki her şey isteğe bağlıdır.

## Arka planda neler çalışır

Kimsenin bunları başlatması veya izlemesi gerekmez. Sunucu veya uygulamayla başlar ve aksi belirtilmedikçe yeniden başlatma veya bağlantı kopmasından sonra kaldığı yerden devam eder.

![Dört satır: dokunuştan sunucuya ve geriye uygulamalardaki kuyruk, zamanlamadan her yere yedeklemeler, sırasını bekleyip GitHub'a giden değişen projeler ve sunucunun zamanlayıcıları](../background.svg)

<details>
<summary><b>Kuyruk, yedeklemeler, GitHub ve zamanlayıcılar ayrıntılı</b></summary>

### Uygulamalardaki kuyruk

Yaptıklarınız ekranda hemen görünür; uygulama bunları bir kuyruktan, yaptığınız sırayla birbiri ardına gönderir. Web ve masaüstünde bu oluşturma, düzenleme, taşıma, sıralama, gruplama, arşivleme, silme ve geri alma işlemleridir. Android de aynı şekilde çalışır.

| Ne olur | Uygulama ne yapar |
| --- | --- |
| Sunucu kabul eder | Görülecek başka bir şey yok. Kuyruk boşaldığında uygulama mevcut durumu bir kez yükler |
| Bağlantı yok veya sunucu başlatılıyor | Bunu bildirir, isteği saklar ve 2 saniye sonra tekrar dener, ardından 4, 8 ve bir dakikaya kadar; bağlantı geri geldiğinde hemen |
| Sunucu reddeder | Girdi, nedenini belirten bir mesajla geri döner |
| Yanıt yolda kaybolur | Uygulama aynı anahtarla tekrar sorar ve sunucu işlemi iki kez yapmadan yanıtlar |
| Başka biri aynı görevde başka bir şeyi değiştirir | Her iki değişiklik de kalır. Metinlerde ve etiketlerde birleştirilirler |
| Başka biri aynı şeyi değiştirir | Onunki kalır ve bir mesaj bunu bildirir |
| Gönderilmeden önce Geri Al'a basarsınız | Kuyruktan çıkarılır; sunucu bundan asla haberdar olmaz |
| Sonrasında Geri Al'a basarsınız | Geri dönüş yolu da kuyruktan geçer |

Kuyrukta olmayanlar: resimler ve klasörleri, çizimler, çoğaltma, dönüştürme ve arşivden geri yükleme. Bunlar kuyruğun boşalmasını bekler ve bağlantı gerektirir.

Kuyruk ve verilerinizin bir kopyası cihazda tutulur: uygulama bağlantı olmadan açılır ve bekleyenler uygulamayı kapatsanız bile korunur. Düz http üzerinden tarayıcıda şifreli projeler bu kopyanın dışında tutulur.

### Sunucu yedeklemeleri

Sunucu her 30 saniyede bir zamanlamayı kontrol eder. Aynı anda bir yedekleme veya geri yükleme çalışır. Sunucu planlanan zamanda kapalıysa, tekrar açıldığında bir yedekleme yapar. Eklediğiniz her yer bir kopya alır, eskiler seçtiğiniz sayıya göre silinir ve kanallarınıza bir mesaj gider. Ayrıntılar [docs/BACKUP.md](../BACKUP.md) içinde.

### GitHub üzerindeki projeler

İki cihazın aynı commit'i iki kez yapmaması için GitHub'a yalnızca sunucu gönderir, uygulamalar asla göndermez. Dakikada bir nelerin gönderilmesi gerektiğini kontrol eder ve her seferinde bir proje gönderir.

- **Ne zaman:** her saat, 6 saatte bir veya günde bir, 10, 25 veya 100 değişiklikten sonra ya da yalnızca Şimdi eşitle'ye bastığınızda.
- **Asla çok sık değil:** bir proje kendiliğinden en fazla 15 dakikada bir, düğmeyle en fazla 2 dakikada bir gider ve her kişi saatte en fazla 300 öğe yazar. Bu, GitHub'ın sizi spamcı sanmasını önler.
- **Bir hatadan sonra:** 15 dakika bekler, sonra 30, sonra bir saat, en fazla bir güne kadar.

Ayrıntılar [docs/GITHUB.md](../GITHUB.md) içinde.

### Sunucudaki canlı zamanlayıcılar

| Ne | Ne sıklıkla |
| --- | --- |
| Yazma aynı metindeki herkese gider | 50 ms boyunca toplanır |
| Diğerlerinin imleçleri | 100 ms boyunca toplanır |
| Yazılmakta olan metin ana veritabanına kaydedilir | son tuştan 2 saniye sonra, en geç 10 saniye sonra |
| Açık bağlantılarda yaşam sinyali | her 25 saniyede bir |
| Çıkış yapmış kişilerin bağlantıları kapatılır | her 15 saniyede bir |
| Resimler klasörleriyle veya S3 ile eşleştirilir | değişiklikten kısa süre sonra ve başarısız olanlar için her 5 dakikada bir |
| Yedekleme zamanlaması | her 30 saniyede bir |
| GitHub: sırası gelenler | her dakika |

Bir sunucuyu dışarıdan izlemek için Tasker'da `/api/health` adresini sorgulayın; canlı sunucu `/health` üzerinde yalnızca aynı makineden yanıt verir.

</details>

## Hesap ve güvenlik

<details>
<summary><b>Kayıt, roller, parolalar ve kilitleme</b></summary>

- Yönetici `/admin` altından kaydı kapatana kadar sunucuya ulaşabilen herkes hesap oluşturabilir.
- Herkes yalnızca kendi projelerini ve paylaşılan projeleri görür. Yönetici ek olarak kişi listesini ve görsel ayarlarını görür.
- Parolalar Argon2id özetleri, oturumlar HttpOnly çerezleri olarak saklanır ("Oturumumu açık tut" ile 90 gün).
- Geçerli en yüksek rol kazanır: görüntüleme, düzenleme (içindekileri değiştirme, ekleme ve çöp kutusuna atma) veya sahip (paylaşma, projeyi çöp kutusuna atma, kalıcı olarak silme). Sayfalar projelerini ve üstlerindeki sayfaları izler.
- Hesabı olmayan kişiler en fazla paylaşılan bir sayfanın metnini değiştirebilir, görevleri asla.
- Google, GitHub veya Microsoft başka bir e-posta ile de mevcut bir hesaba bağlanabilir: şifresiyle ilk girişte veya daha sonra ayarlarda. İki hesap yalnızca e-postası aynı diye asla birleştirilmez.
- Bir erişim belirteci asla onu oluşturan kişiden daha fazla hakka sahip değildir ve hiçbir hak olmadan başlar: bir yapay zeka ajanının neleri okuyabileceği, oluşturabileceği, düzenleyebileceği veya silebileceği Ayarlar, Yapay zeka ajanları altında proje bazında ayarlanır. Ajanlar oradan erişim isteyebilir.
- Kullanım verileri ve geri bildirim kapalıdır. Kendi [Dwell](https://github.com/aiyu-ayaan/Dwell) sunucunuzla bunları `/admin` altından açabilirsiniz. Önce her kişiye sorulur ve ayarlardan tüm cihazları için aynı anda kullanım verilerini kapatabilir. Başlıklar, metinler, adlar ve e-postalar asla gönderilmez ve şifreli projelerde hiçbir şey sayılmaz.
- 10 başarısız denemeden sonra oturum açma 15 dakika kilitlenir. Bir adres saatte en fazla 5 hesap oluşturabilir.
- Unutulan parola: yönetici `/admin` altında tek kullanımlık bir bağlantı oluşturur. Yöneticinin kendi parolası için `docker compose exec tasker node dist/server/index.js reset-password` böyle bir bağlantı yazdırır.
- **Tek hesaplı sürümden geçiş:** hesabınız yönetici olur ve tüm projelerini korur. Önce veritabanını yedekleyin; eski sürüm sonrasında onu açamaz.

</details>

## Geliştirme

Node 22+, pnpm (`corepack enable`) ve canlı düzenleme için Rust gerektirir.

```bash
pnpm install
cp .env.example .env
pnpm dev                  # http://localhost:5173 adresini açın
```

`pnpm demo` kendi veritabanında örnek verilerle (beş proje, yaklaşık 5.000 görev) başlar. `demo@example.com` / `demo-password-1234` ile giriş yapın. Cargo olmadan canlı sunucuyu `pnpm dev:live` ile Docker'da çalıştırın.

| Komut | Amaç |
| --- | --- |
| `pnpm check` | Tür denetimi |
| `pnpm test` | Testler; canlı sunucu testleri `live/` içinde `cargo build` gerektirir, aksi halde atlanırlar |
| `pnpm loadtest` | Bir sayfada 200 kişi; `live/` içinde `cargo build --release` gerektirir |
| `pnpm build` / `pnpm start` | Üretim derlemesi ve çalıştırma |
| `pnpm desktop` / `pnpm desktop:dist` | Masaüstü uygulamasını çalıştır / paketle |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | Migrasyon oluştur / uygula |

Android uygulaması `android/` içindedir; [android/README.md](../../android/README.md) dosyasına bakın. Sürümlerin nasıl oluşturulduğu [docs/RELEASE.md](../RELEASE.md) içindedir.

**Çeviri:** tüm web metinleri [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json) içindedir (`src/shared/i18n/` ve `android/` içinde 27 dil); dilleri **Ayarlar, Dil** üzerinden değiştirin.

## Katkıda bulunma

Hata bildirimleri ve fikirler [issues](https://github.com/aiyu-ayaan/tasker/issues) olarak memnuniyetle karşılanır. Plan [geliştirme panosu](https://github.com/users/aiyu-ayaan/projects/4) üzerinde herkese açıktır. Değişiklikler pull request ile yapılır; önce `pnpm check` ve `pnpm test` çalıştırın.

## tomate_salat'ın Tasker'ı üzerine kurulu

Tasker, [**tomate_salat**](https://github.com/tomate-salat) tarafından oluşturuldu. Fikir ve uygulamanın kalbi onlara aittir: sürümler ve kilometre taşlarıyla plan, yetenek ağacı, tahminli zaman çizelgesi, bağımlılık grafiği, tasarım kitabı, çizimler, MCP uç noktası ve [Godot eklentisi](https://github.com/tomate-salat/godot-tasker). Tek kişilik bir geliştirici için odaklı, iyi düşünülmüş bir araç olarak inşa edip MIT lisansı altında paylaştılar; bu çatalı mümkün kılan da budur. Teşekkürler. Burada gördüklerinizi beğendiyseniz çalışmalarını ziyaret edin.

<details>
<summary><b>Bu çatalın ekledikleri</b></summary>

Bu çatal, o tek kişilik aracı alıp birden fazla kişiye ve daha fazla cihaza açar.

| | Orijinali | Bu çatal |
| --- | --- | --- |
| Kişiler | Bilinçli olarak tek hesap | Her biri kendi projelerine sahip birden fazla kişi için hesaplar |
| Paylaşım | Yok | Bir proje veya sayfa; kişilerle, tüm hesaplarla veya bağlantıya sahip herkesle; görüntüleme veya düzenleme |
| Dil | Almanca | Tüm web arayüzü metinleri tek dosyada olacak şekilde İngilizce |
| İstemciler | Web | Web, masaüstü (Linux, Windows) ve telefonlar ile tabletler için yerel Android uygulaması |
| Notlar | Görev açıklamaları ve tasarım kitabı | Ayrıca `/` menüsü, sütunlar, bilgi kutuları, denklemler ve daha fazlasıyla iç içe sayfalar |
| Birlikte yazma | Sekmeler ve cihazlar eşitlenir | İmleçlerle aynı metinde birden fazla kişi; çevrimdışı yapılan düzenlemeler birleştirilir |
| Projeler | Düz | Her biri kendi simgesine sahip alt projeler; görevler, notlar veya her ikisi için; isterseniz şifreli |
| Barındırma | `npm`, Railway üzerinde barındırılır | amd64 ve arm64 için Docker imajları, `pnpm` |
| Sürümler | Kaynaktan çalıştırma | GitHub Actions'tan yükleyiciler, imzalı APK ve imajlar |

</details>

## Lisans

[MIT](../../LICENSE). Orijinal eser © 2026 [tomate_salat](https://github.com/tomate-salat).
