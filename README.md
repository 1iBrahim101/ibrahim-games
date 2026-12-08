# iBrahim Games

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
4. اضغط Deploy، وبعد دقايق يعطيك رابط مثل `https://ibrahim-games.onrender.com`
5. تقدر تربطه بدومين خاص فيك من إعدادات Render (Custom Domain).

ملاحظة: النسخة المجانية في Render تنام إذا ما فتح الموقع أحد فترة، فأول فتحة بعدها تاخذ نص دقيقة تقريبًا.

يشتغل بعد على أي استضافة تدعم Node.js (Railway, Fly.io, سيرفر VPS…).

## شاشة التحميل والموقع اللي ما ينام (مستحسن)

السيرفر المجاني في Render ينام بعد فترة بدون استخدام. عشان الزائر يشوف شاشة تحميل بدل الانتظار:

1. ارفع الصفحة كـ **Static Site** (مجاني وما ينام): في Render اختر **New → Static Site**، واختر نفس المستودع.
   - Build Command: خلّه فاضي (أو اكتب `echo ok`)
   - Publish Directory: `public`
2. السيرفر (Web Service) يبقى مثل ما هو، والصفحة تتصل فيه تلقائي على `https://ibrahim-games.onrender.com`.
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

Discord logs: configure the 13 webhook environment variables in Render. Never commit webhook URLs. Use the Web Service URL for multiplayer and visitor logs. Host-reported online game results are not independently verified; local-only games are not logged.
