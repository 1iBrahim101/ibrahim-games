// مزايا التحديث 8 (v1.8): الرقابة والباند التلقائي، إعلانات الإدارة، الاقتراحات والمشاكل، الغرف الدائمة،
// حالة اللاعب والانضمام لصديق، تخصيص الملف (خلفيات/إطارات/ألقاب)، بطاقة اللاعب
'use strict';
let H = null, Q = null, WS = null;
const now = () => Date.now();

/* ---------- الكلمات اللي توصل للباند (صريحة بس: سب، جنسي، عنصرية) ---------- */
const BW = require('./badwords');
const nrm = s => String(s).toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
  // الكتابة الملتوية: أرقام بدل حروف وحروف لاتينية متكررة
  .replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/\$/g, 's').replace(/@/g, 'a')
  .replace(/(.)\1{2,}/g, '$1$1');
// كلمات ممكن تجي جواب صحيح في الأسئلة (تاريخ، دين) ما تعطي باند تلقائي، تنمنع بالأسماء بس
const SOFT = ['نازي', 'هتلر', 'داعش', 'كافر', 'زنديق', 'ملعون', 'لعنه', 'لعنة', 'يلعن', 'لعنالله', 'زاني', 'زانيه', 'لوطي', 'nazi', 'hitler'].map(nrm);
const STRICT_SUB = BW.LISTS.SUB.map(nrm).filter(w => w.length >= 3 && !SOFT.includes(w));
const STRICT_EN = ['fuck', 'fuk', 'fck', 'shit', 'bitch', 'pussy', 'nigg', 'whore', 'slut', 'cunt', 'porn', 'rape', 'asshole', 'bastard', 'penis', 'vagina', 'kosomak', 'kusom', 'sharmoot', 'sharmota', 'manyok', 'metnak', 'gahba', 'qahba', '9a7ba', 'ga7ba'];
const STRICT_WORD = ['زب', 'كس', 'طيز', 'نيك', 'نيكه', 'زبي', 'كسك', 'كسها', 'dick', 'cock', 'fag', 'zb', 'zeb', 'kos', 'kus', 'tiz'];
function badHit(txt) {
  const raw = String(txt || ''); if (!raw.trim()) return '';
  const t = nrm(raw), joined = t.replace(/[\s._\-*|،,\/\\'"!?؟]+/g, '');
  for (const w of STRICT_SUB) if (joined.includes(w)) return w;
  for (const w of STRICT_EN) if (joined.includes(w)) return w;
  for (const tok of t.split(/[\s._\-*|،,\/\\'"!?؟]+/)) {
    if (!tok) continue;
    if (STRICT_WORD.includes(tok)) return tok;
    for (const pre of ['وال', 'بال', 'ال', 'يا', 'و']) if (tok.length > pre.length + 1 && tok.startsWith(pre) && STRICT_WORD.includes(tok.slice(pre.length))) return tok;
  }
  return '';
}
// نفحص كل النصوص داخل حالة اللاعب (الاسم، الإجابات، الرسومات النصية…)
function scanObj(o, depth = 0, out = []) {
  if (out.length > 60 || depth > 4 || o == null) return out;
  if (typeof o === 'string') { if (o.length <= 400) out.push(o); return out; }
  if (Array.isArray(o)) { for (const x of o.slice(0, 40)) scanObj(x, depth + 1, out); return out; }
  if (typeof o === 'object') for (const k of Object.keys(o).slice(0, 40)) { if (k === 'img' || k === 'd' || k === 'path') continue; scanObj(o[k], depth + 1, out); }
  return out;
}
function badIn(obj) { for (const s of scanObj(obj)) { const h = badHit(s); if (h) return { word: h, text: s.slice(0, 120) }; } return null; }

/* ---------- الباند العام ---------- */
const BANS = new Map(); // key -> {until, reason}
async function loadBans() { try { const r = (await Q('select key, until, reason from ag_gbans where until > $1', [now()])).rows; BANS.clear(); for (const b of r) BANS.set(b.key, { until: Number(b.until), reason: b.reason }); } catch (e) {} }
function bannedKey(keys) { for (const k of keys) { if (!k) continue; const b = BANS.get(k); if (b && b.until > now()) return b; } return null; }
async function addBan(keys, days, reason, by, meta) {
  const until = now() + days * 864e5;
  for (const k of keys) { if (!k) continue; BANS.set(k, { until, reason }); try { await Q('insert into ag_gbans(key, until, reason, by, at, meta) values($1,$2,$3,$4,$5,$6) on conflict(key) do update set until=$2, reason=$3, by=$4, at=$5, meta=$6', [k, until, reason, by, now(), JSON.stringify(meta || {})]); } catch (e) {} }
}
// يناديها السيرفر لما يلقى كلمة مسيئة: باند مباشر
async function autoBan(ws, hit, where) {
  if (!ws || ws._banned) return; ws._banned = true;
  const ip = ws._ip || '';
  const keys = ['pid:' + ws.pid, ip ? 'ip:' + ip : null];
  let who = 'زائر';
  if (ws.uid) {
    keys.push('uid:' + ws.uid);
    try { const u = await H.byId(ws.uid); if (u) { who = u.uname || u.id; await Q('update ag_users set banned=true where id=$1', [ws.uid]); } } catch (e) {}
  }
  const reason = 'كلمة مسيئة (' + where + ')';
  // الآيبي ساعة بس: شبكات الجوال يتشاركون نفس الآيبي، فما نحظر ناس ما لهم دخل
  const meta = { word: hit.word, text: hit.text, where, who, at: now() };
  await addBan(keys.filter(k => k && !k.startsWith('ip:')), ws.uid ? 3650 : 7, reason, 'تلقائي', meta);
  if (ip) await addBan(['ip:' + ip], 1 / 24, reason, 'تلقائي', meta);
  try { H.log('ACCOUNT_LOGS', '🚫 باند تلقائي: كلمة مسيئة', { 'اللاعب': who, 'المكان': where, 'النص': hit.text.slice(0, 80) }); } catch (e) {}
  try { ws.send(JSON.stringify({ t: 'banned', why: 'استخدمت كلمة مسيئة، وانحظرت من الموقع. لو تشوف إن هذا خطأ تواصل معنا في الديسكورد.' })); } catch (e) {}
  setTimeout(() => { try { ws.close(4003, 'banned'); } catch (e) {} }, 300);
}

/* ---------- الإعلانات ---------- */
function annPush(a) { if (WS) WS({ t: 'ann', a }); }

/* ---------- تخصيص الملف ---------- */
const BGS = [['none', 'بدون', 1], ['night', 'ليل الرياض', 1], ['dunes', 'كثبان الربع الخالي', 3], ['sea', 'بحر جدة', 5], ['stadium', 'الملعب', 8], ['space', 'الفضاء', 12], ['gold', 'ذهبي', 20], ['neon', 'نيون', 30]];
const FRAMES = [['none', 'بدون', 1], ['teal', 'تركواز', 2], ['gold', 'ذهبي', 6], ['fire', 'نار', 10], ['royal', 'ملكي', 15], ['rainbow', 'قوس قزح', 25], ['legend', 'أسطوري', 40]];
const TITLES = [['', 'بدون', 0, null], ['newbie', '🌱 لاعب جديد', 1, null], ['social', '🤝 اجتماعي', 0, 'fr5'], ['mafia', '🕵️ صياد المافيا', 0, 'maf10'], ['brain', '🧠 عبقري الأسئلة', 0, 'qz5'], ['artist', '🎨 فنان الخربشة', 0, 'sk5'], ['liar', '🤥 ملك الكذب', 0, 'bl5'], ['night', '🌙 سهير', 0, 'night'], ['vet', '🎖️ محارب قديم', 10, null], ['legend', '👑 أسطورة', 30, null], ['owl', '🦉 بومة الليل', 0, 'night10'], ['crowd', '🏟️ ملك التجمعات', 0, 'big5'], ['expert', '🧭 خبير المنصة', 0, 'all12'], ['letters', '🔠 أسرع ستوب', 0, 'lt5'], ['boss', '👨‍👩‍👧‍👦 كبير الشلة', 0, 'fr20']];
function unlocked(u, lvl, ach) {
  const has = k => !!(ach && (ach.has ? ach.has(k) : ach.includes && ach.includes(k)));
  return {
    bg: BGS.filter(b => lvl >= b[2]).map(b => b[0]),
    frame: FRAMES.filter(f => lvl >= f[2]).map(f => f[0]),
    title: TITLES.filter(t => (t[3] ? (has(t[3]) || (t[3] === 'mafia' && has('mafia1')) || (t[3] === 'quiz' && has('quiz1'))) || lvl >= 8 : lvl >= t[2])).map(t => t[0])
  };
}

async function init(q) {
  Q = q;
  await q('create table if not exists ag_gbans(key text primary key, until bigint not null, reason text, by text, at bigint, meta text)');
  await q('create table if not exists ag_ann(id serial primary key, t text not null, b text, at bigint not null, by text)');
  await q("create table if not exists ag_fb(id serial primary key, kind text not null, txt text not null, img text, uid text, who text, page text, dev text, at bigint not null, status text not null default 'new', reply text, xp int, by text)");
  await q('create table if not exists ag_proom(code text primary key, uid text not null unique, name text, last bigint not null, warned boolean not null default false)');
  for (const c of ['bg', 'frame', 'title']) await q(`alter table ag_users add column if not exists cos_${c} text not null default ''`);
  await loadBans(); setInterval(loadBans, 60000).unref();
  setInterval(roomJanitor, 3600e3).unref(); setTimeout(roomJanitor, 20000).unref();
}
function setHelpers(h) { H = h; }
function setWs(fn) { WS = fn; }

// الغرف الدائمة: تنبيه قبل يومين، وحذف بعد ١٤ يوم بدون استخدام
async function roomJanitor() {
  if (!Q) return; const t = now();
  try {
    for (const r of (await Q('select code, uid from ag_proom where last < $1 and not warned', [t - 12 * 864e5])).rows) {
      await Q('update ag_proom set warned=true where code=$1', [r.code]);
      try { await H.notify(r.uid, 'system', '⏳ غرفتك الدائمة بتنحذف بعد يومين', 'ما أحد استخدم غرفتك ' + r.code + ' من ١٢ يوم. افتحها مرة وحدة عشان تبقى.', { url: '/?lobby=' + r.code }); } catch (e) {}
    }
    const del = (await Q('delete from ag_proom where last < $1 returning code', [t - 14 * 864e5])).rows;
    if (del.length) try { H.log('ACCOUNT_LOGS', 'حذف غرف دائمة ما انستخدمت ١٤ يوم', { 'العدد': del.length }); } catch (e) {}
  } catch (e) {}
}
const devOf = ua => { ua = String(ua || ''); const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'جهاز'; const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : ''; return os + (br ? ' · ' + br : ''); };

async function handle(req, res, url, p, M, ctx) {
  const R18 = ['/api/announcements', '/api/feedback', '/api/admin/feedback', '/api/admin/autobans', '/api/proom', '/api/proom/touch', '/api/cosmetics', '/api/pcard', '/api/banned'];
  if (!R18.includes(p)) return false;
  const { send, fail, body, limited, authed, isAdmin, ip } = ctx;
  const me = await authed(req).catch(() => null);

  if (p === '/api/banned' && M === 'GET') { const b = bannedKey(['pid:' + String(url.searchParams.get('pid') || ''), 'ip:' + ip, me ? 'uid:' + me.id : null]); send(res, 200, b ? { banned: true, reason: b.reason, until: b.until } : { banned: false }); return true; }

  if (p === '/api/announcements' && M === 'GET') { let r = []; try { r = (await Q('select id, t, b, at from ag_ann order by id desc limit 20')).rows; } catch (e) {} send(res, 200, { list: r.map(x => ({ id: x.id, t: x.t, b: x.b, at: Number(x.at) })) }); return true; }

  if (p === '/api/feedback' && M === 'POST') {
    if (limited('fb:' + ip, 6, 3600e3)) { fail(res, 429, 'أرسلت كثير، جرّب بعد ساعة'); return true; }
    const d = await body(req, 900000); const kind = d.kind === 'b' ? 'b' : 'i';
    const txt = H.cleanText(String(d.txt || '').trim().slice(0, 1500)); if (txt.length < 5) { fail(res, 400, 'اكتب ٥ حروف على الأقل'); return true; }
    let img = String(d.img || ''); if (img && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img)) img = ''; if (img.length > 700000) img = '';
    const who = me ? (me.display || me.uname || 'لاعب') + (me.uname ? ' @' + me.uname : '') : 'زائر';
    const r = (await Q('insert into ag_fb(kind, txt, img, uid, who, page, dev, at) values($1,$2,$3,$4,$5,$6,$7,$8) returning id', [kind, txt, img || null, me ? me.id : null, who, String(d.page || '').slice(0, 80), devOf(req.headers['user-agent']), now()])).rows[0];
    try { H.log('ACCOUNT_LOGS', kind === 'b' ? '🐞 مشكلة جديدة من «اقتراح/مشكلة»' : '💡 اقتراح جديد', { 'من': who, 'النص': txt.slice(0, 200), 'الصفحة': String(d.page || '').slice(0, 60) }); } catch (e) {}
    try { for (const a of (await Q("select id from ag_users where staff='admin'")).rows) await H.notify(a.id, 'system', kind === 'b' ? '🐞 بلاغ مشكلة جديد' : '💡 اقتراح جديد', txt.slice(0, 80), { url: '/admin.html#fb' }); } catch (e) {}
    send(res, 200, { ok: true, id: r.id }); return true;
  }

  if (p === '/api/proom') {
    if (M === 'GET') {
      const code = String(url.searchParams.get('code') || '').replace(/\D/g, '').slice(0, 6);
      if (code) { let r = null; try { r = (await Q('select p.code, p.name, p.uid, u.display, u.uname from ag_proom p left join ag_users u on u.id=p.uid where code=$1', [code])).rows[0]; } catch (e) {} send(res, 200, r ? { code: r.code, name: r.name, owner: r.display || r.uname || '', mine: !!(me && me.id === r.uid) } : { none: true }); return true; }
      if (!me) { send(res, 200, { mine: null }); return true; }
      let r = null; try { r = (await Q('select code, name, last from ag_proom where uid=$1', [me.id])).rows[0]; } catch (e) {}
      send(res, 200, { mine: r ? { code: r.code, name: r.name, last: Number(r.last) } : null }); return true;
    }
    if (M === 'POST') {
      if (!me) { fail(res, 401, 'سجّل دخول عشان تسوي غرفة دائمة'); return true; }
      const d = await body(req, 2000); const name = H.cleanText(String(d.name || '').trim().slice(0, 30)) || 'غرفة ' + (me.display || 'الشلة');
      if (d.del) { await Q('delete from ag_proom where uid=$1', [me.id]); send(res, 200, { ok: true }); return true; }
      const ex = (await Q('select code from ag_proom where uid=$1', [me.id])).rows[0];
      if (ex) { await Q('update ag_proom set name=$1, last=$2, warned=false where uid=$3', [name, now(), me.id]); send(res, 200, { code: ex.code, name }); return true; }
      if (limited('proom:' + me.id, 5, 3600e3)) { fail(res, 429, 'جرّب بعد شوي'); return true; }
      let code = '';
      for (let i = 0; i < 30 && !code; i++) { const c = String(1000 + Math.floor(Math.random() * 9000)); const hit = (await Q('select 1 from ag_proom where code=$1', [c])).rows[0]; if (!hit) code = c; }
      if (!code) { fail(res, 503, 'ما لقينا رمز فاضي، جرّب مرة ثانية'); return true; }
      await Q('insert into ag_proom(code, uid, name, last) values($1,$2,$3,$4)', [code, me.id, name, now()]);
      send(res, 200, { code, name }); return true;
    }
  }
  if (p === '/api/proom/touch' && M === 'POST') { const d = await body(req, 500); const code = String(d.code || '').replace(/\D/g, '').slice(0, 6); if (code) try { await Q('update ag_proom set last=$1, warned=false where code=$2', [now(), code]); } catch (e) {} send(res, 200, { ok: true }); return true; }

  if (p === '/api/pcard' && M === 'GET') {
    const id = String(url.searchParams.get('id') || '').slice(0, 40); let u = null;
    try { u = await H.byId(id); } catch (e) {}
    if (!u || !u.setup) { fail(res, 404, 'ما لقينا اللاعب'); return true; }
    const lvl = H.levelOf(u.xp); let ach = [];
    try { ach = (await H.achOf(u)).slice(0, 6); } catch (e) {}
    send(res, 200, { id: u.id, display: u.display, uname: u.uname, avatar: u.avatar || null, lvl, xp: u.xp, bg: u.cos_bg || '', frame: u.cos_frame || '', title: u.cos_title || '', titleLabel: (TITLES.find(t => t[0] === u.cos_title) || [])[1] || '', ach }); return true;
  }

  if (p === '/api/cosmetics') {
    if (!me) { fail(res, 401, 'سجّل دخول'); return true; }
    const lvl = H.levelOf(me.xp); let ach = new Set(); try { ach = new Set((await H.achOf(me)).map(a => a.k)); } catch (e) {}
    const U = unlocked(me, lvl, ach);
    if (M === 'GET') { send(res, 200, { lvl, cur: { bg: me.cos_bg || '', frame: me.cos_frame || '', title: me.cos_title || '' }, bgs: BGS.map(b => ({ k: b[0], n: b[1], lvl: b[2], ok: U.bg.includes(b[0]) })), frames: FRAMES.map(f => ({ k: f[0], n: f[1], lvl: f[2], ok: U.frame.includes(f[0]) })), titles: TITLES.map(t => ({ k: t[0], n: t[1], lvl: t[2], need: t[3], needName: t[3] && H.achName ? H.achName(t[3]) : '', ok: U.title.includes(t[0]) })) }); return true; }
    if (M === 'POST') {
      const d = await body(req, 500), set = {};
      for (const [k, list] of [['bg', U.bg], ['frame', U.frame], ['title', U.title]]) if (k in d) { const v = String(d[k] || ''); if (v && v !== 'none' && !list.includes(v)) { fail(res, 403, 'هذا لسا مقفول'); return true; } set['cos_' + k] = v === 'none' ? '' : v; }
      for (const k in set) await Q(`update ag_users set ${k}=$1 where id=$2`, [set[k], me.id]);
      send(res, 200, { ok: true }); return true;
    }
  }

  // ---------- الإدارة ----------
  if (!me || !isAdmin(me)) { fail(res, 403, 'ما عندك صلاحية'); return true; }
  if (p === '/api/admin/feedback') {
    if (M === 'GET') { const r = (await Q('select * from ag_fb order by (status=\'new\') desc, (status=\'ok\') asc, id desc limit 300')).rows; send(res, 200, { list: r.map(x => ({ ...x, at: Number(x.at) })) }); return true; }
    if (M === 'POST') {
      const d = await body(req, 3000), id = Number(d.id); const f = (await Q('select * from ag_fb where id=$1', [id])).rows[0];
      if (!f) { fail(res, 404, 'ما لقينا الرسالة'); return true; }
      if (d.action === 'del') { await Q('delete from ag_fb where id=$1', [id]); H.log('ACCOUNT_LOGS', 'حذف رسالة اقتراح/مشكلة', { 'الأدمن': me.uname, 'رقم': id }); send(res, 200, { ok: true }); return true; }
      if (d.action === 'rev') { await Q("update ag_fb set status='rev', by=$1 where id=$2", [me.uname, id]); send(res, 200, { ok: true }); return true; }
      if (d.action === 'reply') { const msg = H.cleanText(String(d.msg || '').trim().slice(0, 300)); if (!msg) { fail(res, 400, 'اكتب الرد'); return true; } await Q('update ag_fb set reply=$1, by=$2 where id=$3', [msg, me.uname, id]); if (f.uid) await H.notify(f.uid, 'system', '📬 رد الإدارة على ' + (f.kind === 'b' ? 'بلاغك' : 'اقتراحك'), msg, null); send(res, 200, { ok: true }); return true; }
      if (d.action === 'ok') {
        if (f.status === 'ok') { fail(res, 400, 'هذي الرسالة انحلت من قبل'); return true; }
        const xp = f.uid ? Math.max(0, Math.min(500, Math.round(Number(d.xp) || 0))) : 0;
        const msg = H.cleanText(String(d.msg || '').trim().slice(0, 200));
        await Q("update ag_fb set status='ok', xp=$1, by=$2, reply=coalesce(nullif($3,''), reply) where id=$4", [xp, me.uname, msg, id]);
        if (f.uid) {
          if (xp) { try { await H.addXp(f.uid, xp, 'feedback'); } catch (e) {} }
          const head = f.kind === 'b' ? (xp ? `🎉 شكراً على بلاغك! انحلت المشكلة وأخذت +${xp} XP` : '✅ شكراً على بلاغك! انحلت المشكلة') : (xp ? `🎉 اعتمدنا اقتراحك! وأخذت +${xp} XP` : '✅ اعتمدنا اقتراحك، شكراً لك');
          await H.notify(f.uid, 'system', head, msg || f.txt.slice(0, 80), null);
        }
        H.log('ACCOUNT_LOGS', f.kind === 'b' ? '✅ بلاغ انحل' : '✅ اقتراح انعتمد', { 'الأدمن': me.uname, 'المرسل': f.who, 'XP': xp });
        send(res, 200, { ok: true, xp }); return true;
      }
      fail(res, 400, 'إجراء غير معروف'); return true;
    }
  }
  if (p === '/api/admin/autobans') {
    if (M === 'GET') { const r = (await Q("select key, until, reason, by, at, meta from ag_gbans where until > $1 order by at desc limit 200", [now()])).rows; send(res, 200, { list: r.map(x => ({ ...x, until: Number(x.until), at: Number(x.at), meta: (() => { try { return JSON.parse(x.meta || '{}'); } catch (e) { return {}; } })() })) }); return true; }
    if (M === 'POST') {
      const d = await body(req, 1000);
      if (d.word) { fail(res, 400, 'إضافة الكلمات تكون من ملف badwords.js'); return true; }
      const key = String(d.key || ''); const row = (await Q('select meta from ag_gbans where key=$1', [key])).rows[0];
      await Q('delete from ag_gbans where key=$1', [key]); BANS.delete(key);
      if (key.startsWith('uid:')) await Q('update ag_users set banned=false where id=$1', [key.slice(4)]);
      // نفك كل المفاتيح المرتبطة بنفس الحادثة
      if (row && row.meta) { const at = (await Q('select at from ag_gbans where meta=$1', [row.meta])).rows; for (const k of (await Q('select key from ag_gbans where meta=$1', [row.meta])).rows) { BANS.delete(k.key); if (k.key.startsWith('uid:')) await Q('update ag_users set banned=false where id=$1', [k.key.slice(4)]); } await Q('delete from ag_gbans where meta=$1', [row.meta]); void at; }
      H.log('ACCOUNT_LOGS', 'فك باند تلقائي', { 'الأدمن': me.uname, 'المفتاح': key });
      send(res, 200, { ok: true }); return true;
    }
  }
  return false;
}
// إعلان جديد من لوحة الإدارة: نحفظه ونرسله للكل لحظياً
async function newAnn(t, b, by) { const r = (await Q('insert into ag_ann(t, b, at, by) values($1,$2,$3,$4) returning id, at', [t, b, now(), by])).rows[0]; annPush({ id: r.id, t, b, at: Number(r.at) }); }
module.exports = { init, handle, setHelpers, setWs, badHit, badIn, autoBan, bannedKey, newAnn, TITLES };
