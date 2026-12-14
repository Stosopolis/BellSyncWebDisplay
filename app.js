import { wshsLunchPreference, WSHS_SECOND_SEMESTER } from './wshs.mjs';
import { timingCatalog, timingKey, setTimingOverrides } from './timing-overrides.mjs';
import { WEB_FORMAT, normalize, validate, defaultPreferences, formatClock, eventTitle, scheduleRowLabel, isRedundantScheduleBadge, escapeHTML as esc, isManagedWMHS, isManagedSchool, editManagedAssignments, managedLunchPeriods, requiredLunchAssignments, unresolvedLunchAssignments, setProfileLunchChoices, LUNCH_CHOICES, dateInZone, zonedTimestamp, schoolDay, headerScheduleLabel, schoolProgress } from './display-core.mjs';
import { builtInConfiguration, DOYLE_PROFILES, doyleConfiguration, doyleSchedulePreview, schoolLinkSelection, SNAPSHOT_SCHOOLS, DOYLE_CHOICES, snapshotChoices, snapshotConfiguration, schoolSchedulePreview } from './school-setup.mjs';
import { scheduleSnapshot, formatCountdown, countdownFraction } from './schedule-presentation.mjs';
import { ProfileStore, PROFILE_KEY, DEMO_ID, inspectNativeImport, nativeConfigurations, exportProfiles, importDisplayProfiles } from './profile-store.mjs';
import { AGENDA_MODE_ENABLED } from './agenda/feature-flag.mjs?v=agenda-release-1';
function supportLink(menu=false) {
 return `<a ${menu?'id="support" role="menuitem" tabindex="-1"':''} class="support-link${menu?'':' secondary'}" href="https://bellsync.app/support" target="_blank" rel="noopener noreferrer">Contact Support</a>`;
}
const app = document.querySelector('#app');
const nativeInput = document.querySelector('#schedule-file');
const displayInput = document.querySelector('#display-file');
let storageWarning = '';
let store = null;
let config = load();
let tickHandle;
let isDemo = false;
let viewRequest = 0;
let viewedDate = null;
let agendaPreview = null;
let sharedToolbarHost = null;
let dashboardViewKey = null;
let dashboardRowsMarkup = null;
let scheduleMenuOpen = false;
const scheduleActionIDs=['schedule-toggle','edit','change','export','bell-timing','timing','support','remove','settings','full','lunch-warning','previous-date','next-date','tomorrow-date','today-date'];
function closeScheduleMenu(returnFocus=false) {
  scheduleMenuOpen=false;
  document.querySelector('#schedule-menu')?.setAttribute('hidden','');
  document.querySelector('#schedule-toggle')?.setAttribute('aria-expanded','false');
  if(returnFocus) document.querySelector('#schedule-toggle')?.focus();
}
document.addEventListener('click',event=>{
  if(scheduleMenuOpen && !event.target.closest('#schedule-actions')) closeScheduleMenu();
});
document.addEventListener('keydown',event=>{
  if(scheduleMenuOpen && event.key==='Escape') {event.preventDefault();closeScheduleMenu(true);}
});
function bindScheduleMenu() {
  const toggle=document.querySelector('#schedule-toggle'),menu=document.querySelector('#schedule-menu');
  const items=['edit','change','export','bell-timing','timing','support','remove'].map(id=>document.querySelector(`#${id}`));
  const open=()=>{scheduleMenuOpen=true;menu.removeAttribute('hidden');toggle.setAttribute('aria-expanded','true');};
  toggle.onclick=()=>{if(scheduleMenuOpen)closeScheduleMenu();else{open();items.find(item=>!item.disabled)?.focus();}};
  toggle.onkeydown=event=>{if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();open();const enabled=items.filter(item=>!item.disabled);enabled[event.key==='ArrowUp'?enabled.length-1:0]?.focus();}};
  items.forEach((item,index)=>{
    item.onkeydown=event=>{
      if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
        event.preventDefault();const enabled=items.filter(item=>!item.disabled),position=enabled.indexOf(item);enabled[event.key==='Home'?0:event.key==='End'?enabled.length-1:(position+(event.key==='ArrowDown'?1:enabled.length-1))%enabled.length]?.focus();
      } else if(event.key==='Tab') closeScheduleMenu(true);
    };
  });
  document.querySelector('#edit').onclick=()=>{closeScheduleMenu();editActiveSchedule();};
  document.querySelector('#change').onclick=()=>{closeScheduleMenu();openChange();};
  document.querySelector('#export').onclick=()=>{closeScheduleMenu(true);exportDisplay();};
  document.querySelector('#bell-timing').onclick=()=>{closeScheduleMenu();openBellTimingAdjustment();};
  document.querySelector('#timing').onclick=()=>{closeScheduleMenu();openTimingOverrides();};
  document.querySelector('#support').onclick=()=>closeScheduleMenu(true);
  document.querySelector('#remove').onclick=()=>{closeScheduleMenu();if(!isDemo || confirm('Leave Demo? Temporary edits will be discarded.')) clearSchedule();};
}

document.addEventListener('fullscreenchange', () => {
  if (config) update();
});

