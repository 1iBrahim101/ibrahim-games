// مزايا التحديث 7 (v1.7): المتصلون الآن، الغرف النشطة، ترند الألعاب، تقييم الألعاب، عدم تكرار الأسئلة
'use strict';
let H = null, Q = null;
const TZ = 3 * 3600e3;
const dayKey = (t = Date.now()) => new Date(t + TZ).toISOString().slice(0, 10);
const GAMES = ['quiz', 'diwan', 'mafia', 'codes', 'bluff', 'taboo', 'letters', 'phone', 'chess', 'sketch', 'under', 'spy', 'whof'];

async function init(q) {
  Q = q;
  await q('create table if not exists ag_gstat(day text not null, game text not null, n integer not null default 0, primary key(day, game))');
  await q('create table if not exists ag_rate(game text not null, voter text not null, stars smallint not null, at bigint not null, primary key(game, voter))');
  await q('create table if not exists ag_seen(uid text not null, game text not null, ids text not null default \'\', at bigint not null, primary key(uid, game))');
}
function setHelpers(h) { H = h; }

// كل غرفة جديدة تنحسب للعبتها (للترند)
const pending = new Map(); let flushT = null;
function countRoom(game) {
  if (!GAMES.includes(game)) return;
  const k = dayKey() + '|' + game; pending.set(k, (pending.get(k) || 0) + 1);
  if (!flushT) flushT = setTimeout(flush, 5000);
}
async function flush() {
  flushT = null; if (!Q) return;
  const all = [...pending]; pending.clear();
  for (const [k, n] of all) { const [d, g] = k.split('|'); try { await Q('insert into ag_gstat(day, game, n) values($1,$2,$3) on conflict(day, game) do update set n = ag_gstat.n + $3', [d, g, n]); } catch (e) {} }
  trendC = null;
}

let liveC = null, trendC = null, rateC = null;
async function trend() {
  if (trendC && Date.now() - trendC.at < 60000) return trendC.v;
  const from = dayKey(Date.now() - 6 * 864e5);
  let rows = [];
  try { rows = (await Q('select game, sum(n)::int n from ag_gstat where day >= $1 group by game order by n desc', [from])).rows; } catch (e) {}
  const v = rows.filter(r => GAMES.includes(r.game)).map(r => ({ game: r.game, n: r.n }));
  trendC = { at: Date.now(), v }; return v;
}
async function ratings() {
  if (rateC && Date.now() - rateC.at < 30000) return rateC.v;
  let rows = [];
  try { rows = (await Q('select game, avg(stars)::float a, count(*)::int n from ag_rate group by game')).rows; } catch (e) {}
  const v = {}; for (const r of rows) v[r.game] = [Math.round(r.a * 10) / 10, r.n];
  rateC = { at: Date.now(), v }; return v;
}
const voterOf = (me, dev) => me ? 'u:' + me.id : (/^[a-z0-9]{16,40}$/.test(String(dev || '')) ? 'd:' + dev : null);

