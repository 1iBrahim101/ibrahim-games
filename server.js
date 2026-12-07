// iBrahim Games — سيرفر بسيط يعرض الموقع ويربط اللاعبين ببعض (غرف + حالة كل لاعب)
// التشغيل: npm install ثم npm start
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  if ((req.url || '').startsWith('/health')) {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    return res.end('ok');
  }
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

// rooms: اسم الغرفة -> (رقم اللاعب -> { ws, p: حالته })
const rooms = new Map();
const MAX_MSG = 16 * 1024, MAX_ROOMS_PER_CLIENT = 16, MAX_PEERS = 32;

function broadcast(name) {
  const room = rooms.get(name);
  if (!room) return;
  const list = [...room].map(([id, c]) => ({ id, p: c.p }));
  const msg = JSON.stringify({ t: 'peers', room: name, list });
  for (const c of room.values()) if (c.ws.readyState === 1) c.ws.send(msg);
}
function leave(ws, name) {
  const room = rooms.get(name);
  if (!room || !room.has(ws.pid)) return;
  room.delete(ws.pid);
  ws.rooms.delete(name);
  if (room.size === 0) rooms.delete(name); else broadcast(name);
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MSG });
wss.on('connection', ws => {
  ws.pid = null;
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
      if (!rooms.has(m.room)) rooms.set(m.room, new Map());
      const room = rooms.get(m.room);
      if (!room.has(ws.pid) && room.size >= MAX_PEERS) return;
      room.set(ws.pid, { ws, p: (m.p && typeof m.p === 'object') ? m.p : {} });
      ws.rooms.add(m.room);
      broadcast(m.room);
    } else if (m.t === 'pres') {
      const c = rooms.get(m.room)?.get(ws.pid);
      if (!c || !m.p || typeof m.p !== 'object') return;
      c.p = m.p;
      broadcast(m.room);
    } else if (m.t === 'leave') {
      leave(ws, m.room);
    }
  });
  ws.on('close', () => { for (const name of [...ws.rooms]) leave(ws, name); });
});

// نتأكد إن الاتصالات حية
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 25000);

server.listen(PORT, () => console.log(`iBrahim Games شغال على http://localhost:${PORT}`));
