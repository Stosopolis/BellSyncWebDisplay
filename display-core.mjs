import { validateTimingOverrides, effectiveTimingConfiguration } from './timing-overrides.mjs';
import { adoptWSHSUpdate, wshsLunchPreference } from './wshs.mjs';
import { validatePortableConfig, portableDay, portableTimeline, projectOwners, profileOwnerEvents } from './portable-snapshot.mjs';
// Data validation and small shared helpers; no browser globals or dependencies.
export const WEB_FORMAT = 'bellsync-display-web';
export const LUNCH_CHOICES = Object.freeze(['L1','L2','L3','NO_LUNCH']);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = message => { throw Error(message); };
const text = (v, name, required = false) => {
  if (typeof v !== 'string' || v.length > 2000 || (required && !v.trim())) fail(`Invalid ${name}.`);
};
const id = (v, name) => { text(v, name, true); if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(v)) fail(`Invalid ${name}.`); };
export function validDate(v) {
  return typeof v === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().slice(0,10) === v;
}
function date(v) { if (!validDate(v)) fail('Invalid calendar date; use YYYY-MM-DD in years 2000–2099.'); }
function safeTree(v, depth = 0) {
  if (depth > 24) fail('Schedule data is nested too deeply.');
  if (v && typeof v === 'object') {
    for (const [k, child] of Object.entries(v)) {
      if (['__proto__','prototype','constructor'].includes(k)) fail('Schedule contains an unsafe object key.');
      safeTree(child, depth + 1);
    }
  }
}
export function chronological(rows) { return [...rows].sort((a,b)=>a.start.localeCompare(b.start)); }
function timedRows(rows, name, requireLabels = false) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 200) fail(`${name} must contain 1–200 periods.`);
  const ids = new Set();
  for (const p of rows) {
    if (!object(p)) fail(`Invalid period in ${name}.`);
    id(p.id, 'period ID');
    if (ids.has(p.id)) fail(`Duplicate period ID in ${name}.`);
    ids.add(p.id);
    if (requireLabels || p.label !== undefined) text(p.label, 'period name', true);
    if (p.sourceTitle !== undefined) text(p.sourceTitle,'source period title');
    if (![p.start,p.end].every(t=>typeof t === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t))) fail(`Invalid time in ${name}; use HH:MM.`);
    if (p.start >= p.end) fail(`${p.label || p.id} must end after it starts.`);
    if (p.kind !== undefined && !['academic','support','lunch','other','advisory','flex','passing'].includes(p.kind)) fail('Invalid period type.');
    if (p.lunches !== undefined) {
      if (!object(p.lunches)) fail('Invalid lunch rules.');
      for (const [key,lunch] of Object.entries(p.lunches)) {
        if (!['L1','L2','L3'].includes(key) || !object(lunch)) fail('Invalid lunch rule.');
        timedRows([{id:key,start:lunch.start,end:lunch.end}], 'Lunch');
        if (lunch.start < p.start || lunch.end > p.end) fail('Lunch must be inside its period.');
        if (lunch.bell_start !== undefined && (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(lunch.bell_start) || lunch.bell_start > lunch.start)) fail('Invalid lunch passing time.');
      }
    }
  }
  const sorted = chronological(rows);
  for (let i=1;i<sorted.length;i++) if (sorted[i].start < sorted[i-1].end) fail(`Overlapping periods in ${name}: ${sorted[i-1].label || sorted[i-1].id} and ${sorted[i].label || sorted[i].id}.`);
  return ids;
}
function assignments(value, days, periods) {
  if (!object(value)) fail('Assignments must be an object.');
  for (const [day,rows] of Object.entries(value)) {
    if (!days.has(day) || !object(rows)) fail(`Invalid assignment day: ${day}.`);
    for (const [period,a] of Object.entries(rows)) {
      if (!periods.has(period) || !object(a)) fail(`Invalid assignment period: ${period}.`);
      for (const key of Object.keys(a)) if (!['title','room','block','lunch'].includes(key)) fail(`Unsupported assignment field: ${key}.`);
      for (const key of ['title','room','block']) if (a[key] !== undefined) text(a[key], `assignment ${key}`);
      if (a.lunch !== undefined && a.lunch !== null && !LUNCH_CHOICES.includes(a.lunch)) fail('Invalid lunch selection.');
    }
  }
}
function preferences(p) {
  if (!object(p)) fail('Invalid display preferences.');
  if (p.accent !== undefined && !['mint','blue','purple','pink','orange','red'].includes(p.accent)) fail('Invalid accent color.');
  if (p.scheduleLabels !== undefined && !['blocks','periods','hidden'].includes(p.scheduleLabels)) fail('Invalid schedule label preference.');
  if (p.displaySize !== undefined && !['compact','standard','large'].includes(p.displaySize)) fail('Invalid display size.');
  for (const k of ['hour24','showRooms','showSchedule','showSchoolName','schoolDayProgress','schoolYearProgress']) if (p[k] !== undefined && typeof p[k] !== 'boolean') fail(`Invalid preference: ${k}.`);
}
export function defaultPreferences(p = {}, scheduleLabels = 'periods') {
  preferences(p);
  return {accent:p.accent ?? 'mint',hour24:p.hour24 ?? false,showRooms:p.showRooms ?? true,showSchedule:p.showSchedule ?? true,showSchoolName:p.showSchoolName ?? true,displaySize:p.displaySize ?? 'standard',scheduleLabels:p.scheduleLabels ?? scheduleLabels,schoolDayProgress:p.schoolDayProgress ?? false,schoolYearProgress:p.schoolYearProgress ?? false};
}
export function isManagedWMHS(v) { return v.school?.id === 'wmhs' && v.sourceKind === 'bellsync-v1'; }
export function isManagedSchool(v) { return isManagedWMHS(v) || (v.school?.id === 'gms' && v.sourceKind === 'builtin-gms'); }
export function normalize(raw) {
  if (!object(raw)) fail('Schedule configuration must be an object.');
  safeTree(raw);
  if (![1,2].includes(raw.schemaVersion)) fail('Unsupported Display configuration version.');
  const v = JSON.parse(JSON.stringify(raw));
  if(v.bellTimingAdjustmentSeconds !== undefined && (!Number.isInteger(v.bellTimingAdjustmentSeconds) || Math.abs(v.bellTimingAdjustmentSeconds)>30)) fail('Bell Timing Adjustment must be a whole number from -30 to +30 seconds.');
  if (!object(v.school)) fail('Invalid school details.');
  id(v.school.id, 'school ID'); text(v.school.displayName,'school name',true); text(v.school.timeZone,'timezone',true); text(v.profileName,'display name',true);
  try { new Intl.DateTimeFormat('en-US',{timeZone:v.school.timeZone}).format(0); } catch { fail('Enter a valid IANA timezone, such as America/New_York.'); }
  if(v.sourceKind==='bellsync-snapshot') {if(v.school.id==='wshs' && v.portable)v.portable.shared=adoptWSHSUpdate(v.portable.shared);validatePortableConfig(v);validateTimingOverrides(v);v.preferences=defaultPreferences(v.preferences);v.schemaVersion=2;return v;}
  if (!['browser-local','development-sample','bellsync-v1','builtin-gms'].includes(v.sourceKind)) fail('Unsupported schedule source.');
  if (v.sourceKind === 'bellsync-v1' && v.school.id !== 'wmhs') fail('Native imports currently support WMHS only.');
  if(v.sourceKind==='builtin-gms' && (v.school.id!=='gms' || ![5,6,7,8].includes(v.schoolMetadata?.grade) || v.schoolMetadata.winPeriod!==({5:'P1',6:'P7',7:'P1',8:'P1'})[v.schoolMetadata.grade])) fail('Invalid built-in Galvin metadata.');
  if (!object(v.assignments)) fail('Assignments must be an object.');
  // Explicit migration of the original template-only format and old WMHS rotations.
  if (v.rotation === undefined) {
    if (v.schemaVersion !== 1 && !isManagedWMHS(v)) fail('Missing rotation configuration.');
    const same = Object.hasOwn(v.assignments,'every');
    const labels = same ? [{id:'every',label:'Every Day'}] : Array.from({length:7},(_,i)=>({id:String(i+1),label:`Day ${i+1}`}));
    v.rotation = {kind:same?'same':'day-1-7',labels,seedDate:'2026-09-01',seedDayId:labels[0].id,noSchoolDates:[]};
  }
  if (!object(v.rotation) || !['same','day-1-5','day-1-6','day-1-7','ab','ag','custom'].includes(v.rotation.kind)) fail('Invalid rotation configuration.');
  const r = v.rotation;
  if (!Array.isArray(r.labels) || !r.labels.length || r.labels.length > 100) fail('Invalid rotation days.');
  const dayIDs = new Set();
  for (const d of r.labels) { if (!object(d)) fail('Invalid rotation day.'); id(d.id,'rotation ID'); text(d.label,'rotation label',true); if (dayIDs.has(d.id)) fail('Duplicate rotation ID.'); dayIDs.add(d.id); }
  const expected = {same:1,'day-1-5':5,'day-1-6':6,'day-1-7':7,ab:2,ag:7}[r.kind];
  if (expected && r.labels.length !== expected) fail('Rotation day count does not match its type.');
  date(r.seedDate); if (!dayIDs.has(r.seedDayId)) fail('Invalid rotation seed day.');
  if (!Array.isArray(r.noSchoolDates)) fail('No-school dates must be an array.');
  r.noSchoolDates.forEach(date);
  if (v.templates === undefined) {
    if (!Array.isArray(v.periods)) fail('Missing bell templates.');
    v.templates = {regular:JSON.parse(JSON.stringify(v.periods))};
  }
  if (!object(v.templates) || !Object.hasOwn(v.templates,'regular')) fail('A regular bell template is required.');
  const periodIDs = new Set();
  for (const [name,rows] of Object.entries(v.templates)) { id(name,'template name'); for (const k of timedRows(rows,`Template ${name}`)) periodIDs.add(k); }
  if (v.periods === undefined) v.periods = v.templates.regular.map(p=>({id:p.id,label:p.label || p.id,start:p.start,end:p.end,kind:p.kind || 'academic'}));
  timedRows(v.periods,'Bell times',true).forEach(k=>periodIDs.add(k));
  if (!isManagedSchool(v)) {
    if (Object.keys(v.templates).length !== 1) fail('Browser schedules currently support only a regular bell template.');
    const signature = rows => JSON.stringify(chronological(rows).map(p=>[p.id,p.start,p.end]));
    if (signature(v.periods) !== signature(v.templates.regular)) fail('Bell times and regular template must match.');
  }
  if (isManagedWMHS(v)) for (let i=1;i<=7;i++) dayIDs.add(String(i)); // old saved generated labels used day-N IDs
  assignments(v.assignments,dayIDs,periodIDs);
  if (v.calendar !== undefined) {
    if (!object(v.calendar) || !object(v.calendar.days)) fail('Invalid calendar.');
    for (const [key,d] of Object.entries(v.calendar.days)) {
      date(key); if (!object(d) || !(typeof d.day === 'string' || Number.isInteger(d.day)) || typeof d.schedule !== 'string' || !dayIDs.has(String(d.day)) || !(Object.hasOwn(v.templates,d.schedule) || (isManagedWMHS(v) && d.schedule === 'delayed'))) fail(`Invalid scheduled date: ${key}.`);
      if (d.date !== undefined && d.date !== key) fail('Calendar date does not match its key.');
      for (const field of ['dayLabel','note','weekday']) if (d[field] !== undefined) text(d[field],`calendar ${field}`);
    }
    for (const field of ['nonStudentDays','studentDayStatusLabels']) if (v.calendar[field] !== undefined) {
      if (!object(v.calendar[field])) fail(`Invalid calendar ${field}.`);
      for (const [key,item] of Object.entries(v.calendar[field])) { date(key); if (field === 'studentDayStatusLabels') text(item,'day status'); else { if (!object(item)) fail('Invalid nonstudent day.'); text(item.title,'nonstudent title',true); text(item.kind,'nonstudent kind',true); } }
    }
  }
  if(v.nativeMetadata?.activityNameOverrides !== undefined) validateActivityNameOverrides(v.nativeMetadata.activityNameOverrides,v.school.id);
  v.preferences = defaultPreferences(v.preferences,isManagedWMHS(v)?'blocks':'periods');
  validateTimingOverrides(v);
  v.schemaVersion = 2;
  return v;
}
export function validate(v) { normalize(v); }
export function importBackup(raw) {
  if (!object(raw) || raw.format !== WEB_FORMAT || raw.formatVersion !== 1) fail('Unsupported BellSync Display backup format or version.');
  return normalize(raw.configuration);
}
export function validateActivityNameOverrides(entries,schoolID) {
  if(entries == null) return;
  if(!Array.isArray(entries) || entries.length>5000) fail('Invalid activityNameOverrides.');
  const seen=new Set();
  for(const entry of entries) {
    const source=entry?.source;
    if(!object(entry) || !object(source) || source.schoolID!==schoolID || !['classroom','personal','wmhs','gms'].includes(source.layer) || typeof entry.title!=='string' || !entry.title.trim() || entry.title.length>100) fail('Invalid activity-name override.');
    for(const key of ['dayID','templateID','itemID','periodID']) if(typeof source[key]!=='string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,199}$/.test(source[key])) fail('Invalid activity source ID.');
    const key=JSON.stringify([source.schoolID,source.layer,source.dayID,source.templateID,source.itemID,source.periodID]);
    if(seen.has(key)) fail('Duplicate activity-name override.');seen.add(key);
  }
}
export function validateNative(raw) {
  if (!object(raw)) fail('Invalid BellSync file.'); safeTree(raw);
  if (raw.formatVersion !== 1) fail('This BellSync file uses an unsupported version.');
  if (raw.schoolProfileID !== 'wmhs') fail('This browser import currently supports WMHS .bellsync files only.');
  text(raw.scheduleName,'schedule name',true);
  assignments(raw.assignments,new Set(['1','2','3','4','5','6','7']),new Set(['1','2','3','4','5','6','flex']));
  if (raw.schoolContentVersion !== undefined) text(raw.schoolContentVersion,'school content version',true);
  if (raw.sharedSchool != null || raw.gmsGrade != null) fail('Unsupported school data in WMHS import.');
  if (raw.notes != null) text(raw.notes,'notes');
  if (raw.usesSchoolSchedule !== undefined && typeof raw.usesSchoolSchedule !== 'boolean') fail('Invalid school schedule setting.');
  if (raw.date != null && (typeof raw.date !== 'string' || !Number.isFinite(Date.parse(raw.date)))) fail('Invalid shared schedule date.');
  if (raw.createdAt !== undefined && !(typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)) && !(typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt)))) fail('Invalid export date.');
  for (const key of ['activityNameOverrides','personalBlockColors']) if (raw[key] != null && (!Array.isArray(raw[key]) || raw[key].some(x=>!object(x)))) fail(`Invalid ${key}.`);
  return raw;
}
export function rotationFor(v,key) {
  const r=v.rotation;
  if (r.noSchoolDates.includes(key) || v.calendar?.nonStudentDays?.[key]) return null;
  if (r.kind==='same' || r.labels.length===1) return r.labels[0];
  let cursor=new Date(`${r.seedDate}T12:00:00Z`), end=Date.parse(`${key}T12:00:00Z`), count=0;
  const eligible=d=>![0,6].includes(d.getUTCDay()) && !r.noSchoolDates.includes(d.toISOString().slice(0,10)) && !v.calendar?.nonStudentDays?.[d.toISOString().slice(0,10)];
  while (cursor.getTime()<end) { cursor.setUTCDate(cursor.getUTCDate()+1); if(eligible(cursor)) count++; }
  while (cursor.getTime()>end) { if(eligible(cursor)) count--; cursor.setUTCDate(cursor.getUTCDate()-1); }
  return r.labels[((r.labels.findIndex(d=>d.id===r.seedDayId)+count)%r.labels.length+r.labels.length)%r.labels.length];
}
export function schoolDay(v,key) {
  if(v.sourceKind==='bellsync-snapshot')return portableDay(v.portable.shared.schoolDefinitionSnapshot,key,v.portable.shared.calendarCorrections,v.portable.shared.assignments);
  if(v.rotation.noSchoolDates.includes(key) || v.calendar?.nonStudentDays?.[key]) return null;
  if (v.calendar?.days && Object.keys(v.calendar.days).length) return v.calendar.days[key] || null;
  if ([0,6].includes(new Date(`${key}T12:00:00Z`).getUTCDay())) return null;
  const r=rotationFor(v,key); return r ? {day:r.id,dayLabel:r.label,schedule:'regular'} : null;
}
export function headerScheduleLabel(day) {
  if(!day)return 'No student schedule';
  const sourceLabel=String(day.dayLabel ?? day.day ?? '').trim();
  const rotation=/^\d+$/.test(sourceLabel)?`Day ${sourceLabel}`:sourceLabel;
  const sourceSchedule=String(day.schedule || 'regular');
  const schedule=sourceSchedule.charAt(0).toUpperCase()+sourceSchedule.slice(1).toLowerCase();
  return [rotation,schedule].filter(Boolean).join(' · ');
}
export function formatClock(timestamp,tz,hour24=false) {
  return new Intl.DateTimeFormat(hour24?'en-GB':'en-US',{timeZone:tz,hour:hour24?'2-digit':'numeric',minute:'2-digit',hourCycle:hour24?'h23':'h12'}).format(timestamp);
}
export function lunchName(selection) { return ['L1','L2','L3'].includes(selection) ? `Lunch ${selection.slice(1)}` : null; }
export function scheduleRowLabel(e, mode='blocks') {
  if(mode==='hidden') return '';
  // Source activity names belong only in the effective title, never in a
  // secondary badge/prefix. Structural block and explicit lunch labels remain.
  if(e.labelRole==='activity' && !(mode==='blocks' && e.blockName) && !(e.kind==='lunch' && e.lunch?.selection) && e.kind!=='passing') return '';
  if(e.kind==='lunch' || e.kind==='passing') return e.label || e.sourcePeriodLabel || e.id;
  return (mode==='blocks' && e.blockName) || e.sourcePeriodLabel || e.label || e.id;
}
// Compare displayed labels without case, punctuation, or whitespace noise.
export function isRedundantScheduleBadge(badge,title) {
  const key=value=>String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const label=key(badge),activity=key(title);
  return Boolean(label && (label===activity || (label==='lunch' && /^lunch\d+$/.test(activity))));
}
export function eventTitle(e) { const title=e.title?.trim() || (e.kind==='lunch'?'Lunch':e.label?.trim() || e.id);return e.activitySource && title===e.sourcePeriodLabel?title.replace(/\s*\(confirmed portion\)$/i,''):title; }
export function presentation(s,showRooms=true) {
  const e=s.current || s.next;
  return {title:e?eventTitle(e):({after:'Done for Today',weekend:'Weekend','no-school':'No School',unavailable:'Bell Times Unavailable'}[s.mode] || 'Schedule'),room:showRooms && e ? e.room || '' : ''};
}
// One encoder is safe for both text and quoted attribute contexts.
export function escapeHTML(value='') { return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
// The source bell templates identify lunch-owning periods; imported assignments
// identify the rotating block/class. Early-release templates have no lunch rules.
export function managedLunchPeriods(value) {
  if(!isManagedWMHS(value)) return [];
  return [...new Set(Object.values(value.templates).flat().filter(p=>p.lunches && Object.keys(p.lunches).length).map(p=>p.id))];
}
// WMHS split rules and the independent WSHS P5/P6 choices use profile storage.
export function requiredLunchAssignments(value) {
  if(value.school?.id?.startsWith('rmhs.') && value.sourceKind==='bellsync-snapshot')return ['C','D','E'].map(period=>({day:'all',period,choices:['L1','L2','L3']}));
  if(value.school?.id==='wshs' && value.sourceKind==='bellsync-snapshot') {
    const d=value.portable.shared.schoolDefinitionSnapshot;
    return ['P5','P6'].map(period=>({day:d.cycle.dayIDs[0],period,choices:['L1','L2']}));
  }
  if(value.school?.id!=='wmhs')return [];
  if(isManagedWMHS(value))return Array.from({length:7},(_,i)=>String(i+1)).flatMap(day=>managedLunchPeriods(value).map(period=>({day,period,choices:LUNCH_CHOICES})));
  if(value.sourceKind!=='bellsync-snapshot')return [];
  const d=value.portable.shared.schoolDefinitionSnapshot;
  return d.cycle.dayIDs.flatMap(day=>(d.lunchRules ?? []).filter(rule=>{
    const options=rule.options.map(o=>o.id);
    return d.scheduleTemplates.some(t=>t.periods.some(p=>p.periodID===rule.periodID)) && d.periodDefinitions.some(p=>p.id===rule.periodID && p.acceptsPersonalAssignment) && ['L1','L2','L3'].every(id=>options.includes(id));
  }).map(rule=>({day,period:rule.periodID,choices:[...rule.options.map(o=>o.id),'NO_LUNCH']}))).filter((row,i,all)=>all.findIndex(r=>r.day===row.day && r.period===row.period)===i);
}
export function unresolvedLunchAssignments(value) {
  const assignments=value.sourceKind==='bellsync-snapshot'?value.portable.shared.assignments:value.assignments;
  return requiredLunchAssignments(value).filter(({day,period,choices})=>{
    const selected=value.school.id==='wshs'?wshsLunchPreference(value.portable.shared,period).selectedOptionID:assignments?.[day]?.[period]?.lunch;
    return !choices.includes(selected);
  });
}
export function setProfileLunchChoices(value,changes) {
  const draft=JSON.parse(JSON.stringify(value)),required=requiredLunchAssignments(draft);
  const rows=draft.sourceKind==='bellsync-snapshot'?draft.portable.shared.assignments:draft.assignments;
  for(const {day,period,lunch} of changes) {
    if(!required.some(r=>r.day===day && r.period===period && r.choices.includes(lunch)))fail('Invalid lunch selection.');
    rows[day] ??= {};
    const source=draft.portable?.shared.schoolDefinitionSnapshot.periodDefinitions.find(p=>p.id===period);
    rows[day][period] ??= {title:source?.displayName || '',room:'',block:source?.displayName || ''};
    rows[day][period].lunch=lunch;
    if(draft.school.id==='wshs') {
      const shared=draft.portable.shared;shared.wshsLunchPreferences ??= {};
      shared.wshsLunchPreferences[period]={...wshsLunchPreference(shared,period),selectedOptionID:lunch};
    }
  }
  return normalize(draft);
}
export function editManagedAssignments(value,profileName,changes) {
  if(!isManagedSchool(value)) fail('This editor requires a source-managed school.');
  const draft=JSON.parse(JSON.stringify(value)); draft.profileName=profileName;
  const lunchPeriods=new Set(managedLunchPeriods(draft));
  for(const change of changes) {
    const {day,period,title,room}=change;
    if(!draft.assignments[day]?.[period] && requiredLunchAssignments(draft).some(r=>r.day===day && r.period===period)) {draft.assignments[day] ??= {};draft.assignments[day][period]={title:'',room:''};}
    if(!Object.hasOwn(draft.assignments,day) || !Object.hasOwn(draft.assignments[day],period)) fail('Unknown imported assignment.');
    const assignment=draft.assignments[day][period];
    if(Object.hasOwn(change,'title') && title!==assignment.title && draft.nativeMetadata?.activityNameOverrides) {
      draft.nativeMetadata.activityNameOverrides=draft.nativeMetadata.activityNameOverrides.filter(o=>!(o.source.layer==='wmhs' && o.source.dayID===day && o.source.itemID===period && o.source.periodID===period));
    }
    if(Object.hasOwn(change,'title')) assignment.title=title;
    if(Object.hasOwn(change,'room')) assignment.room=room;
    if(Object.hasOwn(change,'lunch')) {
      if(!lunchPeriods.has(period)) fail('Lunch does not apply to this period.');
      if(!LUNCH_CHOICES.includes(change.lunch)) fail('Invalid lunch selection.');
      assignment.lunch=change.lunch;
    }
  }
  return normalize(draft);
}

// Resolve canonical local times in the school's timezone, independent of the host.
export function dateInZone(now, timeZone) {
  const p = zoneParts(now, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}
function zoneParts(now, timeZone) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  }).formatToParts(now).filter(p=>p.type !== 'literal').map(p=>[p.type,p.value]));
}
export function zonedTimestamp(key, time, timeZone) {
  const [y,m,d] = key.split('-').map(Number), [h,min] = time.split(':').map(Number);
  const desired = Date.UTC(y,m-1,d,h,min);
  let guess = desired;
  for (let i=0;i<3;i++) {
    const p = zoneParts(guess,timeZone);
    const seen = Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute);
    guess += desired-seen;
  }
  return guess;
}
export const isMeaningfulEvent = e => e.kind !== 'passing';

