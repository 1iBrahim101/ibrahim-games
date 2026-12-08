# Amigo’s Games

موقع ألعاب جماعية: المافيا، المندس، الجاسوس، خربشة، كذّبها، حروف، تلفون خربان، تحدي الأسئلة، شطرنج، سين جيم، كودنيمز، تابو.

## وش في الملفات؟

| الملف | وش هو |
|---|---|
| `public/index.html` | الموقع كامل (كل الألعاب في صفحة وحدة) |
| `server.js` | سيرفر صغير يعرض الموقع ويربط جوالات اللاعبين ببعض في الغرف |
| `package.json` | إعدادات التشغيل (يحتاج Node.js 18 أو أحدث) |

## التشغيل على جهازك (للتجربة)

1. نزّل وثبّت Node.js من nodejs.org
2. افتح الطرفية (Terminal) داخل المجلد واكتب:
   ```
   npm install
   npm start
   ```
3. افتح المتصفح على `http://localhost:3000`
4. عشان يدخل أحد من جواله وهو على نفس الواي فاي: افتح `http://IP-جهازك:3000`

## رفعه على الإنترنت (مجانًا على Render)

1. سوّ حساب في github.com وارفع هالمجلد كمستودع جديد (Repository).
2. سوّ حساب في render.com واختر **New → Web Service** واربطه بالمستودع.
3. الإعدادات:
   - Build Command: `npm install`
   - Start Command: `npm start`
4. اضغط Deploy، وبعد دقايق يعطيك رابط مثل `https://amigos-games.onrender.com`
5. تقدر تربطه بدومين خاص فيك من إعدادات Render (Custom Domain).

ملاحظة: النسخة المجانية في Render تنام إذا ما فتح الموقع أحد فترة، فأول فتحة بعدها تاخذ نص دقيقة تقريبًا.

يشتغل بعد على أي استضافة تدعم Node.js (Railway, Fly.io, سيرفر VPS…).

## شاشة التحميل والموقع اللي ما ينام (مستحسن)

السيرفر المجاني في Render ينام بعد فترة بدون استخدام. عشان الزائر يشوف شاشة تحميل بدل الانتظار:

1. ارفع الصفحة كـ **Static Site** (مجاني وما ينام): في Render اختر **New → Static Site**، واختر نفس المستودع.
   - Build Command: خلّه فاضي (أو اكتب `echo ok`)
   - Publish Directory: `public`
2. السيرفر (Web Service) يبقى مثل ما هو، والصفحة تتصل فيه تلقائي على `https://amigos-games.onrender.com`.
3. استخدم رابط الـ Static Site كرابط الموقع الأساسي. أول ما يفتح أحد الموقع تطلع له شاشة تحميل وتصحّي السيرفر، وتختفي أول ما يصحى (أقصى شي دقيقة).

لو غيّرت اسم الـ Web Service، عدّل السطر `const SERVER=` في أول `public/index.html`.

## ملفات التحديث الأخير
ارفع هذي الملفات على GitHub (فوق القديمة):
- `server.js` (رجوع اللاعب بعد التحديث + الأدوار السرية)
- كل اللي داخل مجلد `public`: `index.html` و `og.png` و `icon.svg` و `icon-180.png` و `icon-192.png` و `icon-512.png` و `manifest.webmanifest` و `sw.js`

## مهم

- **لازم يشتغل `server.js`** عشان الألعاب الجماعية من الجوالات تشتغل. لو رفعت `index.html` لحاله على استضافة ملفات ثابتة (مثل GitHub Pages)، بتشتغل بس الألعاب اللي على جهاز واحد (سين جيم، كودنيمز، تابو، شطرنج على جهاز واحد).
- محرك تحليل الشطرنج ومكتبة قواعد الشطرنج والخطوط تتحمّل من الإنترنت (jsdelivr و Google Fonts)، فالموقع يحتاج اتصال.
- الغرف ما تنحفظ: لو طلع المضيف أو انطفى السيرفر تنتهي الجولة.

## التحديث الأخير (الأمان والسرعة)

