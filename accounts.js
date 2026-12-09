// Amigo’s Games — الحسابات: تسجيل بالإيميل، بروفايل، أصدقاء، خصوصية، حظر، شات، ربط ديسكورد
// يحتاج DATABASE_URL (Postgres). بدونه الحسابات تتقفل والموقع يشتغل عادي باللعب المجاني.
const crypto = require('crypto');
const { log } = require('./discord-logs');
const { isBadName, isBadUsername, cleanText } = require('./badwords');

const DB_URL = process.env.DATABASE_URL || '';
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (DB_URL && !process.env.SESSION_SECRET) console.warn('⚠️ SESSION_SECRET مو موجود: الكل بيطلع من حسابه كل ما يعيد السيرفر تشغيله');
const DC_ID = process.env.DISCORD_CLIENT_ID || '', DC_SECRET = process.env.DISCORD_CLIENT_SECRET || '';
const DC_API = process.env.DISCORD_API || 'https://discord.com/api';
const DC_AUTH = process.env.DISCORD_AUTHORIZE || 'https://discord.com/oauth2/authorize';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const ALLOWED = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
const TOKEN_DAYS = 60, MSG_MAX = 500, MSG_KEEP_DAYS = 90;
// المزايا المدفوعة: PAY_DEMO=1 يخلي زر الشراء يفتح المزايا بدون دفع حقيقي (للتجربة بس)
const PRICE = Number(process.env.PREMIUM_PRICE || 19), PAY_DEMO = process.env.PAY_DEMO === '1';
const fsP = require('fs'), pathP = require('path');
const premCache = {};
function premBank(g) { if (!/^(quiz|diwan|bluff)$/.test(g)) return null; if (!premCache[g]) { try { premCache[g] = fsP.readFileSync(pathP.join(__dirname, 'premium', g + '.json')); } catch { return null; } } return premCache[g]; }

/* ================= قاعدة البيانات ================= */
let pool = null, getReady = () => Promise.resolve(false);
const ENABLED = !!DB_URL;
if (ENABLED) {
  const { Pool } = require('pg');
  pool = new Pool({ connectionString: DB_URL, ssl: /localhost|127\.0\.0\.1/.test(DB_URL) ? false : { rejectUnauthorized: false }, max: 6, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000 });
  pool.on('error', e => console.error('pg idle error:', e.message)); // بدونه السيرفر يطيح لو انقطع الاتصال
  const init = async () => {
    await pool.query(`create table if not exists ag_users(
      id text primary key, email text unique, uname text unique, display text not null default '', pass text,
      discord_id text unique, discord_name text, discord_av text,
      av_kind text not null default 'none', av_data text, av_v integer not null default 0,
      tv integer not null default 0, setup boolean not null default false,
      s_add text not null default 'all', s_msg text not null default 'friends', s_online boolean not null default true,
      created bigint not null)`);
    // ترقية الجداول القديمة (من النسخة السابقة)
    for (const q of [
      'alter table ag_users add column if not exists email text unique',
      'alter table ag_users alter column uname drop not null',
      "alter table ag_users alter column display set default ''",
      'alter table ag_users add column if not exists tv integer not null default 0',
      'alter table ag_users add column if not exists setup boolean not null default false',
      "alter table ag_users add column if not exists s_add text not null default 'all'",
      "alter table ag_users add column if not exists s_msg text not null default 'friends'",
      'alter table ag_users add column if not exists s_online boolean not null default true',
      'alter table ag_users add column if not exists premium boolean not null default false',
      'alter table ag_users add column if not exists premium_at bigint',
    ]) await pool.query(q);
    await pool.query(`create table if not exists ag_rel(uid text not null references ag_users(id) on delete cascade, oid text not null references ag_users(id) on delete cascade,
      kind text not null, at bigint not null, primary key(uid, oid))`);
    await pool.query(`create table if not exists ag_msg(id bigserial primary key, a text not null, b text not null, sender text not null, body text not null, at bigint not null, seen boolean not null default false)`);
    await pool.query('create index if not exists ag_msg_pair on ag_msg(a, b, id)');
    await pool.query(`create table if not exists ag_pay(id bigserial primary key, uid text not null, amount numeric not null, currency text not null default 'SAR', method text not null, ref text, at bigint not null)`);
    await pool.query('create index if not exists ag_msg_unseen on ag_msg(b, seen) where not seen');
    await pool.query('create index if not exists ag_msg_unseen2 on ag_msg(a, seen) where not seen');
    console.log('accounts: ready (postgres)');
    return true;
  };
  // لو ما قدر يتصل بالقاعدة (مثلاً Supabase نايم) يحاول مرة ثانية بعد ١٥ ثانية بدل ما يقفل الحسابات للأبد
  let lastTry = 0, okDB = false, cur = null;
  const attempt = () => { lastTry = Date.now(); cur = init().then(() => (okDB = true)).catch(e => { console.error('accounts db init failed:', e.message); log('ERROR_LOGS', 'Accounts DB init failed', { error: e.message.slice(0, 200) }); return false; }); return cur; };
  attempt();
  getReady = () => okDB || Date.now() - lastTry < 15000 ? cur : attempt();
} else console.log('accounts: off (no DATABASE_URL)');