// Returns one effective timeline for the hero and full-day list. Missing/blank
// academic assignments are open time; automatic lunch/support rows remain.
// Shift resolved runtime boundaries only, after local activity overrides.
// Zero keeps the original timeline shape for existing profiles and consumers.
export function timelineFor(config,key) {
  return adjustRuntimeTimeline(sourceTimelineFor(config,key),config.bellTimingAdjustmentSeconds ?? 0);
}
function adjustRuntimeTimeline(value,seconds) {
  if(!seconds)return value;
  if(Array.isArray(value))return value.map(item=>adjustRuntimeTimeline(item,seconds));
  if(!value || typeof value!=='object')return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key,item])=>
    ['startAt','endAt','at','workdayEndAt'].includes(key) && Number.isFinite(item)
      ? [[key,item+seconds*1000],[`display${key[0].toUpperCase()}${key.slice(1)}`,item]]
      : [[key,adjustRuntimeTimeline(item,seconds)]]));
}
function sourceTimelineFor(config, key) {
  date(key);
  config=effectiveTimingConfiguration(config);
  const timeZone = config.school.timeZone;
  if(config.sourceKind==='bellsync-snapshot')return portableTimeline(config,key,time=>zonedTimestamp(key,time,timeZone));
  const day = schoolDay(config,key);
  const result = {key,timeZone,day,status:'scheduled',events:[],passing:[]};
  if (!day) {
    result.status = [0,6].includes(new Date(`${key}T12:00:00Z`).getUTCDay()) ? 'weekend' : 'no-school';
    return result;
  }
  const managed = isManagedWMHS(config);
  const rows = isManagedSchool(config) ? config.templates[day.schedule] : config.periods;
  if (!rows) return {...result,status:'unavailable'};
  const bells = chronological(rows);
  const assignments = config.assignments[String(day.day)] || config.assignments.every || {};
  const at = time => zonedTimestamp(key,time,timeZone);
  const events = [];
  const add = (p, a, start, end, suffix='', extras={}) => {
    if (start >= end) return;
    const blockID=a.block?.trim() || null;
    const sourcePeriodLabel=p.label || (managed ? `Period ${p.id}` : p.id);
    const event={...p,...a,blockID,blockName:blockID ? (/\bBlock$/i.test(blockID) ? blockID : `${blockID} Block`) : null,sourcePeriodLabel,id:`${p.id}${suffix}`,periodID:p.id,label:p.label || (managed ? `Period ${p.id}` : p.id),startAt:start,endAt:end,...extras};
    if(managed && event.kind!=='passing') {
      const selection=event.kind==='lunch' ? event.lunch?.selection : null;
      const source={schoolID:config.school.id,layer:'wmhs',dayID:String(day.day),templateID:day.schedule,itemID:selection?`${p.id}-${selection}`:p.id,periodID:selection?`lunch-${selection}`:p.id};
      event.activitySource=source;
      const override=config.nativeMetadata?.activityNameOverrides?.find(o=>Object.keys(source).every(key=>o.source[key]===source[key]));
      if(override) {event.originalTitle=event.title;event.title=override.title;}
    }
    events.push(event);
  };
  for (const p of bells) {
    let a = assignments[p.id] || {};
    if(config.sourceKind==='builtin-gms') {
      a={...a,title:a.title?.trim() || p.sourceTitle || p.id};
      const note=day.note?.toUpperCase() || '';
      if(day.schedule!=='er' && p.id===config.schoolMetadata.winPeriod) {
        if(note.includes('FLEX')) a={...a,title:'FLEX',room:''};
        else if(note.includes('WIN')) a={...a,title:assignments[p.id]?.title?.trim() ? `WIN · ${assignments[p.id].title}` : 'WIN',room:''};
      }
      if(p.kind==='lunch') a={title:'Lunch',room:''};
    }
    const kind = p.kind || (managed && p.id === 'flex' ? 'flex' : 'academic');
    const start = at(p.start), end = at(p.end);
    if (kind === 'passing') {
      add(p,{},start,end,'',{kind,title:p.label || 'Passing Time',room:''});
      continue;
    }
    const hasClass = !!a.title?.trim();
    // Only published lunch selections split a block; NO_LUNCH and absent values keep it intact.
    const lunch = managed && ['L1','L2','L3'].includes(a.lunch) ? p.lunches?.[a.lunch] : null;
    if (lunch) {
      const lunchStart=at(lunch.start), lunchEnd=at(lunch.end);
      const lunchBell=at(lunch.bell_start || lunch.start);
      const lunchTitle=lunchName(a.lunch);
      const context={selection:a.lunch,periodID:p.id,startAt:lunchStart,endAt:lunchEnd};
      if(hasClass) add(p,a,start,Math.min(end,lunchBell),'::before',{kind,lunch:context,countdownLabel:lunchBell < lunchStart ? 'Passing begins' : 'Lunch starts'});
      // An L1 bell may precede the lunch block. Include only the published
      // preceding bell boundary, never overlap an unrelated earlier class.
      const safeLead = lunchBell >= start || bells.some(previous=>previous.id !== p.id && at(previous.end) === lunchBell);
      const customTiming=config.timingOverrides?.some(e=>e.type==='template' && e.templateID===day.schedule && e.id===p.id);
      if(safeLead && lunchBell < lunchStart) add(p,{},customTiming?Math.max(start,lunchBell):lunchBell,customTiming?Math.min(end,lunchStart):lunchStart,'::passing',{kind:'passing',title:`Passing to ${lunchTitle}`,label:'PASSING',room:'',lunch:context});
      add(p,{},customTiming?Math.max(start,lunchStart):lunchStart,customTiming?Math.min(end,lunchEnd):lunchEnd,'::lunch',{kind:'lunch',title:lunchTitle,label:lunchTitle,room:'',lunch:context,countdownLabel:'Lunch ends'});
      if(hasClass) add(p,a,Math.max(start,lunchEnd),end,'::after',{kind,lunch:context,countdownLabel:'Block ends'});
      continue;
    }
    const automatic = ['lunch','support','advisory','flex','other'].includes(kind);
    if (!hasClass && !automatic) continue;
    add(p,a,start,end,'',{kind,title:a.title?.trim() || (kind==='lunch'?'Lunch':p.label || p.id),room:a.room || ''});
  }
  events.sort((a,b)=>a.startAt-b.startAt);
  // An explicit transition cannot stretch across a missing destination.
  result.events = events.filter(e=>e.kind !== 'passing' || events.some(next=>isMeaningfulEvent(next) && next.startAt === e.endAt));
  if (managed) {
    for(let i=1;i<bells.length;i++) {
      const startAt=at(bells[i-1].end), endAt=at(bells[i].start);
      if(startAt < endAt) result.passing.push({startAt,endAt,source:'published-bells'});
    }
  }
  if(config.nativeMetadata?.sharedSchedule?.personalActivities?.length) {
    const owners=profileOwnerEvents(config.nativeMetadata.sharedSchedule,key,String(day.day),at);
    result.classroom=result.events;result.events=projectOwners(result.events,owners);
  }
  return result;
}

