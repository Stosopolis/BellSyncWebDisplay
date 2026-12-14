import {remainingClass,requestedOverrun,timerURL} from './quick-timer-school.mjs';
import {eventTitle,headerScheduleLabel,formatClock} from './display-core.mjs';
import {KEY,parseDuration,remaining,transition,restore,clock} from './quick-timer-model.mjs';
import {TransitionChime} from './agenda/classroom-sound.mjs';
const empty={status:'idle',duration:900000,remaining:900000,deadline:null};
let state=empty,sound=false,open=false,last=Date.now();
try{state=restore(localStorage.getItem(KEY),last)||empty;sound=localStorage.getItem(KEY+'.sound')==='true';}catch{}
const chime=new TransitionChime();chime.setEnabled(sound);
const launcher=document.createElement('button');launcher.type='button';launcher.className='qt-launch';launcher.innerHTML='<span>Quick Timer</span><small class="qt-indicator"></small>';launcher.setAttribute('aria-pressed','false');
const panel=document.createElement('section');panel.className='qt-panel';panel.hidden=true;panel.setAttribute('aria-label','Quick Timer');
panel.innerHTML=`<div class="qt-content"><aside class="qt-school" aria-label="Live school context" hidden><div class="qt-context-left"><time id="qt-school-clock"></time><small id="qt-school-day"></small></div><div class="qt-context-right"><strong id="qt-school-title"></strong><small id="qt-school-time"></small></div></aside><h1>Quick Timer</h1><form><label for="qt-duration">Duration</label><div class="qt-input"><input id="qt-duration" placeholder="15 minute timer" autocomplete="off"><button type="submit">Start</button></div><p id="qt-error" role="alert"></p></form><div class="qt-presets">${[1,5,10,15,20,30].map(n=>`<button data-minutes="${n}">${n} min</button>`).join('')}</div><div class="qt-clock" role="timer" aria-live="off"></div><progress class="qt-progress" max="1" value="1" aria-label="Timer remaining"></progress><p id="qt-status" role="status"></p><div class="qt-controls"><button data-action="pause">Pause</button><button data-action="resume">Resume</button><button data-action="reset">Reset</button><button data-action="stop">Stop</button><button data-add="60000">+1 minute</button><button data-add="300000">+5 minutes</button><button type="button" id="qt-sound" role="switch" aria-checked="false" aria-label="Completion sound"><span>Sound</span><span class="qt-switch-track" aria-hidden="true"></span><span id="qt-sound-state" aria-hidden="true">Off</span></button></div><div class="qt-warning" hidden><span></span> <button id="qt-fit" class="secondary">Use remaining class time</button></div><p id="qt-storage"></p></div>`;
document.body.append(panel,launcher);
const q=s=>panel.querySelector(s);
function save(){try{localStorage.setItem(KEY,JSON.stringify(state));}catch{q('#qt-storage').textContent='Timer works here, but cannot be saved for refresh.';}}
function show(value){open=value;panel.hidden=!value;document.documentElement.classList.toggle('quick-timer-active',value);syncSelection();if(value)q('#qt-duration').focus();}
function syncSelection(){
 const switcher=launcher.closest('.agenda-mode-switch');
 if(open)for(const b of switcher?.querySelectorAll('[data-mode]')||[])b.setAttribute('aria-pressed','false');
 launcher.setAttribute('aria-pressed',String(open));
}
launcher.onclick=event=>{event.stopPropagation();if(open){show(false);document.querySelector('.agenda-mode-switch [data-mode="normal"]')?.click();}else show(true);};
document.addEventListener('bellsync:view',()=>show(false));
// Safari may retain focus on the previous view after a pointer click. Move
// pointer focus to the chosen control; keyboard focus-visible stays intact.
document.addEventListener('pointerdown',event=>{const button=event.target.closest?.('.agenda-mode-switch button');if(button&&!button.disabled)button.focus({preventScroll:true});});
function context(){let value=null;document.dispatchEvent(new CustomEvent('bellsync:timer-context',{detail:c=>{value=c;}}));return value;}
q('#qt-fit').onclick=()=>{const ms=remainingClass(context());if(ms!==null)start(Math.floor(ms/1000)*1000);};
q('#qt-duration').oninput=()=>{q('#qt-error').textContent='';paint();};
function start(ms){if(['running','paused'].includes(state.status)&&!confirm('Replace the current Quick Timer?'))return;q('#qt-error').textContent='';q('#qt-duration').value='';state=transition(state,'start',Date.now(),ms);last=Date.now();chime.unlock(sound);save();paint();}
q('form').onsubmit=e=>{e.preventDefault();if(!q('#qt-duration').value.trim()){q('#qt-error').textContent='';q('#qt-duration').focus();return;}try{const ms=parseDuration(q('#qt-duration').value);q('#qt-error').textContent='';start(ms);}catch(error){q('#qt-error').textContent=error.message;}};
for(const b of panel.querySelectorAll('[data-minutes]'))b.onclick=()=>start(Number(b.dataset.minutes)*60000);
for(const b of panel.querySelectorAll('[data-action],[data-add]'))b.onclick=()=>{if(['reset','stop'].includes(b.dataset.action)&&['running','paused'].includes(state.status)&&!confirm(`${b.textContent} this Quick Timer?`))return;state=transition(state,b.dataset.action||'add',Date.now(),Number(b.dataset.add));chime.silence();chime.unlock(sound);save();paint();};
function paintSound(){q('#qt-sound').setAttribute('aria-checked',String(sound));q('#qt-sound-state').textContent=sound?'On':'Off';}
paintSound();q('#qt-sound').onclick=()=>{sound=!sound;paintSound();chime.unlock(sound);try{localStorage.setItem(KEY+'.sound',String(sound));}catch{}};
function paint(){const now=Date.now(),before=state;state=transition(state,'tick',now);if(before!==state){save();if(!document.hidden&&now-last<1500&&now-before.deadline<1000)chime.test();}last=now;
 const displayTime=clock(remaining(state,now));q('.qt-clock').textContent=displayTime;panel.style.setProperty('--qt-clock-width',String(displayTime.length*.68));const status={idle:'Ready',running:'Running',paused:'Paused',complete:'Time’s up!'}[state.status];if(q('#qt-status').textContent!==status)q('#qt-status').textContent=status;panel.classList.toggle('qt-complete',state.status==='complete');
 for(const b of panel.querySelectorAll('[data-action]'))b.hidden=b.dataset.action==='pause'?state.status!=='running':b.dataset.action==='resume'?state.status!=='paused':state.status==='idle';
 for(const b of panel.querySelectorAll('[data-add]'))b.disabled=!['running','paused'].includes(state.status);
 const text=state.status==='idle'?'':state.status==='complete'?'Finished':`${clock(remaining(state,now))}${state.status==='paused'?' · Paused':''}`;
 const indicator=launcher.querySelector('small');indicator.style.visibility=open?'hidden':'visible';indicator.setAttribute('aria-hidden',String(open));if(indicator.textContent!==text)indicator.textContent=text;
 q('.qt-progress').value=Math.min(1,remaining(state,now)/state.duration);
 const c=context();q('.qt-school').hidden=!c;
 if(c){
  const snapshot=c.snapshot,target=snapshot.countdownTarget;
  panel.style.setProperty('--mint',c.accent);
  panel.dataset.size=c.preferences.displaySize;
  q('#qt-school-clock').textContent=formatClock(c.now,snapshot.timeZone,c.preferences.hour24);
  q('#qt-school-title').textContent=snapshot.state==='complete'?'Done for today':`${snapshot.label} · ${snapshot.current?eventTitle(snapshot.current):snapshot.title}`;
  q('#qt-school-time').textContent=Number.isFinite(target)?`${clock(Math.max(0,target-c.now))} remaining · Next bell ${formatClock(target,snapshot.timeZone,c.preferences.hour24)}`:snapshot.state==='complete'?'': 'No confirmed upcoming bell';
  q('#qt-school-day').textContent=headerScheduleLabel(snapshot.day);
 }
 let requested=['running','paused'].includes(state.status)?remaining(state,now):null;
 if(q('#qt-duration').value.trim())try{requested=parseDuration(q('#qt-duration').value);}catch{}
 const warning=requested!==null&&requestedOverrun(c,requested);
 q('.qt-warning').hidden=!warning;
 if(warning)q('.qt-warning span').textContent=`This timer extends past the current class (${clock(remainingClass(c))} remaining).`;
 syncSelection();
}
function place(){const target=document.querySelector('.agenda-mode-switch')||document.body;if(launcher.parentElement!==target)target.append(launcher);launcher.classList.toggle('qt-floating',target===document.body);}
new MutationObserver(place).observe(document.querySelector('#app'),{childList:true,subtree:true});
document.addEventListener('visibilitychange',()=>{last=0;chime.silence();paint();});
place();show(timerURL(location.search));paint();setInterval(()=>{place();paint();},250);