const q = async (sql, args) => (await pool.query(sql, args)).rows;
const one = async (sql, args) => (await q(sql, args))[0] || null;
const byId = id => one('select * from ag_users where id=$1', [id]);
const byName = n => one('select * from ag_users where uname=$1', [String(n).toLowerCase()]);
const byEmail = e => one('select * from ag_users where email=$1', [String(e).toLowerCase()]);
const byDiscord = d => one('select * from ag_users where discord_id=$1', [d]);
async function update(id, patch) {
  const ks = Object.keys(patch); if (!ks.length) return byId(id);
  return one(`update ag_users set ${ks.map((k, i) => k + '=$' + (i + 2)).join(',')} where id=$1 returning *`, [id, ...ks.map(k => patch[k] ?? null)]);
}
async function insert(u) { const ks = Object.keys(u); return one(`insert into ag_users(${ks.join(',')}) values(${ks.map((_, i) => '$' + (i + 1)).join(',')}) returning *`, ks.map(k => u[k] ?? null)); }

// العلاقات: صف لكل اتجاه. kind من وجهة نظر uid: friend | out (أرسلت طلب) | in (جاني طلب) | block (حظرته)
const relOf = async (a, b) => (await one('select kind from ag_rel where uid=$1 and oid=$2', [a, b]))?.kind || null;
const setRel = (a, b, kind) => kind ? q('insert into ag_rel(uid,oid,kind,at) values($1,$2,$3,$4) on conflict(uid,oid) do update set kind=$3, at=$4', [a, b, kind, Date.now()]) : q('delete from ag_rel where uid=$1 and oid=$2', [a, b]);
const pair = (x, y) => x < y ? [x, y] : [y, x];

/* ================= أدوات ================= */
const b64u = b => Buffer.from(b).toString('base64url');
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
function makeToken(u) { const body = b64u(JSON.stringify({ u: u.id, v: u.tv || 0, e: Date.now() + TOKEN_DAYS * 864e5 })); return body + '.' + sign('t.' + body); }
function readSigned(tok, prefix) {
  if (typeof tok !== 'string' || tok.length > 2000) return null;
  const [body, sig] = tok.split('.'); if (!body || !sig) return null;
  const want = sign(prefix + body);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try { const d = JSON.parse(Buffer.from(body, 'base64url').toString()); return d.e > Date.now() ? d : null; } catch { return null; }
}
const hashPass = p => new Promise((ok, no) => { const salt = crypto.randomBytes(16); crypto.scrypt(p, salt, 32, (e, h) => e ? no(e) : ok('s1$' + salt.toString('base64') + '$' + h.toString('base64'))); });
const checkPass = (p, stored) => new Promise(ok => {
  if (!stored || !stored.startsWith('s1$')) return ok(false);
  const [, s, h] = stored.split('$'); const want = Buffer.from(h, 'base64');
  crypto.scrypt(String(p), Buffer.from(s, 'base64'), 32, (e, got) => ok(!e && crypto.timingSafeEqual(got, want)));
});

