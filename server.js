// Amigo’s Games — سيرفر بسيط يعرض الموقع ويربط اللاعبين ببعض (غرف + حالة كل لاعب)
// التشغيل: npm install ثم npm start
const http = require('http');
const {log,state,forget}=require('./discord-logs');
const accounts=require('./accounts');
const F17=require('./features17');
const F18=require('./features18');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
// لو صار خطأ غير متوقع، نسجله بدل ما يطيح السيرفر وتنقطع كل الغرف
process.on('uncaughtException', e => { console.error('uncaught', e); try { log('ERROR_LOGS', 'Uncaught exception', { error: String(e && e.message).slice(0, 200) }); } catch {} });
process.on('unhandledRejection', e => { console.error('unhandled', e); try { log('ERROR_LOGS', 'Unhandled rejection', { error: String(e && e.message).slice(0, 200) }); } catch {} });
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.webp': 'image/webp' };

// فلتر بسيط للأسماء المسيئة (يشتغل على كل الألعاب)
// فلتر الأسماء المسيئة: القائمة في badwords.js
const { isBadName, cleanText } = require('./badwords');
function cleanPres(p) {
  if (!p || typeof p !== 'object' || typeof p.n !== 'string') return p;
  let n = p.n.replace(/[\u0000-\u001f‎‏‪-‮⁦-⁩]/g,'').trim().slice(0,16);
  if (!n || isBadName(n)) n = 'لاعب';
  return n === p.n ? p : { ...p, n };
}
// اللاعبين المسجلين المتصلين: رقم الحساب -> اتصالاتهم
const online = new Map();
function pushTo(uid, obj) { const set = online.get(uid); if (!set) return; const s = JSON.stringify({ t: 'ag', ...obj }); for (const w of set) if (w.readyState === 1) try { w.send(s); } catch {} }
function setUid(ws, uid) {
  if (ws.uid === uid) return;
  const old = ws.uid;
  if (old) { const set = online.get(old); if (set) { set.delete(ws); if (!set.size) { online.delete(old); accounts.onlineChanged(old, false); } } }
  ws.uid = uid || null;
  if (uid) { let set = online.get(uid); const first = !set; if (!set) online.set(uid, set = new Set()); set.add(ws); if (first) accounts.onlineChanged(uid, true); }
  for (const name of ws.rooms) { const c = rooms.get(name)?.get(ws.pid); if (c && c.ws === ws) { c.uid = ws.uid; broadcast(name); } }
}
// هل اللاعب داخل غرفة من هاللعبة (عشان نتأكد إن نتيجته حقيقية قبل ما ياخذ خبرة)
// وين يلعب صديقك الحين (لحالة اللاعب والانضمام لصديق)
function whereIs(uid) { const set = online.get(uid); if (!set) return null; for (const w of set) for (const name of w.rooms) { if (name.startsWith('lobby-')) continue; const room = rooms.get(name), c = room?.get(w.pid); if (c && c.ws === w && ['host', 'player'].includes(c.p?.role)) { const cf = room.cfg || {}; return { room: name, open: !!room.pub && !cf.lock && !cf.pw }; } } return null; }
function inGame(uid, game) { const set = online.get(uid); if (!set) return false; for (const w of set) for (const name of w.rooms) { if (!name.startsWith(game + '-')) continue; const c = rooms.get(name)?.get(w.pid); if (c && c.ws === w && ['host', 'player'].includes(c.p?.role)) return true; } return false; }
function liveStats() { let players = 0, watchers = 0; const byGame = {}; for (const [name, room] of rooms) { const g = name.split('-')[0]; byGame[g] = (byGame[g] || 0) + 1; for (const c of room.values()) { if (c.p?.role === 'watch') watchers++; else players++; } } return { online: wss.clients.size, accounts: online.size, rooms: rooms.size, players, watchers, byGame }; }
accounts.setRealtime({ push: pushTo, isOnline: uid => online.has(uid), inGame, stats: liveStats, whereIs });
const bans = new Map(); // اسم الغرفة -> أرقام اللاعبين المطرودين
const reports = new Map();
const finds = new Map();
const reserved = new Map(); // أكواد محجوزة لمضيفين قاعدين ينشئون غرفهم // IP -> أوقات البحث عن غرفة
setInterval(() => { const n = Date.now(); for (const [k, l] of finds) if (!l.some(t => n - t < 60000)) finds.delete(k); }, 300000).unref(); // IP -> أوقات البلاغات
/* ---------- الحماية والسرعة ---------- */
const zlib = require('zlib'), crypto = require('crypto');
const CSP = ["default-src 'self'", "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:", "worker-src 'self' blob:", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com", "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com data:", "img-src 'self' data: blob: https://cdn.discordapp.com", "media-src 'self' data: blob:", "connect-src 'self' ws: wss: wss://irc-ws.chat.twitch.tv wss://ws-us2.pusher.com https://amigos-games.onrender.com https://amigo-s-test.onrender.com", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"].join('; ');
function secHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', CSP);
  if (String(req.headers['x-forwarded-proto'] || '').startsWith('https')) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
// الملفات تنضغط مرة وحدة وتنحفظ بالذاكرة (أسرع بكثير للجوال)
const fileCache = new Map();
function getFile(file, cb) {
  fs.stat(file, (e, st) => {
    if (e) return cb(e);
    const c = fileCache.get(file); if (c && c.m === st.mtimeMs) return cb(null, c);
    fs.readFile(file, (e2, data) => {
      if (e2) return cb(e2);
      const ext = path.extname(file), zip = /\.(html|js|css|svg|json|txt|webmanifest|wasm)$/.test(ext) && data.length > 1024;
      const ent = { m: st.mtimeMs, data, etag: '"' + crypto.createHash('sha1').update(data).digest('base64').slice(0, 20) + '"', br: zip ? zlib.brotliCompressSync(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length } }) : null, gz: zip ? zlib.gzipSync(data, { level: 9 }) : null };
      if (data.length < 20e6) fileCache.set(file, ent); cb(null, ent);
    });
  });
}
const wsPerIp = new Map();
const server = http.createServer((req, res) => {
  secHeaders(req, res);
  if ((req.url || '').startsWith('/new-code')) { // كود غرفة ما يتكرر بين الألعاب
    const now = Date.now();
    for (const [c, t] of reserved) if (t < now) reserved.delete(c);
    const used = new Set([...rooms.keys()].map(n => n.split('-')[1]));
    let code = '';
    for (let i = 0; i < 300; i++) { const c = String(1000 + Math.floor(Math.random() * 9000)); if (!used.has(c) && !reserved.has(c)) { code = c; break; } }
    if (!code) code = String(1000 + Math.floor(Math.random() * 9000));
    reserved.set(code, now + 180000);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ code }));
  }
  if ((req.url || '').startsWith('/public-rooms')) { // الغرف العامة
    const out = [];
    for (const [name, room] of rooms) {
      if (!room.pub || !room.pub.on) continue;
      const host = [...room.values()].find(c => c.p && c.p.role === 'host' && c.ws);
      if (!host) continue;
      const ph = host.p.g && host.p.g.ph;
      if (ph && ph !== 'lobby' && ph !== 'wait') continue;
      const n = [...room.values()].filter(c => c.p && (c.p.role === 'host' || c.p.role === 'player')).length;
      const [game, code] = name.split('-');
      const cf = cfgOf(room);
      out.push({ game, code, n, host: String(host.p.n || 'لاعب').slice(0, 16), at: room.pub.at, ...(room.cfg && room.cfg.name ? { nm: room.cfg.name } : {}), ...(room.stream ? { s: 1, w: [...room.values()].filter(c => c.p?.role === 'watch').length } : {}), ...(cf.lock ? { lk: 1 } : {}), ...(cf.pw ? { pw: 1 } : {}), ...(cf.appr ? { ap: 1 } : {}), ...(cf.spec || room.stream ? { sp: 1 } : {}) });
    }
    out.sort((a, b) => b.at - a.at);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ rooms: out.slice(0, 40) }));
  }
  { const mr = /^\/r\/(\d{4})\/?$/.exec((req.url || '').split('?')[0]); if (mr) { // رابط دعوة قصير
    const code = mr[1], names = [...rooms.keys()].filter(n => n.split('-')[1] === code && [...rooms.get(n).values()].some(c => c.p && c.p.role === 'host'));
    const game = names.length ? names[0].split('-')[0] : '';
    const to = '/?join=' + code + (game ? '#' + game : '');
    // معاينة الرابط في الديسكورد والواتساب: اسم اللعبة والغرفة والرمز
    const GN = { quiz: 'تحدي الأسئلة', mafia: 'المافيا', codes: 'كودنيمز', bluff: 'كذّبها', letters: 'حروف', phone: 'تلفون خربان', chess: 'شطرنج', sketch: 'خربشة', under: 'المندس', spy: 'الجاسوس', whof: 'مين فينا؟' };
    const H = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let rn = ''; try { rn = names.length ? (cfgOf(rooms.get(names[0])).name || '') : ''; } catch {}
    const host = 'https://' + String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim() + '/';
    const title = game ? 'ادخل غرفة ' + (rn ? '«' + rn + '» · ' : '') + (GN[game] || game) + ' · الرمز ' + code : 'ادخل الغرفة ' + code + " · Amigo’s Games";
    const n = names.length ? [...rooms.get(names[0]).values()].filter(c => c.p && c.p.role !== 'watch').length : 0;
    const desc = (n ? n + ' لاعب بالغرفة الحين. ' : '') + 'اضغط الرابط وادخل على طول من الجوال، بدون تحميل.';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end('<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>' + H(title) + '</title><meta property="og:type" content="website"><meta property="og:site_name" content="Amigo’s Games"><meta property="og:title" content="' + H(title) + '"><meta property="og:description" content="' + H(desc) + '"><meta property="og:image" content="' + H(host) + 'og.png?v=18"><meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#f7b733"><meta http-equiv="refresh" content="0;url=' + H(to) + '"></head><body style="background:#0e1522"><script>location.replace(' + JSON.stringify(to) + ')</script></body></html>');
  } }
  if ((req.url || '').startsWith('/room-gate')) { // قبل الدخول: الغرفة محمية؟
    const u = new URL(req.url, 'http://x'), name = String(u.searchParams.get('room') || ''), pid = String(u.searchParams.get('pid') || ''), w = u.searchParams.get('w') === '1';
    const h = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const now = Date.now(), l = (finds.get('g' + ip) || []).filter(t => now - t < 60000);
    if (l.length >= 30) { res.writeHead(429, h); return res.end('{"need":"slow"}'); } l.push(now); finds.set('g' + ip, l);
    const room = rooms.get(name);
    if (!room || !/^[a-z0-9]{8,32}$/.test(pid)) { res.writeHead(200, h); return res.end('{"ok":true}'); }
    const why = gateWhy(room, name, pid, w, String(u.searchParams.get('pw') || '').slice(0, 40));
    res.writeHead(200, h); return res.end(JSON.stringify(why ? { need: why, q: (room.q || []).length, spec: !!(room.stream || cfgOf(room).spec) } : { ok: true }));
  }
  if ((req.url || '').startsWith('/find-room')) { // الدخول بكود الغرفة من الصفحة الرئيسية
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const now = Date.now(), l = (finds.get(ip) || []).filter(t => now - t < 60000);
    const h = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    if (l.length >= 20) { res.writeHead(429, h); return res.end('{"games":[]}'); }
    l.push(now); finds.set(ip, l);
    const code = new URL(req.url, 'http://x').searchParams.get('code') || '';
    const games = [];
    if (/^\d{4}$/.test(code)) for (const [name, room] of rooms) { const [g, c] = name.split('-'); if (c === code && [...room.values()].some(x => x.p && x.p.role === 'host')) games.push(g); }
    res.writeHead(200, h); return res.end(JSON.stringify({ games }));
  }
  if ((req.url || '').startsWith('/api/')) { accounts.handle(req, res).catch(e => { console.error(e); try { res.writeHead(500); res.end(); } catch {} }); return; }
  if (req.url === '/report' && req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' }); return res.end(); }
  if (req.url === '/report' && req.method === 'POST') {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const now = Date.now(), list = (reports.get(ip) || []).filter(t => now - t < 600000);
    let body = '';
    req.on('data', c => { body += c; if (body.length > 4000) req.destroy(); });
    req.on('end', () => {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*' }); res.end();
      if (list.length >= 10) return;
      list.push(now); reports.set(ip, list);
      let d; try { d = JSON.parse(body); } catch { return; }
      if (!d || typeof d !== 'object') return;
      const f = v => String(v ?? '').slice(0, 300);
      accounts.saveReport('question', { game: f(d.game), cat: f(d.cat), q: f(d.q), a: f(d.a), why: f(d.why) });
      log('REPORT_LOGS', 'بلاغ عن سؤال', { 'اللعبة': f(d.game), 'القسم': f(d.cat), 'السؤال': f(d.q), 'الجواب المسجّل': f(d.a), 'الملاحظة': f(d.why) || '—' });
    });
    return;
  }
  if ((req.url || '').startsWith('/health')) {
    accounts.keepAlive();
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    return res.end('ok');
  }
  let p; try { p = decodeURIComponent((req.url || '/').split('?')[0]); } catch { log('SECURITY_LOGS','Malformed URL'); res.writeHead(400); return res.end(); }
  if (p === '/' && req.method === 'GET') log('VISITOR_LOGS','Website page requested');
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) { log('SECURITY_LOGS','Blocked path'); res.writeHead(403); return res.end(); }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  getFile(file, (err, f) => {
    if (err) { if(err.code !== 'ENOENT' && err.code !== 'EISDIR') log('ERROR_LOGS','File read error',{code:err.code}); res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
    const ext = path.extname(file), rel = path.relative(PUBLIC, file).split(path.sep).join('/');
    // الملفات اللي ما تتغير كثير تنحفظ في الجوال، والصفحة نفسها تتحقق كل مرة (عشان التحديثات توصل على طول)
    const cache = /^fonts\//.test(rel) ? 'public, max-age=31536000, immutable' : /^(vendor|avatars)\//.test(rel) || /\.(png|ico|webp)$/.test(ext) || /^amigo-.*\.svg$/.test(rel) ? 'public, max-age=604800' : /^banks\//.test(rel) ? 'public, max-age=86400' : 'no-cache';
    const h = { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': cache, ETag: f.etag, Vary: 'Accept-Encoding' };
    if (rel === 'sw.js') h['Service-Worker-Allowed'] = '/';
    if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, h); return res.end(); }
    const ae = String(req.headers['accept-encoding'] || '');
    let body = f.data; if (f.br && /\bbr\b/.test(ae)) { body = f.br; h['Content-Encoding'] = 'br'; } else if (f.gz && /\bgzip\b/.test(ae)) { body = f.gz; h['Content-Encoding'] = 'gzip'; }
    h['Content-Length'] = body.length;
    res.writeHead(200, h); res.end(req.method === 'HEAD' ? undefined : body);
  });
});

