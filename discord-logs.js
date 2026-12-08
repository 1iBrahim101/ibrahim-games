const queues = new Map();
const clean = (v) => String(v ?? '').replace(/[\r\n]/g,' ').slice(0,160);
function log(key, title, fields={}) {
 require('./live-stats').event(key,fields.room);
 const url=process.env[key]; if(!url || !/^https:\/\/discord\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(url)) return;
 let q=queues.get(key); if(!q){q={items:[],busy:false};queues.set(key,q)}
 if(q.items.length>=100)return;
 q.items.push({username:"Amigo's Logs",allowed_mentions:{parse:[]},embeds:[{title,color:0x5865f2,timestamp:new Date().toISOString(),fields:Object.entries(fields).map(([name,value])=>({name,value:clean(value)||'—'}))}]});
 if(!q.busy) void drain();
 async function drain(){q.busy=true;while(q.items.length){try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(q.items[0]),signal:AbortSignal.timeout(8000)});if(r.status===429){const j=await r.json();await new Promise(r=>setTimeout(r,Math.min(60000,Math.max(1000,(j.retry_after||1)*1000))));continue}if(!r.ok)console.warn('Discord log failed',key,r.status)}catch{console.warn('Discord log connection failed',key)}q.items.shift();await new Promise(r=>setTimeout(r,500))}q.busy=false}
}
const matches=new Map();
function state(room,p,actor={}){if(p?.role!=='host'||!p.g||typeof p.g!=='object')return;const g=p.g;const game=room.split('-')[0];const phase=g.ph;if(typeof phase!=='string')return;const idle=phase==='lobby'||phase==='wait';const end=phase==='end'||(game==='phone'&&phase==='reveal')||(game==='chess'&&!!g.res);let prev=matches.get(room);if(idle&&!end){matches.set(room,{active:false,ended:false});return}if(!prev){prev={active:false,ended:false};matches.set(room,prev)}if(!prev.active){prev.active=true;log('GAME_STARTED','Game started',{room,game,...actor})}if(!end||prev.ended)return;prev.ended=true;log('GAME_ENDED','Game ended',{room,game,...actor});const scores=Array.isArray(g.pl)?g.pl.filter(x=>x&&typeof x.s==='number'&&Number.isFinite(x.s)).slice(0,32).sort((a,b)=>b.s-a.s):[];let winner=typeof g.win==='string'?g.win:'';if(game==='chess')winner=typeof g.res==='string'?g.res:'';if(!winner&&scores.length)winner=scores.filter(x=>x.s===scores[0].s).map(x=>clean(x.n)).join(', ');if(winner)log('WINNER_LOGS','Reported winner',{room,winner,...actor});log('GAME_RESULTS','Host-reported results',{room,...actor,winner:winner||'No winner reported',scores:scores.map(x=>`${clean(x.n)}: ${x.s}`).join(' | ')||'No numeric scores'});}
module.exports={log,state,forget:room=>matches.delete(room)};