const EMAIL = /^[^\s@<>()]{1,64}@[^\s@<>()]{1,180}\.[a-z]{2,24}$/i;
const UNAME = /^(?=.*[a-z])[a-z0-9_.]{4,10}$/;
function cleanDisplay(s) { return String(s || '').replace(/[\u0000-\u001f‎‏‪-‮⁦-⁩<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16); }
function checkUname(v) {
  if (!/^[a-z0-9_.]*$/.test(v)) return 'اليوزر بالإنجليزي بس: حروف وأرقام و _ .';
  if (v.length < 4 || v.length > 10) return 'اليوزر من ٤ إلى ١٠ أحرف';
  if (!/[a-z]/.test(v)) return 'لازم يكون في اليوزر حرف واحد على الأقل';
  if (/^[._]|[._]$|\.\./.test(v)) return 'اليوزر ما يبدأ ولا ينتهي بـ . أو _';
  const b = isBadUsername(v);
  if (b === 'reserved') return 'هذا اليوزر محجوز، اختر غيره';
  if (b) return 'اختر يوزر ثاني (فيه كلمة ما تنفع)';
  return null;
}
function checkDisplay(v) { if (!v) return 'اكتب اسمك الظاهر'; if (isBadName(v)) return 'اختر اسم ثاني (فيه كلمة ما تنفع)'; return null; }

let RT = { push() {}, isOnline: () => false, shareRoom: () => false };
function setRealtime(rt) { RT = rt; }

function avatarOf(u, base) {
  if (u.av_kind === 'upload' && u.av_data) return base + '/api/avatar/' + u.id + '?v=' + u.av_v;
  if (u.av_kind === 'discord' && u.discord_av) return u.discord_av;
  return null;
}
// اللي يشوفه الكل
const card = (u, base) => ({ id: u.id, username: u.uname, display: u.display, avatar: avatarOf(u, base) });
// اللي يشوفه صاحب الحساب
function mine(u, base) {
  return { ...card(u, base), email: u.email, avKind: u.av_kind, hasPass: !!u.pass, setup: !!u.setup,
    discord: u.discord_id ? { name: u.discord_name, avatar: u.discord_av || null } : null,
    settings: { add: u.s_add, msg: u.s_msg, online: u.s_online }, premium: !!u.premium };
}
const showOnline = (u, rel) => rel === 'friend' && u.s_online && RT.isOnline(u.id);

/* ================= HTTP ================= */
const hits = new Map();
function limited(key, max, ms) { const now = Date.now(); const l = (hits.get(key) || []).filter(t => now - t < ms); if (l.length >= max) { hits.set(key, l); return true; } l.push(now); hits.set(key, l); return false; }
setInterval(() => { const now = Date.now(); for (const [k, l] of hits) if (!l.some(t => now - t < 3600e3)) hits.delete(k); }, 600e3).unref();

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS', 'Access-Control-Max-Age': '600' };
function send(res, code, obj) { res.writeHead(code, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); return true; }
const fail = (res, code, err) => send(res, code, { error: err });
function body(req, max) {
  return new Promise((ok, no) => { let b = '', dead = false; req.on('data', c => { if (dead) return; b += c; if (b.length > max) { dead = true; no(new Error('big')); req.destroy(); } }); req.on('end', () => { if (dead) return; try { ok(b ? JSON.parse(b) : {}); } catch { no(new Error('json')); } }); req.on('error', no); });
}
const ipOf = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
function baseOf(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0] || (req.socket.encrypted ? 'https' : 'http');
  return proto + '://' + req.headers.host;
}
async function verify(tok) {
  const d = readSigned(String(tok || ''), 't.'); if (!d) return null;
  const u = await byId(d.u); if (!u || (u.tv || 0) !== (d.v || 0)) return null;
  u._exp = d.e; return u;
}
const authed = req => verify(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
function okReturn(r, base) {
  try { const o = new URL(r).origin; if (o === base || ALLOWED.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) return o; } catch {}
  return base;
}
const newId = () => crypto.randomBytes(9).toString('base64url');

// هل يقدر me يضيف/يراسل them؟
async function rules(me, them, src) {
  const [r1, r2] = await Promise.all([relOf(me.id, them.id), relOf(them.id, me.id)]);
  const blockedByMe = r1 === 'block', blockedMe = r2 === 'block';
  const rel = blockedByMe ? 'blocked' : (r1 || null); // friend | out | in | blocked | null
  let canAdd = false, addWhy = '';
  if (me.id === them.id) addWhy = 'self';
  else if (blockedByMe || blockedMe) addWhy = 'blocked';
  else if (r1 === 'friend' || r1 === 'out') addWhy = r1;
  else if (r1 === 'in') canAdd = true; // بيقبل طلبه
  else if (them.s_add === 'none') addWhy = 'closed';
  else if (them.s_add === 'search' && src === 'game') addWhy = 'nogame';
  else canAdd = true;
  let canMsg = false;
  if (me.id !== them.id && !blockedByMe && !blockedMe) canMsg = them.s_msg === 'all' || (them.s_msg === 'friends' && r1 === 'friend');
  const msgWhy = canMsg ? '' : blockedByMe ? 'فك الحظر أول' : blockedMe ? 'ما تقدر ترسل لهذا اللاعب' : them.s_msg === 'none' ? 'هذا اللاعب قافل الرسائل' : 'هذا اللاعب يستقبل رسائل من أصدقائه بس';
  return { rel, canAdd, addWhy, canMsg, msgWhy, online: !blockedMe && showOnline(them, r1) };
}
async function counts(uid) {
  const [m, r] = await Promise.all([
    one('select count(*)::int n from ag_msg where (a=$1 or b=$1) and sender<>$1 and not seen', [uid]),
    one("select count(*)::int n from ag_rel where uid=$1 and kind='in'", [uid]),
  ]);
  return { unread: m.n, requests: r.n };
}
async function friendIds(uid) { return (await q("select oid from ag_rel where uid=$1 and kind='friend'", [uid])).map(r => r.oid); }

async function handle(req, res) {
  const url = new URL(req.url, 'http://x'); const p = url.pathname;
  if (!p.startsWith('/api/')) return false;
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return true; }
  const ok = await getReady();
  if (p === '/api/config') return send(res, 200, { accounts: ok, discord: ok && !!(DC_ID && DC_SECRET), premium: { price: PRICE, currency: 'SAR', demo: PAY_DEMO, on: ok && PAY_DEMO } });
  if (!ok) return fail(res, 503, 'الحسابات مو شغالة الحين');
  const base = baseOf(req), ip = ipOf(req), M = req.method;
  try {
    /* ---------- تسجيل ودخول ---------- */
    if (p === '/api/register' && M === 'POST') {
      if (limited('reg:' + ip, 6, 3600e3)) return fail(res, 429, 'كثرت المحاولات، جرب بعد شوي');
      const d = await body(req, 4000);
      const email = String(d.email || '').trim().toLowerCase(), pass = String(d.password || '');
      if (!EMAIL.test(email) || email.length > 120) return fail(res, 400, 'اكتب إيميل صحيح');
      if (pass.length < 8 || pass.length > 72) return fail(res, 400, 'كلمة السر لازم تكون ٨ أحرف أو أكثر');
      if (await byEmail(email)) return fail(res, 409, 'هذا الإيميل مسجّل، سجّل دخول بدال');
      const u = await insert({ id: newId(), email, pass: await hashPass(pass), created: Date.now() });
      return send(res, 200, { token: makeToken(u), user: mine(u, base) });
    }
    if (p === '/api/login' && M === 'POST') {
      const d = await body(req, 4000);
      const login = String(d.login || d.email || d.username || '').trim().toLowerCase().replace(/^@/, '');
      if (limited('login:' + ip, 15, 600e3) || limited('loginu:' + login, 8, 600e3)) return fail(res, 429, 'كثرت المحاولات، جرب بعد ١٠ دقايق');
      const u = login && (login.includes('@') ? await byEmail(login) : await byName(login));
      if (!u || !(await checkPass(String(d.password || ''), u.pass))) return fail(res, 401, 'الإيميل أو كلمة السر غلط');
      return send(res, 200, { token: makeToken(u), user: mine(u, base) });
    }
    if (p === '/api/check-username' && M === 'GET') {
      if (limited('chk:' + ip, 60, 60e3)) return fail(res, 429, 'شوي شوي');
      const v = String(url.searchParams.get('u') || '').toLowerCase(); const why = checkUname(v);
      if (why) return send(res, 200, { ok: false, why });
      const ex = await byName(v); const me = await authed(req);
      return send(res, 200, ex && (!me || ex.id !== me.id) ? { ok: false, why: 'اليوزر مأخوذ' } : { ok: true });
    }

    /* ---------- حسابي ---------- */
    const av = /^\/api\/avatar\/([A-Za-z0-9_-]{6,20})$/.exec(p);
    if (av && M === 'GET') {
      const u = await byId(av[1]); const m = u && u.av_kind === 'upload' && /^data:(image\/\w+);base64,(.+)$/.exec(u.av_data || '');
      if (!m) { res.writeHead(404, CORS); res.end(); return true; }
      res.writeHead(200, { ...CORS, 'Content-Type': m[1], 'Cache-Control': 'public, max-age=31536000, immutable' }); res.end(Buffer.from(m[2], 'base64')); return true;
    }
    if (p.startsWith('/api/discord/')) return discord(req, res, url, base, ip);

    const me = await authed(req);
    if (!me) return fail(res, 401, 'سجّل دخول من جديد');

    if (p === '/api/me' && M === 'GET') {
      const c = me.setup ? await counts(me.id) : { unread: 0, requests: 0 };
      return send(res, 200, { user: mine(me, base), ...c, ...(me._exp - Date.now() < 30 * 864e5 ? { token: makeToken(me) } : {}) });
    }
    if ((p === '/api/me' && M === 'PATCH') || (p === '/api/profile' && M === 'POST')) {
      if (limited('patch:' + me.id, 40, 600e3)) return fail(res, 429, 'شوي شوي… جرب بعد دقايق');
      const d = await body(req, 400000), patch = {}, setupNow = p === '/api/profile';
      if (setupNow || 'display' in d) { const v = cleanDisplay(d.display); const w = checkDisplay(v); if (w) return fail(res, 400, w); patch.display = v; }
      if (setupNow || 'username' in d) {
        const v = String(d.username || '').trim().toLowerCase();
        if (v !== me.uname) { const w = checkUname(v); if (w) return fail(res, 400, w); if (await byName(v)) return fail(res, 409, 'اليوزر مأخوذ'); patch.uname = v; }
      }
      if ('avatar' in d) {
        const a = d.avatar;
        if (a === null) { patch.av_kind = 'none'; patch.av_data = null; }
        else if (a === 'discord') { if (!me.discord_av) return fail(res, 400, 'حسابك في الديسكورد ما فيه صورة'); patch.av_kind = 'discord'; }
        else if (a !== undefined) {
          const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(a));
          if (!m || m[2].length > 360000) return fail(res, 400, 'الصورة كبيرة أو نوعها غلط');
          patch.av_kind = 'upload'; patch.av_data = m[0]; patch.av_v = (me.av_v || 0) + 1;
        }
      }
      if (d.settings && typeof d.settings === 'object') {
        const s = d.settings;
        if (['all', 'search', 'none'].includes(s.add)) patch.s_add = s.add;
        if (['all', 'friends', 'none'].includes(s.msg)) patch.s_msg = s.msg;
        if (typeof s.online === 'boolean') patch.s_online = s.online;
      }
      if (d.email != null && String(d.email).trim().toLowerCase() !== me.email) {
        const e = String(d.email).trim().toLowerCase();
        if (!EMAIL.test(e)) return fail(res, 400, 'اكتب إيميل صحيح');
        if (me.pass && !(await checkPass(String(d.oldPassword || ''), me.pass))) return fail(res, 401, 'اكتب كلمة السر الحالية عشان تغيّر الإيميل');
        if (await byEmail(e)) return fail(res, 409, 'هذا الإيميل مسجّل بحساب ثاني');
        patch.email = e;
      }
      if (d.newPassword != null) {
        const np = String(d.newPassword);
        if (np.length < 8 || np.length > 72) return fail(res, 400, 'كلمة السر لازم تكون ٨ أحرف أو أكثر');
        if (me.pass && !(await checkPass(String(d.oldPassword || ''), me.pass))) return fail(res, 401, 'كلمة السر الحالية غلط');
        patch.pass = await hashPass(np); patch.tv = (me.tv || 0) + 1;
      }
      if (setupNow && !me.setup) patch.setup = true;
      const nu = await update(me.id, patch);
      if (setupNow && !me.setup) log('ACCOUNT_LOGS', 'حساب جديد', { 'اليوزر': nu.uname, 'الاسم': nu.display, 'الطريقة': me.discord_id ? 'ديسكورد' : 'إيميل' });
      if ('s_online' in patch && patch.s_online !== me.s_online) for (const f of await friendIds(me.id)) RT.push(f, { ev: 'online', id: me.id, on: patch.s_online && RT.isOnline(me.id) });
      return send(res, 200, { user: mine(nu, base), ...(patch.tv ? { token: makeToken(nu) } : {}) });
    }
    if (p === '/api/me' && M === 'DELETE') {
      const d = await body(req, 4000);
      if (me.pass && !(await checkPass(String(d.password || ''), me.pass))) return fail(res, 401, 'كلمة السر غلط');
      const fr = await friendIds(me.id);
      await q('delete from ag_msg where a=$1 or b=$1', [me.id]);
      await q('delete from ag_users where id=$1', [me.id]);
      for (const f of fr) RT.push(f, { ev: 'friends' });
      log('ACCOUNT_LOGS', 'حساب انحذف', { 'اليوزر': me.uname || '—' });
      return send(res, 200, { ok: true });
    }
    if (p === '/api/me/logout-all' && M === 'POST') { const nu = await update(me.id, { tv: (me.tv || 0) + 1 }); return send(res, 200, { token: makeToken(nu), user: mine(nu, base) }); }
    if (p === '/api/me/unlink' && M === 'POST') {
      if (!me.pass) return fail(res, 400, 'حط كلمة سر لحسابك أول، عشان تقدر تدخل بدون ديسكورد');
      const nu = await update(me.id, { discord_id: null, discord_name: null, discord_av: null, ...(me.av_kind === 'discord' ? { av_kind: 'none' } : {}) });
      return send(res, 200, { user: mine(nu, base) });
    }
    if (p === '/api/discord-ticket' && M === 'POST') {
      const b = b64u(JSON.stringify({ u: me.id, e: Date.now() + 300e3 }));
      return send(res, 200, { ticket: b + '.' + sign('k.' + b) });
    }

    /* ---------- المزايا المدفوعة ---------- */
    const pb = /^\/api\/premium-bank\/(\w+)$/.exec(p);
    if (pb && M === 'GET') {
      if (!me.premium) return fail(res, 403, 'هذي الأقسام للمميزين');
      const b = premBank(pb[1]); if (!b) return fail(res, 404, 'not found');
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=3600' }); res.end(b); return true;
    }
    if (p === '/api/premium/checkout' && M === 'POST') {
      if (me.premium) return send(res, 200, { user: mine(me, base), already: true });
      if (!PAY_DEMO) return fail(res, 503, 'الدفع مو مفعّل للحين');
      if (limited('pay:' + me.id, 5, 600e3)) return fail(res, 429, 'شوي شوي');
      await q('insert into ag_pay(uid,amount,currency,method,ref,at) values($1,$2,$3,$4,$5,$6)', [me.id, PRICE, 'SAR', 'demo', null, Date.now()]);
      const nu = await update(me.id, { premium: true, premium_at: Date.now() });
      log('ACCOUNT_LOGS', 'شراء المزايا (تجريبي)', { 'اليوزر': nu.uname || '—', 'المبلغ': PRICE + ' ر.س' });
      return send(res, 200, { user: mine(nu, base) });
    }

    /* ---------- كل اللي تحت يحتاج بروفايل مكتمل ---------- */
    if (!me.setup) return fail(res, 403, 'كمّل بروفايلك أول');

    // بروفايل لاعب: /api/users/@username أو /api/users/<id>
    const um = /^\/api\/users\/(@?[A-Za-z0-9_.-]{1,24})$/.exec(p);
    if (um && M === 'GET') {
      if (limited('look:' + me.id, 60, 60e3)) return fail(res, 429, 'شوي شوي');
      const key = um[1]; const them = key.startsWith('@') ? await byName(key.slice(1)) : await byId(key);
      if (!them || !them.setup) return fail(res, 404, 'ما لقينا لاعب بهاليوزر');
      const src = url.searchParams.get('src') === 'game' ? 'game' : 'search';
      if ((await relOf(them.id, me.id)) === 'block') return fail(res, 404, 'ما لقينا لاعب بهاليوزر');
      return send(res, 200, { user: card(them, base), ...(await rules(me, them, src)) });
    }

    /* ---------- الأصدقاء ---------- */
    if (p === '/api/friends' && M === 'GET') {
      const rows = await q('select r.kind, u.* from ag_rel r join ag_users u on u.id=r.oid where r.uid=$1 order by r.at desc', [me.id]);
      const out = { friends: [], incoming: [], outgoing: [], blocked: [] };
      for (const r of rows) {
        const c = card(r, base);
        if (r.kind === 'friend') out.friends.push({ ...c, online: showOnline(r, 'friend') });
        else if (r.kind === 'in') out.incoming.push(c); else if (r.kind === 'out') out.outgoing.push(c); else if (r.kind === 'block') out.blocked.push(c);
      }
      out.friends.sort((a, b) => (b.online - a.online) || a.display.localeCompare(b.display, 'ar'));
      return send(res, 200, out);
    }
    const fm = /^\/api\/friends\/(request|accept|decline|cancel|remove|block|unblock)$/.exec(p);
    if (fm && M === 'POST') {
      if (limited('fr:' + me.id, 40, 600e3)) return fail(res, 429, 'شوي شوي… جرب بعد دقايق');
      const d = await body(req, 2000), act = fm[1];
      const them = d.username ? await byName(String(d.username).replace(/^@/, '')) : await byId(String(d.id || ''));
      if (!them || !them.setup || them.id === me.id) return fail(res, 404, 'ما لقينا اللاعب');
      const r1 = await relOf(me.id, them.id), r2 = await relOf(them.id, me.id);
      if (act === 'request') {
        if (r2 === 'block') return fail(res, 404, 'ما لقينا اللاعب');
        if (r1 !== 'in') {
          const R = await rules(me, them, d.src === 'game' ? 'game' : 'search');
          if (!R.canAdd) return fail(res, 403, { friend: 'هو صديقك من قبل', out: 'أرسلت له طلب من قبل', closed: 'هذا اللاعب قافل طلبات الصداقة', nogame: 'هذا اللاعب ما يستقبل طلبات من الألعاب، أضفه باليوزر', blocked: 'ما تقدر تضيفه' }[R.addWhy] || 'ما تقدر تضيفه');
          if (limited('frq:' + me.id, 20, 3600e3)) return fail(res, 429, 'أرسلت طلبات كثير، جرب بعد ساعة');
          await setRel(me.id, them.id, 'out'); await setRel(them.id, me.id, 'in');
          RT.push(them.id, { ev: 'request', from: card(me, base) });
          return send(res, 200, { rel: 'out' });
        }
      }
      if (act === 'accept' || (act === 'request' && r1 === 'in')) {
        if (r1 !== 'in') return fail(res, 400, 'ما فيه طلب من هذا اللاعب');
        await setRel(me.id, them.id, 'friend'); await setRel(them.id, me.id, 'friend');
        RT.push(them.id, { ev: 'accepted', by: card(me, base) });
        return send(res, 200, { rel: 'friend' });
      }
      if (act === 'decline' || act === 'cancel' || act === 'remove') {
        const want = { decline: 'in', cancel: 'out', remove: 'friend' }[act];
        if (r1 === want) { await setRel(me.id, them.id, null); if (r2 !== 'block') await setRel(them.id, me.id, null); RT.push(them.id, { ev: 'friends' }); }
        return send(res, 200, { rel: null });
      }
      if (act === 'block') {
        await setRel(me.id, them.id, 'block'); if (r2 !== 'block') await setRel(them.id, me.id, null);
        RT.push(them.id, { ev: 'friends' });
        return send(res, 200, { rel: 'blocked' });
      }
      if (act === 'unblock') { if (r1 === 'block') await setRel(me.id, them.id, null); return send(res, 200, { rel: null }); }
    }

    /* ---------- دعوة صديق للغرفة ---------- */
    if (p === '/api/invite' && M === 'POST') {
      const d = await body(req, 1000), them = await byId(String(d.id || ''));
      const g = String(d.game || ''), code = String(d.code || '');
      if (!them || !them.setup || !/^[a-z]{2,10}$/.test(g) || !/^\d{4}$/.test(code)) return fail(res, 400, 'دعوة غلط');
      if ((await relOf(me.id, them.id)) !== 'friend') return fail(res, 403, 'تقدر تدعو أصدقاءك بس');
      if (limited('inv:' + me.id, 10, 60e3) || limited('inv:' + me.id + ':' + them.id, 3, 60e3)) return fail(res, 429, 'شوي شوي… أرسلت دعوات كثير');
      if (!RT.isOnline(them.id)) return fail(res, 409, 'صاحبك مو متصل الحين');
      RT.push(them.id, { ev: 'invite', from: card(me, base), game: g, code });
      return send(res, 200, { ok: true });
    }

    /* ---------- الشات ---------- */
    if (p === '/api/chats' && M === 'GET') {
      const last = await q(`select distinct on (a,b) a,b,sender,body,at from ag_msg where a=$1 or b=$1 order by a,b,id desc`, [me.id]);
      const unseen = await q('select sender, count(*)::int n from ag_msg where (a=$1 or b=$1) and sender<>$1 and not seen group by sender', [me.id]);
      const ids = last.map(m => m.a === me.id ? m.b : m.a);
      const users = ids.length ? await q('select * from ag_users where id = any($1)', [ids]) : [];
      const blocked = new Set((await q("select oid from ag_rel where uid=$1 and kind='block'", [me.id])).map(r => r.oid));
      const list = last.map(m => { const oid = m.a === me.id ? m.b : m.a; const u = users.find(x => x.id === oid); if (!u || blocked.has(oid)) return null;
        return { user: card(u, base), last: { body: m.body, mine: m.sender === me.id, at: Number(m.at) }, unread: unseen.find(x => x.sender === oid)?.n || 0 }; }).filter(Boolean);
      list.sort((a, b) => b.last.at - a.last.at);
      return send(res, 200, { chats: list });
    }
    const cm = /^\/api\/chats\/([A-Za-z0-9_-]{6,20})(\/read)?$/.exec(p);
    if (cm) {
      const them = await byId(cm[1]); if (!them || !them.setup) return fail(res, 404, 'ما لقينا اللاعب');
      const [a, b] = pair(me.id, them.id);
      if (cm[2] && M === 'POST') { await q('update ag_msg set seen=true where a=$1 and b=$2 and sender=$3 and not seen', [a, b, them.id]); return send(res, 200, { ok: true }); }
      if (M === 'GET') {
        const before = Number(url.searchParams.get('before')) || 0;
        const rows = await q(`select id,sender,body,at,seen from ag_msg where a=$1 and b=$2 ${before ? 'and id<$3' : ''} order by id desc limit 40`, before ? [a, b, before] : [a, b]);
        await q('update ag_msg set seen=true where a=$1 and b=$2 and sender=$3 and not seen', [a, b, them.id]);
        return send(res, 200, { user: card(them, base), ...(await rules(me, them, 'search')), msgs: rows.reverse().map(m => ({ id: Number(m.id), mine: m.sender === me.id, body: m.body, at: Number(m.at), seen: m.seen })), more: rows.length === 40 });
      }
      if (M === 'POST') {
        const d = await body(req, 4000); const text = cleanText(String(d.body || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, MSG_MAX)).trim();
        if (!text) return fail(res, 400, 'اكتب رسالة');
        const R = await rules(me, them, 'search');
        if (!R.canMsg) return fail(res, 403, R.msgWhy);
        if (limited('msgb:' + me.id, 8, 10e3) || limited('msg:' + me.id, 25, 60e3)) return fail(res, 429, 'شوي شوي… أرسلت رسائل كثير');
        const m = await one('insert into ag_msg(a,b,sender,body,at) values($1,$2,$3,$4,$5) returning id,at', [a, b, me.id, text, Date.now()]);
        const msg = { id: Number(m.id), body: text, at: Number(m.at) };
        RT.push(them.id, { ev: 'msg', from: card(me, base), m: { ...msg, mine: false } });
        RT.push(me.id, { ev: 'msg-sent', to: them.id, m: { ...msg, mine: true } });
        return send(res, 200, { m: { ...msg, mine: true, seen: false } });
      }
    }
    return fail(res, 404, 'not found');
  } catch (e) {
    if (e.message === 'big') return fail(res, 413, 'الصورة كبيرة');
    if (e.message === 'json') return fail(res, 400, 'طلب غلط');
    if (e.code === '23505') return fail(res, 409, 'اليوزر أو الإيميل مأخوذ');
    console.error('api error', e); log('ERROR_LOGS', 'Accounts API error', { path: p, error: String(e.message).slice(0, 200) });
    return fail(res, 500, 'صار خطأ، جرب مرة ثانية');
  }
}