// المضيف واحد بس: ما أحد يقدر يدّعي إنه المضيف وفيه مضيف ثاني بالغرفة (يمنع سرقة الغرفة)
function fixRole(room, pid, p) {
  if (!p || typeof p !== 'object') return p;
  if (p.role === 'host') { for (const [id, c] of room) if (id !== pid && c.p?.role === 'host') return { ...p, role: 'player' }; }
  if (p.role === 'lh') { for (const [id, c] of room) if (id !== pid && c.p?.role === 'lh') return { ...p, role: 'lp', L: undefined }; } // مضيف السهرة واحد بس
  if (p.role !== 'watch') { const cur = room.get(pid); if (cur && cur.p?.role === 'watch' && [...room.values()].filter(c => c.p?.role !== 'watch').length >= MAX_PEERS) return { ...p, role: 'watch' }; }
  return p;
}
// rooms: اسم الغرفة -> (رقم اللاعب -> { ws, p: حالته })
const rooms = new Map();
const MAX_MSG = 256 * 1024, MAX_ROOMS_PER_CLIENT = 16, MAX_PEERS = 32, MAX_WATCH = 200, MAX_WS_PER_IP = 40;

/* ---------- حماية الغرف (v1.7): كلمة مرور، موافقة، قفل، قائمة انتظار، مشاهدين، مضيف مساعد ---------- */
const DEF_CAP = { chess: 0 }; // 0 = بدون قائمة انتظار
function cfgOf(room) { if (!room.cfg) room.cfg = { pw: '', lock: false, appr: false, spec: true, cap: 0 }; if (!room.co) room.co = new Set(); if (!room.ok) room.ok = new Set(); if (!room.q) room.q = []; if (!room.knock) room.knock = new Map(); return room.cfg; }
const hostOf = room => { for (const [id, c] of room) if (c.p?.role === 'host') return id; return null; };
const isAdm = (room, pid) => { const c = room.get(pid); return !!c && (c.p?.role === 'host' || (room.co && room.co.has(pid) && c.p?.role === 'player')); };
const seats = room => [...room.values()].filter(c => c.p?.role !== 'watch').length;
const capOf = (room, name) => { const cf = cfgOf(room), g = name.split('-')[0]; const d = g in DEF_CAP ? DEF_CAP[g] : 20; return cf.cap > 0 ? cf.cap : d; };
// هل يقدر هالشخص يدخل؟ (null = يقدر)
function gateWhy(room, name, pid, watch, pw) {
  if (!room || room.has(pid) || !hostOf(room)) return null;
  const cf = cfgOf(room);
  if (cf.pw && !room.ok.has(pid)) { if (pw !== cf.pw) return 'pw'; room.ok.add(pid); }
  if (watch) return (room.stream || cf.spec) ? null : 'nospec';
  if (room.seat && room.seat.pid === pid && room.seat.until > Date.now()) return null;
  if (cf.lock) return 'lock';
  const cap = capOf(room, name); if (cap && seats(room) >= cap) return 'full';
  if (cf.appr && !room.adm?.has(pid)) return 'appr';
  return null;
}
function sendTo(ws, o) { if (ws && ws.readyState === 1) try { ws.send(JSON.stringify(o)); } catch {} }
function toAdmins(room, name, k, d) { for (const [id, c] of room) if (isAdm(room, id)) sendTo(c.ws, { t: 'rmsg', room: name, k, d }); }
function cfgOut(room, adm) { const cf = cfgOf(room); return { name: cf.name || '', lock: cf.lock, appr: cf.appr, spec: cf.spec, cap: cf.cap, hasPw: !!cf.pw, ...(adm ? { pw: cf.pw } : {}), co: [...room.co], q: room.q.length, reqs: adm ? [...room.knock].map(([id, k]) => ({ id, n: k.n })) : undefined }; }
function cfgBroadcast(room, name) { for (const [id, c] of room) sendTo(c.ws, { t: 'rmsg', room: name, k: 'cfg', d: cfgOut(room, isAdm(room, id)) }); }
function nextSeat(room, name) { // مكان فضى: أول واحد في الانتظار يدخل
  if (!room.q || !room.q.length) return;
  const cap = capOf(room, name); if (cap && seats(room) >= cap) return;
  while (room.q.length) { const w = room.q.shift(); if (w.ws && w.ws.readyState === 1) { room.seat = { pid: w.pid, until: Date.now() + 60000 }; sendTo(w.ws, { t: 'gate', room: name, why: 'seat' }); break; } }
  room.q.forEach((w, i) => sendTo(w.ws, { t: 'gate', room: name, why: 'queued', pos: i + 1 }));
  cfgBroadcast(room, name);
}