/* ---------- ربط شات البث (وضع الستريمر): كيك، يوتيوب، تيك توك (تويتش يتصل من المتصفح مباشرة) ---------- */
const https = require('https');
function getJSON(u, headers) { return new Promise((ok, no) => { const r = https.get(u, { headers: Object.assign({ 'User-Agent': 'Mozilla/5.0 AmigosGames', Accept: 'application/json' }, headers || {}), timeout: 8000 }, res => { let d = ''; res.on('data', c => { d += c; if (d.length > 2e6) r.destroy(); }); res.on('end', () => { try { ok({ status: res.statusCode, j: JSON.parse(d) }); } catch (e) { no(new Error('bad json ' + res.statusCode)); } }); }); r.on('error', no); r.on('timeout', () => r.destroy(new Error('timeout'))); }); }
const ytChat = new Map(); // videoId -> liveChatId
const tt = new Map(); // tiktok user -> { conn, buf:[], n, at }
async function streamApi(p, url, send, fail) {
  if (p === '/api/stream/kick') {
    const slug = String(url.searchParams.get('slug') || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
    if (!slug) return fail(400, 'اكتب اسم القناة');
    try { const r = await getJSON('https://kick.com/api/v2/channels/' + slug); const id = r.j && r.j.chatroom && r.j.chatroom.id; if (!id) return fail(404, 'ما لقينا القناة في كيك'); return send({ chatroom: id }); }
    catch (e) { return fail(502, 'كيك ما رد علينا، جرّب بعد شوي'); }
  }
  if (p === '/api/stream/yt') {
    const key = process.env.YOUTUBE_API_KEY; if (!key) return fail(501, 'ربط يوتيوب يحتاج مفتاح YOUTUBE_API_KEY في إعدادات السيرفر');
    const v = String(url.searchParams.get('v') || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20); if (!v) return fail(400, 'اكتب رابط البث');
    try {
      let chat = ytChat.get(v);
      if (!chat) { const r = await getJSON('https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails&id=' + v + '&key=' + key); chat = r.j && r.j.items && r.j.items[0] && r.j.items[0].liveStreamingDetails && r.j.items[0].liveStreamingDetails.activeLiveChatId; if (!chat) return fail(404, 'البث مو شغال أو الشات مقفل'); ytChat.set(v, chat); }
      const tok = String(url.searchParams.get('tok') || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 200);
      const r = await getJSON('https://www.googleapis.com/youtube/v3/liveChat/messages?liveChatId=' + encodeURIComponent(chat) + '&part=snippet,authorDetails&maxResults=200&key=' + key + (tok ? '&pageToken=' + tok : ''));
      if (r.status !== 200) return fail(502, 'يوتيوب رفض الطلب');
      return send({ items: (r.j.items || []).map(x => ({ u: x.authorDetails && x.authorDetails.displayName || '', t: x.snippet && x.snippet.displayMessage || '' })), next: r.j.nextPageToken || '', wait: r.j.pollingIntervalMillis || 3000 });
    } catch (e) { return fail(502, 'ما قدرنا نوصل يوتيوب'); }
  }
  if (p === '/api/stream/tt') {
    const u = String(url.searchParams.get('u') || '').replace(/^@/, '').replace(/[^A-Za-z0-9_.]/g, '').slice(0, 40); if (!u) return fail(400, 'اكتب يوزر تيك توك');
    let lib = null; try { lib = require('tiktok-live-connector'); } catch (e) { return fail(501, 'ربط تيك توك لايف يحتاج تثبيت مكتبة tiktok-live-connector في السيرفر'); }
    let s0 = tt.get(u);
    if (!s0) {
      if (tt.size >= 20) return fail(429, 'زحمة، جرّب بعد شوي');
      const C = lib.WebcastPushConnection || lib.TikTokLiveConnection; const conn = new C(u);
      s0 = { conn, buf: [], n: 0, at: Date.now(), err: '' }; tt.set(u, s0);
      conn.on('chat', d => { s0.n++; s0.buf.push({ i: s0.n, u: d.nickname || d.uniqueId || '', t: d.comment || '' }); if (s0.buf.length > 300) s0.buf.splice(0, 100); });
      try { await conn.connect(); } catch (e) { tt.delete(u); return fail(404, 'البث مو شغال أو اليوزر غلط'); }
    }
    s0.at = Date.now(); const since = Number(url.searchParams.get('since') || 0);
    return send({ items: s0.buf.filter(x => x.i > since), last: s0.n });
  }
  return fail(404, 'غير موجود');
}
setInterval(() => { const now = Date.now(); for (const [u, s0] of tt) if (now - s0.at > 90000) { try { s0.conn.disconnect(); } catch (e) {} tt.delete(u); } }, 30000).unref();

async function handle(req, res, url, p, M, ctx) {
  if (p.startsWith('/api/stream/') && M === 'GET') { const { send, fail, limited, ip } = ctx; if (limited('strm:' + ip, 120, 60000)) { fail(res, 429, 'شوي شوي'); return true; } await streamApi(p, url, d => send(res, 200, d), (c, m) => fail(res, c, m)); return true; }
  if (!['/api/live', '/api/trend', '/api/rate', '/api/ratings', '/api/seen'].includes(p)) return false;
  const { send, fail, body, limited, authed, ip } = ctx;
  if (p === '/api/live' && M === 'GET') {
    if (!liveC || Date.now() - liveC.at > 8000) { const s = (H && H.stats && H.stats()) || {}; liveC = { at: Date.now(), v: { online: s.online || 0, rooms: s.rooms || 0, players: s.players || 0, watchers: s.watchers || 0, byGame: s.byGame || {} } }; }
    send(res, 200, liveC.v); return true;
  }
  if (p === '/api/trend' && M === 'GET') { send(res, 200, { week: await trend() }); return true; }
  const me = await authed(req).catch(() => null);
  if (p === '/api/ratings' && M === 'GET') {
    const out = { all: await ratings(), mine: {} };
    const v = voterOf(me, url.searchParams.get('dev'));
    if (v) { try { for (const r of (await Q('select game, stars from ag_rate where voter = $1', [v])).rows) out.mine[r.game] = r.stars; } catch (e) {} }
    send(res, 200, out); return true;
  }
  if (p === '/api/rate' && M === 'POST') {
    if (limited('rate:' + ip, 40, 3600e3)) { fail(res, 429, 'شوي شوي 😅'); return true; }
    const b = await body(req, 500); const g = String(b.game || ''), s = Math.round(Number(b.s));
    if (!GAMES.includes(g) || !(s >= 1 && s <= 5)) { fail(res, 400, 'تقييم غير صحيح'); return true; }
    const v = voterOf(me, b.dev); if (!v) { fail(res, 400, 'جهاز غير معروف'); return true; }
    await Q('insert into ag_rate(game, voter, stars, at) values($1,$2,$3,$4) on conflict(game, voter) do update set stars = $3, at = $4', [g, v, s, Date.now()]);
    rateC = null; send(res, 200, { ok: true, all: await ratings() }); return true;
  }
  // الأسئلة اللي طلعت للحساب (عشان ما تتكرر بين الأجهزة)
  if (p === '/api/seen') {
    if (!me) { fail(res, 401, 'سجّل دخول'); return true; }
    if (M === 'GET') { let r = []; try { r = (await Q('select game, ids from ag_seen where uid = $1', [me.id])).rows; } catch (e) {} const o = {}; for (const x of r) o[x.game] = x.ids; send(res, 200, { seen: o }); return true; }
    if (M === 'POST') {
      if (limited('seen:' + me.id, 120, 3600e3)) { send(res, 200, { ok: false }); return true; }
      const b = await body(req, 40000); const g = String(b.game || '').slice(0, 20);
      if (!/^[a-z]{2,12}$/.test(g)) { fail(res, 400, 'لعبة غير صحيحة'); return true; }
      const ids = String(b.ids || '').replace(/[^0-9a-z,]/g, '').slice(-30000);
      await Q('insert into ag_seen(uid, game, ids, at) values($1,$2,$3,$4) on conflict(uid, game) do update set ids = $3, at = $4', [me.id, g, ids, Date.now()]);
      send(res, 200, { ok: true }); return true;
    }
  }
  return false;
}
module.exports = { init, handle, setHelpers, countRoom };