/* ================= ديسكورد ================= */
async function discord(req, res, url, base, ip) {
  const p = url.pathname;
  if (p === '/api/discord/start' && req.method === 'GET') {
    const back = okReturn(url.searchParams.get('r') || '', base);
    if (!DC_ID || !DC_SECRET) { res.writeHead(302, { Location: back + '/#ibauth_err=nodiscord' }); res.end(); return true; }
    const mode = url.searchParams.get('m') === 'link' ? 'link' : 'login';
    let uid = null;
    if (mode === 'link') { const d = readSigned(url.searchParams.get('t') || '', 'k.'); if (!d) { res.writeHead(302, { Location: back + '/#ibauth_err=session' }); res.end(); return true; } uid = d.u; }
    const nonce = crypto.randomBytes(12).toString('hex');
    const st = b64u(JSON.stringify({ m: mode, u: uid, r: back, n: nonce, e: Date.now() + 600e3 }));
    const qs = new URLSearchParams({ client_id: DC_ID, response_type: 'code', scope: 'identify', redirect_uri: base + '/api/discord/callback', state: st + '.' + sign('s.' + st), prompt: 'none' });
    const secure = base.startsWith('https') ? '; Secure' : '';
    res.writeHead(302, { Location: DC_AUTH + '?' + qs, 'Set-Cookie': `ag_dc=${nonce}; Path=/api/discord; Max-Age=600; HttpOnly; SameSite=Lax${secure}` }); res.end(); return true;
  }
  if (p === '/api/discord/callback' && req.method === 'GET') {
    const st = readSigned(url.searchParams.get('state') || '', 's.');
    const back = st ? okReturn(st.r, base) : base;
    const go = h => { res.writeHead(302, { Location: back + '/#' + h }); res.end(); return true; };
    if (!st) return go('ibauth_err=state');
    // لازم يكمل الدخول نفس المتصفح اللي بداه (يمنع أحد يرسل لك رابط يربط ديسكوردك بحسابه)
    const ck = /(?:^|;\s*)ag_dc=([a-f0-9]{24})/.exec(String(req.headers.cookie || ''));
    res.setHeader('Set-Cookie', 'ag_dc=; Path=/api/discord; Max-Age=0; HttpOnly; SameSite=Lax');
    if (!ck || ck[1] !== st.n) return go('ibauth_err=state');
    const code = url.searchParams.get('code'); if (!code) return go('ibauth_err=cancel');
    if (limited('dc:' + ip, 20, 600e3)) return go('ibauth_err=busy');
    let du;
    try {
      const tr = await fetch(DC_API + '/oauth2/token', { method: 'POST', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: DC_ID, client_secret: DC_SECRET, grant_type: 'authorization_code', code, redirect_uri: base + '/api/discord/callback' }) });
      if (!tr.ok) return go('ibauth_err=discord');
      const tk = await tr.json();
      const ur = await fetch(DC_API + '/users/@me', { signal: AbortSignal.timeout(10000), headers: { Authorization: 'Bearer ' + tk.access_token } });
      if (!ur.ok) return go('ibauth_err=discord');
      du = await ur.json();
    } catch { return go('ibauth_err=discord'); }
    const did = String(du.id || ''); if (!/^\d{5,25}$/.test(did)) return go('ibauth_err=discord');
    const dname = String(du.username || '').slice(0, 40);
    const dav = du.avatar ? `https://cdn.discordapp.com/avatars/${did}/${du.avatar}.${String(du.avatar).startsWith('a_') ? 'gif' : 'png'}?size=256` : null;
    const owner = await byDiscord(did);
    if (st.m === 'link') {
      const me = await byId(st.u); if (!me) return go('ibauth_err=session');
      if (owner && owner.id !== me.id) return go('ibauth_err=taken');
      await update(me.id, { discord_id: did, discord_name: dname, discord_av: dav, ...(me.av_kind === 'none' && dav ? { av_kind: 'discord' } : {}) });
      return go('ibauth=' + makeToken(me) + '&linked=1');
    }
    let u = owner;
    if (u) await update(u.id, { discord_name: dname, discord_av: dav });
    else {
      let disp = cleanDisplay(du.global_name || dname); if (!disp || isBadName(disp)) disp = '';
      u = await insert({ id: newId(), display: disp, discord_id: did, discord_name: dname, discord_av: dav, av_kind: dav ? 'discord' : 'none', created: Date.now() });
    }
    return go('ibauth=' + makeToken(u) + (u.setup ? '' : '&new=1'));
  }
  return fail(res, 404, 'not found');
}

/* ================= الاتصال اللحظي ================= */
// يناديها السيرفر لما يتصل لاعب مسجّل أو يطلع
async function onlineChanged(uid, on) {
  try { const u = await byId(uid); if (!u || !u.s_online) return; for (const f of await friendIds(uid)) RT.push(f, { ev: 'online', id: uid, on }); } catch {}
}
// يخلي قاعدة البيانات صاحية (Supabase المجاني يوقف المشروع لو ما فيه نشاط أسبوع) + يمسح الرسائل القديمة
let lastPing = 0;
function keepAlive() {
  if (!ENABLED || Date.now() - lastPing < 6 * 3600e3) return; lastPing = Date.now();
  getReady().then(ok => ok && q('delete from ag_msg where at < $1', [Date.now() - MSG_KEEP_DAYS * 864e5])).catch(e => console.error('db ping', e.message));
}
async function wsUser(tok) { if (!(await getReady())) return null; const u = await verify(tok); return u && u.setup ? u : null; }

module.exports = { handle, setRealtime, keepAlive, wsUser, onlineChanged };
