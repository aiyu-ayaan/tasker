<div align="center">

<img src="../brand/app-icon.svg" alt="شعار Tasker" width="96" />

# Tasker

مدير مشاريع مستضاف ذاتياً يضم المهام والمعالم الرئيسية والإصدارات وكتاب التصميم والملاحظات.<br />
يمتلك تطبيقات للويب وسطح المكتب وتطبيق Android أصلي تواصل العمل دون اتصال.<br />
تعمل وحدك؟ سيعمل تطبيق سطح المكتب أيضاً دون خادم، بدءاً من الإصدار القادم.

[![أحدث إصدار](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![الترخيص: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**التنزيل:** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#شغّل-خادمك)

[جميع التنزيلات](#التنزيل) · [شغّل خادمك](#شغّل-خادمك) · [الميزات](#الميزات) · [وكلاء الذكاء الاصطناعي](#وكلاء-الذكاء-الاصطناعي) · [لقطات الشاشة](#لقطات-الشاشة) · [التطوير](#التطوير)

**اللغات:** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Bahasa Indonesia](README.id.md) · العربية · [Français](README.fr.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · [Türkçe](README.tr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Italiano](README.it.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="فيلم إطلاق Tasker: من محادثة البث إلى التطبيق المكتمل" width="288" />

</div>

قم بعمل نسخة احتياطية من بياناتك قبل التحديث.

![خطة المشروع: إصدار ومعلمه الرئيسي ومهامه](../screenshots/web-plan.png)

يتكون الخادم من حاويتين مع ملفي SQLite ويعمل على Raspberry Pi. عميل الويب مبني بـ React، والخادم بـ
Node مع Hono، والتحرير المباشر بـ Rust، وتطبيق سطح المكتب بـ Electron، وتطبيق Android بـ Kotlin مع Compose.

## البداية السريعة

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

افتح `http://localhost:3000` وأنشئ الحساب الأول؛ يصبح هو المسؤول. لجهاز آخر، والصور الجاهزة
وTLS، راجع [شغّل خادمك](#شغّل-خادمك).

## الميزات

### التخطيط

- معالم رئيسية ومهام متداخلة بالعمق الذي تريده، مع الحالة والأولوية والتسميات والعلامات
- إصدارات بقنوات لتحديدها وسجل تغييرات يُنشأ من المهام المنجزة
- الخطة كقائمة أو بطاقات، وشجرة مهارات، وخط زمني يتنبأ بناءً على وتيرتك
- التبعيات بين المهام والمعالم الرئيسية والإصدارات، معروضة كرسم بياني
- البحث (`/` أو Ctrl+K)، والتراجع، وسلة مهملات للاستعادة أو الإفراغ بزر واحد

### الكتابة

- كتاب تصميم بجانب المهام: أقسام مرقمة، ركائز، مسرد مصطلحات، أسئلة مفتوحة، قرارات، وفهارس؛
  صدّره بصيغة PDF أو Markdown
- صفحات ملاحظات متداخلة مع روابط للمهام (`$142`)؛ تفتح الصفحة بجانب الخطة، والمهمة بجانب الصفحة
- Markdown مع قوائم التحقق والصور والملفات ورسومات Excalidraw
- مخططات مكتوبة كنص (Mermaid): مخططات انسيابية، معمارية، تسلسلات، قواعد بيانات والمزيد، في تبويب خاص بها مع
  مجلدات؛ يمكن لوكلاء الذكاء الاصطناعي كتابتها أيضاً
- تتحول العناوين إلى روابط، مع معاينة للصفحة التي خلفها

### العمل معاً

- شارك المشاريع (مع اختيار المشاريع الفرعية التي يراها الرابط أو الشخص المضاف) أو صفحات فردية، وأعدها خاصة مرة أخرى؛ يمكن لما يصل إلى 200 شخص الكتابة في صفحة واحدة في الوقت نفسه
- تظهر التغييرات على كل جهاز مفتوح دون إعادة تحميل
- سجّل الدخول بالبريد الإلكتروني وكلمة المرور أو Google أو GitHub أو Microsoft، واربطها بحساب واحد

### التشفير والنسخ الاحتياطي

- مشاريع مشفرة: تُحفظ النصوص والصور والملفات مختومة. كل شيء يعمل فيها باستثناء «Ask AI»
- نسخ احتياطي للخادم بأكمله وفق جدول زمني، مع رسالة عند فشل إحداها ([docs/BACKUP.md](../BACKUP.md))
- مشروع في مستودع GitHub الخاص بك، خاصاً أو عاماً، مقروءاً أو مشفراً، والعودة منه
  ([docs/GITHUB.md](../GITHUB.md))

## وكلاء الذكاء الاصطناعي

يمتلك Tasker نقطة نهاية MCP. يعمل Claude Code وAntigravity وCodex وGitHub Copilot وOpenCode وغيرها مع المشاريع والصفحات
والمهام والإصدارات وكتاب التصميم والملفات، وهناك دليل لنقل مجلد كامل إلى الداخل. الأمر الجاهز لكل
وكيل موجود في **Settings, AI agents**.

يضيف [ملحق وكيل Tasker](../../agent-plugin/README.md) خطاف بدء الجلسة. وهو يعطي
الوكيل القواعد اللازمة لكتابة الخطط والمهام والقرارات والمستندات في Tasker. في Claude Code:

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### أوامر للبدء

صِل نقطة نهاية MCP أولاً. ثم افتح وكيلك في المستودع والصق أحد هذه الأوامر. تم تشغيل كليهما باستخدام Claude
Sonnet على مستودع مثال صغير، دون الملحق.

**إعداد مشروع**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**نقل مشروع حالي إلى Tasker**

يعرض الوكيل خطته أولاً. أجب بـ «yes» أو اذكر ما يجب تغييره.

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

يوجد أيضاً «Ask AI» في المحرر، مع الخدمة التي يختارها المسؤول، و
[ملحق Godot](https://github.com/tomate-salat/godot-tasker) من المؤلف الأصلي، واستيراد من تصدير Codecks CSV.

## لقطات الشاشة

جميع البيانات في الصور خيالية (`pnpm demo`).

**الويب وسطح المكتب**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="نظرة عامة: العمل الجاري بجانب أحدث الصفحات" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="السمة الفاتحة: الخطة وبجانبها صفحة" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="شجرة المهارات" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="الخط الزمني مع التوقعات" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="كتاب التصميم: الأقسام حسب النضج" />
  <img src="../screenshots/web-note.png" width="49%" alt="صفحة ملاحظات مع قائمة تحقق وجدول" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android: نظرة عامة" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android: الخطة" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android: الخط الزمني" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android: كتاب التصميم" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android: المشاريع" />
</p>

## التنزيل

| المنصة | التنزيل | المتطلبات |
| --- | --- | --- |
| Windows | [المثبّت (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 أو أحدث، 64 بت |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 أو أحدث |
| الخادم | [صور Docker](#شغّل-خادمك) | amd64 أو arm64 |

الإصدارات الأقدم وملاحظات الإصدار موجودة ضمن [Releases](https://github.com/aiyu-ayaan/tasker/releases). يطلب تطبيق Android
عنوان خادمك عند التشغيل الأول.

### مع خادم أو بدونه

بدءاً من الإصدار الذي يلي 0.0.1-alpha.5، يسأل تطبيق سطح المكتب عند التشغيل الأول عن الطريقة التي تريد استخدامه بها. حتى ذلك الإصدار
يحتاج إلى خادم.

| | على هذا الحاسوب | مع خادم |
| --- | --- | --- |
| لـ | شخص واحد، دون حساب | عدة أشخاص |
| بياناتك | في مجلد على هذا الحاسوب | على الخادم |
| المهام والخطة والصفحات والمخططات وكتاب التصميم | نعم | نعم |
| الذكاء الاصطناعي ومزامنة GitHub والوكلاء عبر MCP | نعم، تُضبط في Settings | نعم، يُضبط الذكاء الاصطناعي وGitHub بواسطة المسؤول |
| المشاركة والكتابة معاً والويب وAndroid | لا | نعم |
| النسخ الاحتياطي التلقائي | لا: أغلق Tasker وانسخ مجلده (قائمة Server، «Open the data folder of this computer») | نعم |

يمكنك تغيير هذا لاحقاً من قائمة Server. لا تنتقل المشاريع من وضع إلى آخر من تلقاء نفسها.

### التحديثات

تبحث التطبيقات عن الإصدارات الجديدة عند التشغيل وتثبّتها بعد تأكيدك (AppImage ومثبّت Windows و
APK). أوقف ذلك، أو اختر قناة alpha أو beta أو stable، من Settings. يكتفي تطبيق الويب بالإبلاغ عن وجود إصدار
أحدث لدى الخادم.

### سطح مكتب Linux (x86_64)

ثبّت أو حدّث دون صلاحيات root:

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

يأخذ أحدث إصدار stable، وإلا beta، وإلا alpha.

```bash
# ... | sh -s -- --channel alpha    every build
# ... | sh -s -- --check            show the installed and newest version
# ... | sh -s -- --uninstall        remove it; settings are kept
```

إذا بدأ ببطء، ثبّت `fuse3`.

### Windows

نزّل [المثبّت](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) وشغّله.

### Android (8.0 أو أحدث)

نزّل [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) واسمح بتثبيته. ما لم يُجرّب بعد
مدرج في [issue #4](https://github.com/aiyu-ayaan/tasker/issues/4).

## شغّل خادمك

يأتي الخادم بصورتين، لـ amd64 وarm64 (يعمل على Raspberry Pi):
`ghcr.io/aiyu-ayaan/tasker` و`ghcr.io/aiyu-ayaan/tasker-live`.

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

عيّن `LIVE_SECRET` (`openssl rand -hex 32`) في `.env`. لاستخدام الصور
المنشورة، أضف `docker-compose.override.yml`:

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

افتح `http://<host>:3000` وأنشئ الحساب الأول: يصبح هو المسؤول. افعل ذلك فور التشغيل،
لأنه حتى ذلك الحين يمكن لأي شخص يصل إلى الخادم القيام بذلك.

| المتغير في `.env` | الافتراضي | ما يفعله |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | التطبيق، المنفذ الوحيد الذي يحتاجه المستخدمون |
| `LIVE_PORT` | 3001 | الخادم المباشر، يمكن الوصول إليه من هذا الجهاز فقط |
| `TASKER_INSECURE_COOKIE` | 0 | `1` يسمح بتسجيل الدخول عبر http العادي |
| `BACKUP_KEY` | لا يوجد | يشفّر النسخ الاحتياطية. بدونه لا توجد نسخ احتياطية. احتفظ به في مكان ثانٍ |
| `SERVER_KEY` | ينشئه الخادم | يختم مفاتيح المشاريع المشفرة ومزودي الذكاء الاصطناعي في قاعدة البيانات |

<details>
<summary><b>النسخ الاحتياطي والتشفير والذكاء الاصطناعي والوكيل العكسي والتشغيل دون Docker</b></summary>

**النسخ الاحتياطي** ضمن `/admin`، Backups: ملف zip واحد مشفر لكل شيء، وفق جدول زمني، إلى مجلد أو S3 أو WebDAV أو Google
Drive، مع رسالة على Telegram أو ntfy أو Gotify أو Discord أو Slack أو webhook. يتطلب `BACKUP_KEY`. كيفية إعداده
واستعادته ونقله إلى خادم آخر: [docs/BACKUP.md](../BACKUP.md). يمكن للجميع أيضاً الاحتفاظ بمشاريع فردية في
مستودع خاص بهم على GitHub، مقروءاً أو مشفراً: [docs/GITHUB.md](../GITHUB.md). لا حاجة لـ Postgres أو Redis.

تُفتح المشاريع المشفرة على كل جهاز يسجل الشخص الدخول إليه، لأن الخادم يحتفظ بمفاتيحها. يختمها بـ
`SERVER_KEY`، أو بملف `server.key` بجانب قاعدة البيانات. من يملك قاعدة البيانات فقط لا يستطيع قراءة شيء؛
من يملك كليهما، أو يشغّل الخادم، يستطيع. إذا فُقد ذلك المفتاح، فلن يمكن فتح المشاريع المشفرة مجدداً. النسخ الاحتياطية
من لوحة الإدارة تحتوي عليه، مشفراً بـ `BACKUP_KEY`.

**الذكاء الاصطناعي** متوقف حتى يضبطه المسؤول ضمن `/admin`: اختر واحدة من نحو 290 خدمة (OpenAI وAnthropic و
Google وNVIDIA وOpenRouter وOpenCode Zen وOllama وغيرها، أو أي عنوان يتحدث بروتوكول OpenAI)، وأدخل
مفتاحاً، واختر نموذجاً من القائمة مع الأسعار، وحدد عدد المرات التي يمكن للناس السؤال فيها يومياً. مع عدة خدمات، تجيب الخدمة التالية عند فشل إحداها. عندها فقط
يظهر «Ask AI» في المحرر. يذهب النص الذي يسأل عنه الشخص وعنوان صفحته إلى تلك الخدمة؛ نصوص المشاريع المشفرة لا تذهب أبداً.
تُظهر الصفحة نفسها عدد الرموز التي استخدمها كل شخص.

**صِل إليه من أي مكان** عبر وكيل عكسي مع TLS (Caddy وnginx وCloudflare Tunnel). يجب أن يمرر
WebSockets لـ `/live`؛ يحتاج nginx إلى ترويستي `Upgrade` و`Connection`. دون خادم مباشر، لا تقم بتخزين `/api/events` مؤقتاً.

تتطلب ملفات تعريف الارتباط لتسجيل الدخول https (يُستثنى localhost). مع `TASKER_INSECURE_COOKIE=1`، تنتقل كلمات المرور والجلسات
دون تشفير، لذا استخدمه فقط على شبكة تثق بها.

**دون Docker:** `pnpm build`، ثم `pnpm start` مع `NODE_ENV=production` و`DATABASE_PATH` على قرص
دائم. للكتابة معاً، شغّل أيضاً البرنامج من `live/` بنفس `LIVE_SECRET`، ووجّه Tasker إليه عبر
`LIVE_URL` (الافتراضي `http://127.0.0.1:3001`). تُحفظ الصور بجانب قاعدة البيانات، أو في تخزين متوافق مع S3 عبر
متغيرات `AWS_*`.

</details>

## كيف يتكامل كل شيء

![تتحدث تطبيقات الويب وسطح المكتب وAndroid والأدوات مع خادم Tasker، الذي يحفظ بياناته في SQLite ومجلد أو S3، ويمرر الكتابة المباشرة إلى خادم Rust، ولا يصل إلى خدمات أخرى إلا إذا قمت بإعدادها](../architecture.svg)

- **عنوان واحد.** تتحدث التطبيقات والأدوات مع خادم Tasker فقط. وهو يمرر الكتابة المباشرة إلى خادم Rust، الذي
  لا تصل إليه المتصفحات مباشرة أبداً.
- **قليل للتشغيل.** حاويتان وملفا SQLite. كل ما في المربع المتقطع اختياري.

## ما يعمل في الخلفية

لا أحد مضطر لتشغيل أي من هذا أو مراقبته. يبدأ مع الخادم أو التطبيق ويستأنف بعد إعادة التشغيل أو
فقدان الاتصال، باستثناء ما يذكر النص خلافه.

![أربعة صفوف: الطابور في التطبيقات من النقرة إلى الخادم والعودة، النسخ الاحتياطي من الجدول إلى كل مكان، المشاريع المتغيرة تنتظر دورها وتذهب إلى GitHub، ومؤقتات الخادم](../background.svg)

<details>
<summary><b>الطابور والنسخ الاحتياطي وGitHub والمؤقتات بالتفصيل</b></summary>

### الطابور في التطبيقات

ما تفعله يظهر على الشاشة فوراً؛ يرسله التطبيق من طابور، واحداً تلو الآخر، بالترتيب الذي فعلته به.
على الويب وسطح المكتب يشمل ذلك الإنشاء والتحرير والنقل والفرز والتجميع والأرشفة والحذف والتراجع. ويفعل Android الشيء نفسه.

| ما يحدث | ما يفعله التطبيق |
| --- | --- |
| يقبله الخادم | لا شيء آخر يُرى. بمجرد فراغ الطابور، يحمّل التطبيق الحالة الحالية مرة واحدة |
| لا يوجد اتصال، أو الخادم قيد البدء | يذكر ذلك، ويحتفظ بالطلب، ويعيد المحاولة بعد ثانيتين، ثم 4، ثم 8 وهكذا حتى دقيقة؛ وفوراً عند عودة الاتصال |
| يرفضه الخادم | يعود الإدخال، مع رسالة توضح السبب |
| تُفقد الإجابة في الطريق | يسأل التطبيق مجدداً بنفس المفتاح، ويجيب الخادم دون تنفيذها مرتين |
| غيّر شخص آخر شيئاً آخر في المهمة نفسها | يبقى كلا التغييرين. في النصوص والتسميات يتم دمجهما |
| غيّر شخص آخر الشيء نفسه | يبقى تغييره، وتُعلم رسالة بذلك |
| تضغط تراجع قبل إرساله | يُزال من الطابور؛ ولا يسمع الخادم عنه أبداً |
| تضغط تراجع بعد ذلك | طريق العودة يمر عبر الطابور أيضاً |

خارج الطابور: الصور ومجلداتها، والرسومات، والتكرار، والتحويل، والاستعادة من الأرشيف. وهي
تنتظر حتى يفرغ الطابور وتحتاج إلى اتصال.

يُحفظ الطابور ونسخة من بياناتك على الجهاز: يفتح التطبيق دون اتصال، وما زال ينتظر
يبقى بعد إغلاقه. في المتصفح عبر http العادي، تُستثنى المشاريع المشفرة من تلك النسخة.

### النسخ الاحتياطي للخادم

ينظر الخادم إلى الجدول كل 30 ثانية. يعمل نسخ احتياطي واحد أو استعادة واحدة في كل مرة. إذا كان الخادم متوقفاً في
الوقت المخطط له، ينشئ نسخة احتياطية واحدة عند عودته. كل مكان أضفته يحصل على نسخة، وتُحذف النسخ القديمة حسب
العدد الذي اخترته، وتحصل قنواتك على رسالة. المزيد في [docs/BACKUP.md](../BACKUP.md).

### المشاريع على GitHub

الخادم وحده يرسل إلى GitHub، وليس التطبيقات أبداً، حتى لا ينشئ جهازان الالتزام نفسه مرتين. يتحقق مرة في
الدقيقة مما حان موعده ويرسل مشروعاً واحداً في كل مرة.

- **متى:** كل ساعة أو 6 ساعات أو يوم، بعد 10 أو 25 أو 100 تغيير، أو فقط عندما تضغط Sync now.
- **ليس كثيراً أبداً:** يذهب المشروع من تلقاء نفسه كل 15 دقيقة على الأكثر، وبالزر كل دقيقتين على الأكثر، ويكتب
  كل شخص 300 عنصر في الساعة على الأكثر. هذا يمنع GitHub من اعتبارك مرسل رسائل مزعجة.
- **بعد خطأ:** ينتظر 15 دقيقة، ثم 30، ثم ساعة، وحتى يوم.

المزيد في [docs/GITHUB.md](../GITHUB.md).

### المؤقتات المباشرة على الخادم

| ماذا | كل كم |
| --- | --- |
| تصل الكتابة إلى الجميع في النص نفسه | تُجمع لمدة 50 مللي ثانية |
| مؤشرات الآخرين | تُجمع لمدة 100 مللي ثانية |
| يُحفظ النص الذي تجري كتابته في قاعدة البيانات الرئيسية | بعد ثانيتين من آخر ضغطة مفتاح، وبحد أقصى بعد 10 |
| إشارة حياة على الاتصالات المفتوحة | كل 25 ثانية |
| تُغلق اتصالات الأشخاص الذين سجلوا الخروج | كل 15 ثانية |
| تتم مطابقة الصور مع مجلدها أو S3 | بعد التغيير بقليل، وكل 5 دقائق لما فشل |
| جدول النسخ الاحتياطي | كل 30 ثانية |
| GitHub: ما حان موعده | كل دقيقة |

لمراقبة خادم من الخارج، اطلب `/api/health` على Tasker؛ يجيب الخادم المباشر على `/health`، من الجهاز نفسه
فقط.

</details>

## الحساب والأمان

<details>
<summary><b>التسجيل والأدوار وكلمات المرور والقفل</b></summary>

- يمكن لأي شخص يصل إلى الخادم إنشاء حساب، حتى يغلق المسؤول التسجيل ضمن `/admin`.
- يرى كل شخص مشاريعه الخاصة والمشارَكة فقط. ويرى المسؤول إضافةً إلى ذلك قائمة الأشخاص و
  إعدادات الصور.
- تُحفظ كلمات المرور كـ Argon2id hashes، والجلسات كملفات تعريف ارتباط HttpOnly (90 يوماً مع «Keep me signed in»).
- يفوز أعلى دور ينطبق: view، أو edit (تغيير وإضافة ونقل ما بالداخل إلى المهملات) أو owner (المشاركة، نقل
  المشروع إلى المهملات، الحذف النهائي). تتبع الصفحات مشروعها والصفحات التي فوقها.
- يمكن للأشخاص دون حساب تغيير نص صفحة مشارَكة على الأكثر، وليس المهام أبداً.
- يمكن ربط Google أو GitHub أو Microsoft بحساب موجود، حتى ببريد إلكتروني آخر: عند أول تسجيل دخول
  بكلمة مروره، أو لاحقاً في الإعدادات. لا يُدمج حسابان أبداً لمجرد تشابه البريد الإلكتروني.
- لا يملك رمز الوصول صلاحيات أكثر من الشخص الذي أنشأه أبداً، ويبدأ دون أي صلاحيات: ما يمكن لوكيل الذكاء الاصطناعي قراءته
  أو إنشاؤه أو تعديله أو حذفه يُضبط لكل مشروع ضمن Settings, AI agents. يمكن للوكلاء طلب الوصول هناك.
- بيانات الاستخدام والتعليقات متوقفة. مع خادم [Dwell](https://github.com/aiyu-ayaan/Dwell) خاص بك يمكنك تشغيلها
  ضمن `/admin`. يُسأل كل شخص أولاً ويمكنه إيقاف بيانات الاستخدام في الإعدادات، لجميع أجهزته
  دفعة واحدة. لا تُرسل العناوين والنصوص والأسماء ورسائل البريد الإلكتروني أبداً، ومن المشاريع المشفرة لا يُحسب شيء.
- يُقفل تسجيل الدخول لمدة 15 دقيقة بعد 10 محاولات فاشلة. يمكن لعنوان واحد إنشاء 5 حسابات في الساعة.
- نسيان كلمة المرور: ينشئ المسؤول رابطاً لمرة واحدة ضمن `/admin`. لكلمة مرور المسؤول
  نفسها، يطبع `docker compose exec tasker node dist/server/index.js reset-password` مثل هذا الرابط.
- **الانتقال من الإصدار ذي الحساب الواحد:** يصبح حسابك هو المسؤول ويحتفظ بجميع مشاريعه.
  انسخ قاعدة البيانات احتياطياً أولاً؛ لن يتمكن الإصدار الأقدم من فتحها بعد ذلك.

</details>

## التطوير

يحتاج إلى Node 22+ وpnpm (`corepack enable`) وRust للتحرير المباشر.

```bash
pnpm install
cp .env.example .env
pnpm dev                  # open http://localhost:5173
```

يبدأ `pnpm demo` ببيانات تجريبية (خمسة مشاريع، نحو 5,000 مهمة) في قاعدة بياناته الخاصة. سجّل الدخول باستخدام
`demo@example.com` / `demo-password-1234`. دون cargo، شغّل الخادم المباشر في Docker عبر `pnpm dev:live`.

| الأمر | الغرض |
| --- | --- |
| `pnpm check` | فحص الأنواع |
| `pnpm test` | الاختبارات؛ اختبارات الخادم المباشر تحتاج `cargo build` في `live/`، وإلا يتم تخطيها |
| `pnpm loadtest` | 200 شخص في صفحة واحدة؛ يحتاج `cargo build --release` في `live/` |
| `pnpm build` / `pnpm start` | بناء وتشغيل الإنتاج |
| `pnpm desktop` / `pnpm desktop:dist` | تشغيل / تحزيم تطبيق سطح المكتب |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | إنشاء / تطبيق الترحيلات |

تطبيق Android موجود في `android/`؛ راجع [android/README.md](../../android/README.md). كيفية إنشاء الإصدارات موجودة في
[docs/RELEASE.md](../RELEASE.md).

**الترجمة:** كل نصوص الويب موجودة في [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json) (27 لغة في `src/shared/i18n/` و`android/`)؛ بدّل اللغات في **Settings, Language**.

## المساهمة

نرحب ببلاغات الأخطاء والأفكار كـ [issues](https://github.com/aiyu-ayaan/tasker/issues). الخطة عامة على
[لوحة التطوير](https://github.com/users/aiyu-ayaan/projects/4). تمر التغييرات عبر pull request؛ شغّل
`pnpm check` و`pnpm test` أولاً.

## مبني على Tasker من tomate_salat

أُنشئ Tasker بواسطة [**tomate_salat**](https://github.com/tomate-salat). الفكرة وقلب التطبيق
لهما: الخطة مع الإصدارات والمعالم الرئيسية، وشجرة المهارات، والخط الزمني مع توقعاته، ومخطط التبعيات،
وكتاب التصميم، والرسومات، ونقطة نهاية MCP، و[ملحق Godot](https://github.com/tomate-salat/godot-tasker).
بناه كأداة مركزة ومدروسة بعناية لمطور منفرد وشاركه تحت رخصة MIT، وهو ما
جعل هذا التفرع ممكناً. شكراً لك. إذا أعجبك ما تراه هنا، فقم بزيارة عمله.

<details>
<summary><b>ما أضافه هذا التفرع</b></summary>

يأخذ هذا التفرع تلك الأداة المخصصة لشخص واحد ويفتحها لعدة أشخاص والمزيد من الأجهزة.

| | الأصلي | هذا التفرع |
| --- | --- | --- |
| الأشخاص | حساب واحد، عن قصد | حسابات لعدة أشخاص، لكل منهم مشاريعه الخاصة |
| المشاركة | لا شيء | مشروع أو صفحة، مع أشخاص، أو جميع الحسابات، أو أي شخص لديه الرابط؛ عرض أو تحرير |
| اللغة | الألمانية | الإنجليزية، مع كل نصوص واجهة الويب في ملف واحد |
| العملاء | الويب | الويب، وسطح المكتب (Linux وWindows)، وتطبيق Android أصلي للهواتف والأجهزة اللوحية |
| الملاحظات | أوصاف المهام وكتاب التصميم | أيضاً صفحات متداخلة مع قائمة `/` وأعمدة وتنبيهات ومعادلات والمزيد |
| الكتابة معاً | إبقاء التبويبات والأجهزة متزامنة | عدة أشخاص في نص واحد، مع المؤشرات؛ التعديلات التي تتم دون اتصال تُدمج |
| المشاريع | مسطحة | مشاريع فرعية، لكل منها أيقونته الخاصة؛ للمهام أو الملاحظات أو كليهما؛ مشفرة إذا أردت |
| الاستضافة | `npm`، مستضاف على Railway | صور Docker لـ amd64 وarm64، `pnpm` |
| الإصدارات | التشغيل من المصدر | مثبّتات، وAPK موقّع، وصور من GitHub Actions |

</details>

## الترخيص

[MIT](../../LICENSE). العمل الأصلي © 2026 [tomate_salat](https://github.com/tomate-salat).
