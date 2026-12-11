// مزايا التحديث 6 (v1.6): التحدي اليومي، أسئلة المجتمع، الأحداث الموسمية، اقتراح لعبة، مزامنة المفضلة
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let H = null; // الأدوات من accounts.js
const TZ = 3 * 3600e3; // توقيت السعودية
const dayKey = (t = Date.now()) => new Date(t + TZ).toISOString().slice(0, 10);

/* ---------- بنك الأسئلة (الأقسام المفتوحة فقط، بدون أسئلة الصور) ---------- */
let BANK = null, BANK_AT = 0;
function bank() {
  if (BANK && Date.now() - BANK_AT < 3600e3) return BANK;
  try {
    const s = fs.readFileSync(path.join(__dirname, 'public', 'banks', 'quiz.js'), 'utf8');
    const j = JSON.parse(s.slice(s.indexOf('=', s.indexOf(']')) + 1).replace(/;\s*$/, ''));
    const all = [];
    for (const [k, v] of Object.entries(j)) for (const x of v.q || []) {
      if (!Array.isArray(x) || x.length < 5 || /\[\[|\]\]/.test(x[0])) continue;
      all.push({ k, q: x[0], a: x[1], w: x.slice(2, 5) });
    }
    BANK = all; BANK_AT = Date.now();
  } catch (e) { BANK = BANK || []; }
  return BANK;
}
// عشوائي ثابت حسب التاريخ: الكل ياخذ نفس الأسئلة بنفس اليوم
function rng(seed) { let h = crypto.createHash('sha256').update(seed).digest(); let i = 0; return () => { if (i > 28) { h = crypto.createHash('sha256').update(h).digest(); i = 0; } const v = h.readUInt32BE(i) / 4294967296; i += 4; return v; }; }
const DAILY_N = 7;
const dailyCache = new Map();
function daily(day) {
  if (dailyCache.has(day)) return dailyCache.get(day);
  const B = bank(), r = rng('amigo-daily-' + day), used = new Set(), cats = new Set(), out = [];
  for (let tries = 0; out.length < DAILY_N && tries < 4000; tries++) {
    const i = Math.floor(r() * B.length); const it = B[i]; if (!it || used.has(i)) continue;
    if (cats.has(it.k) && tries < 600) continue; // تنويع الأقسام
    used.add(i); cats.add(it.k);
    const opts = [it.a, ...it.w]; for (let j = opts.length - 1; j > 0; j--) { const k = Math.floor(r() * (j + 1)); [opts[j], opts[k]] = [opts[k], opts[j]]; }
    out.push({ q: it.q, o: opts, c: opts.indexOf(it.a) });
  }
  const d = { day, list: out };
  dailyCache.set(day, d); if (dailyCache.size > 5) dailyCache.delete(dailyCache.keys().next().value);
  return d;
}

