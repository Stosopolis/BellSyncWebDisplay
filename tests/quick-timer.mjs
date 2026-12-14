import assert from 'node:assert/strict';
import {parseDuration,remaining,transition,restore,clock} from '../quick-timer-model.mjs';
for(const s of ['15','15m','15 min','15 minutes','15 minute timer'])assert.equal(parseDuration(s),900000);
for(const [s,n] of [['90 seconds',90000],['1h 20m',4800000],['01:20:00',4800000],['15:30',930000],['0.5 minutes',30000]])assert.equal(parseDuration(s),n);
for(const s of ['','0','-5','15 apples','1:99','1m 2m','1.5','1:2','1 hour tomorrow','100000']){if(s==='1.5'){assert.equal(parseDuration(s),90000);continue;}assert.throws(()=>parseDuration(s));}
let s=transition({},'start',1000,900000);assert.equal(remaining(s,601000),300000);
s=transition(s,'pause',601000);assert.equal(remaining(s,900000),300000);
s=transition(s,'resume',900000);assert.equal(s.deadline,1200000);
s=transition(s,'add',1000000,60000);assert.equal(s.deadline,1260000);
assert.deepEqual(restore(JSON.stringify(s),1000000),s);
s=transition(s,'tick',2000000);assert.equal(s.status,'complete');assert.equal(remaining(s,3000000),0);assert.strictEqual(transition(s,'tick',3000000),s);
s=transition(s,'reset',3000000);assert.equal(s.status,'paused');assert.equal(s.remaining,900000);
s=transition(s,'stop',3000000);assert.equal(s.status,'idle');
assert.equal(restore('bad',1),null);assert.equal(restore('{}',1),null);
assert.equal(restore(JSON.stringify(transition({},'start',0,1000)),5000).status,'complete');
assert.equal(clock(4800000),'1:20:00');assert.equal(clock(1),'0:01');
console.log('PASS duration formats/rejections, deadline/background accuracy, pause/resume, adjustments, reset/stop, one-time completion, refresh recovery and malformed storage.');