function load() {
  try {
    store = new ProfileStore(localStorage);
    storageWarning = '';
    return store.activeConfiguration;
  } catch (error) {
    store = null;
    storageWarning = `Saved schedules could not be loaded or migrated. Existing browser data has been kept. ${error.message} Reload after correcting the storage problem; Demo is still available.`;
    return null;
  }
}
function requireStore() {
  if(!store) throw Error('Saved schedules are unavailable. Reload after correcting the storage problem before saving or importing. Existing data has been kept.');
  return store;
}
function save(value, targetID = isDemo ? null : store?.snapshot.activeProfileID) {
  const profiles=requireStore();
  if(targetID && targetID !== DEMO_ID) profiles.replace(targetID,value);
  else {profiles.add([value]);viewedDate=null;}
  config=profiles.activeConfiguration;
  isDemo=false;storageWarning='';viewRequest++;
  closeModal();render();
}
function editActiveSchedule() {
  try {
    const profiles=store,activeID=profiles?.snapshot.activeProfileID;
    if(activeID===DEMO_ID || (!profiles && isDemo)) {
      if(!isDemo || config?.sourceKind!=='development-sample') throw Error('Demo is still loading. Try Edit Schedule again when it is ready.');
      openEditor(clone(config),null,'demo');return;
    }
    requireStore();
    const active=profiles.activeConfiguration;
    if(!activeID || !active) throw Error('There is no active saved schedule to edit. Choose a saved schedule first.');
    if(active.school.id==='wmhs' && !isManagedWMHS(active) && active.sourceKind!=='bellsync-snapshot') throw Error('This WMHS profile is missing its imported source metadata. Reimport it from BellSync; its source timing cannot be edited as a manual schedule.');
    // Resolve both the data and save target from the same authoritative profile.
    config=active;isDemo=false;
    openEditor(active,activeID,'edit');
  } catch(error) {alert(error.message);}
}
function saveEditor(value,targetID,mode) {
  if(mode==='demo') {config=normalize(value);viewRequest++;closeModal();render();return;}
  save(value,targetID);maybePromptLunch(targetID || store.snapshot.activeProfileID);
}
function lunchWarning(value,id='lunch-warning',day=schoolDay(value,dateInZone(Date.now(),value.school.timeZone))) {
  const unresolved=unresolvedLunchAssignments(value);
  if(!unresolved.length)return '';
  const missingToday=day && unresolved.some(row=>row.day===String(day.day));
  const title=missingToday?'Lunch not set for today':'Lunch setup incomplete';
  const body=missingToday?'Today’s long-block countdown may include lunch.':'Some lunch assignments are still missing for this schedule. Long-block countdowns may be incorrect on those days.';
  return `<button type="button" id="${id}" class="lunch-warning"><strong>${title}</strong><span>${body}</span></button>`;
}
function openLunchConfiguration(id=store?.snapshot.activeProfileID) {
  const profile=requireStore().snapshot.savedProfiles.find(p=>p.id===id);if(!profile)return;
  if(profile.configuration.sourceKind==='bellsync-snapshot')openPortableEditor(profile.configuration,id,true);
  else openManagedEditor(profile.configuration,id,true);
}
function maybePromptLunch(id) {
  const profile=requireStore().snapshot.savedProfiles.find(p=>p.id===id);
  if(!profile || profile.configuration.lunchGuidancePrompted || !unresolvedLunchAssignments(profile.configuration).length)return;
  try {
    const marked={...profile.configuration,lunchGuidancePrompted:true};store.replace(id,marked);
    if(!isDemo && store.snapshot.activeProfileID===id){config=store.activeConfiguration;}
    modal(`<header class="modal-head"><div><h2>Choose your lunch</h2><p>It looks like you haven’t selected a lunch period. Without one, BellSync may treat the entire long block as one class and your countdown can run through lunch.</p></div><button id="close" class="icon-button" aria-label="Close dialog">×</button></header><div class="buttons"><button id="choose-lunch" class="primary">Choose Lunch</button><button id="no-lunch-assignment" class="secondary">No Lunch Assignment</button><button id="lunch-not-now" class="secondary">Not Now</button></div>`);
    document.querySelector('#close').onclick=closeModal;document.querySelector('#lunch-not-now').onclick=closeModal;
    document.querySelector('#choose-lunch').onclick=()=>openLunchConfiguration(id);
    document.querySelector('#no-lunch-assignment').onclick=()=>{try{const current=store.snapshot.savedProfiles.find(p=>p.id===id).configuration;save(setProfileLunchChoices(current,unresolvedLunchAssignments(current).map(r=>({...r,lunch:'NO_LUNCH'}))),id);}catch(error){alert(error.message);}};
  }catch(error){alert(error.message);}
}
function selectProfile(id) {
  try {
    requireStore().select(id);viewedDate=null;viewRequest++;
    config=store.activeConfiguration;isDemo=false;
    closeModal();render();
  } catch(error) { alert(error.message); }
}
function removeProfile(id) {
  const profile=store?.snapshot.savedProfiles.find(p=>p.id===id);
  if(!profile || !confirm(`Remove “${profile.configuration.profileName}” from this browser? Other schedules will be kept.`)) return;
  try {
    store.remove(id);viewRequest++;
    if(!isDemo) {config=store.activeConfiguration;viewedDate=null;}
    render();openChange('Schedule removed.');
  } catch(error) { alert(error.message); }
}
function clearSchedule() {
  if(isDemo) {
    try {
      if(store) store.leaveDemo();
      viewRequest++;isDemo=false;config=store?.activeConfiguration || null;
      render();openChange();
    } catch(error) { alert(error.message); }
  } else if(store) removeProfile(store.snapshot.activeProfileID);
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function slug(value, fallback = 'period') { return String(value || fallback).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || fallback; }
function uniqueId(label, used) { const base = slug(label), id = base; let n = 2; while (used.has(id + (n === 2 ? '' : `-${n}`))) n++; const value = id + (n === 2 ? '' : `-${n}`); used.add(value); return value; }
function option(value, current, label = value) { return `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`; }
function dayName(now,tz){return new Intl.DateTimeFormat('en-US',{timeZone:tz,weekday:'long',month:'long',day:'numeric'}).format(now)}
function duration(ms) { return formatCountdown(ms); }
function localDate() { return new Date().toISOString().slice(0,10); }
function state(now) { return viewedDate ? scheduleSnapshot(config,now,{date:viewedDate,isLive:viewedDate===dateInZone(now,config.school.timeZone)}) : scheduleSnapshot(config,now); }

function schoolChoices() {
  const schools = {
    wmhs: 'Wakefield Memorial High School',
    gms: 'Galvin Middle School',
    ...SNAPSHOT_SCHOOLS
  };
  const rows = Object.entries(schools).sort(([, a], [, b]) => a.localeCompare(b));
  return `<section class="school-directory" aria-labelledby="school-directory-title">
    <h2 id="school-directory-title" class="setup-heading">Choose your school</h2>
    <label class="sr-only" for="school-search">Search schools</label>
    <input id="school-search" type="search" placeholder="Search schools" autocomplete="off">
    <div class="school-list">${rows.map(([id, name]) => `<button type="button" data-school="${esc(id)}"><span>${esc(name)}</span><span aria-hidden="true">›</span></button>`).join('')}</div>
    <p id="school-search-status" role="status"></p>
    <div class="school-request"><span>Missing your school?</span> <a href="https://bellsync.app/request-school" target="_blank" rel="noopener noreferrer">Request your school</a></div>
  </section><h2 class="setup-heading">Other ways to set up</h2>`;
}
function bindSchoolChoices() {
  const directory = document.querySelector('#modal-root .school-directory') || app.querySelector('.school-directory');
  const buttons = [...directory.querySelectorAll('[data-school]')];
  const search = directory.querySelector('#school-search');
  search.oninput = () => {
    const query = search.value.trim().toLowerCase();
    for (const button of buttons) button.hidden = !button.textContent.toLowerCase().includes(query);
    directory.querySelector('#school-search-status').textContent =
      buttons.every(button => button.hidden) ? 'No schools match your search.' : '';
  };
  for (const button of buttons) {
    button.onclick = () => {
      const school = button.dataset.school;
      if (Object.hasOwn(SNAPSHOT_SCHOOLS, school)) chooseBuiltinProfile(school);
      else if (school === 'gms') chooseGalvinGrade();
      else startSchoolSetup(school);
    };
  }
}
function backToSchoolDirectory() {
  if (config) openAdd();
  else {
    closeModal();
    app.querySelector('#school-search')?.focus();
  }
}
function setupRows(content) {
  return `<div class="school-list setup-rows">${content}</div>`;
}
function setupRow(attributes,label,description='',icon='') {
  return `<button type="button" ${attributes}>
    <span class="setup-row-content">${icon}<span class="setup-row-copy"><strong>${esc(label)}</strong>${description?`<small>${esc(description)}</small>`:''}</span></span>
    <span aria-hidden="true">›</span>
  </button>`;
}
function setupActions(ids) {
  const actions=[
    ['Create My Schedule','Build a schedule from scratch','M12 5v14M5 12h14'],
    ['Import from BellSync','Use a schedule exported from the app','M12 4v11m-4-4 4 4 4-4M5 16v4h14v-4'],
    ['Restore Display Backup','Restore a previously saved display setup','M4 11a8 8 0 1 1 2 7M4 5v6h6'],
    ['Try Demo','Preview BellSync without saving a schedule','M8 5l11 7-11 7z']
  ];
  return setupRows(actions.map(([label,description,path],i)=>setupRow(
    `id="${ids[i]}"`,label,description,
    `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`
  )).join(''));
}
function setupPickerModal(title,content,backLabel='All Schools') {
  modal(`<header class="modal-head"><div><button type="button" id="school-directory-back" class="setup-back"><span aria-hidden="true">‹</span> ${esc(backLabel)}</button><h2>${esc(title)}</h2></div><button class="icon-button" id="close" aria-label="Close dialog">×</button></header>${content}`);
  document.querySelector('#modal-root .modal').classList.add('setup-picker-modal');
}
function chooseGalvinGrade() {
  setupPickerModal('Galvin Middle School',`<h3 class="setup-heading">Choose a grade</h3>${setupRows([5,6,7,8].map(grade=>setupRow(`data-grade="${grade}"`,`Grade ${grade}`)).join(''))}`);
  document.querySelector('#school-directory-back').onclick=backToSchoolDirectory;
  document.querySelector('#close').onclick=closeModal;
  document.querySelectorAll('[data-grade]').forEach(button=>button.onclick=()=>startSchoolSetup('gms',Number(button.dataset.grade)));
}
function chooseDoyleProfile(){return openBuiltinPicker('doyle',DOYLE_CHOICES);}
async function builtinChoices(school) {return school==='doyle'?DOYLE_CHOICES:snapshotChoices(school,await fetchJSON(`./public/builtins/${school}/profiles.json`));}
async function chooseBuiltinProfile(school) {
 if(school==='doyle')return chooseDoyleProfile();
 const request=++viewRequest, origin=document.querySelector('#modal-root');
 const isCurrent=()=>request===viewRequest && document.querySelector('#modal-root')===origin;
 try {
   const choices=await builtinChoices(school);
   if(isCurrent())openBuiltinPicker(school,choices);
 }catch(error){if(isCurrent())alert(error.message);}
}
function builtinProfilePresentation(school,choice) {
 if(!['woodville','walton'].includes(school))return null;
 const prefix=choice.code.match(/^(pk|k|[1-4])/i)?.[0]?.toLowerCase();
 const grade=prefix==='pk'?'PreK':prefix==='k'?'Kindergarten':prefix?`Grade ${prefix}`:'Other schedules';
 return {grade,label:prefix?`Schedule ${choice.code.slice(prefix.length).toUpperCase()}`:choice.label};
}
function openBuiltinPicker(school,choices) {
 const grouped=['woodville','walton'].includes(school);
 const buttons=rows=>rows.map(choice=>{
   const presentation=builtinProfilePresentation(school,choice);
   const attribute=school==='doyle'?'data-doyle':'data-classroom';
   const label=presentation?.label || (school==='doyle'?`Schedule ${choice.code}`:choice.label);
   const accessibleName=presentation?` aria-label="${esc(`${presentation.grade} · ${label}`)}"`:'';
   return setupRow(`${attribute}="${esc(choice.code)}"${accessibleName}`,label);
 }).join('');
 const content=grouped?['PreK','Kindergarten','Grade 1','Grade 2','Grade 3','Grade 4','Other schedules'].map((grade,index)=>{
   const rows=choices.filter(choice=>builtinProfilePresentation(school,choice).grade===grade);
   return rows.length?`<section class="setup-grade" aria-labelledby="profile-grade-${index}"><h3 class="setup-heading" id="profile-grade-${index}">${grade}</h3>${setupRows(buttons(rows))}</section>`:'';
 }).join(''):setupRows(buttons(choices));
 setupPickerModal(SNAPSHOT_SCHOOLS[school],`<h3 class="setup-heading">Choose a schedule</h3>${content}`);
 document.querySelector('#school-directory-back').onclick=backToSchoolDirectory;
 document.querySelector('#close').onclick=()=>{viewRequest++;closeModal();};
 document.querySelectorAll(school==='doyle'?'[data-doyle]':'[data-classroom]').forEach(button=>button.onclick=()=>previewBuiltinSetup(school,choices.find(c=>c.code===(button.dataset.doyle || button.dataset.classroom)),choices));
}
function previewDoyleSetup(code){return previewBuiltinSetup('doyle',DOYLE_CHOICES.find(c=>c.code===code),DOYLE_CHOICES);}
async function previewBuiltinSetup(school,choice,choices) {
 const request=++viewRequest, origin=document.querySelector('#modal-root');
 const isCurrent=()=>request===viewRequest && document.querySelector('#modal-root')===origin;
 try {
  const profiles=requireStore();if(!choice)throw Error('Choose a school schedule.');
  const existing=profiles.snapshot.savedProfiles.find(p=>p.configuration.school.id===choice.schoolProfileID && p.configuration.sourceKind==='bellsync-snapshot');
  const candidate=existing?.configuration || snapshotConfiguration(choice,await fetchJSON(`./public/builtins/${school}/${choice.file}`));
  if(!isCurrent())return;
  const tz=candidate.school.timeZone,preview=schoolSchedulePreview(candidate,null,dateInZone(Date.now(),tz)),d=candidate.portable.shared.schoolDefinitionSnapshot;
  const dayLabel=t=>Object.entries(d.calendarRule.cycleDayTemplateIDs || {}).find(([,id])=>id===t.id)?.[0];
  const options=d.scheduleTemplates.filter(t=>!d.id.startsWith('rmhs.') || Object.keys(d.calendarExceptions).some(k=>schoolDay(candidate,k)?.schedule===t.id)).map(t=>({id:t.id,label:dayLabel(t)?d.cycle.dayDisplayNames?.[dayLabel(t)] || `Day ${dayLabel(t)}`:t.displayName || t.id}));
  const presentation=builtinProfilePresentation(school,choice);
  const schoolName=SNAPSHOT_SCHOOLS[school];
  const scheduleLabel=choice.label.startsWith(schoolName) ? choice.label.slice(schoolName.length).trim() : choice.label;
  const previewTitle=presentation?`${presentation.grade} · ${presentation.label}`:scheduleLabel || 'Schedule preview';
  const showLunch = !existing && d.id === 'wshs';
  modal(`<header class="modal-head"><div><p class="preview-school">${esc(schoolName)}</p><h2>${esc(previewTitle)}</h2>${existing?'<p>Saved schedule</p>':''}${d.id.startsWith('rmhs.')?'<p>First Lunch initially. Change C, D and E lunch in Customize Schedule → Lunch. Some special dates are unavailable.</p>':''}</div><button class="icon-button" id="close" aria-label="Close dialog">×</button></header>
    <div class="setup-preview-body">
      <label>Schedule type<select id="builtin-preview-day">${options.map(o=>option(o.id,preview.templateID,o.label)).join('')}</select></label>
      <div class="setup-preview-caption"><h3>Daily schedule</h3><time id="setup-preview-date"></time></div>
      <ul class="setup-preview-list" id="setup-preview-list"></ul>
      ${showLunch?'<details class="setup-lunch"><summary>Lunch preferences</summary><div id="setup-lunch-fields"></div></details>':''}
    </div>
    <footer class="modal-footer setup-preview-footer"><button class="secondary" id="${school==='doyle'?'doyle-back':'builtin-back'}">Back to Schedules</button><button class="primary" id="${school==='doyle'?'doyle-use':'builtin-use'}">Use This Schedule</button></footer>`);
  const dialog=document.querySelector('#modal-root .modal');
  dialog.classList.add('setup-preview-modal');
  const daySelect=dialog.querySelector('#builtin-preview-day');
  const lunch=dialog.querySelector('#setup-lunch-fields');
  const applyLunch=lunch && wshsSettings(candidate,lunch,{lunchRoot:lunch,calendarRoot:null,setup:true});
  const dateFormat=new Intl.DateTimeFormat(undefined,{weekday:'short',month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
  const renderPreview=day=>{
    const dateLabel=dialog.querySelector('#setup-preview-date');
    dateLabel.dateTime=day.key;
    dateLabel.textContent=dateFormat.format(new Date(`${day.key}T00:00:00Z`));
    dialog.querySelector('#setup-preview-list').innerHTML=day.events.map(e=>`<li>
      <div><strong>${esc(eventTitle(e))}</strong>${candidate.preferences.showRooms && e.room?`<small>Room ${esc(e.room)}</small>`:''}${e.kind==='point'?'<small>Point reminder</small>':''}</div>
      <span class="setup-preview-time">${formatClock(e.displayStartAt ?? e.startAt,tz,candidate.preferences.hour24)}${e.kind==='point'?'':` – ${formatClock(e.displayEndAt ?? e.endAt,tz,candidate.preferences.hour24)}`}</span>
    </li>`).join('');
  };
  let shown=preview;
  renderPreview(shown);
  const refreshPreview=()=>{
    try {
      applyLunch?.();
      shown=schoolSchedulePreview(candidate,daySelect.value,dateInZone(Date.now(),tz));
      renderPreview(shown);
    }catch(error){daySelect.value=shown.templateID;alert(error.message);}
  };
  dialog.querySelector('#close').onclick=()=>{viewRequest++;closeModal();};
  daySelect.onchange=refreshPreview;
  lunch?.addEventListener('change',refreshPreview);
  dialog.querySelector(school==='doyle'?'#doyle-back':'#builtin-back').onclick=()=>openBuiltinPicker(school,choices);
  dialog.querySelector(school==='doyle'?'#doyle-use':'#builtin-use').onclick=()=>{
    try {
      const saved=requireStore().snapshot.savedProfiles.find(p=>p.configuration.school.id===choice.schoolProfileID && p.configuration.sourceKind==='bellsync-snapshot');
      if(saved)selectProfile(saved.id);
      else {applyLunch?.();save(candidate,null);}
    }catch(error){alert(error.message);}
  };
 }catch(error){if(isCurrent())alert(error.message || 'The schedule preview could not be loaded.');}
}
function startDoyleSetup(code){return startBuiltinSetup('doyle',code);}
async function startBuiltinSetup(school,code) {
 const request=++viewRequest;
 try {
  const profiles=requireStore(),choices=school==='doyle'?DOYLE_CHOICES:await builtinChoices(school);if(request!==viewRequest)return;
  const choice=choices.find(c=>c.code===code);if(!choice){openBuiltinPicker(school,choices);return;}
  const existing=profiles.snapshot.savedProfiles.find(p=>p.configuration.school.id===choice.schoolProfileID && p.configuration.sourceKind==='bellsync-snapshot');
  if(existing){selectProfile(existing.id);return;}
  const raw=await fetchJSON(`./public/builtins/${school}/${choice.file}`);if(request!==viewRequest)return;save(snapshotConfiguration(choice,raw),null);
 }catch(error){if(request===viewRequest)alert(error.message || 'The school schedule could not be loaded.');}
}
async function startSchoolSetup(schoolID,grade) {
  const request=++viewRequest, origin=document.querySelector('#modal-root');
 const isCurrent=()=>request===viewRequest && document.querySelector('#modal-root')===origin;
  try {
    requireStore();
    const [schedule,calendar]=await Promise.all([fetchJSON(`./public/builtins/${schoolID}/schedule.json`),fetchJSON(`./public/builtins/${schoolID}/calendar.json`)]);
    if(!isCurrent()) return;
    openEditor(builtInConfiguration(schoolID,schedule,calendar,grade),null);
  } catch(error) { if(isCurrent())alert(error.message || 'The school schedule could not be loaded.'); }
}
function setup() {
  app.innerHTML=`<section class="setup"><div class="setup-card initial-setup">
    <header class="initial-setup-brand"><img class="mark" src="./public/assets/bellsync-display-icon.png" alt="BellSync" width="48" height="48"><div><h1>Set Up BellSync Display</h1><p>Schedules are saved in this browser.</p></div></header>
    ${schoolChoices()}
    ${setupActions(['setup-here','load-native','load-web','demo'])}
    ${storageWarning ? `<p class="notice" role="alert">${esc(storageWarning)}</p>` : ''}
    <footer class="setup-links">${store?.snapshot.savedProfiles.length?'<button type="button" class="setup-back" id="saved-picker">Saved Schedules</button>':''}${supportLink()}</footer>
  </div></section>`;
  bindSchoolChoices();
  document.querySelector('#setup-here').onclick=()=>openEditor(newWebConfig(),null);
  document.querySelector('#load-native').onclick=()=>{viewRequest++;nativeInput.click();};
  document.querySelector('#load-web').onclick=()=>{viewRequest++;displayInput.click();};
  document.querySelector('#demo').onclick=loadDemo;
  document.querySelector('#saved-picker')?.addEventListener('click',()=>openChange());
}
function newWebConfig() { const labels=[{id:'every',label:'Every Day'}]; return normalize({schemaVersion:2,sourceKind:'browser-local',school:{id:`local.${crypto.randomUUID?.() || Date.now()}`,displayName:'My School',timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York'},profileName:'My Classroom',rotation:{kind:'same',labels,seedDate:localDate(),seedDayId:'every',noSchoolDates:[]},periods:[{id:'period-1',label:'Period 1',start:'07:30',end:'08:20',kind:'academic'},{id:'period-2',label:'Period 2',start:'08:25',end:'09:15',kind:'academic'},{id:'lunch',label:'Lunch',start:'11:00',end:'11:30',kind:'lunch'},{id:'period-3',label:'Period 3',start:'11:35',end:'12:25',kind:'academic'}],assignments:{every:{'period-1':{title:'',room:''},'period-2':{title:'',room:''},lunch:{title:'',room:''},'period-3':{title:'',room:''}}},preferences:defaultPreferences()}); }
async function fetchJSON(path) {
  const response = await fetch(path);
  if (!response.ok) throw Error('BellSync Display could not load a required built-in schedule resource.');
  return response.json();
}
async function loadDemo(){
  const request=++viewRequest;
  try {
    const demo=normalize(await fetchJSON('./public/samples/classroom-demo.json'));
    if(request !== viewRequest) return;
    if(store && store.snapshot.activeProfileID !== DEMO_ID) store.select(DEMO_ID);
    config=demo;isDemo=true;viewedDate=null;
    closeModal();render();
  } catch(error) { alert(error.message || 'The demo schedule could not be loaded.'); }
}
function reviewImport(configurations, unsupported=[], warnings=[]) {
  const notices=warnings.map(w=>`<li>${esc(w)}</li>`).join('');
  const rejected=unsupported.map(p=>`<li><b>${esc(p.name)}</b>: ${esc(p.reason)}</li>`).join('');
  modal(`<header class="modal-head"><div><h2>Import Schedules</h2><p>${configurations.length} schedule${configurations.length===1?'':'s'} ready to add. Existing schedules will be kept.</p></div><button class="icon-button" id="close" aria-label="Close dialog">×</button></header><form id="import-review">${configurations.map((c,i)=>`<label class="editor-section">Profile name<input data-import-index="${i}" value="${esc(c.profileName)}" required><small>${esc(c.school.displayName)}</small></label>`).join('')}${notices?`<p>Import notes:</p><ul>${notices}</ul>`:''}${rejected?`<p>These schedules cannot be imported:</p><ul>${rejected}</ul>`:''}<p class="form-error" id="form-error"></p><footer class="modal-footer"><button type="button" class="secondary" id="cancel">Cancel</button>${configurations.length?'<button type="submit" class="primary">Import Schedules</button>':''}</footer></form>`);
  document.querySelector('#close').onclick=closeModal;
  document.querySelector('#cancel').onclick=closeModal;
  document.querySelector('#import-review').onsubmit=e=>{
    e.preventDefault();
    try {
      const drafts=configurations.map(clone);
      document.querySelectorAll('[data-import-index]').forEach(input=>{drafts[Number(input.dataset.importIndex)].profileName=input.value.trim();});
      const ids=requireStore().add(drafts,{activate:drafts.length===1});
      if(drafts.length===1) {isDemo=false;config=store.activeConfiguration;viewedDate=null;}
      else if(!isDemo) config=store.activeConfiguration;
      viewRequest++;closeModal();render();
      openChange(`${ids.length} schedule${ids.length===1?'':'s'} imported.${ids.length>1?' Choose a schedule to open.':''}${unsupported.length?` ${unsupported.length} unsupported schedule${unsupported.length===1?' was':'s were'} skipped as listed in the import review.`:''}`);
      const pendingID=ids.find(id=>unresolvedLunchAssignments(store.snapshot.savedProfiles.find(p=>p.id===id).configuration).length);if(pendingID)maybePromptLunch(pendingID);
    } catch(error) { showEditorError(error.message); }
  };
}
nativeInput.addEventListener('change',async()=>{
  const file=nativeInput.files?.[0];nativeInput.value='';
  if(!file)return;
  try {
    requireStore();
    const plan=inspectNativeImport(JSON.parse(await file.text()));
    let configurations=[];
    if(plan.supported.length) {
      const needsBuiltIn=plan.supported.some(p=>!p.configuration);
      const [schedule,calendar]=needsBuiltIn ? await Promise.all([fetchJSON('./public/builtins/wmhs/schedule.json'),fetchJSON('./public/builtins/wmhs/calendar.json')]) : [];
      configurations=nativeConfigurations(plan,schedule,calendar);
    }
    reviewImport(configurations,plan.unsupported,plan.supported.flatMap(p=>(p.warnings || []).map(w=>`${p.name}: ${w}`)));
  } catch(error) { alert(error.message || 'This schedule could not be read.'); }
});
displayInput.addEventListener('change',async()=>{
  const file=displayInput.files?.[0];displayInput.value='';
  if(!file)return;
  try { requireStore();reviewImport(importDisplayProfiles(JSON.parse(await file.text()))); }
  catch(error) { alert(error.message || 'This Display schedule could not be read.'); }
});

function displayToolbarMarkup() {
  return `<div class="toolbar"><div class="schedule-actions" id="schedule-actions"><button id="schedule-toggle" aria-haspopup="menu" aria-expanded="${scheduleMenuOpen}" aria-controls="schedule-menu">Schedule ▾</button><div class="schedule-menu" id="schedule-menu" role="menu" aria-label="Schedule" ${scheduleMenuOpen?'':'hidden'}><button id="edit" role="menuitem" tabindex="-1">Edit Schedule</button><button id="change" role="menuitem" tabindex="-1">Switch Schedule</button><button id="export" role="menuitem" tabindex="-1">Export / Backup Schedule</button><hr role="separator"><button id="bell-timing" role="menuitem" tabindex="-1">Bell Timing Adjustment</button><button id="timing" role="menuitem" tabindex="-1">Activity Timing Overrides</button><hr role="separator">${supportLink(true)}<hr role="separator"><button id="remove" class="destructive" role="menuitem" tabindex="-1">Remove This Schedule</button></div></div><button id="settings">Display Settings</button><button id="full" aria-pressed="${document.fullscreenElement ? 'true' : 'false'}">${document.fullscreenElement ? 'Exit Full Screen' : 'Full Screen'}</button></div>`;
}

// The optional preview relocates the existing toolbar, including its menu.
// Its release callback restores the ordinary dashboard placement.
function mountAgendaToolbar(host, switcher) {
  let toolbar = app.querySelector('.toolbar');
  if (!toolbar) {
    const template = document.createElement('template');
    template.innerHTML = displayToolbarMarkup();
    toolbar = template.content.firstElementChild;
  }
  const customize = document.createElement('button');
  customize.type = 'button';
  customize.dataset.customize = 'true';
  customize.textContent = 'Customize Schedule';
  customize.onclick = () => { closeScheduleMenu(); editActiveSchedule(); };
  const release = () => {
    sharedToolbarHost = null;
    switcher.remove();
    customize.remove();
    const clock = app.querySelector('.clock');
    if (config && clock) clock.parentElement.append(toolbar);
    else toolbar.remove();
  };
  try {
    toolbar.prepend(switcher);
    toolbar.querySelector('#schedule-actions').after(customize);
    host.append(toolbar);
    sharedToolbarHost = host;
    bindScheduleMenu();
    toolbar.querySelector('#settings').onclick = openSettings;
    toolbar.querySelector('#full').onclick = toggleFullscreen;
    return release;
  } catch (error) {
    release();
    throw error;
  }
}

function render(){ dashboardViewKey=null;closeScheduleMenu();clearInterval(tickHandle); if(!config){refreshAgendaPreview();setup();return;} app.innerHTML='<div id="display"></div>'; update(); tickHandle=setInterval(update,500); }
function scheduleTimeText(timestamp,tz) { return timeText(timestamp-(config.bellTimingAdjustmentSeconds ?? 0)*1000,tz); }
function timeText(timestamp, tz) { return formatClock(timestamp,tz,config.preferences?.hour24); }
function completionCheck(className) { return `<svg class="${className}" viewBox="0 0 64 64" fill="none" aria-hidden="true"><path d="M14 33L26 45L51 20" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`; }
function scheduleBadge(event,mode) {
  const label=scheduleRowLabel(event,mode);
  if(!label) return '';
  const badge=event.kind==='lunch' && ['L1','L2','L3'].includes(event.lunch?.selection) ? event.lunch.selection
    : mode==='blocks' && event.kind!=='lunch' && event.kind!=='passing' && event.blockID ? event.blockID.replace(/^([A-G]) Block$/i,'$1')
    : label.replace(/^Period (\d+)$/,'P$1');
  return isRedundantScheduleBadge(badge,eventTitle(event)) ? '' : badge;
}
function progressIndicators(now,key) {
  if(!config.preferences.schoolDayProgress && !config.preferences.schoolYearProgress)return '';
  const progress=schoolProgress(config,key,now);
  const bar=(kind,value,detail)=>`<section class="school-progress" aria-label="${kind} progress"><div class="progress-heading"><strong>SCHOOL ${kind.toUpperCase()}</strong>${kind==='Day'?`<span>${Math.min(99,Math.floor(value.fraction*100))}%</span>`:''}</div>${detail?`<div class="progress-detail">${detail}</div>`:''}<progress max="1" value="${value.fraction}" aria-label="School ${kind.toLowerCase()} progress"></progress></section>`;
  return `${progress.day?bar('Day',progress.day,''):''}${progress.year?bar('Year',progress.year,`${progress.year.completed} of ${progress.year.total} school days complete`):''}`;
}
function scheduleDensity(count) { return count<=8 ? 'relaxed' : count<=11 ? 'balanced' : 'busy'; }
function update(){ if(!config)return; if(document.activeElement?.id==='view-date'){refreshAgendaPreview();return;} const focusedAction=scheduleActionIDs.includes(document.activeElement?.id)?document.activeElement.id:null; const now=Date.now(), tz=config.school.timeZone, s=state(now); const current=s.current, next=s.next; const target=s.countdownTarget; const modeTitle=s.label; const {title,room}=s; const remaining=target!==null?duration(target-now):'—'; const progress=100*countdownFraction(s,now); const dayLabel=headerScheduleLabel(s.day);
  const isComplete=s.state==='complete';
  const detailTime = target ?? next?.startAt;
  const detailLabel = s.state === 'active' ? current.countdownLabel || (current.kind==='lunch'?'Lunch ends':'Bell at') : 'Starts';
  const displayEvents=config.sourceKind==='bellsync-snapshot' ? [...s.events,...(s.points || []).map(p=>({...p,kind:'point',startAt:p.at,endAt:p.at}))].sort((a,b)=>a.startAt-b.startAt) : s.events;
  const rows=displayEvents.map(e=>{const status=s.state==='preview' && viewedDate?'future':current?.id===e.id?'current':e.endAt<=now?'complete':'future'; const displayRoom=config.preferences.showRooms && e.room ? `<small>Room ${esc(e.room)}</small>` : ''; const fullLabel=scheduleRowLabel(e,config.preferences.scheduleLabels),rowLabel=e.kind==='point'?'':scheduleBadge(e,config.preferences.scheduleLabels); return `<div class="row ${status} ${rowLabel?'':'no-label'} schedule-card">${rowLabel?`<span class="badge" title="${esc(fullLabel)}" aria-label="${esc(fullLabel)}">${esc(rowLabel)}</span>`:''}<div class="row-activity"><strong title="${esc(eventTitle(e))}">${esc(eventTitle(e))}</strong>${displayRoom}${e.kind==='point'?'<small>Point reminder · classroom activity continues</small>':''}<span class="row-state">${status==='current'?'<span class="now">NOW</span>':''}</span></div><div class="row-trailing"><time>${scheduleTimeText(e.startAt,tz)}${e.kind==='point'?'':`<small>Ends ${scheduleTimeText(e.endAt,tz)}</small>`}</time><span class="row-completion">${status==='complete'?completionCheck('row-check'):''}</span></div></div>`}).join('')||'<p class="sub">No schedule is listed for this date.</p>';
  const markup=`<main class="dashboard size-${esc(config.preferences.displaySize)}" style="--accent:${accent()}"><section class="left"><header class="header"><div class="identity"><img class="mark" src="./public/assets/bellsync-display-icon.png" alt="BellSync" width="48" height="48"><div><strong>${esc(config.profileName||config.school.displayName)}</strong>${config.preferences.showSchoolName?`<small>${esc(config.school.displayName)}</small>`:''}</div></div><div><div class="clock">${timeText(now,tz)}</div><span class="meta">${esc(dayName(viewedDate?zonedTimestamp(viewedDate,'12:00',tz):now,tz))} · ${esc(dayLabel)}</span>${sharedToolbarHost ? '' : displayToolbarMarkup()}</div></header>${lunchWarning(config,'lunch-warning',s.day)}<div class="status"><article class="status-card"><div class="ring ${isComplete?'is-complete':''}" style="--progress:${isComplete?100:progress}"><div>${isComplete?completionCheck('completion-check'):`<div class="countdown${remaining.split(':').length===3?' has-hours':''}">${target?remaining:'—'}</div>`}<div class="state-label">${isComplete?'COMPLETE':modeTitle}</div></div></div><div class="event-title">${esc(isComplete?'Done for today':title)}</div>${isComplete?'':`<div class="details">${room?`Room ${esc(room)} · `:''}${detailTime != null?`${esc(detailLabel)} ${scheduleTimeText(detailTime,tz)}`:s.state==='preview'?'No scheduled activities':'No active bell'}</div>`}${progressIndicators(now,s.key)}</article></div>${next?`<article class="next-card"><div class="next-label">NEXT</div><b>${!scheduleRowLabel(next,'blocks') || isRedundantScheduleBadge(scheduleRowLabel(next,'blocks'),eventTitle(next))?'':`${esc(scheduleRowLabel(next,'blocks'))} · `}${esc(eventTitle(next))}</b><div class="sub">Starts ${scheduleTimeText(next.startAt,tz)}${config.preferences.showRooms && next.room?` · Room ${esc(next.room)}`:''}</div></article>`:''}</section>${config.preferences.showSchedule?`<aside class="schedule"><h2>${viewedDate && viewedDate!==dateInZone(now,tz)?'SCHEDULE':"TODAY'S SCHEDULE"}</h2>${scheduleDateControls(now)}<div class="rows ${scheduleDensity(displayEvents.length)}" data-row-count="${displayEvents.length}">${rows}</div></aside>`:''}</main>`;
  paintDashboard(markup,rows,JSON.stringify([isDemo?DEMO_ID:store?.snapshot.activeProfileID,s.key,config.preferences.showSchedule]));
  const fullButton=document.querySelector('#full');
  const fullLabel=document.fullscreenElement?'Exit Full Screen':'Full Screen';
  if(fullButton.textContent!==fullLabel)fullButton.textContent=fullLabel;
  fullButton.setAttribute('aria-pressed',String(Boolean(document.fullscreenElement)));
  bindScheduleMenu();if(config.preferences.showSchedule)bindScheduleDates(now);document.querySelector('#lunch-warning')?.addEventListener('click',()=>openLunchConfiguration());document.querySelector('#settings').onclick=openSettings;document.querySelector('#full').onclick=toggleFullscreen;if(focusedAction)document.querySelector(`#${focusedAction}`)?.focus(); refreshAgendaPreview(); }
// Keep the native scroll container mounted during clock/countdown ticks, so
// wheel momentum and scrollbar dragging survive ordinary live updates.
function paintDashboard(markup,rows,viewKey) {
  const display=document.querySelector('#display');
  const left=dashboardViewKey===viewKey ? display.querySelector('.left') : null;
  const scroller=left ? display.querySelector('.rows') : null;
  if(left) {
    const next=document.createElement('div');next.innerHTML=markup;
    refreshDashboardLeft(left,next.querySelector('.left'));
    if(scroller && dashboardRowsMarkup!==rows) {
      const scrollTop=scroller.scrollTop;
      scroller.innerHTML=rows;
      scroller.scrollTop=scrollTop;
    }
  } else display.innerHTML=markup;
  dashboardViewKey=viewKey;dashboardRowsMarkup=rows;
}
// The header and branding image stay attached. Only changing text and dynamic
// cards update on ticks; the image src is never reassigned by the live renderer.
function refreshDashboardLeft(left,next) {
  for(const selector of ['.clock','.meta']) {
    const current=left.querySelector(selector),incoming=next.querySelector(selector);
    if(current.textContent!==incoming.textContent)current.textContent=incoming.textContent;
  }
  for(const selector of ['.lunch-warning','.status','.next-card']) {
    const current=left.querySelector(selector),incoming=next.querySelector(selector);
    if(current && incoming)current.replaceWith(incoming);
    else if(current)current.remove();
    else if(incoming) {
      if(selector==='.lunch-warning')left.querySelector('.header').insertAdjacentElement('afterend',incoming);
      else left.append(incoming);
    }
  }
}
function scheduleDateControls(now) {
  const date=viewedDate || dateInZone(now,config.school.timeZone);
  return `<div class="snapshot-dates"><button id="previous-date" aria-label="Previous date">‹</button><input id="view-date" type="date" aria-label="View schedule date" value="${esc(date)}"><button id="next-date" aria-label="Next date">›</button><button id="tomorrow-date">Tomorrow</button><button id="today-date">Today</button></div>`;
}
function bindScheduleDates(now) {
  const shift=(key,days)=>{const d=new Date(`${key}T12:00:00Z`);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
  const set=key=>{viewedDate=key;update();};
  const current=viewedDate || dateInZone(now,config.school.timeZone);
  document.querySelector('#previous-date').onclick=()=>set(shift(current,-1));
  document.querySelector('#next-date').onclick=()=>set(shift(current,1));
  document.querySelector('#tomorrow-date').onclick=()=>set(shift(dateInZone(Date.now(),config.school.timeZone),1));
  document.querySelector('#today-date').onclick=()=>set(null);
  document.querySelector('#view-date').onchange=event=>{if(event.target.value){event.target.blur();set(event.target.value);}};
}
function accent(){ return ({mint:'#7cf0c1',blue:'#84c7ff',purple:'#c3a2ff',pink:'#ff9ac8',orange:'#ffbd75',red:'#ff8e8e'})[config.preferences?.accent] || '#7cf0c1'; }
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen?.();
    } else if (document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen();
    } else {
      alert('Fullscreen is not available in this browser.');
    }
  } catch {
    alert('Fullscreen could not be started in this browser.');
  }
}
function modal(content) {
  viewRequest++; // Opening another task cancels an in-flight Demo switch.
  closeModal();
  const root=document.createElement('div');
  root.id='modal-root';
  root.innerHTML=`<div class="modal-backdrop"></div><section class="modal" role="dialog" aria-modal="true" aria-label="BellSync Display dialog">${content}<div class="support-help"><span>Need help with your schedule or setup?</span>${supportLink()}</div></section>`;
  document.body.append(root);
  root.querySelector('.modal-backdrop').onclick=closeModal;
  root.addEventListener('keydown', event=>{ if(event.key==='Escape') closeModal(); });
  root.querySelector('button, input, select')?.focus();
}
function closeModal(){ document.querySelector('#modal-root')?.remove(); }
function openChange(message='') {
  const profiles=store?.snapshot.savedProfiles || [];
  const active=isDemo ? DEMO_ID : store?.snapshot.activeProfileID;
  const builtinSchool=Object.keys(SNAPSHOT_SCHOOLS).find(school=>config?.school.id===school || config?.school.id.startsWith(`${school}.`));
  modal(`<header class="modal-head"><div class="identity"><img class="mark" src="./public/assets/bellsync-display-icon.png" alt="BellSync" width="48" height="48"><div><h2>Choose Schedule</h2><p>${esc(message || 'Schedules are saved only in this browser.')}</p></div></div><button class="icon-button" id="close" aria-label="Close dialog">×</button></header>${storageWarning?`<p class="notice">${esc(storageWarning)}</p>`:''}<div class="modal-actions"><section class="option-card"><b>Demo Classroom ${active===DEMO_ID?'· Active':''}</b><span>Always available. Changes are temporary unless saved as a new schedule.</span><div class="buttons"><button type="button" id="picker-demo" class="secondary">Open Demo</button>${isDemo?'<button type="button" id="copy-demo" class="secondary">Save Demo as New Schedule</button>':''}</div></section>${profiles.map(p=>`<section class="option-card"><b>${esc(p.configuration.profileName)} ${p.id===active?'· Active':''}</b><span>${esc(p.configuration.school.displayName)} · ${esc(p.configuration.rotation?.kind || 'Imported school snapshot')}</span>${lunchWarning(p.configuration,`profile-lunch-${p.id}`)}<div class="buttons"><button type="button" class="secondary" data-open-profile="${esc(p.id)}">Open</button><button type="button" class="secondary" data-rename-profile="${esc(p.id)}">Rename</button><button type="button" class="secondary destructive" data-remove-profile="${esc(p.id)}">Remove</button></div></section>`).join('')}</div><footer class="modal-footer">${builtinSchool?`<button type="button" class="secondary" id="${builtinSchool==='doyle'?'change-doyle':'change-builtin'}">Change ${SNAPSHOT_SCHOOLS[builtinSchool].replace(' School','')} Schedule</button>`:''}${profiles.length?'<button type="button" class="secondary" id="export-all">Export All Display Schedules</button>':''}<button type="button" class="primary" id="add-profile">Add / Import Schedule</button></footer>`);
  document.querySelector('#close').onclick=closeModal;
  document.querySelector('#picker-demo').onclick=loadDemo;
  for(const p of profiles)document.querySelector(`#profile-lunch-${p.id}`)?.addEventListener('click',()=>openLunchConfiguration(p.id));
  document.querySelector('#copy-demo')?.addEventListener('click',()=>openEditor(clone(config),null));
  document.querySelector('#add-profile').onclick=openAdd;
  if(builtinSchool)document.querySelector(builtinSchool==='doyle'?'#change-doyle':'#change-builtin').onclick=()=>chooseBuiltinProfile(builtinSchool);
  document.querySelector('#export-all')?.addEventListener('click',exportAll);
  document.querySelectorAll('[data-open-profile]').forEach(b=>b.onclick=()=>selectProfile(b.dataset.openProfile));
  document.querySelectorAll('[data-remove-profile]').forEach(b=>b.onclick=()=>removeProfile(b.dataset.removeProfile));
  document.querySelectorAll('[data-rename-profile]').forEach(b=>b.onclick=()=>{
    const p=store.snapshot.savedProfiles.find(p=>p.id===b.dataset.renameProfile);
    const name=prompt('Profile name:',p.configuration.profileName);
    if(name===null)return;
    try {store.rename(p.id,name.trim());if(!isDemo)config=store.activeConfiguration;render();openChange('Profile renamed.');}
    catch(error){alert(error.message);}
  });
}

function openAdd() {
  setupPickerModal('Set Up BellSync Display',schoolChoices()+setupActions(['new-setup','native-import','web-import','add-demo']),'Saved Schedules');
  document.querySelector('#close').onclick=closeModal;
  document.querySelector('#school-directory-back').onclick=()=>openChange();
  document.querySelector('#add-demo').onclick=loadDemo;
  bindSchoolChoices();
  document.querySelector('#new-setup').onclick=()=>openEditor(newWebConfig(),null);
  document.querySelector('#native-import').onclick=()=>{closeModal();nativeInput.click();};
  document.querySelector('#web-import').onclick=()=>{closeModal();displayInput.click();};
}
function rotationChoices() { return [['same','Same Every Day'],['day-1-5','Day 1–5'],['day-1-6','Day 1–6'],['day-1-7','Day 1–7'],['ab','A/B'],['ag','A–G'],['custom','Custom Rotation']]; }
function labelsFor(kind, customText) { if(kind==='same') return [{id:'every',label:'Every Day'}]; if(kind==='ab') return ['A','B'].map(x=>({id:x.toLowerCase(),label:x})); if(kind==='ag') return 'ABCDEFG'.split('').map(x=>({id:x.toLowerCase(),label:x})); const count=Number(kind.match(/\d$/)?.[0]); if(count) return Array.from({length:count},(_,i)=>({id:`day-${i+1}`,label:`Day ${i+1}`})); return String(customText||'').split(',').map(x=>x.trim()).filter(Boolean).map((label,i)=>({id:`rotation-${i+1}-${slug(label)}`,label})); }
function periodRow(p,index) { return `<div class="period-row" data-index="${index}"><input data-key="label" value="${esc(p.label)}" aria-label="Period name"><input data-key="start" type="time" value="${esc(p.start)}" aria-label="Start time"><input data-key="end" type="time" value="${esc(p.end)}" aria-label="End time"><select data-key="kind">${option('academic',p.kind||'academic','Class')}${option('support',p.kind,'Advisory / FLEX / WIN')}${option('lunch',p.kind,'Lunch')}${option('passing',p.kind,'Passing Time')}${option('other',p.kind,'Other')}</select><button type="button" class="small-button up">↑</button><button type="button" class="small-button down">↓</button><button type="button" class="small-button destructive remove-period">Delete</button></div>`; }
function timingEditor(value,root,expanded=false) {
  const section=document.createElement('details');section.className='editor-section timing-editor';section.open=expanded;
  const heading=document.createElement('summary');heading.textContent='Activity Timing Overrides';section.append(heading);
  const help=document.createElement('p');help.textContent='Source times come from BellSync. Adjusted times apply only to this Web Display profile; Bell Timing Adjustment is applied separately at runtime.';section.append(help);
  const fields=[];
  for(const item of timingCatalog(value)) {
    const edit=value.timingOverrides?.find(e=>timingKey(e)===timingKey(item));
    const row=document.createElement('div');row.className='timing-row';
    const label=document.createElement('strong');label.textContent=`${item.group} · ${item.label}`;row.append(label);
    const clock=time=>formatClock(zonedTimestamp('2026-10-07',time,value.school.timeZone),value.school.timeZone,value.preferences.hour24);
    const source=document.createElement('small');source.textContent=`Source time: ${[...new Set(item.sources.map(s=>s.end?`${clock(s.start)} – ${clock(s.end)}`:clock(s.start)))].join(' / ')}`;row.append(source);
    const inputs={},initial={},record={item,inputs,initial,edit,reset:false};
    const shift=(keys,minutes)=>{
      const values=keys.map(key=>{
        const time=inputs[key].value;
        if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))return null;
        const [h,m]=time.split(':').map(Number),total=h*60+m+minutes;
        return total<0 || total>=1440 ? null : `${String(Math.floor(total/60)).padStart(2,'0')}:${String(total%60).padStart(2,'0')}`;
      });
      if(values.some(v=>v===null)){showEditorError('Keep adjusted times within the same day (00:00–23:59).');return;}
      keys.forEach((key,i)=>{inputs[key].value=values[i];});showEditorError('');
    };
    const quickButtons=(keys)=>{
      const group=document.createElement('div');group.className='timing-steps';
      for(const minutes of [-5,-1,1,5]){
        const button=document.createElement('button');button.type='button';button.className='small-button';button.textContent=`${minutes>0?'+':''}${minutes}m`;
        button.setAttribute('aria-label',`${item.group}, ${item.label}: ${keys.length===2?'shift entire activity':keys[0]} ${Math.abs(minutes)} minute${Math.abs(minutes)===1?'':'s'} ${minutes<0?'earlier':'later'}`);
        button.onclick=()=>shift(keys,minutes);group.append(button);
      }
      return group;
    };
    for(const key of item.type==='point'?['time']:['start','end']) {
      const label=document.createElement('div');label.className='timing-control';label.textContent=key==='time'?'Adjusted time':`Adjusted ${key}`;
      const input=document.createElement('input');input.type='time';input.step='60';input.value=edit?.[key] || item.sources[0][key==='time'?'start':key];initial[key]=input.value;
      input.setAttribute('aria-label',`${item.group}, ${item.label}, adjusted ${key}`);label.append(input);inputs[key]=input;label.append(quickButtons([key]));row.append(label);
    }
    if(item.type!=='point'){
      const whole=document.createElement('div');whole.className='timing-shift';
      const title=document.createElement('strong');title.textContent='Shift Entire Activity';whole.append(title,quickButtons(['start','end']));row.append(whole);
    }
    const reset=document.createElement('button');reset.type='button';reset.className='secondary';reset.textContent='Reset to Source';reset.onclick=()=>{record.reset=true;for(const [key,input] of Object.entries(inputs))input.value=item.sources[0][key==='time'?'start':key];showEditorError('');};row.append(reset);
    section.append(row);fields.push(record);
  }
  root.append(section);if(root.id==='managed-editor')root.insertBefore(section,root.querySelector('.modal-footer'));return fields;
}
function openTimingOverrides() {
  if(!config)return;
  const working=clone(config),targetID=isDemo?null:requireStore().snapshot.activeProfileID,mode=isDemo?'demo':'edit';
  modal(`<header class="modal-head"><div><h2>Activity Timing Overrides</h2><p>Adjust individual class, lunch, bathroom, or activity times for this Web Display profile. Source times stay unchanged.</p></div><button id="close" class="icon-button" aria-label="Close dialog">×</button></header><form id="timing-form"><div id="timing-fields"></div><p class="form-error" id="form-error" role="alert"></p><footer class="modal-footer"><button type="button" id="cancel" class="secondary">Cancel</button><button class="primary">Save Changes</button></footer></form>`);
  const root=document.querySelector('#timing-fields');root.replaceChildren();
  const fields=timingEditor(working,root,true);
  document.querySelector('#close').onclick=closeModal;document.querySelector('#cancel').onclick=closeModal;
  document.querySelector('#timing-form').onsubmit=e=>{e.preventDefault();try{saveEditor(setTimingOverrides(working,timingInputValues(fields)),targetID,mode);}catch(error){showEditorError(error.message);}};
}
function timingInputValues(fields) {
  return fields.map(({item,inputs,initial,edit,reset})=>({type:item.type,templateID:item.templateID,id:item.id,...Object.fromEntries(Object.entries(inputs).map(([key,input])=>{
    const sourceKey=key==='time'?'start':key;
    // Preserve untouched partial overrides and dated source variants. Merely
    // displaying the first source time must not freeze future source revisions.
    const value=!reset && input.value===initial[key] ? edit?.[key] ?? '' :
      input.value===item.sources[0][sourceKey] && (reset || item.sources.every(s=>s[sourceKey]===input.value)) ? '' : input.value;
    return [key,value];
  }))}));
}
// WSHS controls edit only a detached profile draft. Cancel never writes storage.
function wshsSettings(working,root,layout={}) {
  const compact=Boolean(layout.lunchRoot),lunchRoot=Object.hasOwn(layout,'lunchRoot')?layout.lunchRoot:root,calendarRoot=Object.hasOwn(layout,'calendarRoot')?layout.calendarRoot:root;
  const raw=working.portable.shared,d=raw.schoolDefinitionSnapshot;
  const section=document.createElement('section');section.className='editor-section';
  const heading=document.createElement('h3');heading.textContent=compact?'Lunch assignments':'Winter Springs lunch selections';section.append(heading);
  const semesterOne=document.createElement('div'),semesterTwo=document.createElement('div');
  if(compact){semesterOne.className=semesterTwo.className='customize-semester';semesterOne.innerHTML='<h3>Semester 1</h3>';semesterTwo.innerHTML='<h3>Semester 2</h3><p class="help">Begins January 6, 2027 · Automatic uses the opposite lunch.</p>';section.append(semesterOne,semesterTwo);}
  const originalAssignments=clone(raw.assignments),originalPreferences=raw.wshsLunchPreferences?clone(raw.wshsLunchPreferences):null;
  const lunchFields=['P5','P6'].map(period=>{
    const preference=wshsLunchPreference(raw,period);
    const label=document.createElement('label');label.textContent=compact?`Period ${period.slice(1)}`:`Semester 1 · Period ${period.slice(1)}`;
    const select=document.createElement('select');select.setAttribute('aria-label',compact?`Semester 1, ${label.textContent}`:label.textContent);
    select.innerHTML=option('L1',preference.selectedOptionID,'First Lunch')+option('L2',preference.selectedOptionID,'Second Lunch');label.append(select);(compact?semesterOne:section).append(label);
    const secondLabel=document.createElement('label');secondLabel.textContent=compact?`Period ${period.slice(1)}`:`Semester 2 · Period ${period.slice(1)} · from January 6`;
    const second=document.createElement('select');second.setAttribute('aria-label',compact?`Semester 2, ${secondLabel.textContent}`:secondLabel.textContent);
    second.innerHTML=option('',preference.secondSemesterOptionID ?? '','Automatic · opposite of semester 1')+option('L1',preference.secondSemesterOptionID,'First Lunch')+option('L2',preference.secondSemesterOptionID,'Second Lunch');secondLabel.append(second);(compact?semesterTwo:section).append(secondLabel);
    return {period,select,second,initial:preference};
  });
  const effective=document.createElement('p');effective.className='notice';if(!layout.setup)section.append(effective);
  const reference=viewedDate || dateInZone(Date.now(),working.school.timeZone),day=schoolDay(working,reference),template=d.scheduleTemplates.find(t=>t.id===day?.schedule);
  const updateEffective=()=>{
    const labels={L1:'First Lunch',L2:'Second Lunch'},semester=reference<WSHS_SECOND_SEMESTER?1:2;
    const choices=lunchFields.map(f=>{
      const opposite=f.select.value==='L1'?'L2':'L1',second=f.second.value || opposite;
      f.second.options[0].textContent=`Automatic · ${labels[opposite]} (opposite of semester 1)`;
      return `${f.period}: ${labels[semester===1?f.select.value:second]}`;
    });
    const rule=d.lunchRules.find(r=>r.templateID===template?.id);
    effective.textContent=`Effective for ${reference} (semester ${semester}): ${choices.join('; ')}. ${!day?'No school.':!template?'Bell times unavailable.':rule?`This schedule uses ${rule.periodID} lunch.`:'This schedule has no lunch.'}`;
  };
  for(const field of lunchFields){field.select.onchange=updateEffective;field.second.onchange=updateEffective;}updateEffective();
  const notice=document.createElement('p');notice.className='notice';notice.textContent='Semester two defaults to the opposite saved semester-one lunch for each period, with independent overrides. Actual templates select P5 or P6: December 15 and May 20 use P6; May 19 uses P5. Half-day exams have no lunch. Changing the viewed date never saves lunch choices.';if(!layout.setup){if(compact){const help=document.createElement('details');help.className='customize-disclosure';help.innerHTML='<summary>About lunch assignments</summary>';help.append(notice);section.append(help);}else section.append(notice);}
  const calendarSection=document.createElement('section');calendarSection.className='editor-section';
  if(raw.wshsUpdateConflicts?.length){const conflicts=document.createElement('p');conflicts.className='notice';conflicts.textContent=`Source update conflicts: ${raw.wshsUpdateConflicts.join('; ')}. Existing custom records take precedence; review before relying on published exam bells.`;if(compact){const disclosure=document.createElement('details');disclosure.className='customize-disclosure';const title=document.createElement('summary');title.textContent=`Preserved custom changes (${raw.wshsUpdateConflicts.length})`;disclosure.append(title,conflicts);calendarSection.append(disclosure);}else calendarSection.append(conflicts);}
  const calendarHeading=document.createElement('h3');calendarHeading.textContent='Conditional make-up days';calendarSection.append(calendarHeading);
  const calendarNote=document.createElement('p');calendarNote.className='notice';calendarNote.textContent='Leave these dates closed unless the school confirms both attendance and ordinary weekday bells. May 26 is outside the normal school year. The six confirmed early-dismissal exam days finish at 11:40 AM. Future state-testing schedules await confirmation.';if(compact)calendarNote.textContent='Keep dates closed unless your school confirms ordinary weekday bells.';calendarSection.append(calendarNote);
  const corrections=(raw.calendarCorrections ?? []).map(row=>({...row}));
  const calendarFields=Object.entries(d.calendarExceptions).filter(([,e])=>/Conditional .*make-up/i.test(e.note || '')).sort(([a],[b])=>a.localeCompare(b)).map(([key])=>{
    const label=document.createElement('label');label.textContent=compact?new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(`${key}T12:00Z`)):key;
    const select=document.createElement('select'),existing=corrections.find(r=>r.dateKey===key),initial=existing?.kind==='schoolInSession'?'schoolInSession':'noSchool';
    select.setAttribute('aria-label',`${key} make-up day`);select.innerHTML=option('noSchool',initial,'No school · conditional')+option('schoolInSession',initial,compact?'Use weekday bells':'School confirmed ordinary weekday bells');label.append(select);calendarSection.append(label);
    return {key,select,initial};
  });
  if(compact){lunchRoot?.append(section);calendarRoot?.append(calendarSection);}
  else {section.append(...calendarSection.childNodes);root.append(section);}
  return ()=>{
    raw.assignments=clone(originalAssignments);
    if(originalPreferences)raw.wshsLunchPreferences=clone(originalPreferences);else delete raw.wshsLunchPreferences;
    for(const {period,select,second,initial} of lunchFields) {
      const secondChoice=second.value || null;
      if(select.value!==initial.selectedOptionID || secondChoice!==initial.secondSemesterOptionID) {
        raw.wshsLunchPreferences ??= {};
        raw.wshsLunchPreferences[period]={selectedOptionID:select.value,secondSemesterOptionID:secondChoice};
        if(select.value!==initial.selectedOptionID){raw.assignments.all ??= {};raw.assignments.all[period] ??= {title:`Period ${period.slice(1)}`,room:'',block:period};raw.assignments.all[period].lunch=select.value;}
      }
    }
    const nextCorrections=corrections.map(row=>({...row}));
    for(const {key,select,initial} of calendarFields)if(select.value!==initial) {
      const index=nextCorrections.findIndex(r=>r.dateKey===key);if(index>=0)nextCorrections.splice(index,1);
      if(select.value==='schoolInSession')nextCorrections.push({id:crypto.randomUUID(),schoolProfileID:'wshs',dateKey:key,kind:'schoolInSession',createdAt:new Date().toISOString()});
    }
    raw.calendarCorrections=nextCorrections;
  };
}
// Feature discovery stays with the existing school-specific settings renderer.
// The shared editor only arranges supported controls; it adds no school rules.
function importedEditorControls(working) {
  const lunchRows=requiredLunchAssignments(working);
  if(working.school.id==='wshs') {
    const raw=working.portable.shared;
    const calendar=Object.values(raw.schoolDefinitionSnapshot.calendarExceptions).some(e=>/Conditional .*make-up/i.test(e.note || '')) || Boolean(raw.wshsUpdateConflicts?.length);
    return {lunch:lunchRows.length>0,calendar,render:(lunch,calendar)=>wshsSettings(working,lunch,{lunchRoot:lunch,calendarRoot:calendar})};
  }
  return {lunch:lunchRows.length>0,calendar:false,render:null};
}
function openPortableEditor(value,targetID,focusLunch=false) {
  const working=clone(value),raw=working.portable.shared,d=raw.schoolDefinitionSnapshot,controls=importedEditorControls(working);
  const opener=document.activeElement,openerID=opener?.id;
  const tabs=[['classes','Classes'],...(controls.lunch?[['lunch','Lunch']]:[]),...(controls.calendar?[['calendar','Calendar']]:[])];
  modal(`<header class="modal-head"><div><h2 id="customize-title">Customize Schedule</h2><p>${esc(working.school.displayName)}</p></div><button id="close" class="icon-button" aria-label="Close Customize Schedule">×</button></header><form id="portable-editor" class="customize-form" novalidate><div class="customize-tabs" role="tablist" aria-label="Schedule customization">${tabs.map(([id,label],i)=>`<button type="button" id="customize-tab-${id}" role="tab" aria-controls="customize-${id}" aria-selected="${i===0}" tabindex="${i===0?0:-1}">${label}</button>`).join('')}</div><div class="customize-scroll">${tabs.map(([id],i)=>`<section id="customize-${id}" class="customize-panel" role="tabpanel" aria-labelledby="customize-tab-${id}" tabindex="0" ${i?'hidden':''}>${id==='classes'?'<label class="customize-profile">Schedule display name<input name="profileName" required maxlength="2000" aria-label="Schedule display name"></label><div id="portable-fields"></div>':''}</section>`).join('')}</div><p class="form-error" id="form-error" role="alert" tabindex="-1"></p><footer class="modal-footer customize-footer"><button id="cancel" type="button" class="secondary">Cancel</button><button type="submit" class="primary">Save Changes</button></footer></form>`);
  const modalRoot=document.querySelector('#modal-root'),dialog=modalRoot.querySelector('.modal'),form=document.querySelector('#portable-editor'),root=document.querySelector('#portable-fields');
  dialog.classList.add('customize-modal');dialog.setAttribute('aria-labelledby','customize-title');dialog.removeAttribute('aria-label');
  const support=dialog.querySelector('.support-help');if(support)form.querySelector('.customize-footer').prepend(support);
  form.elements.profileName.value=working.profileName;
  const scroll=form.querySelector('.customize-scroll'),scrollPositions=new Map();let activeTab='classes';
  const activate=(id,focus=false)=>{
    scrollPositions.set(activeTab,scroll.scrollTop);
    for(const [key] of tabs){const active=key===id,tab=form.querySelector(`#customize-tab-${key}`);tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;form.querySelector(`#customize-${key}`).hidden=!active;}
    activeTab=id;scroll.scrollTop=scrollPositions.get(id) || 0;
    if(focus)form.querySelector(`#customize-tab-${id}`).focus();
  };
  tabs.forEach(([id],index)=>{
    const tab=form.querySelector(`#customize-tab-${id}`);tab.onclick=()=>activate(id);
    tab.onkeydown=event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:tabs.length-1))%tabs.length;activate(tabs[next][0],true);}};
  });
  const revealField=(input)=>{
    const panel=input?.closest('[role="tabpanel"]');if(panel)activate(panel.id.replace('customize-',''));
    for(let details=input?.closest('details');details;details=details.parentElement.closest('details'))details.open=true;
    input?.focus();
  };
  const showFailure=(message,input=null)=>{
    const panel=input?.closest('[role="tabpanel"]'),tab=tabs.find(([id])=>`customize-${id}`===panel?.id)?.[1];
    const name=input?.getAttribute('aria-label') || (input===form.elements.profileName?'Schedule display name':'');
    showEditorError(`${tab?`${tab} · `:''}${name?`${name}: `:''}${message}`);
    if(input){input.setAttribute('aria-invalid','true');input.setAttribute('aria-describedby','form-error');revealField(input);}else form.querySelector('#form-error').focus();
  };
  form.addEventListener('input',event=>{if(event.target.hasAttribute('aria-invalid')){event.target.removeAttribute('aria-invalid');event.target.removeAttribute('aria-describedby');}showEditorError('');});
  const restoreFocus=()=>{const target=(openerID && document.getElementById(openerID)) || (opener?.isConnected?opener:null);(target?.getClientRects().length && !target.closest('[hidden]')?target:document.querySelector('#schedule-toggle'))?.focus();};
  const dismiss=()=>{closeModal();restoreFocus();};
  document.querySelector('#close').onclick=dismiss;document.querySelector('#cancel').onclick=dismiss;modalRoot.querySelector('.modal-backdrop').onclick=dismiss;
  modalRoot.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();dismiss();return;}
    if(event.key==='Tab'){
      const items=[...dialog.querySelectorAll('button,input,select,a[href],summary,[tabindex="0"]')].filter(el=>!el.disabled && el.tabIndex>=0 && el.getClientRects().length);
      const first=items[0],last=items.at(-1);
      if(event.shiftKey && document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first?.focus();}
    }
  },true);
  const fields=[],lunchFields=[],initialEdits=clone(working.portable.edits);
  // Keep school renderers separate from generic lunch options.
  const applySchool=controls.render?.(form.querySelector('#customize-lunch'),form.querySelector('#customize-calendar'));
  if(controls.lunch && !applySchool){
    const section=form.querySelector('#customize-lunch');
    for(const r of requiredLunchAssignments(working)){
      const label=document.createElement('label');label.className='customize-lunch-row';label.textContent=`${d.cycle.dayDisplayNames?.[r.day] || `Day ${r.day}`} · ${d.periodDefinitions.find(p=>p.id===r.period)?.displayName || r.period}`;
      const select=document.createElement('select');select.setAttribute('aria-label',`${label.textContent}, lunch selection`);
      const selected=raw.assignments[r.day]?.[r.period]?.lunch || '';
      select.innerHTML=option('',selected,'Choose lunch')+r.choices.map(choice=>option(choice,selected,choice==='NO_LUNCH'?'No Lunch':choice.replace('L','Lunch '))).join('');select.value=selected;
      const field={...r,select,changed:false};select.onchange=()=>{field.changed=true;};label.append(select);section.append(label);lunchFields.push(field);
    }
  }
  const personalPeriods=new Set((raw.personalActivities ?? []).map(p=>p.sourcePeriodID));
  for(const [type,items] of [['period',d.periodDefinitions.filter(p=>!personalPeriods.has(p.id))],['personal',raw.personalActivities ?? []]]) {
    if(!items.length)continue;
    const section=document.createElement('section');section.className='customize-activities';
    const heading=document.createElement('h3');heading.textContent=type==='period'?'Classes & activities':'Personal activities';section.append(heading);
    const columns=document.createElement('div');columns.className='customize-columns';columns.setAttribute('aria-hidden','true');columns.innerHTML='<span>Activity</span><span>Display name</span><span>Room <small>(optional)</small></span>';section.append(columns);
    for(const item of items) {
      const edit=working.portable.edits.find(e=>e.type===type && e.id===item.id),baseTitle=item.displayName || item.title;
      const row=document.createElement('div');row.className='customize-class-row';
      const source=document.createElement('span');source.className='customize-source';source.textContent=type==='period' && /^P\d+$/.test(item.id)?item.id:baseTitle;source.title=baseTitle;
      const titleLabel=document.createElement('label'),caption=document.createElement('span');caption.className='sr-only';caption.textContent='Display name';
      const title=document.createElement('input');title.value=edit?.title || baseTitle;title.required=true;title.maxLength=2000;title.setAttribute('aria-label',`${baseTitle}, display name`);titleLabel.append(caption,title);
      const roomLabel=document.createElement('label'),roomCaption=document.createElement('span');roomCaption.className='sr-only';roomCaption.textContent='Room (optional)';
      const room=document.createElement('input');room.value=edit?.room ?? item.room ?? '';room.maxLength=2000;room.placeholder='Room';room.setAttribute('aria-label',`${baseTitle}, room override (optional)`);roomLabel.append(roomCaption,room);
      row.append(source,titleLabel,roomLabel);section.append(row);fields.push({type,id:item.id,title,room,baseTitle,baseRoom:item.room ?? '',initialTitle:title.value,initialRoom:room.value});
    }
    root.append(section);
  }
  const timingFields=timingCatalog(working).length?timingEditor(working,root):[];
  const advanced=root.querySelector('.timing-editor');if(advanced){advanced.classList.add('customize-disclosure');advanced.querySelector('summary').textContent='Advanced Timing';}
  if(focusLunch && controls.lunch){activate('lunch');(lunchFields.find(f=>!f.select.value)?.select || form.querySelector('#customize-lunch select'))?.focus();}else activate('classes',true);
  let stage='classes';
  form.onsubmit=event=>{event.preventDefault();
    const invalid=[...form.elements].find(input=>input.willValidate && !input.validity.valid);
    if(invalid){showFailure(invalid.validationMessage,invalid);return;}
    const blank=!form.elements.profileName.value.trim()?form.elements.profileName:fields.find(f=>!f.title.value.trim())?.title;
    if(blank){showFailure('Enter a display name.',blank);return;}
    try{
      working.profileName=form.elements.profileName.value.trim();
      working.portable.edits=clone(initialEdits);
      for(const f of fields) {
        if(f.title.value===f.initialTitle && f.room.value===f.initialRoom)continue;
        let edit=working.portable.edits.find(e=>e.type===f.type && e.id===f.id);
        if(!edit){edit={type:f.type,id:f.id};working.portable.edits.push(edit);}
        if(f.title.value!==f.initialTitle)edit.title=f.title.value.trim();
        if(f.room.value!==f.initialRoom)edit.room=f.room.value.trim();
      }
      stage='school';applySchool?.();stage='timing';
      const timed=setTimingOverrides(working,timingInputValues(timingFields));stage='lunch';
      const next=setProfileLunchChoices(timed,lunchFields.filter(f=>f.changed).map(f=>({...f,lunch:f.select.value})));stage='save';
      save(next,targetID);maybePromptLunch(targetID || store.snapshot.activeProfileID);
      restoreFocus();
    }catch(error){
      let input=null;
      if(stage==='timing'){
        const edits=timingInputValues(timingFields);
        const index=timingFields.findIndex((f,i)=>f.item.sources.some(s=>(edits[i].end || s.end) && (edits[i].end || s.end)<=(edits[i].start || s.start)));
        const field=timingFields[index] || timingFields.find(f=>error.message.includes(f.item.label)) || timingFields[0];input=field?.inputs.end || field?.inputs.time || field?.inputs.start;
      }else if(stage==='lunch' && /display name|title|room/i.test(error.message))input=form.elements.profileName.value.trim()?fields.find(f=>!f.title.value.trim())?.title:form.elements.profileName;
      showFailure(error.message,input);
    }
  };
}
function openManagedEditor(value, targetID,focusLunch=false) {
  const working=clone(value),wmhs=working.school.id==='wmhs';
  const days=[...new Set([...Array.from({length:wmhs?7:6},(_,i)=>String(i+1)),...Object.keys(working.assignments)])];
  for(const day of days) working.assignments[day] ??= {};
  for(const {day,period} of requiredLunchAssignments(value))working.assignments[day][period] ??= {title:'',room:''};
  let activeDay=(focusLunch?unresolvedLunchAssignments(value)[0]?.day:null) || days[0],fields=[],lunchFields=[];
  const changes=new Map(),draftLunch=new Map();
  const lunchPeriods=new Set(managedLunchPeriods(working));
  modal(`<header class="modal-head"><div><h2>${targetID?(wmhs?'Edit WMHS Schedule':'Edit Galvin Schedule'):'Set Up '+esc(value.school.displayName)}</h2><p>Schedule timing and rotation come from BellSync. ${wmhs?'Customize your class names, rooms, and lunch.':'Customize your class names and rooms. Lunch follows your grade schedule.'}</p></div><button id="close" class="icon-button" aria-label="Close dialog">×</button></header><form id="managed-editor" class="managed-editor"><div class="managed-editor-top"><label>Display name<input name="profileName" required></label><div id="managed-days" class="managed-days" role="group" aria-label="Rotation day"></div><div class="managed-columns" aria-hidden="true"><span>${wmhs?'Block':'Period'}</span><span>Class</span><span>Room <small>(optional)</small></span></div></div><div id="managed-classes" class="managed-classes" role="region" aria-label="Selected rotation day"></div><p class="form-error" id="form-error" role="alert"></p><footer class="modal-footer managed-footer"><button type="button" class="secondary" id="cancel">Cancel</button><button type="submit" class="primary">${targetID?'Save Changes':'Use This Schedule'}</button></footer></form>`);
  document.querySelector('#modal-root .modal')?.classList.add('managed-modal');
  const form=document.querySelector('#managed-editor'),root=document.querySelector('#managed-classes'),tabs=document.querySelector('#managed-days');
  form.elements.profileName.value=working.profileName;
  const key=(day,period)=>`${day}:${period}`;
  const syncDraft=()=>{
    for(const f of fields) {
      working.assignments[f.day][f.period].title=f.title.value;
      working.assignments[f.day][f.period].room=f.room.value;
      const original=value.assignments[f.day]?.[f.period] || {},change={day:f.day,period:f.period};
      if(f.title.value!==(original.title || '')) change.title=f.title.value;
      if(f.room.value!==(original.room || '')) change.room=f.room.value;
      if(draftLunch.has(key(f.day,f.period))) change.lunch=draftLunch.get(key(f.day,f.period));
      if(Object.keys(change).length>2) changes.set(key(f.day,f.period),change);
      else changes.delete(key(f.day,f.period));
    }
    for(const f of lunchFields) if(f.changed) {
      draftLunch.set(key(f.day,f.period),f.select.value);
      changes.set(key(f.day,f.period),{...changes.get(key(f.day,f.period)),day:f.day,period:f.period,lunch:f.select.value});
    }
  };
  const buttons=[];tabs.replaceChildren();
  const renderDay=()=>{
    fields=[];lunchFields=[];root.replaceChildren();
    root.setAttribute('aria-label',`Day ${activeDay} classes`);
    for(const button of buttons) {const selected=button.dataset.day===activeDay;button.setAttribute('aria-pressed',String(selected));button.className=`day-tab${selected?' active':''}`;}
    const section=document.createElement('section');section.className='managed-day';
    section.setAttribute('data-day',activeDay);
    const heading=document.createElement('h3');heading.className='sr-only';heading.textContent=`Day ${activeDay}`;section.append(heading);
    for(const [period,a] of Object.entries(working.assignments[activeDay])) {
      const row=document.createElement('div');row.className='managed-assignment';
      const periodName=wmhs?(period==='flex'?'FLEX':`Period ${period}`):(period==='HR'?'Homeroom':`Period ${period.slice(1)}`);
      const blockID=a.block?.trim();
      const badgeText=wmhs ? (period==='flex'?'FLEX':blockID?.replace(/^([A-G])(?: Block)?$/i,'$1') || `P${period}`) : period;
      const source=document.createElement('div');source.className='managed-source';
      const badge=document.createElement('strong');badge.className='managed-badge';badge.textContent=badgeText;
      const detail=document.createElement('small');detail.textContent=period==='flex'?'':periodName;
      source.append(badge,detail);
      const titleLabel=document.createElement('label'),titleCaption=document.createElement('span');titleCaption.className='managed-field-caption';titleCaption.textContent='Class';
      const title=document.createElement('input');title.value=a.title || '';title.setAttribute('aria-label',`Day ${activeDay}, ${periodName}, class name`);titleLabel.append(titleCaption,title);
      const roomLabel=document.createElement('label'),roomCaption=document.createElement('span');roomCaption.className='managed-field-caption';roomCaption.textContent='Room (optional)';
      const room=document.createElement('input');room.value=a.room || '';room.setAttribute('aria-label',`Day ${activeDay}, ${periodName}, room (optional)`);roomLabel.append(roomCaption,room);
      row.append(source,titleLabel,roomLabel);fields.push({day:activeDay,period,title,room});
      if(lunchPeriods.has(period)) {
        const lunchLabel=document.createElement('label');lunchLabel.className='managed-lunch';
        const caption=document.createElement('span');caption.textContent='Lunch';
        const select=document.createElement('select');select.setAttribute('aria-label',`Day ${activeDay}, ${badgeText}, ${periodName}, lunch selection`);
        const selected=draftLunch.get(key(activeDay,period)) ?? a.lunch ?? '';
        select.innerHTML=option('',selected,'Choose lunch')+LUNCH_CHOICES.map((choice,i)=>option(choice,selected,i===3?'No Lunch':`Lunch ${i+1}`)).join('');select.value=selected;
        const field={day:activeDay,period,select,changed:draftLunch.has(key(activeDay,period))};select.onchange=()=>{field.changed=true;};lunchFields.push(field);
        lunchLabel.append(caption,select);row.append(lunchLabel);
      }
      section.append(row);
    }
    root.append(section);
  };
  for(const day of days) {
    const button=document.createElement('button');button.type='button';button.dataset.day=day;button.textContent=`Day ${day}`;
    button.onclick=()=>{syncDraft();activeDay=day;renderDay();};
    button.onkeydown=event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const i=days.indexOf(activeDay),next=event.key==='Home'?0:event.key==='End'?days.length-1:(i+(event.key==='ArrowRight'?1:days.length-1))%days.length;buttons[next].onclick();buttons[next].focus();}};
    buttons.push(button);tabs.append(button);
  }
  const timingFields=timingEditor(value,form);
  renderDay();if(focusLunch)lunchFields[0]?.select.focus();
  document.querySelector('#close').onclick=closeModal;document.querySelector('#cancel').onclick=closeModal;
  form.onsubmit=e=>{e.preventDefault();syncDraft();try{save(setTimingOverrides(editManagedAssignments(value,form.elements.profileName.value.trim(),[...changes.values()]),timingInputValues(timingFields)),targetID);maybePromptLunch(targetID || store.snapshot.activeProfileID);}catch(error){showEditorError(error.message)}};
}

