// Amigo’s Games — الحسابات: تسجيل بالإيميل، بروفايل، أصدقاء، خصوصية، حظر، شات، ربط ديسكورد
// يحتاج DATABASE_URL (Postgres). بدونه الحسابات تتقفل والموقع يشتغل عادي باللعب المجاني.
const crypto = require('crypto');
const { log } = require('./discord-logs');
const { isBadName, isBadUsername, cleanText } = require('./badwords');
const F16 = require('./features16');
const F17 = require('./features17');
const F18 = require('./features18');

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
// نسخة التيست (يتغيّر تلقائياً لـ false وقت بناء النسخة الأصلية): التحقق بخطوتين للتجربة بس
const TEST_BUILD = false;
const ADMINS = (process.env.ADMIN_USERS || '').split(',').map(s => s.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
let webpush = null; try { webpush = require('web-push'); } catch {}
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
      'alter table ag_users add column if not exists xp integer not null default 0',
      'alter table ag_users add column if not exists banned boolean not null default false',
      'alter table ag_users add column if not exists ref_code text unique',
      'alter table ag_users add column if not exists ref_by text',
      'alter table ag_users add column if not exists ref_done boolean not null default false',
      'alter table ag_users add column if not exists tfa_secret text',
      'alter table ag_users add column if not exists tfa_on boolean not null default false',
      'alter table ag_users add column if not exists tfa_codes text',
      'alter table ag_users add column if not exists weak boolean not null default false',
      "alter table ag_users add column if not exists staff text not null default ''",
      'alter table ag_users add column if not exists preset text',
    ]) await pool.query(q);
    await pool.query(`create table if not exists ag_play(id bigserial primary key, uid text not null references ag_users(id) on delete cascade, game text not null, res text not null, score integer not null default 0, xp integer not null default 0, np integer not null default 1, mates text, at bigint not null)`);
    await pool.query('create index if not exists ag_play_u on ag_play(uid, id desc)');
    await pool.query('create index if not exists ag_play_at on ag_play(at)');
    await pool.query(`create table if not exists ag_ach(uid text not null references ag_users(id) on delete cascade, key text not null, at bigint not null, primary key(uid, key))`);
    await pool.query(`create table if not exists ag_notif(id bigserial primary key, uid text not null references ag_users(id) on delete cascade, kind text not null, title text not null, body text, data text, at bigint not null, seen boolean not null default false)`);
    await pool.query('create index if not exists ag_notif_u on ag_notif(uid, id desc)');
    await pool.query(`create table if not exists ag_dev(uid text not null references ag_users(id) on delete cascade, dev text not null, ua text, at bigint not null, primary key(uid, dev))`);
    await pool.query(`create table if not exists ag_push(ep text primary key, uid text not null references ag_users(id) on delete cascade, sub text not null, at bigint not null)`);
    await pool.query(`create table if not exists ag_kv(k text primary key, v text not null)`);
    await pool.query(`create table if not exists ag_reports(id bigserial primary key, kind text not null, data text not null, at bigint not null, done boolean not null default false)`);
    await F16.init((sql, args) => pool.query(sql, args));
    await F17.init((sql, args) => pool.query(sql, args));
    await F18.init((sql, args) => pool.query(sql, args));
    await initPush();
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
// كلمات السر: scrypt بتكلفة عالية (s2). القديمة (s1) تنترقى تلقائياً أول ما يدخل صاحبها
const SC2 = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const hashPass = p => new Promise((ok, no) => { const salt = crypto.randomBytes(16); crypto.scrypt(String(p), salt, 32, SC2, (e, h) => e ? no(e) : ok('s2$' + salt.toString('base64') + '$' + h.toString('base64'))); });
const checkPass = (p, stored) => new Promise(ok => {
  if (!stored || !/^s[12]\$/.test(stored)) return ok(false);
  const [v, s, h] = stored.split('$'); const want = Buffer.from(h, 'base64');
  const cb = (e, got) => ok(!e && got.length === want.length && crypto.timingSafeEqual(got, want));
  if (v === 's2') crypto.scrypt(String(p), Buffer.from(s, 'base64'), 32, SC2, cb); else crypto.scrypt(String(p), Buffer.from(s, 'base64'), 32, cb);
});
// شروط كلمة السر (نفسها اللي تطلع للاعب وهو يكتب)
const COMMON = new Set(('123456789012 password1234 qwertyuiop12 iloveyou1234 admin1234567 welcome12345 football1234 monkey123456 abc123456789 password123! passw0rd1234 qwerty123456 1q2w3e4r5t6y zaq12wsxcde3 letmein12345 dragon123456 sunshine1234 princess1234 trustno11234 baseball1234 superman1234 asdfghjkl123 1qaz2wsx3edc qazwsxedc123 aa1234567890 p@ssw0rd1234 password@123 admin@123456 welcome@1234 changeme1234 '
  + 'password qwerty abc123 letmein welcome admin iloveyou monkey dragon football baseball superman sunshine princess master shadow michael jordan hello freedom whatever trustno secret').split(' '));
