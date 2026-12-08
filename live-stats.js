const fs = require('fs');
const path = require('path');
const file = path.join(__dirname,'live-stats-data.json');
const active = new Set();
let data={visits:0,completed:0,peak:0,games:{}};
try {data=JSON.parse(fs.readFileSync(file,'utf8'));} catch {}
function save(){try{fs.writeFileSync(file+'.tmp',JSON.stringify(data));fs.renameSync(file+'.tmp',file);}catch(e){console.error('stats save',e.message);}}
function visit(){data.visits++;save();}
function event(key,room){if(!room)return;const game=room.split('-')[0];if(key==='GAME_STARTED')active.add(room);if(key==='GAME_ENDED'){active.delete(room);data.completed++;data.games[game]=(data.games[game]||0)+1;save();}if(key==='ROOM_DELETED')active.delete(room);}
function snapshot(rooms,wss,online){const players=new Set(), games={};let count=0;for(const [name,room] of rooms){const game=name.split('-')[0];const ids=[...room].filter(([,c])=>c.ws?.readyState===1);if(!ids.length)continue;count++;const g=games[game]??={rooms:0,players:0,completed:data.games[game]||0};g.rooms++;g.players+=ids.length;for(const [id,c] of ids)players.add(c.uid||id);}if(players.size>data.peak){data.peak=players.size;save();}return {version:1,players:players.size,rooms:count,connections:[...wss.clients].filter(w=>w.readyState===1).length,onlineAccounts:online.size,activeMatches:active.size,visits:data.visits,completed:data.completed,peak:data.peak,games,completedByGame:data.games};}
module.exports={visit,event,snapshot};