/* ---------- الأحداث الموسمية ---------- */
function hijri(t) {
  try {
    const f = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { timeZone: 'Asia/Riyadh', month: 'numeric', day: 'numeric' }).formatToParts(new Date(t));
    return { m: +f.find(x => x.type === 'month').value, d: +f.find(x => x.type === 'day').value };
  } catch (e) { return null; }
}
const SEASONS = {
  eid_fitr: { n: 'عيد الفطر', e: '🎉', c: '#f7b733', fx: 'confetti', msg: 'عيدكم مبارك! العبوا مع العائلة والأصحاب' },
  eid_adha: { n: 'عيد الأضحى', e: '🐑', c: '#f7b733', fx: 'confetti', msg: 'عيدكم مبارك! كل عام وأنتم بخير' },
  ramadan: { n: 'سهرات رمضان', e: '🌙', c: '#e0b04a', fx: 'lanterns', msg: 'رمضان كريم! سهرة ألعاب بعد التراويح؟' },
  founding: { n: 'يوم التأسيس', e: '🏛️', c: '#c08a3e', fx: 'confetti', msg: 'يوم بدينا… ٢٢ فبراير' },
  national: { n: 'اليوم الوطني', e: '💚', c: '#22c55e', fx: 'confetti', msg: 'همة حتى القمة — كل عام والوطن بخير' },
  winter: { n: 'ليالي الشتاء', e: '❄️', c: '#7dd3fc', fx: 'snow', msg: 'جو الشتاء يبي له سهرة ألعاب وقهوة' },
  summer: { n: 'صيف أميقو', e: '☀️', c: '#fb923c', fx: 'sun', msg: 'الإجازة بدت! اجمع الشلة والعبوا' },
  flag: { n: 'يوم العلم', e: '🇸🇦', c: '#16a34a', fx: 'confetti', msg: 'رايتنا خضراء… ١١ مارس' },
  hijri_ny: { n: 'السنة الهجرية الجديدة', e: '🌙', c: '#a78bfa', fx: 'lanterns', msg: 'كل عام وأنتم بخير، سنة هجرية سعيدة' },
  spring: { n: 'كشتات الربيع', e: '🌼', c: '#84cc16', fx: 'sun', msg: 'الجو حلو! ألعاب الكشتة جاهزة على جوالك' },
};
function seasonAt(t = Date.now()) {
  const h = hijri(t), d = new Date(t + TZ), m = d.getUTCMonth() + 1, dd = d.getUTCDate();
  if (h && h.m === 10 && h.d <= 4) return 'eid_fitr';
  if (h && h.m === 12 && h.d >= 9 && h.d <= 13) return 'eid_adha';
  if (h && h.m === 9) return 'ramadan';
  if (h && h.m === 1 && h.d <= 3) return 'hijri_ny';
  if (m === 3 && dd >= 10 && dd <= 12) return 'flag';
  if (m === 2 && dd >= 20 && dd <= 23) return 'founding';
  if (m === 9 && dd >= 20 && dd <= 25) return 'national';
  if (m === 12 || m === 1 || m === 2) return 'winter';
  if (m >= 6 && m <= 8) return 'summer';
  if (m === 3 || m === 4) return 'spring';
  return null;
}

/* ---------- أدوات ---------- */
const clean = (s, n) => H.cleanText(String(s || '').replace(/\s+/g, ' ').trim()).slice(0, n);
const bad = s => /\*{3,}/.test(s);
async function streakOf(uid, today) {
  const rows = await H.q('select day from ag_daily where uid=$1 order by day desc limit 60', [uid]);
  const set = new Set(rows.map(r => r.day)); let n = 0, t = Date.parse(today + 'T00:00:00Z');
  if (!set.has(today)) t -= 864e5; // لو ما لعب اليوم للحين نحسب من أمس
  while (set.has(new Date(t).toISOString().slice(0, 10))) { n++; t -= 864e5; }
  return n;
}
async function top(day) {
  const rows = await H.q('select d.score, d.correct, d.ms, u.* from ag_daily d join ag_users u on u.id=d.uid where d.day=$1 and u.setup and not u.banned order by d.score desc, d.ms asc limit 10', [day]);
  return rows.map((r, i) => ({ rank: i + 1, user: H.card(r, H.base), score: r.score, correct: r.correct }));
}
function score(list, ans, ms) {
  let correct = 0; const res = list.map((x, i) => { const ok = Number(ans[i]) === x.c; if (ok) correct++; return { c: x.c, ok }; });
  const speed = Math.max(0, Math.min(300, Math.round(300 - (Math.max(0, ms) / 1000) * 2))); // سرعة أقصاها ٣٠٠
  return { correct, res, score: correct * 100 + (correct ? Math.round(speed * correct / list.length) : 0) };
}