function passWhy(p, email, uname) {
  p = String(p || '');
  if (p.length < 8) return 'كلمة السر لازم تكون ٨ خانات على الأقل';
  if (p.length > 128) return 'كلمة السر طويلة مرة (الحد ١٢٨)';
  if (!/[A-Z]/.test(p)) return 'كلمة السر لازم فيها حرف إنجليزي كبير';
  if (!/[a-z]/.test(p)) return 'كلمة السر لازم فيها حرف إنجليزي صغير';
  if (!/[0-9]/.test(p)) return 'كلمة السر لازم فيها رقم واحد على الأقل';
  if (!/[^A-Za-z0-9]/.test(p)) return 'كلمة السر لازم فيها رمز خاص واحد على الأقل (مثل ! @ # ؟)';
  const low = p.toLowerCase(), letters = low.replace(/[^a-z]/g, '');
  if (COMMON.has(low) || COMMON.has(letters) || [...COMMON].some(c => c.length >= 6 && /^[a-z]+$/.test(c) && letters === c)) return 'كلمة السر هذي مشهورة ويسهل تخمينها، اختر غيرها';
  if (/(.)\1{3,}/.test(p)) return 'لا تكرر نفس الحرف أكثر من ٣ مرات ورا بعض';
  if (/(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|qwer|asdf|zxcv)/.test(low) && letters.length + low.replace(/[^0-9]/g, '').length - 4 < 6) return 'كلمة السر فيها تسلسل سهل (مثل 1234 أو abcd)، صعّبها شوي';
  const loc = String(email || '').toLowerCase().split('@')[0].replace(/[^a-z0-9]/g, '');
  if (loc.length >= 4 && low.includes(loc)) return 'لا تحط إيميلك داخل كلمة السر';
  const un = String(uname || '').toLowerCase();
  if (un.length >= 4 && low.includes(un)) return 'لا تحط اليوزر حقك داخل كلمة السر';
  return null;
}
/* ---------- التحقق بخطوتين (TOTP) ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32enc(buf) { let bits = 0, val = 0, out = ''; for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(val << (5 - bits)) & 31]; return out; }
function b32dec(str) { let bits = 0, val = 0; const out = []; for (const c of String(str).toUpperCase().replace(/[^A-Z2-7]/g, '')) { val = (val << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); }
function totpAt(secret, ctr) {
  const b = Buffer.alloc(8); b.writeUInt32BE(Math.floor(ctr / 2 ** 32), 0); b.writeUInt32BE(ctr >>> 0, 4);
  const h = crypto.createHmac('sha1', b32dec(secret)).update(b).digest(); const o = h[19] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
const usedCtr = new Map();
function totpOk(uid, secret, code) {
  code = String(code || '').replace(/\s/g, ''); if (!/^\d{6}$/.test(code)) return false;
  const now = Math.floor(Date.now() / 30000);
  for (const d of [0, -1, 1]) { const c = now + d; if (totpAt(secret, c) === code) { if (usedCtr.get(uid) >= c) return false; usedCtr.set(uid, c); return true; } }
  return false;
}
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');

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

let RT = { push() {}, isOnline: () => false, shareRoom: () => false, inGame: () => false, stats: () => ({}) };
function setRealtime(rt) { RT = rt; }

function avatarOf(u, base) {
  if (u.av_kind === 'upload' && u.av_data) return base + '/api/avatar/' + u.id + '?v=' + u.av_v;
  if (u.av_kind === 'preset' && /^a\d{1,2}$/.test(u.preset || '')) return base + '/avatars/' + u.preset + '.svg';
  if (u.av_kind === 'discord' && u.discord_av) return u.discord_av;
  return null;
}
// اللي يشوفه الكل
// المستويات: المستوى ٢ عند ١٠٠ نقطة خبرة، ٣ عند ٣٠٠، ٤ عند ٦٠٠ … (كل مستوى يحتاج ١٠٠ أكثر من اللي قبله)
const levelOf = xp => Math.max(1, Math.floor((1 + Math.sqrt(1 + 8 * Math.max(0, xp || 0) / 100)) / 2));
const xpAt = l => 50 * l * (l - 1);
const card = (u, base) => ({ id: u.id, username: u.uname, display: u.display, avatar: avatarOf(u, base), lvl: levelOf(u.xp), ...(u.cos_frame ? { frame: u.cos_frame } : {}), ...(u.cos_title ? { title: u.cos_title } : {}), ...(u.cos_bg ? { bg: u.cos_bg } : {}) });
// الرتب: iBrahim (أعلى رتبة = اليوزرات في ADMIN_USERS) ثم Admin (يعطيها iBrahim من لوحة الإدارة)
const isOwner = u => !!(u && u.uname && ADMINS.includes(u.uname));
const isAdmin = u => isOwner(u) || !!(u && u.staff === 'admin');
const rankOf = u => isOwner(u) ? 'ibrahim' : (u && u.staff === 'admin') ? 'admin' : '';
// اللي يشوفه صاحب الحساب
function mine(u, base) {
  return { ...card(u, base), email: u.email, avKind: u.av_kind, hasPass: !!u.pass, setup: !!u.setup,
    discord: u.discord_id ? { name: u.discord_name, avatar: u.discord_av || null } : null,
    settings: { add: u.s_add, msg: u.s_msg, online: u.s_online }, premium: !!u.premium,
    xp: u.xp || 0, level: levelOf(u.xp), lvlAt: xpAt(levelOf(u.xp)), lvlNext: xpAt(levelOf(u.xp) + 1), refCode: u.ref_code || null,
    weak: !!u.weak, admin: isAdmin(u) || undefined, rank: rankOf(u) || undefined, preset: u.preset || null, ...(TEST_BUILD ? { tfa: !!u.tfa_on } : {}) };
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
  const u = await byId(d.u); if (!u || u.banned || (u.tv || 0) !== (d.v || 0)) return null;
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
  const [m, r, n] = await Promise.all([
    one('select count(*)::int n from ag_msg where (a=$1 or b=$1) and sender<>$1 and not seen', [uid]),
    one("select count(*)::int n from ag_rel where uid=$1 and kind='in'", [uid]),
    one('select count(*)::int n from ag_notif where uid=$1 and not seen', [uid]),
  ]);
  return { unread: m.n, requests: r.n, notifs: n.n };
}
/* ================= الإشعارات ================= */
let VAPID = null;
async function initPush() {
  if (!webpush) return;
  let pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) {
    const row = await one("select v from ag_kv where k='vapid'");
    if (row) ({ pub, priv } = JSON.parse(row.v));
    else { const k = webpush.generateVAPIDKeys(); pub = k.publicKey; priv = k.privateKey; await q("insert into ag_kv(k,v) values('vapid',$1) on conflict do nothing", [JSON.stringify({ pub, priv })]); }
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@amigos-games.app', pub, priv); VAPID = pub;
}
async function pushDevice(uid, payload) {
  if (!VAPID) return;
  try {
    const subs = await q('select ep, sub from ag_push where uid=$1', [uid]);
    for (const s of subs) webpush.sendNotification(JSON.parse(s.sub), JSON.stringify(payload), { TTL: 3600, urgency: 'normal' }).catch(e => { if (e.statusCode === 404 || e.statusCode === 410) q('delete from ag_push where ep=$1', [s.ep]).catch(() => {}); });
  } catch {}
}
// إشعار داخل الموقع (+ على الجهاز لو مو فاتح الموقع)
async function notify(uid, kind, title, body, data, opt = {}) {
  try {
    const n = await one('insert into ag_notif(uid,kind,title,body,data,at) values($1,$2,$3,$4,$5,$6) returning id,at', [uid, kind, String(title).slice(0, 120), String(body || '').slice(0, 300), data ? JSON.stringify(data) : null, Date.now()]);
    RT.push(uid, { ev: 'notif', n: { id: Number(n.id), kind, title, body, data: data || null, at: Number(n.at), seen: false } });
    if (opt.push !== false && !RT.isOnline(uid)) pushDevice(uid, { title, body, url: (data && data.url) || '/' });
    q('delete from ag_notif where uid=$1 and id < (select coalesce(min(id),0) from (select id from ag_notif where uid=$1 order by id desc limit 100) t)', [uid]).catch(() => {});
  } catch (e) { console.error('notify', e.message); }
}
// تنبيه على الجهاز بس (للرسائل والدعوات) لو صاحب الحساب مو متصل
const pushIfOffline = (uid, title, body, url) => { if (!RT.isOnline(uid)) pushDevice(uid, { title, body, url: url || '/' }); };