// الرقابة: كلمة مسيئة صريحة في الاسم أو الإجابات = باند مباشر (المضيف نفحص اسمه بس لأن حالته فيها إجابات الكل)
function presBad(p) { if (!p || typeof p !== 'object') return null; if (p.role === 'host') return F18.badIn({ n: p.n }); const { g, G, st, ...rest } = p; return F18.badIn(rest); }
const GRACE = 90000; // لو انقطع لاعب (أو قفل جواله)، نخلي مكانه محجوز دقيقة ونص عشان يرجع
// الغرف العامة تتحدث لحظياً: نرسل تنبيه للكل (مرة كل ثانية كحد أقصى) والصفحة تجيب القائمة
let pubPingT = null;
function pubPing() { if (pubPingT) return; pubPingT = setTimeout(() => { pubPingT = null; const s0 = '{"t":"pubrooms"}'; for (const c of wss.clients) if (c.readyState === 1 && !c._banned) try { c.send(s0); } catch {} }, 1000); }
function broadcast(name) {
  const room = rooms.get(name);
  if (!room) return;
  if (room.pub) pubPing();
  const list = [...room].map(([id, c]) => ({ id, p: c.p, ...(c.uid ? { u: c.uid } : {}) }));
  const msg = JSON.stringify({ t: 'peers', room: name, list });
  for (const c of room.values()) if (c.ws && c.ws.readyState === 1) c.ws.send(msg);
}
function drop(name, pid) {
  const room = rooms.get(name);
  if (!room || !room.has(pid)) return;
  const c = room.get(pid);
  if (c.timer) clearTimeout(c.timer);
  room.delete(pid);
  log('PLAYER_LEAVE','Player left',{room:name,player:c.p?.n||pid});
  if (room.size === 0) { if (room.pub) pubPing(); rooms.delete(name); bans.delete(name); forget(name); log('ROOM_DELETED','Room deleted',{room:name}); for (const w of (room.q || [])) sendTo(w.ws, { t: 'gate', room: name, why: 'closed' }); } else { broadcast(name); if (c.p?.role !== 'watch') nextSeat(room, name); }
}
function leave(ws, name) {
  const c = rooms.get(name)?.get(ws.pid);
  ws.rooms.delete(name);
  if (c && c.ws === ws) drop(name, ws.pid);
}
function away(ws, name) {
  const c = rooms.get(name)?.get(ws.pid);
  if (!c || c.ws !== ws) return;
  c.ws = null;
  c.timer = setTimeout(() => drop(name, ws.pid), GRACE);
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MSG });
F18.setWs(o => { const s0 = JSON.stringify(o); for (const c of wss.clients) if (c.readyState === 1) try { c.send(s0); } catch {} });
wss.on('connection', (ws, req) => {
  ws.pid = null;
  { const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(); ws.ip = ip; const n = (wsPerIp.get(ip) || 0) + 1; if (n > MAX_WS_PER_IP) { log('SECURITY_LOGS', 'Too many sockets from one IP'); try { ws.close(1008, 'busy'); } catch {} return; } wsPerIp.set(ip, n); ws.on('close', () => { const m = (wsPerIp.get(ip) || 1) - 1; if (m <= 0) wsPerIp.delete(ip); else wsPerIp.set(ip, m); }); }
  ws.hits = 0; ws.hitT = Date.now();
  ws.on('error', e=>log('ERROR_LOGS','WebSocket error',{code:e.code||'unknown'}));
  ws.rooms = new Set();
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => { const now = Date.now(); if (now - ws.hitT > 10000) { ws.hitT = now; ws.hits = 0; } if (++ws.hits > 400) { if (ws.hits === 401) log('SECURITY_LOGS', 'WebSocket flood'); if (ws.hits > 800) try { ws.terminate(); } catch {} return; } try { onMsg(raw); } catch (e) { console.error('ws message error', e); log('ERROR_LOGS', 'WebSocket handler error', { error: String(e && e.message).slice(0, 200) }); } });
  function onMsg(raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello' && typeof m.id === 'string' && /^[a-z0-9]{8,32}$/.test(m.id)) { ws.pid = m.id; const b = F18.bannedKey(['pid:' + m.id, 'ip:' + ws.ip]); if (b) { ws._banned = true; try { ws.send(JSON.stringify({ t: 'banned', why: 'انحظرت من الموقع: ' + (b.reason || '') })); } catch {} setTimeout(() => { try { ws.close(4003, 'banned'); } catch {} }, 300); } return; }
    if (ws._banned) return;
    if (m.t === 'auth') { if (typeof m.token !== 'string' || !m.token) return setUid(ws, null); accounts.wsUser(m.token).then(u => { if (ws.readyState === 1) setUid(ws, u ? u.id : null); }).catch(() => {}); return; }
    if (!ws.pid || typeof m.room !== 'string' || !/^[a-z0-9][a-z0-9_.-]{0,47}$/.test(m.room)) return;
    if (m.t === 'join') {
      if (!ws.rooms.has(m.room) && ws.rooms.size >= MAX_ROOMS_PER_CLIENT) return;
      if (bans.get(m.room)?.has(ws.pid)) { try { ws.send(JSON.stringify({ t: 'kicked', room: m.room })); } catch {} return; }
      if (!rooms.has(m.room)) { rooms.set(m.room, new Map()); log('ROOM_CREATED','Room created',{room:m.room}); try { F17.countRoom(m.room.split('-')[0]); } catch {} }
      const room = rooms.get(m.room);
      const old = room.get(ws.pid);
      const wantWatch = m.p && m.p.role === 'watch';
      { const why = gateWhy(room, m.room, ws.pid, wantWatch, String(m.pw || '').slice(0, 40)); if (why) { sendTo(ws, { t: 'gate', room: m.room, why, q: room.q ? room.q.length : 0 }); return; } }
      if (room.seat && room.seat.pid === ws.pid) room.seat = null;
      if (!old) { const nP = [...room.values()].filter(c => c.p?.role !== 'watch').length, nW = room.size - nP;
        if (wantWatch ? (!(room.stream || cfgOf(room).spec) || nW >= MAX_WATCH) : nP >= MAX_PEERS) { try { ws.send(JSON.stringify({ t: 'full', room: m.room })); } catch {} return; } }
      if (old && old.timer) clearTimeout(old.timer);
      if (old && old.ws && old.ws !== ws) { try { old.ws.rooms.delete(m.room); } catch {} }
      { const hit = presBad(m.p); if (hit) { ws._ip = ws.ip; F18.autoBan(ws, hit, 'اسم اللاعب'); return; } }
      const p = fixRole(room, ws.pid, cleanPres((m.p && typeof m.p === 'object' && Object.keys(m.p).length) ? m.p : (old ? old.p : {})));
      room.set(ws.pid, { ws, p, uid: ws.uid || null });
      ws.rooms.add(m.room);
      if (!old) log('PLAYER_JOIN','Player joined',{room:m.room,player:p.n||ws.pid});
      state(m.room,p);
      broadcast(m.room);
    } else if (m.t === 'visual-reaction') {
      const room=rooms.get(m.room), me=room?.get(ws.pid);
      const allowed=['laugh','fire','clap','wow','heart','st-happy','st-sad','st-cool','st-shock'];
      if(!me||me.ws!==ws||!(['host','player'].includes(me.p?.role)||(me.p?.role==='watch'&&(room.stream||cfgOf(room).spec)))||!allowed.includes(m.key))return;
      const now=Date.now();if(now-(ws.lastVisualReaction||0)<1200)return;ws.lastVisualReaction=now;
      const msg=JSON.stringify({t:'visual-reaction',room:m.room,key:m.key,name:String(me.p?.n||'لاعب').slice(0,16)});
      for(const c of room.values())if(c.ws?.readyState===1)c.ws.send(msg);
    } else if (m.t === 'rmsg') {
      // رسائل الغرفة: شات، نقل للعبة ثانية، غرفة عامة
      const room = rooms.get(m.room), me = room?.get(ws.pid);
      if (!me || me.ws !== ws || !['host', 'player', 'watch'].includes(me.p?.role)) return;
      if (me.p.role === 'watch' && m.k !== 'chat') return;
      const now = Date.now(), name = String(me.p?.n || 'لاعب').slice(0, 16);
      let d = null;
      if (m.k === 'chat') {
        { const hit = F18.badIn(String(m.d && m.d.t || '')); if (hit) { ws._ip = ws.ip; F18.autoBan(ws, hit, 'الشات'); return; } }
        const t = cleanText(String(m.d && m.d.t || '').trim().slice(0, 200)).trim();
        ws.chatHits = (ws.chatHits || []).filter(x => now - x < 10000);
        if (!t || ws.chatHits.length >= 6 || now - (ws.lastChat || 0) < 700) { try { ws.send(JSON.stringify({ t: 'rmsg', room: m.room, k: 'slow' })); } catch {} return; }
        ws.chatHits.push(now); ws.lastChat = now; d = { t, e: m.d && m.d.e ? 1 : 0 };
      } else if (m.k === 'move' && me.p.role === 'host') {
        const g = String(m.d && m.d.g || ''), c = String(m.d && m.d.c || '');
        if (!/^[a-z]{2,10}$/.test(g) || !/^\d{4}$/.test(c)) return; d = { g, c };
      } else if (m.k === 'cfg' && isAdm(room, ws.pid)) { // إعدادات الحماية
        const cf = cfgOf(room), d0 = m.d || {};
        if ('pw' in d0) cf.pw = String(d0.pw || '').replace(/\s/g, '').slice(0, 20);
        if ('lock' in d0) cf.lock = !!d0.lock;
        if ('appr' in d0) { cf.appr = !!d0.appr; if (!cf.appr) { for (const [id, k] of room.knock) { room.adm = room.adm || new Set(); room.adm.add(id); sendTo(k.ws, { t: 'gate', room: m.room, why: 'admitted' }); } room.knock.clear(); } }
        if ('spec' in d0) cf.spec = !!d0.spec;
        if ('name' in d0) { const nm0 = cleanText(String(d0.name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 30)); const hit = F18.badIn(nm0); if (hit) { ws._ip = ws.ip; F18.autoBan(ws, hit, 'اسم الغرفة'); return; } cf.name = nm0; if (room.pub) pubPing(); }
        if ('cap' in d0) { const c0 = Math.round(Number(d0.cap) || 0); cf.cap = c0 >= 2 && c0 <= MAX_PEERS ? c0 : 0; }
        if (!cf.lock) nextSeat(room, m.room);
        cfgBroadcast(room, m.room); return;
      } else if (m.k === 'co' && me.p.role === 'host') { // المضيف المساعد
        const id = String(m.d && m.d.id || ''), c0 = room.get(id); cfgOf(room);
        if (!c0 || id === ws.pid || c0.p?.role !== 'player') return;
        if (m.d.on) room.co.add(id); else room.co.delete(id);
        sendTo(c0.ws, { t: 'rmsg', room: m.room, k: 'co-me', d: { on: !!m.d.on } });
        cfgBroadcast(room, m.room); return;
      } else if (m.k === 'admit' && isAdm(room, ws.pid)) { // قبول أو رفض طلب دخول
        const id = String(m.d && m.d.id || ''), k = cfgOf(room) && room.knock.get(id); if (!k) return;
        room.knock.delete(id);
        if (m.d.ok) { room.adm = room.adm || new Set(); room.adm.add(id); sendTo(k.ws, { t: 'gate', room: m.room, why: 'admitted' }); }
        else sendTo(k.ws, { t: 'gate', room: m.room, why: 'rejected' });
        cfgBroadcast(room, m.room); return;
      } else if (m.k === 'pub' && isAdm(room, ws.pid)) {
        room.pub = m.d && m.d.on ? { on: true, at: now } : null; d = { on: !!room.pub }; pubPing();
      } else if (m.k === 'stream' && me.p.role === 'host') {
        room.stream = m.d && m.d.on ? { on: true, at: now } : null; d = { on: !!room.stream };
      } else if (m.k === 'state' ) { // يرجّع حالة الغرفة (عامة/ستريمر) للي دخل جديد
        try { ws.send(JSON.stringify({ t: 'rmsg', room: m.room, k: 'state', d: { pub: !!room.pub, stream: !!room.stream, cfg: cfgOut(room, isAdm(room, ws.pid)) } })); } catch {} return;
      } else return;
      const msg = JSON.stringify({ t: 'rmsg', room: m.room, k: m.k, d, from: ws.pid, name, at: now, ...(me.p.role === 'watch' ? { w: 1 } : {}) });
      for (const c of room.values()) if (c.ws && c.ws.readyState === 1) c.ws.send(msg);
    } else if (m.t === 'pres') {
      const c = rooms.get(m.room)?.get(ws.pid);
      if (!c || c.ws !== ws || !m.p || typeof m.p !== 'object') return;
      { const hit = presBad(m.p); if (hit) { ws._ip = ws.ip; F18.autoBan(ws, hit, 'داخل لعبة ' + m.room.split('-')[0]); return; } }
      c.p = fixRole(rooms.get(m.room), ws.pid, cleanPres(m.p));
      state(m.room,c.p);
      broadcast(m.room);
    } else if (m.t === 'to') {
      // رسالة خاصة للاعب واحد (مثل دوره السري)
      const c = rooms.get(m.room)?.get(String(m.to));
      { const mc = rooms.get(m.room)?.get(ws.pid); if (!mc || mc.ws !== ws || mc.p?.role === 'watch') return; }
      { const now = Date.now(); ws.toHits = (ws.toHits || []).filter(x => now - x < 5000); if (ws.toHits.length >= 60) return; ws.toHits.push(now); }
      if (c && c.ws && c.ws.readyState === 1) c.ws.send(JSON.stringify({ t: 'priv', room: m.room, from: ws.pid, d: m.d }));
    } else if (m.t === 'knock') {
      // طلب دخول (غرفة بموافقة) أو انتظار مكان (غرفة مليانة)
      const room = rooms.get(m.room); if (!room || !hostOf(room)) { sendTo(ws, { t: 'gate', room: m.room, why: 'closed' }); return; }
      cfgOf(room); const n = String(cleanPres({ n: String(m.n || 'لاعب') }).n || 'لاعب').slice(0, 16);
      if (bans.get(m.room)?.has(ws.pid)) { sendTo(ws, { t: 'kicked', room: m.room }); return; }
      if (m.k === 'q') { room.q = room.q.filter(w => w.pid !== ws.pid && w.ws && w.ws.readyState === 1); if (room.q.length >= 30) { sendTo(ws, { t: 'gate', room: m.room, why: 'qfull' }); return; } room.q.push({ pid: ws.pid, ws, n }); sendTo(ws, { t: 'gate', room: m.room, why: 'queued', pos: room.q.length }); cfgBroadcast(room, m.room); nextSeat(room, m.room); return; }
      if (m.k === 'unq') { room.q = room.q.filter(w => w.pid !== ws.pid); room.knock.delete(ws.pid); cfgBroadcast(room, m.room); return; }
      if (room.knock.size >= 30) { sendTo(ws, { t: 'gate', room: m.room, why: 'busy' }); return; }
      room.knock.set(ws.pid, { ws, n }); sendTo(ws, { t: 'gate', room: m.room, why: 'knocked' });
      toAdmins(room, m.room, 'req', { id: ws.pid, n }); cfgBroadcast(room, m.room);
    } else if (m.t === 'kick') {
      // طرد لاعب: يقبله السيرفر من المضيف أو المضيف المساعد
      const room = rooms.get(m.room), me = room?.get(ws.pid), to = String(m.to || '');
      if (!me || me.ws !== ws || !isAdm(room, ws.pid) || to === ws.pid) return;
      const c = room.get(to);
      if (!c || c.p?.role === 'host' || (me.p?.role !== 'host' && room.co?.has(to))) return;
      room.co?.delete(to); room.adm?.delete(to); room.ok?.delete(to);
      if (!bans.has(m.room)) bans.set(m.room, new Set());
      bans.get(m.room).add(to);
      if (c.ws && c.ws.readyState === 1) { try { c.ws.send(JSON.stringify({ t: 'kicked', room: m.room })); } catch {} c.ws.rooms.delete(m.room); }
      log('PLAYER_LEAVE', 'Player kicked', { room: m.room, player: c.p?.n || to });
      drop(m.room, to);
    } else if (m.t === 'leave') {
      leave(ws, m.room);
    }
  }
  ws.on('close', () => { for (const name of [...ws.rooms]) away(ws, name); if (ws.uid) { const u = ws.uid; ws.rooms = new Set(); setUid(ws, null); } });
});

// نتأكد إن الاتصالات حية
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 25000);

server.listen(PORT, () => { console.log(`Amigo’s Games شغال على http://localhost:${PORT}`); log('WEBSITE_LOGS','Website server online'); log('DEPLOYMENT_LOGS','Server process started',{commit:process.env.RENDER_GIT_COMMIT||'local'}); });