function openEditor(draft, targetID = null, mode = targetID ? 'edit' : 'create') { if(draft.sourceKind==='bellsync-snapshot'){openPortableEditor(draft,targetID);return;} if(isManagedSchool(draft)){openManagedEditor(draft,targetID);return;} const working=normalize(clone(draft)); let activeDay=working.rotation.labels[0]?.id || 'every'; const renderEditor=()=>{ modal(`<header class="modal-head"><div><h2>${mode==='demo' ? 'Edit Demo Schedule' : targetID ? 'Edit Schedule' : 'Add Schedule'}</h2><p>Start with the bell times, then add your classes. You can return later to change one class, room, or bell time.</p></div><button class="icon-button" id="close" aria-label="Close dialog">×</button></header><form id="schedule-editor"><section class="editor-section"><h3>School Details</h3><div class="form-grid"><label>School name<input name="schoolName" value="${esc(working.school.displayName)}" required></label><label>Name for this classroom display<input name="profileName" value="${esc(working.profileName)}" required></label><label>Timezone<input name="timeZone" value="${esc(working.school.timeZone)}" required></label></div></section><section class="editor-section"><h3>Rotation Days</h3><div class="form-grid"><label>Schedule type<select name="rotationKind">${rotationChoices().map(([v,l])=>option(v,working.rotation.kind,l)).join('')}</select></label><label>First date in the rotation<input name="seedDate" type="date" value="${esc(working.rotation.seedDate || localDate())}"></label><label>Day on that date<select name="seedDay">${working.rotation.labels.map(x=>option(x.id,working.rotation.seedDayId,x.label)).join('')}</select></label></div>${working.rotation.kind==='custom'?`<label>Custom rotation day labels (comma separated)<input name="customLabels" value="${esc(working.rotation.labels.map(x=>x.label).join(', '))}" placeholder="Red, Blue, Gold"></label><button type="button" class="secondary" id="apply-custom">Apply Rotation Days</button>`:''}<p class="help">BellSync starts from this date and moves through school weekdays. Dates you mark as no school are skipped.</p></section><section class="editor-section"><h3>Bell Times</h3><p class="help">Start with the example rows, then add, rename, reorder, or remove periods to match your school day.</p><div class="period-head"><span>Name</span><span>Start</span><span>End</span><span>Type</span></div><div id="period-list">${working.periods.map(periodRow).join('')}</div><button type="button" class="secondary" id="add-period">Add Period</button></section><section class="editor-section"><h3>My Classes</h3><div class="day-tabs">${working.rotation.labels.map(x=>`<button type="button" class="day-tab ${x.id===activeDay?'active':''}" data-day="${esc(x.id)}">${esc(x.label)}</button>`).join('')}</div><p class="help">Choose a rotation day, then enter the class and room you have during each period. You can leave any field blank.</p><div class="assignment-table"><div class="assignment-head"><span>Period</span><span>Class / Assignment</span><span>Room</span></div>${working.periods.map(p=>{const a=assignmentFrom(working,activeDay,p.id);return `<div class="assignment-row"><span>${esc(p.label)}</span><input data-period="${esc(p.id)}" data-assignment="title" value="${esc(a.title)}" placeholder="English"><input data-period="${esc(p.id)}" data-assignment="room" value="${esc(a.room)}" placeholder="Room 204"></div>`}).join('')}</div></section><section class="editor-section"><h3>School Calendar</h3><label>No-school dates <input id="no-school-date" type="date"></label><button type="button" class="secondary" id="add-no-school">Add No-School Date</button><div class="date-chips">${(working.rotation.noSchoolDates || []).map(d=>`<button type="button" class="date-chip" data-remove-date="${esc(d)}">${esc(d)} ×</button>`).join('') || '<span class="help">No dates marked.</span>'}</div></section><p class="form-error" id="form-error"></p><footer class="modal-footer"><button type="button" class="secondary" id="cancel">Cancel</button><button type="submit" class="primary">${mode==='demo' ? 'Apply Demo Changes' : targetID ? 'Save Schedule' : 'Save as New Schedule'}</button></footer></form>`); bindEditor(); };
  const syncInputs=()=>{const form=document.querySelector('#schedule-editor'); working.school.displayName=form.schoolName.value.trim(); working.profileName=form.profileName.value.trim(); working.school.timeZone=form.timeZone.value.trim(); working.rotation.seedDate=form.seedDate.value; working.rotation.seedDayId=form.seedDay.value; working.periods=[...document.querySelectorAll('.period-row')].map((row,i)=>({id:row.dataset.id || working.periods[Number(row.dataset.index)]?.id || `period-${Date.now()}-${i}`,label:row.querySelector('[data-key="label"]').value.trim(),start:row.querySelector('[data-key="start"]').value,end:row.querySelector('[data-key="end"]').value,kind:row.querySelector('[data-key="kind"]').value})); document.querySelectorAll('[data-assignment]').forEach(input=>{const day=input.closest('.assignment-table').dataset.day || activeDay; working.assignments[day] ||= {}; working.assignments[day][input.dataset.period] ||= {}; working.assignments[day][input.dataset.period][input.dataset.assignment]=input.value;}); };
  const bindEditor=()=>{const form=document.querySelector('#schedule-editor'); document.querySelector('#close').onclick=closeModal; document.querySelector('#cancel').onclick=closeModal; document.querySelector('#add-period').onclick=()=>{syncInputs(); const used=new Set(working.periods.map(x=>x.id)); working.periods.push({id:uniqueId('period',used),label:`Period ${working.periods.length+1}`,start:'08:00',end:'08:50',kind:'academic'}); working.rotation.labels.forEach(d=>{working.assignments[d.id] ||= {}; working.assignments[d.id][working.periods.at(-1).id]={title:'',room:''};}); renderEditor();}; document.querySelectorAll('.remove-period').forEach(b=>b.onclick=()=>{syncInputs(); const index=Number(b.closest('.period-row').dataset.index), removed=working.periods[index]; if(working.periods.length===1){showEditorError('At least one period is required.');return;} if(!confirm(`Delete ${removed.label}? Its personal classes will also be removed.`))return; working.periods.splice(index,1); Object.values(working.assignments).forEach(rows=>delete rows[removed.id]); renderEditor();}); document.querySelectorAll('.up,.down').forEach(b=>b.onclick=()=>{syncInputs();const index=Number(b.closest('.period-row').dataset.index), next=b.classList.contains('up')?index-1:index+1;if(next<0||next>=working.periods.length)return;[working.periods[index],working.periods[next]]=[working.periods[next],working.periods[index]];renderEditor();}); document.querySelectorAll('.day-tab').forEach(b=>b.onclick=()=>{syncInputs();activeDay=b.dataset.day;renderEditor()}); document.querySelector('#add-no-school').onclick=()=>{syncInputs();const value=document.querySelector('#no-school-date').value;if(value&&!working.rotation.noSchoolDates.includes(value)){working.rotation.noSchoolDates.push(value);renderEditor();}}; document.querySelectorAll('[data-remove-date]').forEach(b=>b.onclick=()=>{syncInputs();working.rotation.noSchoolDates=working.rotation.noSchoolDates.filter(x=>x!==b.dataset.removeDate);renderEditor()}); const applyRotation=(kind, custom)=>{syncInputs();const old=working.rotation.labels;working.rotation.kind=kind;working.rotation.labels=labelsFor(kind,custom || (kind==='custom'?'Day 1, Day 2':''));if(!working.rotation.labels.length){working.rotation.labels=old;showEditorError('Enter at least one custom rotation day.');return;}working.rotation.labels.forEach((d,i)=>{working.assignments[d.id] ||= clone(working.assignments[old[i]?.id] || {});});working.assignments=Object.fromEntries(working.rotation.labels.map(d=>[d.id,working.assignments[d.id] || {}]));working.rotation.seedDayId=working.rotation.labels[0]?.id;activeDay=working.rotation.labels[0].id;renderEditor()}; form.rotationKind.onchange=()=>applyRotation(form.rotationKind.value, form.customLabels?.value); document.querySelector('#apply-custom')?.addEventListener('click',()=>applyRotation('custom', form.customLabels.value)); form.onsubmit=e=>{e.preventDefault();syncInputs();try{working.templates={regular:working.periods.map(({id,label,start,end,kind})=>({id,label,start,end,kind}))}; validate(working); saveEditor(working,targetID,mode);}catch(error){showEditorError(error.message)}}; };
  renderEditor();
}
function assignmentFrom(value,day,period){return value.assignments?.[day]?.[period] || value.assignments?.every?.[period] || {title:'',room:''};}
function showEditorError(message){const node=document.querySelector('#form-error');if(node)node.textContent=message;}
function openBellTimingAdjustment() {
  if(!config)return;
  const working=clone(config),targetID=isDemo?null:requireStore().snapshot.activeProfileID,demoMode=isDemo;
  modal(`<header class="modal-head"><div><h2>Bell Timing Adjustment</h2><p>Adjust the entire saved profile by a few seconds.</p></div><button class="icon-button" id="close" aria-label="Close dialog">×</button></header><form id="bell-timing-form"><section class="editor-section"><p class="sub">Shift the entire schedule a few seconds to match your school’s physical bell. Official schedule times will not change.</p><p class="sub">To change one activity, use Schedule → Activity Timing Overrides.</p><div class="bell-adjustment"><button type="button" id="bell-earlier" aria-label="One second earlier">−</button><label>Seconds<input name="bellAdjustment" id="bell-adjustment" type="number" min="-30" max="30" step="1" required value="${config.bellTimingAdjustmentSeconds ?? 0}"></label><button type="button" id="bell-later" aria-label="One second later">+</button><button type="button" class="secondary" id="bell-reset">Reset to Scheduled Time</button></div><p class="sub">Positive = bell rings later. Negative = bell rings earlier.</p></section><p class="form-error" id="form-error" role="alert"></p><footer class="modal-footer"><button type="button" class="secondary" id="cancel">Cancel</button><button class="primary">Save</button></footer></form>`);
  document.querySelector('#close').onclick=closeModal;document.querySelector('#cancel').onclick=closeModal;
  const bellInput=document.querySelector('#bell-adjustment');for(const [id,delta] of [['bell-earlier',-1],['bell-later',1]])document.querySelector(`#${id}`).onclick=()=>{bellInput.value=String(Math.max(-30,Math.min(30,Number(bellInput.value)+delta)));};document.querySelector('#bell-reset').onclick=()=>{bellInput.value='0';};
  document.querySelector('#bell-timing-form').onsubmit=event=>{
    event.preventDefault();
    try {
      working.bellTimingAdjustmentSeconds=Number(bellInput.value);
      if(demoMode){config=normalize(working);closeModal();render();}
      else save(working,targetID);
    }catch(error){showEditorError(error.message || 'BellSync Display could not save this adjustment.');}
  };
}
function openSettings(){const working=clone(config),prefs=clone(config.preferences);modal(`<header class="modal-head"><div><h2>Display Settings</h2><p>These preferences affect only this browser Display.</p></div><button class="icon-button" id="close" aria-label="Close dialog">×</button></header><form id="settings-form"><section class="editor-section"><div class="form-grid"><label>Accent color<select name="accent">${['mint','blue','purple','pink','orange','red'].map(x=>option(x,prefs.accent,x[0].toUpperCase()+x.slice(1))).join('')}</select></label><label>Clock<select name="clock">${option('12',prefs.hour24?'24':'12','12-hour')}${option('24',prefs.hour24?'24':'12','24-hour')}</select></label><label>Display size<select name="size">${['compact','standard','large'].map(x=>option(x,prefs.displaySize,x[0].toUpperCase()+x.slice(1))).join('')}</select></label></div><label>Schedule-row labels<select name="scheduleLabels">${option('blocks',prefs.scheduleLabels,'Block names')}${option('periods',prefs.scheduleLabels,'Period numbers')}${option('hidden',prefs.scheduleLabels,'Hide labels')}</select></label><label class="check"><input name="schoolDayProgress" type="checkbox" ${prefs.schoolDayProgress?'checked':''}> School Day Progress</label><label class="check"><input name="schoolYearProgress" type="checkbox" ${prefs.schoolYearProgress?'checked':''}> School Year Progress</label><label class="check"><input name="rooms" type="checkbox" ${prefs.showRooms?'checked':''}> Show rooms</label><label class="check"><input name="schedule" type="checkbox" ${prefs.showSchedule?'checked':''}> Show Today’s Schedule</label><label class="check"><input name="school" type="checkbox" ${prefs.showSchoolName?'checked':''}> Show school name</label></section><footer class="modal-footer"><button type="button" class="secondary" id="cancel">Cancel</button><button class="primary">Save Settings</button></footer></form>`);document.querySelector('#close').onclick=closeModal;document.querySelector('#cancel').onclick=closeModal;const applyWSHS=working.school.id==='wshs' && working.sourceKind==='bellsync-snapshot'?wshsSettings(working,document.querySelector('#settings-form .editor-section')):null;document.querySelector('#settings-form').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;try{applyWSHS?.();const next=working;next.preferences=defaultPreferences({accent:f.accent.value,hour24:f.clock.value==='24',displaySize:f.size.value,scheduleLabels:f.scheduleLabels.value,showRooms:f.rooms.checked,showSchedule:f.schedule.checked,showSchoolName:f.school.checked,schoolDayProgress:f.schoolDayProgress?.checked ?? false,schoolYearProgress:f.schoolYearProgress?.checked ?? false});if(isDemo){config=normalize(next);closeModal();render();}else{save(next)}}catch(error){alert(error.message||'BellSync Display could not save these settings.')}}}
function exportAll(){try{downloadBackup(exportProfiles(requireStore().snapshot),'bellsync-all-schedules.bellsyncdisplay')}catch(error){alert(error.message)}}
function downloadBackup(payload,filename){const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=filename;a.click();URL.revokeObjectURL(a.href)}
function exportDisplay(){try{const payload={format:WEB_FORMAT,formatVersion:1,exportedAt:new Date().toISOString(),configuration:config};downloadBackup(payload,`${slug(config.profileName,'bellsync-display')}.bellsyncdisplay`)}catch(e){alert(`Could not export this Display schedule: ${e.message}`)}}
render();
const schoolLink=globalThis.location?.search ? schoolLinkSelection(globalThis.location.search) : null;
if(schoolLink) {if(schoolLink.profile) startBuiltinSetup(schoolLink.school,schoolLink.profile);else chooseBuiltinProfile(schoolLink.school);}
else if(store?.snapshot.activeProfileID === DEMO_ID) loadDemo();
else if(store?.snapshot.savedProfiles.length && !config) openChange();