/* ================= التقدّم: الخبرة والإنجازات ================= */
const GAMES = { mafia: 'المافيا', under: 'المندس', spy: 'الجاسوس', whof: 'مين فينا؟', sketch: 'خربشة', bluff: 'كذّبها', letters: 'حروف', phone: 'تلفون خربان', quiz: 'تحدي الأسئلة', chess: 'شطرنج', diwan: 'سين جيم', codes: 'كودنيمز' };
const SOLO_OK = new Set(['chess', 'diwan']); // تنلعب على جهاز واحد بدون غرفة
const ACH = [
  ['first', '🎮', 'أول لعبة', 'العب أول لعبة', s => s.total >= 1],
  ['p10', '🕹️', 'لاعب نشيط', 'العب ١٠ ألعاب', s => s.total >= 10],
  ['p50', '🔥', 'مدمن ألعاب', 'العب ٥٠ لعبة', s => s.total >= 50],
  ['p200', '💎', 'أسطورة الديوانية', 'العب ٢٠٠ لعبة', s => s.total >= 200],
  ['w1', '🏆', 'أول فوز', 'افز بأول لعبة', s => s.wins >= 1],
  ['w10', '🥇', 'فوّاز', 'افز ١٠ مرات', s => s.wins >= 10],
  ['w50', '👑', 'ما ينغلب', 'افز ٥٠ مرة', s => s.wins >= 50],
  ['maf10', '🕶️', 'زعيم العصابة', 'افز ١٠ مرات في المافيا', s => s.w('mafia') >= 10],
  ['spy5', '🕵️', 'عين الصقر', 'افز ٥ مرات في الجاسوس', s => s.w('spy') >= 5],
  ['und5', '🎭', 'ما ينكشف', 'افز ٥ مرات في المندس', s => s.w('under') >= 5],
  ['sk5', '🎨', 'رسّام الشلة', 'افز ٥ مرات في خربشة', s => s.w('sketch') >= 5],
  ['qz5', '🧠', 'العبقري', 'افز ٥ مرات في تحدي الأسئلة', s => s.w('quiz') >= 5],
  ['bl5', '🤥', 'أشطر كذّاب', 'افز ٥ مرات في كذّبها', s => s.w('bluff') >= 5],
  ['ch5', '♞', 'كش ملك', 'افز ٥ مرات في الشطرنج', s => s.w('chess') >= 5],
  ['cd5', '🔤', 'فك الشفرة', 'افز ٥ مرات في كودنيمز', s => s.w('codes') >= 5],
  ['all8', '🌍', 'جرّب كل شي', 'العب ٨ ألعاب مختلفة', s => s.kinds >= 8],
  ['big10', '🎉', 'الجمعة الكبيرة', 'العب في غرفة فيها ١٠ لاعبين أو أكثر', s => s.big >= 1],
  ['night', '🌙', 'سهران', 'العب بعد ١٢ الليل', s => s.night >= 1],
  ['l5', '⭐', 'المستوى ٥', 'وصّل المستوى ٥', s => s.level >= 5],
  ['l10', '🌟', 'المستوى ١٠', 'وصّل المستوى ١٠', s => s.level >= 10],
  ['fr5', '🤝', 'اجتماعي', 'صير عندك ٥ أصدقاء', s => s.friends >= 5],
  ['ref1', '🎁', 'جبت صديق', 'صديق يسجّل بكود دعوتك', s => s.refs >= 1],
  ['ref5', '📣', 'السفير', '٥ أصدقاء يسجلون بكود دعوتك', s => s.refs >= 5],
  // إنجازات التحديث 8.1
  ['lt5', '🔠', 'أسرع ستوب', 'افز ٥ مرات في حروف', s => s.w('letters') >= 5],
  ['wf10', '🫵', 'مين فينا؟', 'العب «مين فينا؟» ١٠ مرات', s => s.p('whof') >= 10],
  ['ph10', '📞', 'خط مشغول', 'العب «تلفون خربان» ١٠ مرات', s => s.p('phone') >= 10],
  ['dw10', '🔔', 'صاحب الجرس', 'العب «سين جيم» ١٠ مرات', s => s.p('diwan') >= 10],
  ['all12', '🧭', 'خبير المنصة', 'العب ١٢ لعبة مختلفة', s => s.kinds >= 12],
  ['big5', '🏟️', 'ملك التجمعات', 'العب ٥ مرات في غرف فيها ١٠ لاعبين أو أكثر', s => s.big >= 5],
  ['night10', '🦉', 'بومة الليل', 'العب ١٠ مرات بعد ١٢ الليل', s => s.night >= 10],
  ['p500', '🚀', 'خارج السيطرة', 'العب ٥٠٠ لعبة', s => s.total >= 500],
  ['w100', '🏅', 'المئوية', 'افز ١٠٠ مرة', s => s.wins >= 100],
  ['l20', '🌠', 'المستوى ٢٠', 'وصّل المستوى ٢٠', s => s.level >= 20],
  ['fr20', '👨‍👩‍👧‍👦', 'كبير الشلة', 'صير عندك ٢٠ صديق', s => s.friends >= 20],
];
async function statsOf(u) {
  const [rows, big, night, fr, refs] = await Promise.all([
    q("select game, count(*)::int p, sum(case when res='win' then 1 else 0 end)::int w from ag_play where uid=$1 group by game", [u.id]),
    one('select count(*)::int n from ag_play where uid=$1 and np>=10', [u.id]),
    one("select count(*)::int n from ag_play where uid=$1 and extract(hour from to_timestamp(at/1000) at time zone 'Asia/Riyadh') < 5", [u.id]),
    one("select count(*)::int n from ag_rel where uid=$1 and kind='friend'", [u.id]),
    one('select count(*)::int n from ag_users where ref_by=$1 and ref_done', [u.id]),
  ]);
  const by = {}; let total = 0, wins = 0; for (const r of rows) { by[r.game] = { p: r.p, w: r.w }; total += r.p; wins += r.w; }
  return { by, total, wins, kinds: rows.length, big: big.n, night: night.n, friends: fr.n, refs: refs.n, level: levelOf(u.xp), w: g => (by[g] || {}).w || 0, p: g => (by[g] || {}).p || 0 };
}
async function checkAch(u) {
  const st = await statsOf(u), have = new Set((await q('select key from ag_ach where uid=$1', [u.id])).map(r => r.key)), got = [];
  for (const [k, ic, t, d, fn] of ACH) if (!have.has(k) && fn(st)) {
    await q('insert into ag_ach(uid,key,at) values($1,$2,$3) on conflict do nothing', [u.id, k, Date.now()]);
    got.push({ k, ic, t, d }); notify(u.id, 'ach', ic + ' إنجاز جديد: ' + t, d, { ach: k }, { push: false });
  }
  return got;
}
async function addXp(u, n) {
  if (!n) return u;
  const before = levelOf(u.xp), nu = await one('update ag_users set xp=xp+$2 where id=$1 returning *', [u.id, n]);
  const after = levelOf(nu.xp); if (after > before) notify(u.id, 'level', '⬆️ وصلت المستوى ' + after + '!', 'كفو! كمّل لعب عشان توصل للمستوى ' + (after + 1), { level: after }, { push: false });
  return nu;
}
const DAY_CAP = 800;
async function friendIds(uid) { return (await q("select oid from ag_rel where uid=$1 and kind='friend'", [uid])).map(r => r.oid); }

