export const KEY='bellsync.webDisplay.quickTimer.v1';
export function parseDuration(text){
 const s=String(text).trim().toLowerCase().replace(/\s+timer$/,'');let seconds=0;
 if(/^\d+(?:\.\d+)?$/.test(s))seconds=Number(s)*60;
 else if(/^\d+:\d{2}(?::\d{2})?$/.test(s)){
 const p=s.split(':').map(Number);if(p.slice(1).some(n=>n>59))throw Error('Use seconds and minutes from 00 to 59.');seconds=p.reduce((a,b)=>a*60+b,0);
 }else{
 const re=/(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)/g;let end=0,seen=new Set(),match;
 while((match=re.exec(s))){if(s.slice(end,match.index).trim())throw Error('Use a duration such as 15 minutes or 1h 20m.');const unit=match[2][0];if(seen.has(unit))throw Error('Use each time unit once.');seen.add(unit);seconds+=Number(match[1])*({h:3600,m:60,s:1}[unit]);end=re.lastIndex;}
 if(!seen.size||s.slice(end).trim())throw Error('Use a duration such as 15 minutes or 1h 20m.');
 }
 if(!Number.isFinite(seconds)||seconds<1||seconds>86400||!Number.isInteger(seconds))throw Error('Enter 1 second to 24 hours, in whole seconds.');return seconds*1000;
}
export function remaining(s,now){return s.status==='running'?Math.max(0,s.deadline-now):s.remaining;}
export function transition(s,action,now,value){
 const r=remaining(s,now);
 if(action==='start')return {status:'running',duration:value,remaining:value,deadline:now+value};
 if(action==='stop')return {...s,status:'idle',remaining:s.duration,deadline:null};
 if(action==='reset')return {...s,status:'paused',remaining:s.duration,deadline:null};
 if(action==='tick'&&s.status==='running'&&!r)return {...s,status:'complete',remaining:0,deadline:null};
 if(action==='pause'&&s.status==='running')return {...s,status:r?'paused':'complete',remaining:r,deadline:null};
 if(action==='resume'&&s.status==='paused')return {...s,status:'running',deadline:now+r};
 if(action==='add'&&['running','paused'].includes(s.status))return {...s,remaining:r+value,deadline:s.status==='running'?now+r+value:null};
 return s;
}
export function restore(raw,now){try{const s=JSON.parse(raw);if(!['idle','running','paused','complete'].includes(s.status)||!Number.isFinite(s.duration)||s.duration<1000||s.duration>86400000||!Number.isFinite(s.remaining)||s.remaining<0||s.remaining>604800000||(s.status==='running'&&!Number.isFinite(s.deadline)))return null;return transition(s,'tick',now);}catch{return null;}}
export function clock(ms){const n=Math.ceil(ms/1000),h=Math.floor(n/3600),m=Math.floor(n%3600/60),s=String(n%60).padStart(2,'0');return h?`${h}:${String(m).padStart(2,'0')}:${s}`:`${m}:${s}`;}
