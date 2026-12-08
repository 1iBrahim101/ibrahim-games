// iBrahim Games — سيرفر بسيط يعرض الموقع ويربط اللاعبين ببعض (غرف + حالة كل لاعب)
// التشغيل: npm install ثم npm start
const http = require('http');
const {log,state,forget}=require('./discord-logs');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  if ((req.url || '').startsWith('/health')) {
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
const MAX_MSG = 16 * 1024, MAX_ROOMS_PER_CLIENT = 16, MAX_PEERS = 32;

const GRACE = 60000; // لو انقطع لاعب، نخلي مكانه محجوز دقيقة عشان يرجع
function broadcast(name) {
  const room = rooms.get(name);
  if (!room) return;
  const list = [...room].map(([id, c]) => ({ id, p: c.p }));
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
  if (room.size === 0) { rooms.delete(name); forget(name); log('ROOM_DELETED','Room deleted',{room:name}); } else broadcast(name);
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
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello' && typeof m.id === 'string' && /^[a-z0-9]{8,32}$/.test(m.id)) { ws.pid = m.id; return; }
    if (!ws.pid || typeof m.room !== 'string' || !/^[a-z0-9][a-z0-9_.-]{0,47}$/.test(m.room)) return;
    if (m.t === 'join') {
      if (!ws.rooms.has(m.room) && ws.rooms.size >= MAX_ROOMS_PER_CLIENT) return;
      if (!rooms.has(m.room)) { rooms.set(m.room, new Map()); log('ROOM_CREATED','Room created',{room:m.room}); }
      const room = rooms.get(m.room);
      const old = room.get(ws.pid);
      if (!old && room.size >= MAX_PEERS) return;
      if (old && old.timer) clearTimeout(old.timer);
      if (old && old.ws && old.ws !== ws) { try { old.ws.rooms.delete(m.room); } catch {} }
      const p = (m.p && typeof m.p === 'object' && Object.keys(m.p).length) ? m.p : (old ? old.p : {});
      room.set(ws.pid, { ws, p });
      ws.rooms.add(m.room);
      if (!old) log('PLAYER_JOIN','Player joined',{room:m.room,player:p.n||ws.pid});
      state(m.room,p);
      broadcast(m.room);
    } else if (m.t === 'pres') {
      const c = rooms.get(m.room)?.get(ws.pid);
      if (!c || c.ws !== ws || !m.p || typeof m.p !== 'object') return;
      c.p = m.p;
      state(m.room,c.p);
      broadcast(m.room);
    } else if (m.t === 'to') {
      // رسالة خاصة للاعب واحد (مثل دوره السري)
      const c = rooms.get(m.room)?.get(String(m.to));
      if (!rooms.get(m.room)?.has(ws.pid)) return;
      if (c && c.ws && c.ws.readyState === 1) c.ws.send(JSON.stringify({ t: 'priv', room: m.room, from: ws.pid, d: m.d }));
    } else if (m.t === 'leave') {
      leave(ws, m.room);
    }
  });
  ws.on('close', () => { for (const name of [...ws.rooms]) away(ws, name); });
});

// نتأكد إن الاتصالات حية
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 25000);

server.listen(PORT, () => { console.log(`iBrahim Games شغال على http://localhost:${PORT}`); log('WEBSITE_LOGS','Website server online'); log('DEPLOYMENT_LOGS','Server process started',{commit:process.env.RENDER_GIT_COMMIT||'local'}); });