// Optional localhost preview starts after the Normal Display entry point.
function agendaContext() {
  if (!config) return null;
  const now = Date.now();
  return {
    profileID: isDemo ? null : store?.snapshot.activeProfileID,
    configuration: config,
    selectedDate: viewedDate || dateInZone(now, config.school.timeZone),
    liveDate: dateInZone(now, config.school.timeZone),
    selectedSnapshot: state(now),
    liveSnapshot: scheduleSnapshot(config, now),
    now,
    accent: accent(),
  };
}
function refreshAgendaPreview() {
  if (!agendaPreview) return;
  try { agendaPreview.update(); }
  catch (error) {
    agendaPreview.dispose();
    agendaPreview = null;
    console.warn('Classroom preview stopped:', error.message);
  }
}
const agendaLocalHost = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
if ((agendaLocalHost || location.hostname === 'display.bellsync.app') &&
    (AGENDA_MODE_ENABLED || (agendaLocalHost && new URLSearchParams(location.search).get('agenda') === '1'))) {
  import('./agenda/bootstrap.mjs?v=agenda-release-1')
    .then(async ({ mountAgendaPreview }) => {
      agendaPreview = await mountAgendaPreview({
        getContext: agendaContext,
        actions: {
          getProfiles() {
            const profiles = requireStore();
            if (localStorage.getItem(PROFILE_KEY) !== profiles.raw) throw Error('School profiles changed in another tab. Reload before importing or exporting agendas.');
            return profiles.snapshot.savedProfiles;
          },
          setDate(date) {
            if (!config) return;
            scheduleSnapshot(config, Date.now(), { date, isLive: false });
            viewedDate = date;
            viewRequest++;
            update();
          },
          mountToolbar: mountAgendaToolbar,
        },
      });
      refreshAgendaPreview();
    })
    .catch(error => console.warn('Classroom preview unavailable:', error.message));
}

// Quick Timer consumes the same live resolver, never the browsed lesson date.
document.addEventListener('bellsync:timer-context', event => {
  const now = Date.now();
  event.detail(config ? { snapshot: scheduleSnapshot(config, now), now,
    preferences: config.preferences, accent: accent(),
    lunchUnresolved: unresolvedLunchAssignments(config).length > 0 } : null);
});