- **سرية الأجوبة:** في تحدي الأسئلة وكذّبها ما يوصل الجواب الصحيح لجوالات اللاعبين إلا وقت الكشف.
- **بنوك الأسئلة صارت ملفات منفصلة** في مجلد `public/banks` (لازم ترفعه)، ويحمّلها المضيف بس. الصفحة صارت أخف بالنص تقريبًا.
- **رجوع المضيف:** لو حدّث المضيف الصفحة خلال دقيقة، يرجع لغرفته واللعبة تكمل (كل الألعاب الجماعية ما عدا الشطرنج).
- **طرد لاعب:** المضيف يشوف زر 👥 فوق، ومنه يطرد أي لاعب، والمطرود ما يقدر يرجع لنفس الغرفة.
- **فلتر الأسماء:** الأسماء المسيئة تتحول تلقائيًا إلى «لاعب».
- **بلاغ عن سؤال:** بعد كشف الجواب يطلع زر 🚩، والبلاغ يوصل لقناة ديسكورد. أضف متغير جديد في Render اسمه `REPORT_LOGS` وحط فيه رابط Webhook للقناة.

### عشان السيرفر ما ينام
سوّ حساب مجاني في uptimerobot.com وأضف Monitor من نوع HTTP على الرابط:
`https://amigos-games.onrender.com/health` كل 5 دقايق.

Discord logs: configure the 14 webhook environment variables in Render (the 13 below plus REPORT_LOGS). Never commit webhook URLs. Use the Web Service URL for multiplayer and visitor logs. Host-reported online game results are not independently verified; local-only games are not logged.

## الحسابات والأصدقاء والشات (النسخة التجريبية)

الحسابات تشتغل بس لو حطيت `DATABASE_URL`. بدونه يختفي زر «دخول» والموقع يشتغل عادي باللعب المجاني.

في إعدادات الخدمة على Render ← Environment، أضف:

| المتغير | وش هو |
|---|---|
| `DATABASE_URL` | رابط قاعدة Postgres (من Supabase: Connect ← Session pooler). **لازم** |
| `SESSION_SECRET` | نص عشوائي طويل (٤٠ حرف أو أكثر). لا تغيّره، لو تغيّر يطلع الكل من حساباتهم. **لازم** |
| `PUBLIC_URL` | رابط الخدمة نفسها، مثل `https://amigos-games.onrender.com` |
| `DISCORD_CLIENT_ID` | (اختياري) من Discord Developer Portal ← OAuth2 |
| `DISCORD_CLIENT_SECRET` | (اختياري) من نفس المكان (سري، لا تشاركه) |
| `ACCOUNT_LOGS` | (اختياري) Webhook يوصلك فيه كل حساب جديد |
| `ALLOWED_ORIGINS` | (اختياري) لو الموقع على رابط ثاني غير الخدمة، حطه هنا |

وفي Discord Developer Portal ← OAuth2 ← Redirects أضف:
`https://amigos-games.onrender.com/api/discord/callback` (غيّر الرابط حسب اسم خدمتك)

الجداول تنسوّى في القاعدة تلقائياً أول ما يشتغل السيرفر (ag_users, ag_rel, ag_msg).

ملاحظات:
- Supabase المجاني يوقف المشروع لو ما فيه نشاط أسبوع. السيرفر يسوي طلب صغير على القاعدة كل ٦ ساعات لما يجيه `/health`، فخل UptimeRobot شغال على `/health`.
- الرسائل الأقدم من ٩٠ يوم تنمسح تلقائياً عشان القاعدة ما تمتلي.
- ما فيه "نسيت كلمة السر" بالإيميل (يحتاج خدمة إرسال إيميلات). اللي ربط ديسكورد يقدر يدخل فيه ويحط كلمة سر جديدة.
- الكلمات الممنوعة في الأسماء في ملف `badwords.js`، تقدر تضيف عليها.

### Detailed activity logs
Uses existing optional Discord sign-in (DATABASE_URL, SESSION_SECRET, DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, PUBLIC_URL). Discord callback: PUBLIC_URL/api/discord/callback. Existing webhook variables remain unchanged. Device/browser are approximate. Game results are host-reported, not independently verified. Restrict log channels to authorized staff; delete old logs periodically. No passwords, emails, private messages or tokens are included in activity logs. Existing guest play remains available.