// Presentation-only progress uses the same resolved day and source timing as
// the timeline. It never adds events or changes countdown targets.
export function confirmedWorkdayBounds(config,key) {
  config=effectiveTimingConfiguration(config);
  const timeline=timelineFor(config,key);
  if(timeline.status!=='scheduled')return null;
  let starts=[],ends=[];
  if(config.sourceKind==='bellsync-snapshot') {
    const template=config.portable.shared.schoolDefinitionSnapshot.scheduleTemplates.find(t=>t.id===timeline.day.schedule);
    if(template?.unconfirmedEndFrom && key>=template.unconfirmedEndFrom)return null;
    const events=[...(timeline.classroom || []),...timeline.events].filter(isMeaningfulEvent);
    starts=events.map(e=>e.startAt);ends=events.map(e=>e.endAt);
    if(Number.isFinite(timeline.workdayEndAt))ends=[timeline.workdayEndAt];
  } else {
    const rows=isManagedSchool(config)?config.templates[timeline.day.schedule]:config.periods;
    const meaningful=rows.filter(p=>p.kind!=='passing');
    starts=meaningful.map(p=>zonedTimestamp(key,p.start,config.school.timeZone)+(config.bellTimingAdjustmentSeconds ?? 0)*1000);
    ends=meaningful.map(p=>zonedTimestamp(key,p.end,config.school.timeZone)+(config.bellTimingAdjustmentSeconds ?? 0)*1000);
    for(const owner of timeline.events.filter(e=>e.owner)){starts.push(owner.startAt);ends.push(owner.endAt);}
  }
  const startAt=Math.min(...starts),endAt=Math.max(...ends);
  return Number.isFinite(startAt) && Number.isFinite(endAt) && startAt<endAt?{startAt,endAt}:null;
}
const progressCalendarCache=new WeakMap();
function authoritativeProgressDates(config) {
  if(progressCalendarCache.has(config))return progressCalendarCache.get(config);
  let candidates=null;
  if(config.sourceKind==='bellsync-snapshot') {
    const d=config.portable.shared.schoolDefinitionSnapshot;
    if(d.calendarRule.mode==='explicitDates')candidates=Object.keys(d.calendarExceptions);
  } else if(config.calendar?.school_year && config.calendar.days)candidates=Object.keys(config.calendar.days);
  const dates=candidates?.filter(key=>schoolDay(config,key)!==null).sort() || null;
  progressCalendarCache.set(config,dates);return dates;
}
export function schoolProgress(config,key,now) {
  const result={day:null,year:null};
  if(config.preferences.schoolDayProgress) {
    const bounds=confirmedWorkdayBounds(config,key);
    if(bounds && now<bounds.endAt)result.day={...bounds,fraction:Math.max(0,Math.min(1,(now-bounds.startAt)/(bounds.endAt-bounds.startAt)))};
  }
  if(config.preferences.schoolYearProgress) {
    const dates=authoritativeProgressDates(config);
    if(dates?.length) {
      const today=dateInZone(now,config.school.timeZone),cutoff=key<today?key:today;
      const bounds=dates.includes(cutoff)?confirmedWorkdayBounds(config,cutoff):null;
      const completed=dates.filter(date=>date<cutoff || (date===cutoff && bounds && now>=bounds.endAt)).length;
      result.year={completed,total:dates.length,fraction:completed/dates.length};
    }
  }
  return result;
}