async function init(q) {
  await q(`create table if not exists ag_daily(uid text not null references ag_users(id) on delete cascade, day text not null, score integer not null, correct integer not null, ms integer not null, ans text, at bigint not null, primary key(uid, day))`);
  await q('create index if not exists ag_daily_day on ag_daily(day, score desc)');
  await q(`create table if not exists ag_cq(id bigserial primary key, uid text not null references ag_users(id) on delete cascade, cat text not null, q text not null, a text not null, w text not null, status text not null default 'pending', at bigint not null, seen_by text)`);
  await q('create index if not exists ag_cq_st on ag_cq(status, id desc)');
  await q("alter table ag_users add column if not exists favs text");
}

const CQ_CATS = { gen: 'معلومات عامة', saudi: 'السعودية والخليج', sport: 'رياضة', fun: 'منوعات وتسلية', sci: 'علوم وتقنية', relig: 'دين وتاريخ' };

// يرجع true لو تعامل مع الطلب
async function handle(req, res, url, p, M, ctx) { return (await handle0(req, res, url, p, M, ctx)) !== false; }
async function handle0(req, res, url, p, M, ctx) {
  if (!p.startsWith('/api/daily') && !p.startsWith('/api/cq') && p !== '/api/season' && p !== '/api/idea' && p !== '/api/favs' && !p.startsWith('/api/admin/cq') && p !== '/api/admin/season') return false;
  const { send, fail, body, limited, authed, isAdmin, ip } = ctx; H.base = ctx.base;
  const me = await authed(req).catch(() => null);
  const today = dayKey();

  /* الموسم الحالي (عام) */
  if (p === '/api/season' && M === 'GET') {
    let key = seasonAt(); const ov = await H.one("select v from ag_kv where k='season'").catch(() => null);
    if (ov && ov.v) { try { const o = JSON.parse(ov.v); if (o.until > Date.now()) key = o.key || null; } catch (e) {} }
    return send(res, 200, key && SEASONS[key] ? { key, ...SEASONS[key] } : { key: null });
  }

  /* التحدي اليومي */
  if (p === '/api/daily' && M === 'GET') {
    if (limited('dg:' + ip, 60, 60e3)) return fail(res, 429, 'شوي شوي');
    const d = daily(today); const out = { day: today, n: d.list.length, list: d.list.map(x => ({ q: x.q, o: x.o })) };
    if (me && me.setup) {
      const r = await H.one('select score, correct, ms, ans from ag_daily where uid=$1 and day=$2', [me.id, today]);
      if (r) { const ans = JSON.parse(r.ans || '[]'); out.done = { score: r.score, correct: r.correct, ans, res: d.list.map((x, i) => ({ c: x.c, ok: Number(ans[i]) === x.c })) }; }
      out.streak = await streakOf(me.id, today);
    }
    out.top = await top(today);
    return send(res, 200, out);
  }
  if (p === '/api/daily' && M === 'POST') {
    if (limited('dp:' + ip, 20, 600e3)) return fail(res, 429, 'شوي شوي');
    const b = await body(req, 3000); const d = daily(today);
    if (b.day && b.day !== today) return fail(res, 409, 'تحدي اليوم تغيّر، حدّث الصفحة');
    const ans = (Array.isArray(b.ans) ? b.ans : []).slice(0, d.list.length).map(x => (x === null || x === undefined || x === '' ? -1 : Math.max(-1, Math.min(3, x | 0))));
    const ms = Math.max(0, Math.min(3600e3, b.ms | 0)); const r = score(d.list, ans, ms);
    if (!me || !me.setup) return send(res, 200, { ...r, saved: false });
    const ex = await H.one('select score, correct from ag_daily where uid=$1 and day=$2', [me.id, today]);
    if (ex) return send(res, 200, { ...r, score: ex.score, correct: ex.correct, saved: false, already: true, streak: await streakOf(me.id, today), top: await top(today) });
    await H.q('insert into ag_daily(uid,day,score,correct,ms,ans,at) values($1,$2,$3,$4,$5,$6,$7) on conflict do nothing', [me.id, today, r.score, r.correct, ms, JSON.stringify(ans), Date.now()]);
    const streak = await streakOf(me.id, today);
    const xp = 15 + r.correct * 5 + Math.min(20, streak * 2);
    const before = H.levelOf(me.xp), nu = await H.addXp(me, xp);
    const rank = (await H.one('select count(*)::int n from ag_daily where day=$1 and (score > $2 or (score=$2 and ms < $3))', [today, r.score, ms])).n + 1;
    return send(res, 200, { ...r, saved: true, xp, total: nu.xp, level: H.levelOf(nu.xp), up: H.levelOf(nu.xp) > before, lvlAt: H.xpAt(H.levelOf(nu.xp)), lvlNext: H.xpAt(H.levelOf(nu.xp) + 1), streak, rank, top: await top(today) });
  }

  /* أسئلة المجتمع */
  if (p === '/api/cq' && M === 'GET') {
    if (limited('cqg:' + ip, 30, 60e3)) return fail(res, 429, 'شوي شوي');
    const rows = await H.q("select u.*, c.id as cid, c.cat as ccat, c.q as cq, c.a as ca, c.w as cw from ag_cq c join ag_users u on u.id=c.uid where c.status='ok' and not u.banned order by c.id desc limit 300");
    const mine = me ? await H.q('select id, cat, q, status, at from ag_cq where uid=$1 order by id desc limit 30', [me.id]) : [];
    return send(res, 200, { cats: CQ_CATS, list: rows.map(r => ({ id: Number(r.cid), cat: r.ccat, q: r.cq, a: r.ca, w: JSON.parse(r.cw), by: H.card(r, H.base) })), mine: mine.map(r => ({ id: Number(r.id), cat: r.cat, q: r.q, status: r.status, at: Number(r.at) })) });
  }
  if (p === '/api/cq' && M === 'POST') {
    if (!me) return fail(res, 401, 'سجّل دخول عشان تضيف سؤال');
    if (!me.setup) return fail(res, 403, 'كمّل بروفايلك أول');
    if (limited('cqp:' + me.id, 10, 864e5)) return fail(res, 429, 'وصلت حدك اليوم (١٠ أسئلة). شكراً لك!');
    const b = await body(req, 4000);
    const cat = CQ_CATS[b.cat] ? b.cat : 'gen', qq = clean(b.q, 160), a = clean(b.a, 60), w = (Array.isArray(b.w) ? b.w : []).slice(0, 3).map(x => clean(x, 60));
    if (qq.length < 8) return fail(res, 400, 'اكتب السؤال كامل');
    if (!a || w.length < 3 || w.some(x => !x)) return fail(res, 400, 'اكتب الجواب الصحيح وثلاث أجوبة غلط');
    const all = [a, ...w].map(x => x.toLowerCase()); if (new Set(all).size < 4) return fail(res, 400, 'الأجوبة لازم تكون مختلفة عن بعض');
    if ([qq, a, ...w].some(bad)) return fail(res, 400, 'فيه كلمات غير مناسبة');
    const pend = await H.one("select count(*)::int n from ag_cq where uid=$1 and status='pending'", [me.id]);
    if (pend.n >= 15) return fail(res, 429, 'عندك أسئلة كثير تنتظر المراجعة، استنى شوي');
    await H.q('insert into ag_cq(uid,cat,q,a,w,at) values($1,$2,$3,$4,$5,$6)', [me.id, cat, qq, a, JSON.stringify(w), Date.now()]);
    H.log('ACCOUNT_LOGS', 'سؤال مجتمع جديد', { 'اليوزر': me.uname || '—', 'السؤال': qq.slice(0, 80) });
    return send(res, 200, { ok: true });
  }
  if (p === '/api/admin/cq') {
    if (!isAdmin(me)) return fail(res, 403, 'ما عندك صلاحية');
    if (M === 'GET') {
      const st = ['pending', 'ok', 'no'].includes(url.searchParams.get('s')) ? url.searchParams.get('s') : 'pending';
      const rows = await H.q('select c.*, u.uname, u.display from ag_cq c join ag_users u on u.id=c.uid where c.status=$1 order by c.id desc limit 100', [st]);
      return send(res, 200, { cats: CQ_CATS, list: rows.map(r => ({ id: Number(r.id), cat: r.cat, q: r.q, a: r.a, w: JSON.parse(r.w), by: r.uname || r.display, at: Number(r.at) })) });
    }
    if (M === 'POST') {
      const b = await body(req, 2000); const id = b.id | 0, act = b.action === 'ok' ? 'ok' : b.action === 'no' ? 'no' : b.action === 'del' ? 'del' : null;
      if (!id || !act) return fail(res, 400, 'طلب غلط');
      const r = await H.one('select * from ag_cq where id=$1', [id]); if (!r) return fail(res, 404, 'ما لقينا السؤال');
      if (act === 'del') { await H.q('delete from ag_cq where id=$1', [id]); return send(res, 200, { ok: true }); }
      await H.q('update ag_cq set status=$2 where id=$1', [id, act]);
      if (act === 'ok' && r.status !== 'ok') {
        const u = await H.byId(r.uid); if (u) await H.addXp(u, 20);
        H.notify(r.uid, 'cq', '✅ انقبل سؤالك!', 'سؤالك صار ضمن «أسئلة المجتمع» وأخذت ٢٠ خبرة: ' + r.q.slice(0, 60));
      } else if (act === 'no' && r.status === 'pending') H.notify(r.uid, 'cq', 'سؤالك ما انقبل', 'جرب تكتبه بشكل أوضح، وتأكد من صحة الجواب: ' + r.q.slice(0, 60));
      return send(res, 200, { ok: true });
    }
  }
  if (p === '/api/admin/season' && M === 'POST') {
    if (!isAdmin(me)) return fail(res, 403, 'ما عندك صلاحية');
    const b = await body(req, 1000); const key = b.key === 'auto' ? null : (SEASONS[b.key] || b.key === 'none') ? b.key : undefined;
    if (key === undefined) return fail(res, 400, 'حدث غلط');
    if (key === null) await H.q("delete from ag_kv where k='season'");
    else await H.q("insert into ag_kv(k,v) values('season',$1) on conflict(k) do update set v=$1", [JSON.stringify({ key: key === 'none' ? null : key, until: Date.now() + Math.max(1, Math.min(60, b.days | 0 || 7)) * 864e5 })]);
    return send(res, 200, { ok: true });
  }

  /* اقتراح فكرة لعبة */
  if (p === '/api/idea' && M === 'POST') {
    if (limited('idea:' + ip, 5, 3600e3)) return fail(res, 429, 'شكراً! جرب بعد شوي');
    const b = await body(req, 3000); const t = clean(b.text, 600), n = clean(b.name, 60);
    if (t.length < 10) return fail(res, 400, 'اكتب فكرتك بتفصيل أكثر');
    await H.saveReport('idea', { name: n, text: t, by: me ? (me.uname || me.display || me.id) : 'زائر' });
    H.log('ACCOUNT_LOGS', 'فكرة لعبة جديدة', { 'الاسم': n || '—', 'الفكرة': t.slice(0, 200), 'من': me ? (me.uname || '—') : 'زائر' });
    return send(res, 200, { ok: true });
  }

  /* مزامنة المفضلة وترتيبها مع الحساب */
  if (p === '/api/favs') {
    if (!me) return fail(res, 401, 'سجّل دخول');
    if (M === 'GET') return send(res, 200, { favs: me.favs ? JSON.parse(me.favs) : null });
    if (M === 'POST') {
      const b = await body(req, 2000); const list = (Array.isArray(b.favs) ? b.favs : []).filter(x => typeof x === 'string' && /^[a-z]{2,10}$/.test(x)).slice(0, 20);
      await H.q('update ag_users set favs=$2 where id=$1', [me.id, JSON.stringify([...new Set(list)])]);
      return send(res, 200, { ok: true });
    }
  }
  return fail(res, 404, 'not found');
}

module.exports = { init, handle, setHelpers: h => { H = h; }, seasonAt, daily, dayKey, SEASONS };
