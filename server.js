// Amigo’s Games — سيرفر بسيط يعرض الموقع ويربط اللاعبين ببعض (غرف + حالة كل لاعب)
// التشغيل: npm install ثم npm start
const http = require('http');
const {log,state,forget}=require('./discord-logs');
const accounts=require('./accounts');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
// لو صار خطأ غير متوقع، نسجله بدل ما يطيح السيرفر وتنقطع كل الغرف
process.on('uncaughtException', e => { console.error('uncaught', e); try { log('ERROR_LOGS', 'Uncaught exception', { error: String(e && e.message).slice(0, 200) }); } catch {} });
process.on('unhandledRejection', e => { console.error('unhandled', e); try { log('ERROR_LOGS', 'Unhandled rejection', { error: String(e && e.message).slice(0, 200) }); } catch {} });
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8' };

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
accounts.setRealtime({ push: pushTo, isOnline: uid => online.has(uid) });
const bans = new Map(); // اسم الغرفة -> أرقام اللاعبين المطرودين
const reports = new Map();
const finds = new Map();
const reserved = new Map(); // أكواد محجوزة لمضيفين قاعدين ينشئون غرفهم // IP -> أوقات البحث عن غرفة
setInterval(() => { const n = Date.now(); for (const [k, l] of finds) if (!l.some(t => n - t < 60000)) finds.delete(k); }, 300000).unref(); // IP -> أوقات البلاغات
const server = http.createServer((req, res) => {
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
      out.push({ game, code, n, host: String(host.p.n || 'لاعب').slice(0, 16), at: room.pub.at });
    }
    out.sort((a, b) => b.at - a.at);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ rooms: out.slice(0, 40) }));
  }
  { const mr = /^\/r\/(\d{4})\/?$/.exec((req.url || '').split('?')[0]); if (mr) { // رابط دعوة قصير
    const code = mr[1], names = [...rooms.keys()].filter(n => n.split('-')[1] === code && [...rooms.get(n).values()].some(c => c.p && c.p.role === 'host'));
    const game = names.length ? names[0].split('-')[0] : '';
    res.writeHead(302, { Location: '/?join=' + code + (game ? '#' + game : '') }); return res.end();
  } }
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
  fs.readFile(file, (err, data) => {
    if (err) { if(err.code !== 'ENOENT') log('ERROR_LOGS','File read error',{code:err.code}); res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

// rooms: اسم الغرفة -> (رقم اللاعب -> { ws, p: حالته })
const rooms = new Map();
const MAX_MSG = 256 * 1024, MAX_ROOMS_PER_CLIENT = 16, MAX_PEERS = 32;

const GRACE = 90000; // لو انقطع لاعب (أو قفل جواله)، نخلي مكانه محجوز دقيقة ونص عشان يرجع
function broadcast(name) {
  const room = rooms.get(name);
  if (!room) return;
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
  if (room.size === 0) { rooms.delete(name); bans.delete(name); forget(name); log('ROOM_DELETED','Room deleted',{room:name}); } else broadcast(name);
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
wss.on('connection', ws => {
  ws.pid = null;
  ws.on('error', e=>log('ERROR_LOGS','WebSocket error',{code:e.code||'unknown'}));
  ws.rooms = new Set();
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => { try { onMsg(raw); } catch (e) { console.error('ws message error', e); log('ERROR_LOGS', 'WebSocket handler error', { error: String(e && e.message).slice(0, 200) }); } });
  function onMsg(raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello' && typeof m.id === 'string' && /^[a-z0-9]{8,32}$/.test(m.id)) { ws.pid = m.id; return; }
    if (m.t === 'auth') { if (typeof m.token !== 'string' || !m.token) return setUid(ws, null); accounts.wsUser(m.token).then(u => { if (ws.readyState === 1) setUid(ws, u ? u.id : null); }).catch(() => {}); return; }
    if (!ws.pid || typeof m.room !== 'string' || !/^[a-z0-9][a-z0-9_.-]{0,47}$/.test(m.room)) return;
    if (m.t === 'join') {
      if (!ws.rooms.has(m.room) && ws.rooms.size >= MAX_ROOMS_PER_CLIENT) return;
      if (bans.get(m.room)?.has(ws.pid)) { try { ws.send(JSON.stringify({ t: 'kicked', room: m.room })); } catch {} return; }
      if (!rooms.has(m.room)) { rooms.set(m.room, new Map()); log('ROOM_CREATED','Room created',{room:m.room}); }
      const room = rooms.get(m.room);
      const old = room.get(ws.pid);
      if (!old && room.size >= MAX_PEERS) return;
      if (old && old.timer) clearTimeout(old.timer);
      if (old && old.ws && old.ws !== ws) { try { old.ws.rooms.delete(m.room); } catch {} }
      const p = cleanPres((m.p && typeof m.p === 'object' && Object.keys(m.p).length) ? m.p : (old ? old.p : {}));
      room.set(ws.pid, { ws, p, uid: ws.uid || null });
      ws.rooms.add(m.room);
      if (!old) log('PLAYER_JOIN','Player joined',{room:m.room,player:p.n||ws.pid});
      state(m.room,p);
      broadcast(m.room);
    } else if (m.t === 'visual-reaction') {
      const room=rooms.get(m.room), me=room?.get(ws.pid);
      const allowed=['laugh','fire','clap','wow','heart','st-happy','st-sad','st-cool','st-shock'];
      if(!me||me.ws!==ws||!['host','player'].includes(me.p?.role)||!allowed.includes(m.key))return;
      const now=Date.now();if(now-(ws.lastVisualReaction||0)<1200)return;ws.lastVisualReaction=now;
      const msg=JSON.stringify({t:'visual-reaction',room:m.room,key:m.key,name:String(me.p?.n||'لاعب').slice(0,16)});
      for(const c of room.values())if(c.ws?.readyState===1)c.ws.send(msg);
    } else if (m.t === 'rmsg') {
      // رسائل الغرفة: شات، نقل للعبة ثانية، غرفة عامة
      const room = rooms.get(m.room), me = room?.get(ws.pid);
      if (!me || me.ws !== ws || !['host', 'player'].includes(me.p?.role)) return;
      const now = Date.now(), name = String(me.p?.n || 'لاعب').slice(0, 16);
      let d = null;
      if (m.k === 'chat') {
        const t = cleanText(String(m.d && m.d.t || '').trim().slice(0, 200)).trim();
        ws.chatHits = (ws.chatHits || []).filter(x => now - x < 10000);
        if (!t || ws.chatHits.length >= 6 || now - (ws.lastChat || 0) < 700) { try { ws.send(JSON.stringify({ t: 'rmsg', room: m.room, k: 'slow' })); } catch {} return; }
        ws.chatHits.push(now); ws.lastChat = now; d = { t, e: m.d && m.d.e ? 1 : 0 };
      } else if (m.k === 'move' && me.p.role === 'host') {
        const g = String(m.d && m.d.g || ''), c = String(m.d && m.d.c || '');
        if (!/^[a-z]{2,10}$/.test(g) || !/^\d{4}$/.test(c)) return; d = { g, c };
      } else if (m.k === 'pub' && me.p.role === 'host') {
        room.pub = m.d && m.d.on ? { on: true, at: now } : null; d = { on: !!room.pub };
      } else return;
      const msg = JSON.stringify({ t: 'rmsg', room: m.room, k: m.k, d, from: ws.pid, name, at: now });
      for (const c of room.values()) if (c.ws && c.ws.readyState === 1) c.ws.send(msg);
    } else if (m.t === 'pres') {
      const c = rooms.get(m.room)?.get(ws.pid);
      if (!c || c.ws !== ws || !m.p || typeof m.p !== 'object') return;
      c.p = cleanPres(m.p);
      state(m.room,c.p);
      broadcast(m.room);
    } else if (m.t === 'to') {
      // رسالة خاصة للاعب واحد (مثل دوره السري)
      const c = rooms.get(m.room)?.get(String(m.to));
      if (!rooms.get(m.room)?.has(ws.pid)) return;
      { const now = Date.now(); ws.toHits = (ws.toHits || []).filter(x => now - x < 5000); if (ws.toHits.length >= 60) return; ws.toHits.push(now); }
      if (c && c.ws && c.ws.readyState === 1) c.ws.send(JSON.stringify({ t: 'priv', room: m.room, from: ws.pid, d: m.d }));
    } else if (m.t === 'kick') {
      // طرد لاعب: يقبله السيرفر من المضيف بس
      const room = rooms.get(m.room), me = room?.get(ws.pid), to = String(m.to || '');
      if (!me || me.ws !== ws || me.p?.role !== 'host' || to === ws.pid) return;
      const c = room.get(to);
      if (!c || c.p?.role === 'host') return;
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
