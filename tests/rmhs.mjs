import assert from 'node:assert/strict';import fs from 'node:fs';
import {snapshotChoices,snapshotConfiguration,schoolSchedulePreview} from '../school-setup.mjs';
import {timelineFor,zonedTimestamp,setProfileLunchChoices,normalize} from '../display-core.mjs';
import {scheduleSnapshot} from '../schedule-presentation.mjs';
import {ProfileStore} from '../profile-store.mjs';
const read=p=>JSON.parse(fs.readFileSync(new URL(p,import.meta.url)));
const source=name=>Object.fromEntries(read('../docs/sources/rmhs/'+name+'.json').rows.filter(r=>/^\d+$/.test(r[0])).map(r=>[+r[0],r.slice(1)]));
const regular=source('regular-bells-lunches'),rotation=read('../docs/sources/rmhs/rotation-codes.json');
let dates=0,variants=0;
for(const choice of snapshotChoices('rmhs',read('../public/builtins/rmhs/profiles.json'))){
 const raw=read('../public/builtins/rmhs/'+choice.file),config=snapshotConfiguration(choice,raw),d=raw.schoolDefinitionSnapshot;
 assert.equal(schoolSchedulePreview(config).key,'2026-09-02');
 for(let day=1;day<=5;day++)for(let lunch=1;lunch<=3;lunch++){
  const t=d.scheduleTemplates.find(t=>t.id===`day${day}-lunch${lunch}`),order=[7,8,9,10,15,16].map(r=>regular[r][regular[5].indexOf(`Day ${day}`)]);
  assert.deepEqual([...new Set(t.periods.filter(p=>p.periodID!=='lunch').map(p=>p.periodID))],order);
  const expected=[['08:30','09:28'],['09:31','10:29'],['10:32','11:30'],...(lunch===1?[['11:33','12:03'],['12:05','13:03']]:lunch===2?[['11:33','12:02'],['12:03','12:33'],['12:34','13:03']]:[['11:33','12:31'],['12:33','13:03']]),['13:06','14:04'],['14:07','15:05']];
  assert.deepEqual(t.periods.map(p=>[p.start,p.end]),expected);
 }
 for(const t of d.scheduleTemplates){
  const c=structuredClone(config);c.portable.shared.schoolDefinitionSnapshot.calendarExceptions['2026-11-30']={kind:'scheduled',cycleDayID:'4',templateID:t.id};
  if(t.rmhsLunchPeriod)c.portable.shared.assignments.all[t.rmhsLunchPeriod].lunch='L'+t.id.at(-1);
  const events=timelineFor(normalize(c),'2026-11-30').events;assert.equal(events.length,t.periods.length);
  events.forEach((e,i)=>{assert.equal(e.startAt,zonedTimestamp('2026-11-30',t.periods[i].start,d.timeZoneIdentifier));assert.equal(e.endAt,zonedTimestamp('2026-11-30',t.periods[i].end,d.timeZoneIdentifier));if(i)assert.ok(events[i-1].endAt<=e.startAt);});variants++;
 }
 for(let date=new Date('2026-01-01T12:00Z');date<new Date('2028-01-01T12:00Z');date.setUTCDate(date.getUTCDate()+1)){
  const key=date.toISOString().slice(0,10),e=d.calendarExceptions[key],s=scheduleSnapshot(config,zonedTimestamp(key,'10:00',d.timeZoneIdentifier));
  if(e?.kind==='scheduled'){assert.ok(s.events.length);if(e.templateID.startsWith('day'))assert.equal(e.cycleDayID,rotation[key]);assert.equal(scheduleSnapshot(config,zonedTimestamp(key,'16:00',d.timeZoneIdentifier)).countdownTarget,null);}
  else {assert.equal(s.events.length,0,key);assert.equal(s.countdownTarget,null,key);}
  dates++;
 }
 for(const [key,day] of [['2026-09-08','2'],['2026-10-14','1'],['2026-11-30','4'],['2027-01-25','2'],['2027-03-04','4'],['2027-04-26','1']])assert.equal(timelineFor(config,key).day.day,day);
 for(const key of ['2026-10-16','2026-10-21','2027-03-23','2027-06-21','2027-06-28'])assert.equal(timelineFor(config,key).status,'unavailable');
 for(const key of ['2026-11-25','2026-12-23'])assert.equal(timelineFor(config,key).events.at(-1).endAt,zonedTimestamp(key,'11:15',d.timeZoneIdentifier));
 const edited=setProfileLunchChoices(config,[{day:'all',period:'C',lunch:'L2'},{day:'all',period:'E',lunch:'L3'}]);
 assert.equal(timelineFor(edited,'2026-11-30').day.schedule,'day4-lunch2');assert.equal(timelineFor(edited,'2026-12-02').day.schedule,'day1-lunch3');
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};const store=new ProfileStore(storage,()=>choice.code);store.add([edited]);assert.deepEqual(new ProfileStore(storage).snapshot.savedProfiles[0].configuration,edited);
 assert.equal(config.portable.shared.assignments.all.C.lunch,'L1');
 assert.throws(()=>setProfileLunchChoices(config,[{day:'all',period:'C',lunch:'NO_LUNCH'}]));
 if(choice.code==='grade12'){assert.equal(timelineFor(config,'2027-05-20').day.schedule,'exam1');assert.equal(timelineFor(config,'2027-06-14').status,'unavailable');}
 else {assert.equal(timelineFor(config,'2027-05-20').day.schedule,'day4-lunch1');assert.equal(timelineFor(config,'2027-06-14').day.schedule,'exam1');}
}
console.log(`PASS Reading: ${variants} template resolutions; ${dates} calendar/countdown checks; source rotation, exact lunch gaps, grade exams, persistence.`);
