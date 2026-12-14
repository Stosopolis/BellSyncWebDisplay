import assert from 'node:assert/strict';
import fs from 'node:fs';
import {wshsShared} from '../wshs.mjs';
import {remainingClass,requestedOverrun,timerURL} from '../quick-timer-school.mjs';
import {transition,remaining,restore} from '../quick-timer-model.mjs';
import {nativeConfigurations,inspectNativeImport} from '../profile-store.mjs';
import {timelineFor,zonedTimestamp} from '../display-core.mjs';
import {scheduleSnapshot} from '../schedule-presentation.mjs';
const read=p=>JSON.parse(fs.readFileSync(new URL(p,import.meta.url)));
const config=nativeConfigurations(inspectNativeImport(wshsShared(read('../public/builtins/wshs/wshs.json'))))[0];
let checks=0;
for(const date of ['2026-11-09','2026-11-11','2026-11-12','2026-12-15','2026-12-16','2027-05-20']){
 const timeline=timelineFor(config,date);
 for(const e of timeline.events){
  const now=e.startAt+1000;if(now>=e.endAt)continue;
  const snapshot=scheduleSnapshot(config,now),context={now,snapshot,lunchUnresolved:false};
  const available=remainingClass(context);
  if(available!==null){assert.equal(available,e.endAt-now);assert(requestedOverrun(context,available+1));assert(!requestedOverrun(context,available));assert.equal(remainingClass({...context,lunchUnresolved:true}),null);}
  if(['lunch','passing'].includes(e.kind)||e.periodID==='break')assert.equal(available,null);
  const timer=transition({},'start',now,86400000),before=JSON.stringify(timer);
  scheduleSnapshot(config,e.endAt+1000);assert.equal(JSON.stringify(timer),before);assert(remaining(timer,e.endAt+1000)>0);
  assert.deepEqual(restore(JSON.stringify(timer),now),timer);checks++;
 }
}
for(const [date,time] of [['2026-11-28','12:00'],['2026-11-26','12:00'],['2026-11-09','05:00'],['2026-11-09','23:00'],['2028-01-01','12:00']]){
 const now=zonedTimestamp(date,time,config.school.timeZone),snapshot=scheduleSnapshot(config,now);assert.equal(remainingClass({now,snapshot}),null);checks++;
}
assert.equal(remainingClass(null),null);
assert.equal(remainingClass({now:1,snapshot:{state:'unavailable',status:'unavailable',current:null}}),null);
assert(timerURL('?view=timer'));assert(timerURL('?school=wshs&view=timer'));assert(!timerURL('?school=wshs'));assert(!timerURL('?view=classroom'));
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8'),ui=fs.readFileSync(new URL('../quick-timer.mjs',import.meta.url),'utf8'),agenda=fs.readFileSync(new URL('../agenda/classroom-preview.mjs',import.meta.url),'utf8');
assert.match(app,/snapshot: scheduleSnapshot\(config, now\)/);assert.match(ui,/bellsync:timer-context/);assert(!ui.includes('qt-close'));assert(!ui.includes('<nav>'));assert(!ui.includes('requestFullscreen'));assert.match(ui,/show\(timerURL\(location.search\)\)/);assert.match(agenda,/bellsync:view/);assert.match(ui,/document.addEventListener\('bellsync:view',\(\)=>show\(false\)\)/);
assert.match(ui,/if\(!q\('#qt-duration'\).value.trim\(\)\)/);
console.log(`PASS ${checks} real resolved-period/closed-date checks, independent timer deadlines, lunch uncertainty, direct URL, refresh, and static shared-navigation/error wiring.`);