/* ---------- قفل مؤقت بعد محاولات دخول غلط (يتصاعد) ---------- */
const fails = new Map();
const lockKey = l => String(l || '').toLowerCase().slice(0, 130);
function lockLeft(l) { const f = fails.get(lockKey(l)); if (!f || f.until <= Date.now()) return ''; const m = Math.ceil((f.until - Date.now()) / 60e3); return m <= 1 ? 'دقيقة' : m + ' دقايق'; }
function lockFail(l) { const k = lockKey(l); if (!k) return; const f = fails.get(k) || { n: 0, until: 0 }; f.n++; f.at = Date.now(); if (f.n >= 5) f.until = Date.now() + Math.min(30 * 60e3, 60e3 * 2 ** (f.n - 5)); fails.set(k, f); }
function lockClear(l) { fails.delete(lockKey(l)); }
setInterval(() => { const n = Date.now(); for (const [k, f] of fails) if (n - f.at > 24 * 3600e3) fails.delete(k); }, 3600e3).unref();
// جهاز جديد؟ نرسل تنبيه لصاحب الحساب
async function rememberDevice(u, dev, req, alert) {
  try {
    dev = String(dev || ''); if (!/^[a-z0-9]{8,40}$/.test(dev)) return;
    const ua = String(req.headers['user-agent'] || '').slice(0, 160);
    const had = await one('select count(*)::int n from ag_dev where uid=$1', [u.id]), ex = await one('select 1 from ag_dev where uid=$1 and dev=$2', [u.id, dev]);
    await q('insert into ag_dev(uid,dev,ua,at) values($1,$2,$3,$4) on conflict(uid,dev) do update set at=$4, ua=$3', [u.id, dev, ua, Date.now()]);
    if (alert && !ex && had.n > 0) {
      const what = /iPhone|iPad/.test(ua) ? 'آيفون' : /Android/.test(ua) ? 'أندرويد' : /Windows/.test(ua) ? 'ويندوز' : /Mac/.test(ua) ? 'ماك' : 'جهاز';
      notify(u.id, 'device', '🔔 دخول من جهاز جديد', 'أحد دخل حسابك من ' + what + '. لو ما كنت أنت، غيّر كلمة السر واضغط «اطلع من كل الأجهزة».', { dev: true });
    }
    await q('delete from ag_dev where uid=$1 and dev in (select dev from ag_dev where uid=$1 order by at desc offset 20)', [u.id]);
  } catch (e) { console.error('dev', e.message); }
}
async function tfaCheck(u, code) {
  code = String(code || '').trim().toUpperCase();
  if (/^\d{6}$/.test(code.replace(/\s/g, ''))) return totpOk(u.id, u.tfa_secret, code);
  // كود احتياطي (يستخدم مرة وحدة)
  let list = []; try { list = JSON.parse(u.tfa_codes || '[]'); } catch {}
  const h = sha(code.replace(/[^A-Z0-9]/g, '').replace(/(.{5})/, '$1-')); const i = list.indexOf(h);
  if (i < 0) return false; list.splice(i, 1); await update(u.id, { tfa_codes: JSON.stringify(list) });
  notify(u.id, 'security', '🔑 استخدمت كود احتياطي', 'باقي عندك ' + list.length + ' أكواد احتياطية.'); return true;
}
async function newRefCode() { for (let i = 0; i < 20; i++) { const c = crypto.randomBytes(4).toString('base64').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6); if (c.length === 6 && !/[O0I1]/.test(c) && !(await one('select 1 from ag_users where ref_code=$1', [c]))) return c; } return newId().slice(0, 8).toUpperCase(); }
// مكافأة كود الدعوة: اللي دعا ياخذ ١٥٠ خبرة (وفي التيست بعد ٣ أصدقاء تنفتح المزايا)، والجديد ياخذ ٥٠
async function refReward(nu) {
  const inviter = await byId(nu.ref_by); nu = await update(nu.id, { ref_done: true });
  if (!inviter || inviter.banned) return nu;
  nu = await addXp(nu, 50);
  let iv = await addXp(inviter, 150);
  const n = (await one('select count(*)::int n from ag_users where ref_by=$1 and ref_done', [inviter.id])).n;
  notify(inviter.id, 'ref', '🎁 صديقك سجّل بكودك!', nu.display + ' سجّل بكود دعوتك وأخذت ١٥٠ خبرة' + (TEST_BUILD && !iv.premium ? ` (${Math.min(n, 3)}/٣ لفتح كل الأقسام)` : ''));
  if (TEST_BUILD && n >= 3 && !iv.premium) { iv = await update(inviter.id, { premium: true, premium_at: Date.now() }); notify(inviter.id, 'ref', '⭐ انفتحت كل الأقسام!', 'دعيت ٣ أصدقاء، وصار حسابك مميز. شكراً لك!'); }
  checkAch(iv).catch(() => {});
  return nu;
}
/* ---------- لوحة الإدارة (لليوزرات اللي في ADMIN_USERS) ---------- */
async function admin(req, res, url, me, base) {
  if (!isAdmin(me)) return fail(res, 403, 'ما عندك صلاحية');
  const p = url.pathname, M = req.method;
  if (limited('adm:' + me.id, 120, 60e3)) return fail(res, 429, 'شوي شوي');
  if (p === '/api/admin/stats' && M === 'GET') {
    const now = Date.now(), D = 864e5;
    const [u, nd, nw, pr, bn, pd, pw, byg, rp, dau] = await Promise.all([
      one('select count(*)::int n from ag_users where setup'), one('select count(*)::int n from ag_users where created > $1', [now - D]), one('select count(*)::int n from ag_users where created > $1', [now - 7 * D]),
      one('select count(*)::int n from ag_users where premium'), one('select count(*)::int n from ag_users where banned'),
      one('select count(*)::int n from ag_play where at > $1', [now - D]), one('select count(*)::int n from ag_play where at > $1', [now - 7 * D]),
      q('select game, count(*)::int n from ag_play where at > $1 group by game order by n desc', [now - 7 * D]),
      one('select count(*)::int n from ag_reports where not done'), one('select count(distinct uid)::int n from ag_play where at > $1', [now - D]),
    ]);
    return send(res, 200, { users: u.n, newDay: nd.n, newWeek: nw.n, premium: pr.n, banned: bn.n, playsDay: pd.n, playsWeek: pw.n, activeDay: dau.n, byGame: byg.map(r => ({ game: GAMES[r.game] || r.game, n: r.n })), reports: rp.n, live: RT.stats() });
  }
  if (p === '/api/admin/users' && M === 'GET') {
    const s = String(url.searchParams.get('q') || '').trim().toLowerCase().replace(/^@/, '').slice(0, 60);
    const rows = await q(`select * from ag_users where setup ${s ? "and (uname like $1 or lower(display) like $1 or email like $1)" : ''} order by created desc limit 40`, s ? ['%' + s.replace(/[%_\\]/g, '') + '%'] : []);
    return send(res, 200, { list: rows.map(u => ({ ...card(u, base), email: u.email, created: Number(u.created), banned: u.banned, premium: u.premium, xp: u.xp, online: RT.isOnline(u.id), admin: isAdmin(u), rank: rankOf(u) })), me: { rank: rankOf(me) } });
  }
  if (p === '/api/admin/user' && M === 'POST') {
    const d = await body(req, 2000), u = await byId(String(d.id || '')); if (!u) return fail(res, 404, 'ما لقينا اللاعب');
    if (d.action === 'rank') { // إعطاء أو سحب رتبة Admin: لرتبة iBrahim بس
      if (!isOwner(me)) return fail(res, 403, 'إعطاء الرتب لرتبة iBrahim بس');
      if (isOwner(u)) return fail(res, 400, 'ما تقدر تغيّر رتبة iBrahim');
      const to = d.rank === 'admin' ? 'admin' : '';
      const nu = await update(u.id, { staff: to });
      log('ACCOUNT_LOGS', to ? 'إعطاء رتبة Admin' : 'سحب رتبة Admin', { 'من': me.uname, 'اللاعب': u.uname || u.id });
      try { await notify(u.id, 'system', to ? '🛡️ صرت Admin في Amigo’s Games' : 'انسحبت منك رتبة Admin', to ? 'تقدر تفتح لوحة الإدارة من «حسابي».' : ''); } catch (e) {}
      return send(res, 200, { ok: true, user: { ...card(nu, base), rank: rankOf(nu) } });
    }
    if (isOwner(u) && d.action !== 'premium' && d.action !== 'unpremium') return fail(res, 400, 'ما تقدر تسوي هذا على رتبة iBrahim');
    if (isAdmin(u) && !isOwner(me) && ['ban', 'logout'].includes(d.action)) return fail(res, 400, 'ما تقدر توقف Admin، هذا لرتبة iBrahim بس');
    if (isAdmin(u) && d.action === 'ban') return fail(res, 400, 'اسحب رتبة Admin منه أول');
    const A = { ban: { banned: true, tv: (u.tv || 0) + 1 }, unban: { banned: false }, premium: { premium: true, premium_at: Date.now() }, unpremium: { premium: false }, logout: { tv: (u.tv || 0) + 1 } }[d.action];
    if (!A) return fail(res, 400, 'إجراء غلط');
    const nu = await update(u.id, A);
    log('ACCOUNT_LOGS', 'إجراء إداري', { 'الأدمن': me.uname, 'اللاعب': u.uname || u.id, 'الإجراء': d.action });
    if (d.action === 'ban') RT.push(u.id, { ev: 'banned' });
    return send(res, 200, { ok: true, user: { ...card(nu, base), banned: nu.banned, premium: nu.premium } });
  }
  if (p === '/api/admin/broadcast' && M === 'POST') {
    const d = await body(req, 3000), t = cleanText(String(d.title || '').trim().slice(0, 80)), b = cleanText(String(d.body || '').trim().slice(0, 280));
    if (!t) return fail(res, 400, 'اكتب عنوان');
    if (limited('bc:' + me.id, 3, 3600e3)) return fail(res, 429, 'أرسلت إعلانات كثير، جرب بعد ساعة');
    const ids = (await q('select id from ag_users where setup and not banned')).map(r => r.id);
    for (const id of ids) await notify(id, 'news', '📢 ' + t, b, null);
    try { await F18.newAnn(t, b, me.uname); } catch (e) {}
    log('ACCOUNT_LOGS', 'إعلان من الإدارة', { 'الأدمن': me.uname, 'العنوان': t });
    return send(res, 200, { ok: true, n: ids.length });
  }
  if (p === '/api/admin/reports' && M === 'GET') {
    const rows = await q('select * from ag_reports order by done asc, id desc limit 60');
    return send(res, 200, { list: rows.map(r => ({ id: Number(r.id), kind: r.kind, data: JSON.parse(r.data), at: Number(r.at), done: r.done })) });
  }
  if (p === '/api/admin/report-done' && M === 'POST') { const d = await body(req, 500); await q('update ag_reports set done=true where id=$1', [Number(d.id) || 0]); return send(res, 200, { ok: true }); }
  return fail(res, 404, 'not found');
}
async function saveReport(kind, data) { try { if (!(await getReady())) return; await q('insert into ag_reports(kind,data,at) values($1,$2,$3)', [kind, JSON.stringify(data), Date.now()]); await q('delete from ag_reports where id < (select coalesce(min(id),0) from (select id from ag_reports order by id desc limit 500) t)'); } catch {} }

