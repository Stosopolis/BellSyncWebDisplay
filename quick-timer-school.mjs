import {liveClass} from './agenda/classroom-model.mjs';
// Use the resolved current segment, including lunch splits and timing overrides.
export function remainingClass(context){
 if(!context || context.lunchUnresolved)return null;
 const {snapshot,now}=context;
 const current=liveClass(snapshot,now);
 if(!current || snapshot.status!=='scheduled' || snapshot.countdownTarget!==current.endAt)return null;
 const ms=current.endAt-now;
 return Number.isFinite(ms)&&ms>=1000?ms:null;
}
export function requestedOverrun(context,milliseconds){const available=remainingClass(context);return available!==null&&milliseconds>available;}
export function timerURL(search){return new URLSearchParams(search).get('view')==='timer';}