async function handle(req, res) {
  const url = new URL(req.url, 'http://x'); const p = url.pathname;
  if (!p.startsWith('/api/')) return false;
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return true; }
  const ok = await getReady();
  if (p === '/api/config') return send(res, 200, { accounts: ok, tfa: TEST_BUILD, push: !!VAPID, discord: ok && !!(DC_ID && DC_SECRET), premium: { price: PRICE, currency: 'SAR', demo: PAY_DEMO, on: ok && PAY_DEMO } });
  if (!ok) return fail(res, 503, 'الحسابات مو شغالة الحين');
  const base = baseOf(req), ip = ipOf(req), M = req.method;
  try {
    /* ---------- تسجيل ودخول ---------- */
    if (p === '/api/register' && M === 'POST') {
      if (limited('reg:' + ip, 6, 3600e3)) return fail(res, 429, 'كثرت المحاولات، جرب بعد شوي');
      const d = await body(req, 4000);
      const email = String(d.email || '').trim().toLowerCase(), pass = String(d.password || '');
      if (!EMAIL.test(email) || email.length > 120) return fail(res, 400, 'اكتب إيميل صحيح');
      const pw = passWhy(pass, email); if (pw) return fail(res, 400, pw);
      if (await byEmail(email)) return fail(res, 409, 'هذا الإيميل مسجّل، سجّل دخول بدال');
      let refBy = null; const rc = String(d.ref || '').trim().toUpperCase();
      if (rc) { if (!/^[A-Z0-9]{4,10}$/.test(rc)) return fail(res, 400, 'كود الدعوة غلط'); const r = await one('select id from ag_users where ref_code=$1', [rc]); if (!r) return fail(res, 400, 'ما لقينا كود الدعوة هذا'); refBy = r.id; }
      const u = await insert({ id: newId(), email, pass: await hashPass(pass), created: Date.now(), ref_by: refBy });
      await rememberDevice(u, d.dev, req, false);
      return send(res, 200, { token: makeToken(u), user: mine(u, base) });
    }
    if (p === '/api/login' && M === 'POST') {
      const d = await body(req, 4000);
      const login = String(d.login || d.email || d.username || '').trim().toLowerCase().replace(/^@/, '');
      if (limited('login:' + ip, 15, 600e3) || limited('loginu:' + login, 8, 600e3)) return fail(res, 429, 'كثرت المحاولات، جرب بعد ١٠ دقايق');
      const lk = lockLeft(login); if (lk) return fail(res, 429, 'الحساب مقفول مؤقتاً بسبب محاولات غلط كثير. جرب بعد ' + lk);
      const pass = String(d.password || '');
      let u = login && (login.includes('@') ? await byEmail(login) : await byName(login));
      if (!u || !(await checkPass(pass, u.pass))) { lockFail(login); return fail(res, 401, 'الإيميل أو كلمة السر غلط'); }
      lockClear(login);
      if (u.banned) return fail(res, 403, 'حسابك موقوف. تواصل مع الإدارة لو تشوف إن فيه غلط');
      // ترقية التشفير القديم + نعلّم الحساب لو كلمة السر ما تطابق الشروط الجديدة
      const weak = !!passWhy(pass, u.email, u.uname);
      if (!u.pass.startsWith('s2$') || weak !== !!u.weak) u = await update(u.id, { ...(!u.pass.startsWith('s2$') ? { pass: await hashPass(pass) } : {}), weak });
      if (TEST_BUILD && u.tfa_on) { const b = b64u(JSON.stringify({ u: u.id, e: Date.now() + 300e3, d: String(d.dev || '').slice(0, 40) })); return send(res, 200, { need2fa: true, ticket: b + '.' + sign('f.' + b) }); }
      await rememberDevice(u, d.dev, req, true);
      return send(res, 200, { token: makeToken(u), user: mine(u, base) });
    }
    if (p === '/api/login/2fa' && M === 'POST') {
      if (!TEST_BUILD) return fail(res, 404, 'not found');
      const d = await body(req, 2000); const t = readSigned(String(d.ticket || ''), 'f.');
      if (!t) return fail(res, 401, 'انتهت المهلة، سجّل دخول من جديد');
      if (limited('2fa:' + t.u, 6, 600e3)) return fail(res, 429, 'كثرت المحاولات، جرب بعد ١٠ دقايق');
      const u = await byId(t.u); if (!u || !u.tfa_on || u.banned) return fail(res, 401, 'سجّل دخول من جديد');
      if (!(await tfaCheck(u, d.code))) return fail(res, 401, 'الكود غلط');
      await rememberDevice(u, t.d, req, true);
      return send(res, 200, { token: makeToken(u), user: mine(await byId(u.id), base) });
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
    if (await F16.handle(req, res, url, p, M, { send, fail, body, limited, authed, isAdmin, ip, base })) return true;
    if (await F17.handle(req, res, url, p, M, { send, fail, body, limited, authed, isAdmin, ip, base })) return true;
    if (await F18.handle(req, res, url, p, M, { send, fail, body, limited, authed, isAdmin, ip, base })) return true;

    const me = await authed(req);
    if (!me) return fail(res, 401, 'سجّل دخول من جديد');

    if (p === '/api/me' && M === 'GET') {
      const c = me.setup ? await counts(me.id) : { unread: 0, requests: 0, notifs: 0 };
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
        else if (typeof a === 'string' && /^preset:a([1-9]|1[0-9]|20)$/.test(a)) { patch.av_kind = 'preset'; patch.preset = a.slice(7); }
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
        if (!me.pass) return fail(res, 400, 'حط كلمة سر لحسابك أول عشان تغيّر الإيميل');
        if (!(await checkPass(String(d.oldPassword || ''), me.pass))) return fail(res, 401, 'اكتب كلمة السر الحالية عشان تغيّر الإيميل');
        if (await byEmail(e)) return fail(res, 409, 'هذا الإيميل مسجّل بحساب ثاني');
        patch.email = e;
      }
      if (d.newPassword != null) {
        const np = String(d.newPassword);
        const pw = passWhy(np, patch.email || me.email, patch.uname || me.uname); if (pw) return fail(res, 400, pw);
        if (me.pass && !(await checkPass(String(d.oldPassword || ''), me.pass))) return fail(res, 401, 'كلمة السر الحالية غلط');
        if (me.pass && (await checkPass(np, me.pass))) return fail(res, 400, 'اختر كلمة سر جديدة غير الحالية');
        patch.pass = await hashPass(np); patch.tv = (me.tv || 0) + 1; patch.weak = false;
      }
      if (setupNow && !me.setup) patch.setup = true;
      if (setupNow && !me.ref_code) patch.ref_code = await newRefCode();
      let nu = await update(me.id, patch);
      if (setupNow && !me.setup && nu.ref_by && !nu.ref_done) nu = await refReward(nu);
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
    /* ---------- التحقق بخطوتين (التيست) ---------- */
    if (p.startsWith('/api/2fa/')) {
      if (!TEST_BUILD) return fail(res, 404, 'not found');
      if (limited('2fas:' + me.id, 12, 600e3)) return fail(res, 429, 'شوي شوي… جرب بعد دقايق');
      const d = await body(req, 2000);
      if (p === '/api/2fa/setup' && M === 'POST') {
        if (me.tfa_on) return fail(res, 400, 'التحقق بخطوتين مفعّل من قبل');
        if (me.pass && !(await checkPass(String(d.password || ''), me.pass))) return fail(res, 401, 'كلمة السر غلط');
        const sec = b32enc(crypto.randomBytes(20)); await update(me.id, { tfa_secret: sec });
        const label = encodeURIComponent('Amigo’s Games:' + (me.uname || me.email || 'player'));
        return send(res, 200, { secret: sec, uri: `otpauth://totp/${label}?secret=${sec}&issuer=${encodeURIComponent('Amigo’s Games')}&digits=6&period=30` });
      }
      if (p === '/api/2fa/enable' && M === 'POST') {
        if (me.tfa_on || !me.tfa_secret) return fail(res, 400, 'ابدأ التفعيل من جديد');
        if (!totpOk(me.id, me.tfa_secret, d.code)) return fail(res, 400, 'الكود غلط، تأكد من الوقت في جوالك وجرب الكود الجديد');
        const codes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex').toUpperCase().replace(/(.{5})/, '$1-'));
        const nu = await update(me.id, { tfa_on: true, tfa_codes: JSON.stringify(codes.map(sha)), tv: (me.tv || 0) + 1 });
        notify(me.id, 'security', '🔐 فعّلت التحقق بخطوتين', 'حسابك صار أأمن. احفظ الأكواد الاحتياطية بمكان آمن.');
        return send(res, 200, { user: mine(nu, base), codes, token: makeToken(nu) });
      }
      if (p === '/api/2fa/disable' && M === 'POST') {
        if (!me.tfa_on) return fail(res, 400, 'التحقق بخطوتين مو مفعّل');
        if (me.pass && !(await checkPass(String(d.password || ''), me.pass))) return fail(res, 401, 'كلمة السر غلط');
        if (!(await tfaCheck(me, d.code))) return fail(res, 401, 'الكود غلط');
        const nu = await update(me.id, { tfa_on: false, tfa_secret: null, tfa_codes: null });
        notify(me.id, 'security', '⚠️ وقّفت التحقق بخطوتين', 'لو ما كنت أنت، غيّر كلمة السر على طول.');
        return send(res, 200, { user: mine(nu, base) });
      }
      return fail(res, 404, 'not found');
    }

    /* ---------- الإشعارات ---------- */
    if (p === '/api/notifs' && M === 'GET') {
      const rows = await q('select id,kind,title,body,data,at,seen from ag_notif where uid=$1 order by id desc limit 40', [me.id]);
      return send(res, 200, { list: rows.map(r => ({ id: Number(r.id), kind: r.kind, title: r.title, body: r.body, data: r.data ? JSON.parse(r.data) : null, at: Number(r.at), seen: r.seen })), push: VAPID || null });
    }
    if (p === '/api/notifs/read' && M === 'POST') { await q('update ag_notif set seen=true where uid=$1 and not seen', [me.id]); return send(res, 200, { ok: true }); }
    if (p === '/api/push' && (M === 'POST' || M === 'DELETE')) {
      const d = await body(req, 4000); const sub = d.sub || {}, ep = String(sub.endpoint || '');
      if (!/^https:\/\/[^\s]{10,600}$/.test(ep)) return fail(res, 400, 'اشتراك غلط');
      if (M === 'DELETE') { await q('delete from ag_push where ep=$1 and uid=$2', [ep, me.id]); return send(res, 200, { ok: true }); }
      if (!sub.keys || typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string' || sub.keys.p256dh.length > 200 || sub.keys.auth.length > 60) return fail(res, 400, 'اشتراك غلط');
      if (limited('push:' + me.id, 10, 3600e3)) return fail(res, 429, 'شوي شوي');
      await q('insert into ag_push(ep,uid,sub,at) values($1,$2,$3,$4) on conflict(ep) do update set uid=$2, sub=$3, at=$4', [ep, me.id, JSON.stringify({ endpoint: ep, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }), Date.now()]);
      const c = await one('select count(*)::int n from ag_push where uid=$1', [me.id]); if (c.n > 6) await q('delete from ag_push where uid=$1 and ep in (select ep from ag_push where uid=$1 order by at asc limit $2)', [me.id, c.n - 6]);
      return send(res, 200, { ok: true });
    }

    /* ---------- الخبرة ونتائج الألعاب ---------- */
    if (p === '/api/play' && M === 'POST') {
      if (!me.setup) return send(res, 200, { ok: false });
      const d = await body(req, 3000), g = String(d.game || '');
      if (!GAMES[g]) return fail(res, 400, 'لعبة غلط');
      const r = ['win', 'lose', 'draw', 'play'].includes(d.res) ? d.res : 'play';
      if (!SOLO_OK.has(g) && !RT.inGame(me.id, g)) return send(res, 200, { ok: false, why: 'room' });
      if (limited('play:' + me.id + ':' + g, 1, 40e3) || limited('playh:' + me.id, 40, 3600e3)) return send(res, 200, { ok: false, why: 'slow' });
      const np = Math.max(1, Math.min(40, d.np | 0)), score = Math.max(-9999, Math.min(99999, d.score | 0));
      const mates = (Array.isArray(d.mates) ? d.mates : []).slice(0, 12).map(x => cleanDisplay(x)).filter(Boolean);
      const today = await one('select coalesce(sum(xp),0)::int n from ag_play where uid=$1 and at > $2', [me.id, Date.now() - 864e5]);
      let xp = 10 + (r === 'win' ? 20 : r === 'draw' ? 8 : 0) + Math.min(5, np - 1) + (SOLO_OK.has(g) && !RT.inGame(me.id, g) ? -5 : 0);
      xp = Math.max(0, Math.min(xp, DAY_CAP - today.n));
      await q('insert into ag_play(uid,game,res,score,xp,np,mates,at) values($1,$2,$3,$4,$5,$6,$7,$8)', [me.id, g, r, score, xp, np, JSON.stringify(mates), Date.now()]);
      const before = levelOf(me.xp), nu = await addXp(me, xp), ach = await checkAch(nu);
      return send(res, 200, { ok: true, xp, total: nu.xp, level: levelOf(nu.xp), up: levelOf(nu.xp) > before, lvlAt: xpAt(levelOf(nu.xp)), lvlNext: xpAt(levelOf(nu.xp) + 1), ach, cap: xp === 0 && today.n >= DAY_CAP });
    }
    if (p === '/api/progress' && M === 'GET') {
      const key = url.searchParams.get('u'); const u = key && key !== me.id ? await byId(key) : me;
      if (!u || !u.setup) return fail(res, 404, 'ما لقينا اللاعب');
      if (u.id !== me.id && (await relOf(u.id, me.id)) === 'block') return fail(res, 404, 'ما لقينا اللاعب');
      const st = await statsOf(u), have = new Map((await q('select key, at from ag_ach where uid=$1', [u.id])).map(r => [r.key, Number(r.at)]));
      const out = { user: card(u, base), xp: u.xp || 0, level: levelOf(u.xp), lvlAt: xpAt(levelOf(u.xp)), lvlNext: xpAt(levelOf(u.xp) + 1), total: st.total, wins: st.wins, by: st.by,
        ach: ACH.map(([k, ic, t, d]) => ({ k, ic, t, d, at: have.get(k) || 0 })) };
      if (u.id === me.id) { out.refs = st.refs; out.refCode = u.ref_code || (await update(u.id, { ref_code: await newRefCode() })).ref_code;
        out.history = (await q('select game,res,score,xp,np,mates,at from ag_play where uid=$1 order by id desc limit 30', [u.id])).map(h => ({ game: h.game, res: h.res, score: h.score, xp: h.xp, np: h.np, mates: JSON.parse(h.mates || '[]'), at: Number(h.at) })); }
      return send(res, 200, out);
    }
    if (p === '/api/leaderboard' && M === 'GET') {
      if (limited('lb:' + me.id, 30, 60e3)) return fail(res, 429, 'شوي شوي');
      const g = url.searchParams.get('g') || 'all', per = url.searchParams.get('p') || 'week';
      if (g !== 'all' && !GAMES[g]) return fail(res, 400, 'لعبة غلط');
      const since = per === 'month' ? Date.now() - 30 * 864e5 : per === 'all' ? 0 : Date.now() - 7 * 864e5;
      const rows = await q(`select u.*, s.pts, s.wins from (select uid, sum(xp)::int pts, sum(case when res='win' then 1 else 0 end)::int wins from ag_play where at > $1 ${g !== 'all' ? 'and game=$2' : ''} group by uid) s join ag_users u on u.id=s.uid where u.setup and not u.banned and s.pts > 0 order by s.pts desc, s.wins desc limit 50`, g !== 'all' ? [since, g] : [since]);
      const list = rows.map((r, i) => ({ rank: i + 1, user: card(r, base), pts: r.pts, wins: r.wins }));
      return send(res, 200, { list, me: list.find(x => x.user.id === me.id) || null });
    }

    /* ---------- لوحة الإدارة ---------- */
    if (p.startsWith('/api/admin/')) return admin(req, res, url, me, base);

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
        if (r.kind === 'friend') { const on = showOnline(r, 'friend'); out.friends.push({ ...c, online: on, ...(on && RT.whereIs ? { where: RT.whereIs(r.id) } : {}) }); }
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
          notify(them.id, 'request', '👋 طلب صداقة', me.display + ' (@' + me.uname + ') يبي يضيفك', { from: me.id });
          return send(res, 200, { rel: 'out' });
        }
      }
      if (act === 'accept' || (act === 'request' && r1 === 'in')) {
        if (r1 !== 'in') return fail(res, 400, 'ما فيه طلب من هذا اللاعب');
        await setRel(me.id, them.id, 'friend'); await setRel(them.id, me.id, 'friend');
        RT.push(them.id, { ev: 'accepted', by: card(me, base) });
        notify(them.id, 'accepted', '🤝 صرتوا أصدقاء', me.display + ' قبل طلب صداقتك', { from: me.id });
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
      if (!RT.isOnline(them.id)) { // مو متصل: نرسل له إشعار على جواله
        const hasPush = await one('select 1 from ag_push where uid=$1 limit 1', [them.id]);
        if (!hasPush) return fail(res, 409, 'صاحبك مو متصل الحين، وما فعّل الإشعارات');
        notify(them.id, 'invite', '🎮 ' + me.display + ' يدعوك تلعب', (GAMES[g] || g) + ' · غرفة ' + code, { url: '/?join=' + code + '#' + g });
        return send(res, 200, { ok: true, push: true });
      }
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
        pushIfOffline(them.id, '💬 ' + me.display, text.slice(0, 120), '/');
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
    if (u && u.banned) return go('ibauth_err=banned');
    if (u && TEST_BUILD && u.tfa_on) return go('ibauth_err=tfa');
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

F16.setHelpers({ q, one, card, levelOf, xpAt, addXp, notify, log, saveReport, byId, cleanText });
F17.setHelpers({ stats: () => RT.stats() });
F18.setHelpers({ achName: k => { const a = ACH.find(x => x[0] === k); return a ? a[1] + ' ' + a[2] : ''; }, byId, notify, log, levelOf, cleanText, addXp: async (id, n) => { const u = await byId(id); if (u) await addXp(u, n); }, achOf: async u => (await q('select key from ag_ach where uid=$1 order by at desc', [u.id])).map(r => { const a = ACH.find(x => x[0] === r.key); return a ? { k: a[0], ic: a[1], t: a[2] } : { k: r.key }; }) });
module.exports = { handle, setRealtime, keepAlive, wsUser, onlineChanged, saveReport, GAMES };
