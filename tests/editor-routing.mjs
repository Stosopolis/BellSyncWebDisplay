import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as core from '../display-core.mjs';
import * as states from '../schedule-presentation.mjs';
import * as profiles from '../profile-store.mjs';
import * as timing from '../timing-overrides.mjs';
import * as schools from '../school-setup.mjs';
const read=p=>JSON.parse(fs.readFileSync(new URL(p,import.meta.url),'utf8'));
const school=read('../public/builtins/wmhs/schedule.json'),calendar=read('../public/builtins/wmhs/calendar.json'),demo=read('../public/samples/classroom-demo.json');
const v2=read('./fixtures/native-v2.json'),v1=read('./fixtures/native-bundle-v1.json').schedules[0];
const native=raw=>profiles.nativeConfigurations(profiles.inspectNativeImport(raw),school,calendar)[0];
const manual=core.normalize({...structuredClone(demo),sourceKind:'browser-local',profileName:'Actual Teacher',school:{id:'local.actual',displayName:'Actual School',timeZone:'America/New_York'}});
manual.assignments.every.lunch={title:'',room:''};
const memory=()=>{const map=new Map();return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};};
const controls=html=>[...html.matchAll(/<input\b([^>]*)>|<select\b([^>]*)>([\s\S]*?)<\/select>/g)].map(m=>({tag:m[1]!==undefined?'input':'select',attrs:m[1]??m[2],body:m[3]||''}));
const decode=s=>s.replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
// A small inert HTML/DOM adapter supplies named form controls and queries to the
// actual app handlers. It does not launch a browser or implement layout.
function app(storage=memory(),fixedNow=null,search='') {
  const nodes=new Map(),alerts=[],documentListeners={};
  class Node {
    constructor(tag='div'){this.tag=tag;this.innerHTML='';this.textContent='';this.children=[];this.attributes={};this.listeners={};this.elements={profileName:{value:''},*[Symbol.iterator](){yield this.profileName;}};this.value='';this.dataset={};this.classList={add(){}};}
    append(...children){this.children.push(...children);for(const child of children)if(child.id){
      if(child.id==='modal-root')for(const key of ['#managed-editor','#managed-classes','#schedule-editor','#portable-editor','#portable-fields','#form-error'])nodes.delete(key);
      nodes.set(`#${child.id}`,child);
    }}
    prepend(...children){this.children.unshift(...children);for(const child of children)if(child.id)nodes.set(`#${child.id}`,child);}
    remove(){if(this.id)nodes.delete(`#${this.id}`);}
    setAttribute(k,v){this.attributes[k]=v;}
    removeAttribute(k){delete this.attributes[k];}
    getAttribute(k){return this.attributes[k] ?? null;}
    insertBefore(child){this.children=this.children.filter(c=>c!==child);this.children.unshift(child);}
    replaceWith(){}
    replaceChildren(...children){this.children=[];this.append(...children);}
    addEventListener(k,fn){this.listeners[k]=fn;}
    querySelector(k){if(k==='#setup-lunch-fields' && !markup().includes('id="setup-lunch-fields"'))return null;return this.fields?.[k] || node(k);}
    querySelectorAll(k){return queryAll(k);}
    closest(){return null;}
    getClientRects(){return [];}
    focus(){sandbox.document.activeElement=this;}
    blur(){if(sandbox.document.activeElement===this)sandbox.document.activeElement=null;}
  }
  const markup=()=>nodes.get('#modal-root')?.innerHTML || '';
  const node=k=>{
    if(!nodes.has(k))nodes.set(k,new Node());
    const result=nodes.get(k);if(k.startsWith('#'))result.id=k.slice(1);
    if(k==='#schedule-editor' && result.markup!==markup()) {
      result.markup=markup();
      for(const {tag,attrs,body} of controls(markup())) {
        const name=attrs.match(/\bname="([^"]+)"/)?.[1];if(!name)continue;
        const field=new Node(tag);
        field.value=decode(attrs.match(/\bvalue="([^"]*)"/)?.[1] || '');
        if(tag==='select'){const options=[...body.matchAll(/<option value="([^"]*)"([^>]*)>/g)];field.value=decode((options.find(o=>o[2].includes('selected')) || options[0])?.[1] || '');}
        result[name]=field;result.elements[name]=field;
      }
    }
    return result;
  };
  const inputFrom=attrs=>{const n=new Node('input');n.value=decode(attrs.match(/\bvalue="([^"]*)"/)?.[1] || '');return n;};
  const queryAll=selector=>{
    if(selector==='[data-school]' || selector==='[data-grade]' || selector==='[data-doyle]' || selector==='[data-classroom]') {
      const key=selector.slice(6,-1),html=markup() || node('#app').innerHTML;
      return [...html.matchAll(new RegExp(`data-${key}="([^"\\s]+)"`,'g'))].map(m=>{const n=node(`[data-${key}="${m[1]}"]`);n.dataset[key]=m[1];return n;});
    }
    if(selector==='[data-import-index]')return [...markup().matchAll(/<input([^>]*data-import-index="(\d+)"[^>]*)>/g)].map(m=>{const n=inputFrom(m[1]);n.dataset.importIndex=m[2];return n;});
    if(selector==='[data-assignment]')return [...markup().matchAll(/<input([^>]*data-period="([^"]*)"[^>]*data-assignment="([^"]*)"[^>]*)>/g)].map(m=>{const n=inputFrom(m[1]);n.dataset={period:decode(m[2]),assignment:m[3]};n.closest=()=>({dataset:{}});return n;});
    if(selector==='.period-row')return [...markup().matchAll(/<div class="period-row" data-index="(\d+)">([\s\S]*?)<\/div>/g)].map(m=>{
      const n=new Node();n.dataset.index=m[1];n.fields={};
      for(const {tag,attrs,body} of controls(m[2])) {
        const key=attrs.match(/data-key="([^"]*)"/)?.[1];if(!key)continue;
        const control=inputFrom(attrs);if(tag==='select'){const options=[...body.matchAll(/<option value="([^"]*)"([^>]*)>/g)];control.value=(options.find(o=>o[2].includes('selected')) || options[0])[1];}
        n.fields[`[data-key="${key}"]`]=control;
      }
      return n;
    });
    return [];
  };
  class FixedDate extends Date {constructor(...args){super(...(args.length?args:[fixedNow]));}static now(){return fixedNow;}}
  const sandbox={location:{search},...core,...states,...profiles,...schools,...timing,esc:core.escapeHTML,Intl,Date:fixedNow===null?Date:FixedDate,JSON,Set,crypto:globalThis.crypto,document:{querySelector:node,querySelectorAll:queryAll,getElementById:id=>node(`#${id}`),createElement:t=>new Node(t),body:new Node(),addEventListener(k,fn){documentListeners[k]=fn;}},localStorage:storage,clearInterval(){},setInterval(){},alert:m=>alerts.push(m),fetch:async path=>({ok:true,json:async()=>structuredClone(Object.keys(schools.SNAPSHOT_SCHOOLS).some(s=>path.includes(`/builtins/${s}/`))?read('../'+path.replace(/^\.\//,'')):path.includes('/gms/')?read(`../public/builtins/gms/${path.includes('calendar')?'calendar':'schedule'}.json`):path.includes('classroom-demo')?demo:path.includes('calendar')?calendar:school)})};
  vm.createContext(sandbox);vm.runInContext(fs.readFileSync(new URL('../app.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,''),sandbox);
  const run=s=>vm.runInContext(s,sandbox);
  return {run,node,sandbox,storage,alerts,markup,documentListeners,snapshot:()=>JSON.parse(storage.getItem(profiles.PROFILE_KEY)),
    add(c){sandbox.input=c;run('save(input,null)');return this.snapshot().activeProfileID;},
    clickEdit(){node('#edit').onclick();assert.deepEqual(alerts,[]);return markup();},
    async import(raw){node('#schedule-file').files=[{text:async()=>JSON.stringify(raw)}];await node('#schedule-file').listeners.change();assert.deepEqual(alerts,[]);this.reviewMarkup=markup();node('#import-review').onsubmit({preventDefault(){}});assert.equal(node('#form-error').textContent,'');return this.snapshot();}
  };
}
let passed=0;async function test(name,fn){await fn();passed++;console.log(`PASS ${name}`);}

for(const [version,raw] of [[1,v1],[2,v2]])await test(`saved WMHS v${version} Edit button opens its imported data, including after reload`,()=>{
  const a=app(),input=native(raw),id=a.add(input),html=a.clickEdit();
  assert.match(html,/Edit WMHS Schedule/);assert.ok(!html.includes('Demo Classroom'));assert.ok(!html.includes('schedule-editor'));
  assert.equal(a.node('#managed-editor').elements.profileName.value,input.profileName);
  const rows=a.node('#managed-classes').children.flatMap(s=>s.children.filter(r=>r.className==='managed-assignment'));
  assert.equal(rows[0].children[0].children[0].textContent,input.assignments['1']['1'].block);
  assert.equal(rows[0].children[1].children[1].value,input.assignments['1']['1'].title);
  const restart=app(a.storage);assert.match(restart.clickEdit(),/Edit WMHS Schedule/);assert.equal(restart.snapshot().activeProfileID,id);
});
await test('active saved profile overrides stale Demo display globals instead of opening Add',()=>{
  const a=app(),input=native(v2);a.add(input);a.sandbox.stale=core.normalize(demo);a.run('config=stale;isDemo=true');
  a.run('openEditor(clone(config),isDemo?null:store.snapshot.activeProfileID)');
  assert.match(a.markup(),/<h2>Add Schedule<\/h2>/);assert.ok(a.markup().includes('Demo Classroom'));
  assert.match(a.clickEdit(),/Edit WMHS Schedule/);assert.equal(a.node('#managed-editor').elements.profileName.value,input.profileName);assert.equal(a.run('isDemo'),false);assert.equal(a.run('config.profileName'),input.profileName);
});
await test('A → B Edit and saves remain isolated',()=>{
  const a=app(),first=a.add(native(v1)),second=a.add(native(v2)),before=a.snapshot();
  a.sandbox.first=first;a.sandbox.second=second;a.run('selectProfile(first);selectProfile(second)');
  a.clickEdit();const form=a.node('#managed-editor');assert.equal(form.elements.profileName.value,v2.scheduleName);
  form.elements.profileName.value='V2 edited';form.onsubmit({preventDefault(){}});
  const after=a.snapshot();assert.equal(after.savedProfiles.find(p=>p.id===second).configuration.profileName,'V2 edited');assert.deepEqual(after.savedProfiles.find(p=>p.id===first),before.savedProfiles.find(p=>p.id===first));
});
await test('manual Edit uses actual saved school, rotation, periods, classes and exclusions',()=>{
  const a=app(),input=structuredClone(manual);input.rotation.noSchoolDates=['2026-10-02'];input.assignments.every.p1.title='Saved English';input.assignments.every.p1.room='Saved Room';
  const id=a.add(input),html=a.clickEdit();assert.match(html,/<h2>Edit Schedule<\/h2>/);
  assert.ok(html.includes('value="Actual School"'));assert.ok(html.includes('value="Actual Teacher"'));assert.ok(html.includes('value="Saved English"'));assert.ok(html.includes('value="Saved Room"'));assert.ok(html.includes('2026-10-02'));assert.ok(!html.includes('Demo Classroom'));
  const f=a.node('#schedule-editor');assert.equal(f.schoolName.value,'Actual School');assert.equal(f.profileName.value,'Actual Teacher');assert.equal(f.rotationKind.value,'same');
  f.profileName.value='Manual renamed';f.onsubmit({preventDefault(){}});assert.equal(a.node('#form-error').textContent,'');
  const after=a.snapshot().savedProfiles.find(p=>p.id===id).configuration;assert.equal(after.profileName,'Manual renamed');assert.deepEqual(after.assignments,input.assignments);assert.deepEqual(after.periods,input.periods);assert.deepEqual(after.rotation,input.rotation);const restart=app(a.storage);assert.ok(restart.clickEdit().includes('value="Manual renamed"'));
});
await test('Demo Edit applies temporary changes without implicitly creating a saved profile',async()=>{
  const a=app();a.add(manual);await a.run('loadDemo()');const before=a.snapshot();
  assert.match(a.clickEdit(),/Edit Demo Schedule/);const form=a.node('#schedule-editor');assert.equal(form.profileName.value,'Demo Classroom');
  form.profileName.value='Temporary Demo';form.onsubmit({preventDefault(){}});assert.equal(a.node('#form-error').textContent,'');assert.deepEqual(a.snapshot(),before);
  assert.equal(a.run('config.profileName'),'Temporary Demo');assert.equal(a.run('isDemo'),true);
  a.run('save(config,null)');assert.equal(a.snapshot().savedProfiles.length,2); // Explicit copy is still available.
});
await test('Add workflow creates an independent manual schedule using creation defaults',()=>{
  const a=app();a.add(native(v2));a.run('openAdd()');a.node('#new-setup').onclick();
  assert.match(a.markup(),/<h2>Add Schedule<\/h2>/);assert.ok(a.markup().includes('value="My School"'));assert.ok(!a.markup().includes('Demo Classroom'));
  const f=a.node('#schedule-editor');f.onsubmit({preventDefault(){}});assert.equal(a.node('#form-error').textContent,'');assert.equal(a.snapshot().savedProfiles.length,2);
});
await test('real file handler imports mixed v1/v2 and routes the selected v2 editor',async()=>{
  const a=app(),saved=await a.import({bundleFormatVersion:1,schedules:[v1,v2],createdAt:812000000});assert.equal(saved.savedProfiles.length,2);
  a.sandbox.id=saved.savedProfiles[1].id;a.run('selectProfile(id)');assert.match(a.clickEdit(),/Edit WMHS Schedule/);
  assert.equal(a.node('#managed-editor').elements.profileName.value,v2.scheduleName);
});
await test('manual time controls have full-width reflow rules for 12/24-hour formats',()=>{
  const css=fs.readFileSync(new URL('../styles.css',import.meta.url),'utf8'),a=app();a.add(manual);a.clickEdit();
  assert.match(a.markup(),/data-key="start" type="time" value="07:30"/);
  assert.match(css,/minmax\(155px,\.8fr\)/);assert.match(css,/@media\(max-width:1000px\)/);assert.match(css,/@media\(max-width:520px\)\{\.period-row\{grid-template-columns:minmax\(0,1fr\)/);
});
await test('v2 cosmetic compatibility notes appear in real import review without excluding the profile',async()=>{
  const raw=structuredClone(v2);raw.personalBlockColors=[{identity:{wmhsBlock:{schoolID:'wmhs',blockID:'A'}},color:'mint'}];
  const a=app(),saved=await a.import(raw);assert.equal(saved.savedProfiles.length,1);
  assert.match(a.reviewMarkup,/Import notes/);assert.match(a.reviewMarkup,/Native personal block colors/);assert.match(a.clickEdit(),/Edit WMHS Schedule/);
});
await test('legacy active WMHS migration routes correctly; missing source metadata does not create Demo defaults',()=>{
  const storage=memory();storage.setItem(profiles.LEGACY_KEY,JSON.stringify(native(v1)));
  const a=app(storage);assert.match(a.clickEdit(),/Edit WMHS Schedule/);
  const saved=a.snapshot();delete saved.savedProfiles[0].configuration.sourceKind;
  storage.setItem(profiles.PROFILE_KEY,JSON.stringify(saved));const bytes=storage.getItem(profiles.PROFILE_KEY),broken=app(storage);
  broken.run('editActiveSchedule()');assert.match(broken.alerts[0],/Saved schedules are unavailable/);
  assert.equal(storage.getItem(profiles.PROFILE_KEY),bytes);assert.equal(broken.markup(),'');
});
await test('temporary Demo editing remains available when saved storage is malformed',async()=>{
  const storage=memory();storage.setItem(profiles.PROFILE_KEY,'{broken');const a=app(storage);
  await a.run('loadDemo()');assert.match(a.clickEdit(),/Edit Demo Schedule/);
  const f=a.node('#schedule-editor');f.profileName.value='Offline Demo';f.onsubmit({preventDefault(){}});
  assert.equal(a.node('#form-error').textContent,'');assert.equal(a.run('config.profileName'),'Offline Demo');assert.equal(storage.getItem(profiles.PROFILE_KEY),'{broken');
});
for(const schoolID of ['wmhs','gms']) await test(`${schoolID} first-run quick setup edits, saves independently, reloads, and backs up`,async()=>{
  const a=app();const first=a.node('#app').innerHTML;
  assert.match(first,/Choose your school/);assert.match(first,/Wakefield Memorial High School/);assert.match(first,/Galvin Middle School/);
  assert.equal(a.snapshot(),null);
  a.node(`[data-school="${schoolID}"]`).onclick();
  if(schoolID==='gms') {assert.match(a.markup(),/Choose a grade/);await a.node('[data-grade="6"]').onclick();}
  else await new Promise(resolve=>setImmediate(resolve));
  assert.equal(a.snapshot(),null); // Opening/cancelling setup does not save a temporary profile.
  assert.match(a.markup(),/managed-editor/);assert.ok(!a.markup().includes('schedule-editor'));
  const rows=a.node('#managed-classes').children.flatMap(s=>s.children.filter(r=>r.className==='managed-assignment'));
  rows[0].children[1].children[1].value='My First Class';rows[0].children[2].children[1].value='204';
  if(schoolID==='wmhs') {const lunch=a.node('#managed-classes').children[0].children.find(r=>r.children.some(c=>c.className==='managed-lunch')).children.find(c=>c.className==='managed-lunch').children[1];lunch.value='L2';lunch.onchange();}
  const f=a.node('#managed-editor');f.elements.profileName.value='Faculty Display';f.onsubmit({preventDefault(){}});
  assert.equal(a.node('#form-error').textContent,'');assert.deepEqual(a.alerts,[]);
  const saved=a.snapshot();assert.equal(saved.savedProfiles.length,1);const id=saved.activeProfileID;assert.match(id,/^[0-9a-f-]{36}$/i);
  const c=saved.savedProfiles[0].configuration;assert.equal(c.school.id,schoolID);assert.equal(c.profileName,'Faculty Display');
  const period=schoolID==='wmhs'?'1':'HR';assert.equal(c.assignments['1'][period].title,'My First Class');assert.equal(c.assignments['1'][period].room,'204');
  if(schoolID==='wmhs') assert.equal(c.assignments['1']['4'].lunch,'L2');
  const restart=app(a.storage);restart.clickEdit();assert.equal(restart.snapshot().activeProfileID,id);
  const backup=profiles.exportProfiles(new profiles.ProfileStore(a.storage).snapshot);assert.equal(profiles.importDisplayProfiles(backup)[0].school.id,schoolID);
  await a.run(`startSchoolSetup('${schoolID}'${schoolID==='gms'?',6':''})`);a.node('#managed-editor').onsubmit({preventDefault(){}});
  assert.equal(a.snapshot().savedProfiles.length,2);assert.notEqual(a.snapshot().activeProfileID,id);
  const store=new profiles.ProfileStore(a.storage);store.select(id);store.rename(id,'Renamed');assert.equal(store.activeConfiguration.profileName,'Renamed');store.remove(id);assert.equal(store.snapshot.savedProfiles.length,1);
});
await test('Schedule menu has only three top-level controls and keyboard/click-away closing',()=>{
  const a=app();a.add(native(v2));
  const html=a.node('#display').innerHTML,toolbar=html.slice(html.indexOf('<div class="toolbar">'),html.indexOf('</header>'));
  const visible=[...toolbar.matchAll(/<button id="([^"]+)"([^>]*)>/g)].filter(m=>!m[2].includes('role="menuitem"')).map(m=>m[1]);
  assert.deepEqual(visible,['schedule-toggle','settings','full']);
  for(const label of ['Edit Schedule','Switch Schedule','Export / Backup Schedule','Remove This Schedule'])assert.ok(toolbar.includes(label));
  assert.match(toolbar,/role="menu"/);assert.match(toolbar,/aria-expanded="false"/);assert.match(toolbar,/class="destructive" role="menuitem"/);
  a.node('#schedule-toggle').onclick();assert.equal(a.run('scheduleMenuOpen'),true);assert.equal(a.sandbox.document.activeElement,a.node('#edit'));
  a.node('#edit').onkeydown({key:'ArrowDown',preventDefault(){}});assert.equal(a.sandbox.document.activeElement,a.node('#change'));
  a.run('update()');assert.equal(a.run('scheduleMenuOpen'),true);assert.equal(a.sandbox.document.activeElement,a.node('#change')); // tick retains menu/focus
  a.documentListeners.keydown({key:'Escape',preventDefault(){}});assert.equal(a.run('scheduleMenuOpen'),false);assert.equal(a.node('#schedule-toggle').attributes['aria-expanded'],'false');assert.equal(a.sandbox.document.activeElement,a.node('#schedule-toggle'));
  a.node('#schedule-toggle').onclick();a.documentListeners.click({target:{closest:()=>null}});assert.equal(a.run('scheduleMenuOpen'),false);assert.equal(a.node('#schedule-menu').attributes.hidden,'');
  const before=a.snapshot();a.sandbox.confirm=()=>false;a.node('#remove').onclick();assert.deepEqual(a.snapshot(),before);
});
await test('WMHS day selector retains drafts and focus, then saves multiple days atomically',()=>{
  const a=app(),c=schools.builtInConfiguration('wmhs',school,calendar);a.add(c);const before=a.snapshot();a.clickEdit();
  const tabs=a.node('#managed-days').children;assert.equal(tabs.length,7);assert.equal(tabs[0].attributes['aria-pressed'],'true');
  const row=()=>a.node('#managed-classes').children[0].children.find(n=>n.className==='managed-assignment');
  const lunch=()=>a.node('#managed-classes').children[0].children.flatMap(n=>n.children).find(n=>n.className==='managed-lunch').children[1];
  row().children[1].children[1].value='Day One Draft';row().children[2].children[1].value='101';lunch().value='L1';lunch().onchange();
  tabs[3].focus();tabs[3].onclick();assert.equal(a.sandbox.document.activeElement,tabs[3]);assert.equal(a.node('#managed-classes').children.length,1);assert.equal(tabs[3].attributes['aria-pressed'],'true');assert.equal(tabs[0].attributes['aria-pressed'],'false');
  row().children[1].children[1].value='Day Four Draft';row().children[2].children[1].value='404';lunch().value='L3';lunch().onchange();
  tabs[0].onclick();assert.equal(row().children[1].children[1].value,'Day One Draft');assert.equal(row().children[2].children[1].value,'101');assert.equal(lunch().value,'L1');assert.deepEqual(a.snapshot(),before);
  tabs[0].onkeydown({key:'ArrowRight',preventDefault(){}});assert.equal(tabs[1].attributes['aria-pressed'],'true');assert.equal(a.sandbox.document.activeElement,tabs[1]);
  a.node('#managed-editor').onsubmit({preventDefault(){}});assert.equal(a.node('#form-error').textContent,'');
  const saved=a.snapshot().savedProfiles[0].configuration;assert.equal(saved.assignments['1']['1'].title,'Day One Draft');assert.equal(saved.assignments['1']['1'].room,'101');assert.equal(saved.assignments['1']['4'].lunch,'L1');assert.equal(saved.assignments['4']['1'].title,'Day Four Draft');assert.equal(saved.assignments['4']['1'].room,'404');assert.equal(saved.assignments['4']['4'].lunch,'L3');
  assert.deepEqual(saved.templates,c.templates);assert.deepEqual(saved.calendar,c.calendar);assert.deepEqual(saved.rotation,c.rotation);
  for(const day of ['1','4']) assert.equal(saved.assignments[day]['1'].block,c.assignments[day]['1'].block);
  assert.deepEqual(new profiles.ProfileStore(a.storage).activeConfiguration,saved);
});
await test('Cancel discards cross-day drafts; missing lunch remains absent when tabs are visited',()=>{
  const a=app(),input=schools.builtInConfiguration('wmhs',school,calendar);delete input.assignments['2']['1'].room;a.add(input);const before=a.snapshot();a.clickEdit();
  const tabs=a.node('#managed-days').children,row=a.node('#managed-classes').children[0].children.find(n=>n.className==='managed-assignment');row.children[1].children[1].value='Discard me';tabs[3].onclick();a.node('#managed-editor').elements.profileName.value='Discard name';a.node('#cancel').onclick();assert.deepEqual(a.snapshot(),before);
  a.clickEdit();assert.equal(a.node('#managed-classes').children[0].children.find(n=>n.className==='managed-assignment').children[1].children[1].value,school.assignments['1']['1'].title);
  for(const tab of a.node('#managed-days').children)tab.onclick();a.node('#managed-editor').onsubmit({preventDefault(){}});const expected=structuredClone(before.savedProfiles);expected[0].configuration.lunchGuidancePrompted=true;assert.deepEqual(a.snapshot().savedProfiles,expected);
});
await test('compact editor preserves FLEX identity and accessible fields, shared with Galvin',()=>{
  const a=app();a.add(schools.builtInConfiguration('wmhs',school,calendar));a.clickEdit();const rows=a.node('#managed-classes').children[0].children.filter(n=>n.className==='managed-assignment');
  const flex=rows.at(-1);assert.equal(flex.children[0].children[0].textContent,'FLEX');assert.equal(flex.children[0].children[1].textContent,'');
  for(const row of rows) {assert.ok(row.children[1].children[1].attributes['aria-label'].includes('class name'));assert.ok(row.children[2].children[1].attributes['aria-label'].includes('room'));assert.equal(row.children[0].children.some(c=>['input','select'].includes(c.tag)),false);}
  assert.match(a.markup(),/Save Changes/);assert.match(a.markup(),/managed-footer/);
  a.add(schools.builtInConfiguration('gms',read('../public/builtins/gms/schedule.json'),read('../public/builtins/gms/calendar.json'),6));a.clickEdit();assert.equal(a.node('#managed-days').children.length,6);assert.equal(a.node('#managed-classes').children.length,1);assert.equal(a.node('#managed-classes').children[0].children.find(n=>n.className==='managed-assignment').children[0].children[0].textContent,'HR');
  const css=fs.readFileSync(new URL('../styles.css',import.meta.url),'utf8');assert.match(css,/\.managed-classes[^}]*overflow-y:auto/);assert.match(css,/\.managed-footer[^}]*flex:0 0 auto/);assert.match(css,/\.managed-modal \.managed-assignment[^}]*grid-template-columns:minmax\(0,1fr\)/);
});
await test('generic native file imports without registry resources and opens safe source editor',async()=>{
  const raw=read('./fixtures/synthetic-preschool-v2.json'),a=app();let fetches=0;a.sandbox.fetch=async()=>{fetches++;throw Error('No registry available');};
  const saved=await a.import(raw);assert.equal(fetches,0);assert.equal(saved.savedProfiles.length,1);assert.match(a.reviewMarkup,/Synthetic Preschool/);assert.ok(!a.reviewMarkup.includes('no supported web definition'));
  assert.match(a.clickEdit(),/Customize Schedule/);assert.ok(!a.markup().includes('type="time"'));assert.ok(!a.markup().includes('schedule-editor'));
  const rows=a.node('#portable-fields').children.flatMap(s=>s.children.filter(n=>n.className==='customize-class-row'));
  const centers=rows.find(r=>r.children[0].textContent==='Centers'),owner=rows.find(r=>r.children[0].textContent==='Teacher A Lunch');
  centers.children[1].children[1].value='Local Centers';centers.children[2].children[1].value='Example Room';owner.children[1].children[1].value='Owner Lunch';owner.children[2].children[1].value='Staff Room';
  const form=a.node('#portable-editor');form.elements.profileName.value='My Example Room';form.onsubmit({preventDefault(){}});assert.equal(a.node('#form-error').textContent,'');
  const c=a.snapshot().savedProfiles[0].configuration;assert.deepEqual(c.portable.shared,raw);assert.equal(c.profileName,'My Example Room');
  const at=time=>core.zonedTimestamp('2026-09-10',time,c.school.timeZone);assert.equal(states.scheduleSnapshot(c,at('09:00')).current.title,'Local Centers');assert.equal(states.scheduleSnapshot(c,at('09:00')).current.room,'Example Room');assert.equal(states.scheduleSnapshot(c,at('11:45')).current.title,'Owner Lunch');
  const reload=app(a.storage);reload.clickEdit();assert.equal(reload.node('#portable-editor').elements.profileName.value,'My Example Room');assert.deepEqual(reload.snapshot().savedProfiles[0].configuration,c);
  const restored=profiles.importDisplayProfiles(profiles.exportProfiles(new profiles.ProfileStore(a.storage).snapshot))[0];assert.deepEqual(restored,c);
});
await test('generic editor Cancel and invalid names preserve stored snapshot and local edits',async()=>{
  const raw=read('./fixtures/synthetic-preschool-v2.json'),a=app();await a.import(raw);const before=a.snapshot();a.clickEdit();
  const row=a.node('#portable-fields').children[0].children.find(n=>n.className==='customize-class-row');row.children[1].children[1].value='Discard';a.node('#cancel').onclick();assert.deepEqual(a.snapshot(),before);
  a.clickEdit();a.node('#portable-fields').children[0].children.find(n=>n.className==='customize-class-row').children[1].children[1].value='';a.node('#portable-editor').onsubmit({preventDefault(){}});assert.match(a.node('#form-error').textContent,/Enter a display name/);assert.deepEqual(a.snapshot(),before);
});
await test('physical date-control handlers stay on frozen snapshot through Enrichment, closure, weekend and Today',async()=>{
  const raw=read('./fixtures/synthetic-preschool-v2.json'),now=core.zonedTimestamp('2026-10-01','09:45','America/New_York'),a=app(memory(),now);await a.import(raw);const before=a.snapshot();
  assert.match(a.node('#display').innerHTML,/id="view-date"/);assert.equal(a.run('state(Date.now()).current.title'),'Enrichment');
  a.node('#tomorrow-date').onclick();assert.equal(a.run('viewedDate'),'2026-10-02');assert.equal(a.run('state(Date.now()).state'),'preview');assert.ok(a.node('#display').innerHTML.includes('Enrichment'));
  a.node('#next-date').onclick();assert.equal(a.run('viewedDate'),'2026-10-03');assert.equal(a.run('state(Date.now()).state'),'weekend');
  a.node('#previous-date').onclick();assert.equal(a.run('viewedDate'),'2026-10-02');
  for(const [key,state] of [['2026-10-12','no-school'],['2026-09-10','preview'],['2027-01-05','preview']]) {const input=a.node('#view-date');input.value=key;input.focus();input.onchange({target:input});assert.equal(a.run('viewedDate'),key);assert.equal(a.run('state(Date.now()).state'),state);}
  a.node('#today-date').onclick();assert.equal(a.run('viewedDate'),null);assert.equal(a.run('state(Date.now()).current.title'),'Enrichment');assert.deepEqual(a.snapshot(),before);
});
const unresolvedWMHS=()=>schools.builtInConfiguration('wmhs',school,calendar);
const resolvedWMHS=(lunch='L2')=>{const c=unresolvedWMHS();for(const rows of Object.values(c.assignments))rows['4'].lunch=lunch;return c;};
await test('WMHS lunch guidance uses source split metadata, not duration or school name alone',()=>{
  const c=unresolvedWMHS();assert.equal(core.unresolvedLunchAssignments(c).length,7);
  for(const choice of ['L1','L2','L3','NO_LUNCH'])assert.equal(core.unresolvedLunchAssignments(resolvedWMHS(choice)).length,0);
  const without=structuredClone(c);for(const rows of Object.values(without.templates))for(const p of rows)delete p.lunches;
  assert.equal(core.unresolvedLunchAssignments(without).length,0);
  assert.equal(core.unresolvedLunchAssignments(manual).length,0);
  assert.equal(core.unresolvedLunchAssignments(schools.builtInConfiguration('gms',read('../public/builtins/gms/schedule.json'),read('../public/builtins/gms/calendar.json'),6)).length,0);
});
await test('WMHS setup editor save prompts once and Not Now leaves a persistent warning',()=>{
  const a=app();a.add(unresolvedWMHS());a.clickEdit();a.node('#managed-editor').onsubmit({preventDefault(){}});
  assert.match(a.markup(),/Choose your lunch/);for(const label of ['Choose Lunch','No Lunch Assignment','Not Now'])assert.ok(a.markup().includes(label));
  const config=a.snapshot().savedProfiles[0].configuration;assert.equal(config.lunchGuidancePrompted,true);assert.equal(core.unresolvedLunchAssignments(config).length,7);
  a.node('#lunch-not-now').onclick();a.run('update()');assert.match(a.node('#display').innerHTML,/Lunch not set/);
  a.run('maybePromptLunch(store.snapshot.activeProfileID)');assert.ok(!a.markup());
  a.node('#lunch-warning').listeners.click();assert.match(a.markup(),/managed-editor/);
});
await test('Choose Lunch opens the unresolved rotation day and focuses its existing selector',()=>{
  const a=app(),c=unresolvedWMHS();c.assignments['1']['4'].lunch='L1';a.add(c);a.run('maybePromptLunch(store.snapshot.activeProfileID)');
  a.node('#choose-lunch').onclick();assert.match(a.markup(),/managed-editor/);
  assert.equal(a.node('#managed-days').children[1].attributes['aria-pressed'],'true');
  assert.equal(a.sandbox.document.activeElement.tag,'select');assert.equal(a.sandbox.document.activeElement.value,'');
});
await test('No Lunch Assignment fills only missing selections and removes warning immediately',()=>{
  const a=app(),c=unresolvedWMHS();c.assignments['1']['4'].lunch='L3';const id=a.add(c);a.run('maybePromptLunch(store.snapshot.activeProfileID)');a.node('#no-lunch-assignment').onclick();
  const saved=a.snapshot().savedProfiles.find(p=>p.id===id).configuration;assert.equal(saved.assignments['1']['4'].lunch,'L3');
  for(const day of ['2','3','4','5','6','7'])assert.equal(saved.assignments[day]['4'].lunch,'NO_LUNCH');
  assert.equal(core.unresolvedLunchAssignments(saved).length,0);assert.ok(!a.node('#display').innerHTML.includes('Lunch not set'));
  for(const day of Object.keys(c.assignments))for(const period of Object.keys(c.assignments[day])){const original=c.assignments[day][period],actual=saved.assignments[day][period];assert.equal(actual.title,original.title);assert.equal(actual.room,original.room);assert.equal(actual.block,original.block);}
  assert.deepEqual(saved.templates,c.templates);assert.deepEqual(saved.calendar,c.calendar);
  assert.deepEqual(core.timelineFor(saved,'2026-09-01').events,core.timelineFor(c,'2026-09-01').events);
  const backup=profiles.exportProfiles(a.snapshot());assert.equal(profiles.importDisplayProfiles(backup)[0].assignments['2']['4'].lunch,'NO_LUNCH');
});
await test('Profile A configured and Profile B unresolved remain independent',()=>{
  const a=app(),idA=a.add(resolvedWMHS()),first=structuredClone(a.snapshot().savedProfiles[0]),idB=a.add(unresolvedWMHS());
  assert.match(a.node('#display').innerHTML,/Lunch not set/);a.run('selectProfile('+JSON.stringify(idA)+')');assert.ok(!a.node('#display').innerHTML.includes('Lunch not set'));
  a.run('selectProfile('+JSON.stringify(idB)+')');assert.match(a.node('#display').innerHTML,/Lunch not set/);a.run('maybePromptLunch(store.snapshot.activeProfileID)');a.node('#no-lunch-assignment').onclick();
  assert.deepEqual(a.snapshot().savedProfiles.find(p=>p.id===idA),first);
});
await test('single unresolved native WMHS import warns without converting missing lunch',async()=>{
  const raw=structuredClone(v1);raw.assignments=structuredClone(school.assignments);for(const rows of Object.values(raw.assignments))delete rows['4'].lunch;
  const a=app();await a.import(raw);assert.match(a.markup(),/Choose your lunch/);const c=a.snapshot().savedProfiles[0].configuration;
  assert.equal(Object.hasOwn(c.assignments['1']['4'],'lunch'),false);assert.equal(core.unresolvedLunchAssignments(c).length,7);
  const reloaded=app(a.storage);assert.match(reloaded.node('#display').innerHTML,/Lunch not set/);assert.ok(!reloaded.markup());
});
await test('configured native import preserves choices without lunch guidance',async()=>{
  const raw=structuredClone(v1);raw.assignments=structuredClone(school.assignments);for(const rows of Object.values(raw.assignments))rows['4'].lunch='L2';
  const a=app();await a.import(raw);assert.ok(!a.markup().includes('Choose your lunch'));assert.ok(!a.node('#display').innerHTML.includes('Lunch not set'));
  assert.equal(a.snapshot().savedProfiles[0].configuration.assignments['1']['4'].lunch,'L2');
});
await test('partial WMHS import can intentionally resolve missing day assignments',()=>{
  const c=unresolvedWMHS();delete c.assignments['2']['4'];const saved=core.setProfileLunchChoices(c,core.unresolvedLunchAssignments(c).map(r=>({...r,lunch:'NO_LUNCH'})));
  assert.equal(core.unresolvedLunchAssignments(saved).length,0);assert.equal(saved.assignments['2']['4'].lunch,'NO_LUNCH');
  const a=app();a.add(c);a.run('openLunchConfiguration()');const tabs=a.node('#managed-days').children;tabs[1].onclick();const select=a.node('#managed-classes').children[0].children.flatMap(r=>r.children).find(c=>c.className==='managed-lunch').children[1];select.value='L2';select.onchange();a.node('#managed-editor').onsubmit({preventDefault(){}});assert.equal(a.node('#form-error').textContent,'');assert.equal(a.snapshot().savedProfiles[0].configuration.assignments['2']['4'].lunch,'L2');
});
await test('WMHS portable snapshot uses explicit lunch rules; unrelated portable schools never warn',()=>{
  const raw=read('./fixtures/synthetic-preschool-v2.json');assert.equal(core.unresolvedLunchAssignments(profiles.nativeConfigurations(profiles.inspectNativeImport(raw))[0]).length,0);
  raw.schoolProfileID='wmhs';raw.schoolDefinitionSnapshot.id='wmhs';const d=raw.schoolDefinitionSnapshot;
  d.periodDefinitions.find(p=>p.id==='centers').acceptsPersonalAssignment=true;
  d.lunchRules=[{periodID:'centers',options:['L1','L2','L3'].map((id,i)=>({id,displayName:`Lunch ${i+1}`,start:'09:05',end:'09:10'}))}];
  const c=profiles.nativeConfigurations(profiles.inspectNativeImport(raw))[0],a=app();a.add(c);a.run('maybePromptLunch(store.snapshot.activeProfileID)');a.node('#choose-lunch').onclick();
  const section=a.node('#customize-lunch'),label=section.children.find(n=>n.className==='customize-lunch-row');assert(label);
  const select=label.children[0];select.value='L2';select.onchange();a.node('#portable-editor').onsubmit({preventDefault(){}});
  assert.equal(a.snapshot().savedProfiles[0].configuration.portable.shared.assignments['room-example'].centers.lunch,'L2');
  assert.equal(core.unresolvedLunchAssignments(a.snapshot().savedProfiles[0].configuration).length,0);
  assert.deepEqual(a.snapshot().savedProfiles[0].configuration.portable.shared.schoolDefinitionSnapshot,d);
});
await test('Display Settings progress toggles default off and persist independently per profile',()=>{
  const a=app(),id=a.add(resolvedWMHS());a.node('#settings').onclick();
  assert.match(a.markup(),/name="schoolDayProgress" type="checkbox" > School Day Progress/);assert.match(a.markup(),/name="schoolYearProgress" type="checkbox" > School Year Progress/);
  a.node('#settings-form').onsubmit({preventDefault(){},currentTarget:{accent:{value:'mint'},clock:{value:'12'},size:{value:'standard'},scheduleLabels:{value:'blocks'},rooms:{checked:true},schedule:{checked:true},school:{checked:true},schoolDayProgress:{checked:true},schoolYearProgress:{checked:true}}});
  assert.equal(a.snapshot().savedProfiles[0].configuration.preferences.schoolDayProgress,true);assert.equal(a.snapshot().savedProfiles[0].configuration.preferences.schoolYearProgress,true);
  const other=a.add(resolvedWMHS());assert.equal(a.snapshot().savedProfiles.find(p=>p.id===other).configuration.preferences.schoolDayProgress,false);
  a.run('selectProfile('+JSON.stringify(id)+')');const reloaded=app(a.storage);assert.equal(reloaded.snapshot().savedProfiles.find(p=>p.id===id).configuration.preferences.schoolYearProgress,true);
});

await test('Doyle picker previews before confirmation and reuses saved profiles',async()=>{
 const a=app(memory(),Date.parse('2026-09-10T12:00:00Z'));a.sandbox.fetch=async path=>({ok:true,json:async()=>read(`../public/builtins/doyle/${path.split('/').at(-1)}`)});
 a.sandbox.schoolSchedulePreview=(...args)=>{const result=schools.schoolSchedulePreview(...args);a.previewEvents=result.events.length;return result;};
 a.node('[data-school="doyle"]').onclick();
 for(const code of schools.DOYLE_PROFILES)assert.ok(a.markup().includes(`Schedule ${code}`));
 await a.node('[data-doyle="A"]').onclick();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(a.previewEvents,15);
 assert.deepEqual(a.alerts,[]);
 assert.equal(a.run('config'),null);assert.equal(a.snapshot(),null);
 assert.match(a.markup(),/Use This Schedule/);assert.match(a.markup(),/Back to Schedules/);assert.match(a.node('#setup-preview-list').innerHTML,/Bathroom/);assert.match(a.node('#setup-preview-list').innerHTML,/9:20/);
 a.node('#doyle-use').onclick();
 assert.equal(a.run('config.profileName'),'Doyle PreK A');assert.equal(a.snapshot().savedProfiles.length,1);
 await a.run('startDoyleSetup("A")');assert.equal(a.snapshot().savedProfiles.length,1);
 await a.run('startDoyleSetup("I")');assert.equal(a.snapshot().savedProfiles.length,2);
 assert.equal(a.run('config.profileName'),'Doyle PreK I');assert.deepEqual(a.alerts,[]);
 a.run("viewedDate='2026-10-07';update()");
 assert.match(a.node('#display').innerHTML,/Point reminder · classroom activity continues/);
});

await test('Doyle URL entry points respect saved schedules and select direct profiles once',async()=>{
 const picker=app(undefined,null,'?school=doyle');assert.match(picker.markup(),/Schedule I/);assert.equal((picker.snapshot()?.savedProfiles.length ?? 0),0);
 const direct=app(undefined,null,'?school=doyle&profile=B');await new Promise(resolve=>setImmediate(resolve));
 assert.equal(direct.run('config.profileName'),'Doyle PreK B');const storage=direct.storage;
 const reload=app(storage,null,'?school=doyle&profile=B');await new Promise(resolve=>setImmediate(resolve));assert.equal(reload.snapshot().savedProfiles.length,1);
 const other=reload.add(manual);const preserved=app(storage,null,'?school=doyle');assert.match(preserved.markup(),/Schedule A/);assert.equal(preserved.snapshot().activeProfileID,other);
});
await test('closing Doyle picker cancels an in-flight choice without changing saved profiles',async()=>{
 const a=app();let release;
 a.sandbox.fetch=()=>new Promise(resolve=>{release=()=>resolve({ok:true,json:async()=>read('../public/builtins/doyle/prek-a.json')});});
 a.run('chooseDoyleProfile()');const pending=a.node('[data-doyle="A"]').onclick();a.node('#close').onclick();release();await pending;
 assert.equal(a.run('config'),null);assert.equal(a.snapshot(),null);
});
await test('Doyle preview back/cancel keeps the active profile unchanged; confirmed reuse preserves edits',async()=>{
 const a=app();const original=a.add(manual);
 a.run('chooseDoyleProfile()');await a.node('[data-doyle="B"]').onclick();assert.equal(a.snapshot().activeProfileID,original);
 a.node('#doyle-back').onclick();assert.match(a.markup(),/Schedule I/);assert.equal(a.snapshot().savedProfiles.length,1);
 await a.node('[data-doyle="C"]').onclick();a.node('#close').onclick();assert.equal(a.snapshot().activeProfileID,original);
 await a.run('startDoyleSetup("A")');const id=a.snapshot().activeProfileID;
 a.run('config.preferences.hour24=true;save(config)');
 a.run('chooseDoyleProfile()');await a.node('[data-doyle="A"]').onclick();assert.match(a.markup(),/Saved schedule/);assert.match(a.node('#setup-preview-list').innerHTML,/09:20/);
 a.node('#doyle-use').onclick();assert.equal(a.snapshot().activeProfileID,id);assert.equal(a.snapshot().savedProfiles.length,2);assert.equal(a.run('config.preferences.hour24'),true);
 a.node('#change').onclick();assert.match(a.markup(),/Choose Schedule/);assert.match(a.markup(),/Change Doyle Schedule/);a.node('#change-doyle').onclick();assert.match(a.markup(),/Schedule I/);
});
await test('Doyle preview and live effective names/rooms agree while editor retains source activity',async()=>{
 const a=app(),c=schools.doyleConfiguration(read('../public/builtins/doyle/prek-a.json'),'A');
 c.portable.edits=[{type:'period',id:'activity-7',title:'Foundations / H',room:'RoomOverride'}];a.add(c);
 a.run('chooseDoyleProfile()');await a.node('[data-doyle="A"]').onclick();
 assert.match(a.node('#setup-preview-list').innerHTML,/Foundations \/ H/);assert.ok(!a.node('#setup-preview-list').innerHTML.includes('Fundations / Heggarty'));assert.match(a.node('#setup-preview-list').innerHTML,/Room RoomOverride/);
 a.node('#doyle-use').onclick();a.run("viewedDate='2026-10-07';update()");assert.match(a.node('#display').innerHTML,/Foundations \/ H/);assert.ok(!a.node('#display').innerHTML.includes('Fundations / Heggarty'));
 a.clickEdit();const rows=a.node('#portable-fields').children.flatMap(section=>section.children).filter(row=>row.className==='customize-class-row');
 const row=rows.find(row=>row.children[0]?.textContent==='Fundations / Heggarty');assert.ok(row);assert.equal(row.children[1].children[1].value,'Foundations / H');assert.equal(row.children[2].children[1].value,'RoomOverride');
});
await test('duration/point timing editor saves, validates, and resets without losing name/room overrides',()=>{
 const a=app(),c=schools.doyleConfiguration(read('../public/builtins/doyle/prek-a.json'),'A');c.portable.edits=[{type:'period',id:'activity-2',title:'Arrival custom',room:'Blue'}];a.add(c);a.clickEdit();
 const entries=a.node('#portable-fields').children.find(s=>s.className==='editor-section timing-editor').children.filter(s=>s.className==='timing-row');
 const row=entries.find(r=>r.children[0].textContent==='Wednesday · Arrival / Morning Work'),point=entries.find(r=>r.children[0].textContent==='Point reminders · Bathroom');assert.match(row.children[1].textContent,/8:40/);
 row.children[2].children[0].value='08:45';point.children[2].children[0].value='09:25';a.node('#portable-editor').onsubmit({preventDefault(){}});
 assert.equal(a.snapshot().savedProfiles.length,1);assert.equal(a.run('config.timingOverrides.length'),2);assert.equal(a.run("config.portable.edits[0].title"),'Arrival custom');
 a.clickEdit();const refreshed=a.node('#portable-fields').children.find(s=>s.className==='editor-section timing-editor').children.filter(s=>s.className==='timing-row');const activity=refreshed.find(r=>r.children[0].textContent==='Wednesday · Arrival / Morning Work');activity.children[2].children[0].value='09:10';a.node('#portable-editor').onsubmit({preventDefault(){}});assert.match(a.node('#form-error').textContent,/effective end/);
 activity.children.at(-1).onclick();a.node('#portable-editor').onsubmit({preventDefault(){}});assert.equal(a.run('config.timingOverrides.length'),1);assert.equal(a.run("config.portable.edits[0].room"),'Blue');
});
for(const school of ['woodville','ferryway','walton'])await test(`${school} picker previews before saving; direct links/reload/switching keep profiles independent`,async()=>{
 const a=app(),choices=schools.snapshotChoices(school,read(`../public/builtins/${school}/profiles.json`)),first=choices[0];
 await a.node(`[data-school="${school}"]`).onclick();await new Promise(resolve=>setImmediate(resolve));assert.match(a.markup(),/Choose a schedule/);assert.ok(!a.markup().includes('source columns'));
 await a.node(`[data-classroom="${first.code}"]`).onclick();assert.equal(a.snapshot(),null);assert.match(a.markup(),/Use This Schedule/);assert.match(a.markup(),/Schedule type/);assert.ok(!a.node('#setup-preview-list').innerHTML.includes('(confirmed portion)'));
 const day=read(`../public/builtins/${school}/${first.file}`).schoolDefinitionSnapshot.scheduleTemplates.at(-1).id;
 await a.node('#builtin-preview-day').onchange({target:{value:day}});assert.equal(a.snapshot(),null);
 a.node('#builtin-back').onclick();await a.node(`[data-classroom="${first.code}"]`).onclick();a.node('#builtin-use').onclick();assert.equal(a.snapshot().savedProfiles.length,1);assert.equal(a.run('config.school.id'),first.schoolProfileID);
 a.node('#change').onclick();assert.match(a.markup(),new RegExp(`Change ${school[0].toUpperCase()+school.slice(1)} Schedule`));await a.node('#change-builtin').onclick();assert.ok(a.markup().includes(school==='ferryway'?first.label:`Schedule ${first.code.replace(/^(pk|k|[1-4])/,'').toUpperCase()}`));
 const url=app(a.storage,null,`?school=${school}&profile=${first.code}`);await new Promise(resolve=>setImmediate(resolve));assert.equal(url.snapshot().savedProfiles.length,1);assert.equal(url.run('config.school.id'),first.schoolProfileID);
 await url.run('startDoyleSetup("A")');assert.equal(url.snapshot().savedProfiles.length,2);assert.equal(url.run('config.school.id'),'doyle.prek-a');
 const back=app(url.storage,null,`?school=${school}&profile=${first.code}`);await new Promise(resolve=>setImmediate(resolve));assert.equal(back.snapshot().savedProfiles.length,2);assert.equal(back.run('config.school.id'),first.schoolProfileID);assert.deepEqual(back.alerts,[]);
});
await test('Contact Support is available in setup, school picker/preview, settings and editors',async()=>{
 const a=app();const link=html=>assert.match(html,/<a [^>]*href="https:\/\/bellsync.app\/support"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*>Contact Support<\/a>/);
 link(a.node('#app').innerHTML);a.run('chooseDoyleProfile()');link(a.markup());await a.node('[data-doyle="A"]').onclick();link(a.markup());a.node('#doyle-use').onclick();link(a.node('#display').innerHTML);
 const before=a.snapshot();a.node('#settings').onclick();link(a.markup());a.clickEdit();link(a.markup());assert.deepEqual(a.snapshot(),before);
 a.run('openEditor(newWebConfig(),null)');link(a.markup());a.run('openSettings()');link(a.markup());assert.deepEqual(a.snapshot(),before);
});
await test('support menu action preserves profile/fullscreen state and participates in keyboard navigation',()=>{
 const a=app();a.add(manual);const before=a.snapshot();a.sandbox.document.fullscreenElement={};a.run('update()');
 a.node('#schedule-toggle').onclick();a.node('#export').onkeydown({key:'ArrowDown',preventDefault(){}});a.node('#timing').onkeydown({key:'ArrowDown',preventDefault(){}});assert.equal(a.sandbox.document.activeElement,a.node('#support'));
 a.node('#support').onclick();assert.deepEqual(a.snapshot(),before);assert.ok(a.sandbox.document.fullscreenElement);assert.equal(a.run('scheduleMenuOpen'),false);
});
await test('all saved profiles can edit/reset local timing from the Schedule menu without mutating source bells',()=>{
 const a=app(),id=a.add(manual),original=structuredClone(a.snapshot());a.node('#timing').onclick();assert.match(a.markup(),/Activity Timing Overrides/);assert.match(a.markup(),/Contact Support/);
 const section=a.node('#timing-fields').children[0];assert.equal(section.open,true);const row=section.children.find(c=>c.className==='timing-row');row.children[2].children[0].value='07:35';a.node('#timing-form').onsubmit({preventDefault(){}});
 assert.equal(a.snapshot().savedProfiles.length,1);assert.equal(a.snapshot().activeProfileID,id);assert.deepEqual(a.snapshot().savedProfiles[0].configuration.templates,original.savedProfiles[0].configuration.templates);assert.equal(a.run('config.timingOverrides[0].start'),'07:35');
 a.node('#timing').onclick();a.node('#timing-fields').children[0].children.find(c=>c.className==='timing-row').children.at(-1).onclick();a.node('#timing-form').onsubmit({preventDefault(){}});assert.deepEqual(a.snapshot(),original);
});
await test('Bell Timing Adjustment stepper, reset and saved direct URL reuse remain profile-local',async()=>{
 const a=app(undefined,null,'?school=doyle&profile=B');await new Promise(resolve=>setImmediate(resolve));
 a.node('#bell-timing').onclick();assert.match(a.markup(),/Bell Timing Adjustment/);assert.match(a.markup(),/min="-30" max="30" step="1"/);
 const input=a.node('#bell-adjustment');input.value='0';for(let i=0;i<8;i++)a.node('#bell-later').onclick();assert.equal(input.value,'8');
 const submit=()=>a.node('#bell-timing-form').onsubmit({preventDefault(){}});
 submit();assert.equal(a.snapshot().savedProfiles.length,1);assert.equal(a.run('config.bellTimingAdjustmentSeconds'),8);assert.equal(a.run("scheduleTimeText(zonedTimestamp('2026-10-07','09:20',config.school.timeZone)+8000,config.school.timeZone)"),core.formatClock(core.zonedTimestamp('2026-10-07','09:20','America/New_York'),'America/New_York',false));
 const reload=app(a.storage,null,'?school=doyle&profile=B');await new Promise(resolve=>setImmediate(resolve));assert.equal(reload.run('config.bellTimingAdjustmentSeconds'),8);assert.equal(reload.snapshot().savedProfiles.length,1);
 a.node('#bell-timing').onclick();a.node('#bell-reset').onclick();input.value=a.node('#bell-adjustment').value;submit();assert.equal(app(a.storage).run('config.bellTimingAdjustmentSeconds'),0);
});
const timingUX=()=>{
 const a=app(),c=schools.doyleConfiguration(read('../public/builtins/doyle/prek-a.json'),'A');c.bellTimingAdjustmentSeconds=8;c.portable.edits=[{type:'period',id:'activity-2',title:'Custom arrival',room:'Blue'}];a.add(c);a.node('#timing').onclick();
 const rows=a.node('#timing-fields').children[0].children.filter(r=>r.className==='timing-row');
 return {a,c,row:rows.find(r=>r.children[0].textContent==='Wednesday · Arrival / Morning Work'),point:rows.find(r=>r.children[0].textContent==='Point reminders · Bathroom'),save:()=>a.node('#timing-form').onsubmit({preventDefault(){}})};
};
const step=(row,column,index)=>row.children[column].children[1].children[index].onclick();
await test('timing editor prefills source values and saves untouched controls without overrides',()=>{
 const {a,c,row,save}=timingUX();assert.equal(row.children[2].children[0].value,'08:40');assert.equal(row.children[3].children[0].value,'09:00');assert.equal(row.children[2].children[0].type,'time');save();assert.deepEqual(a.run('config'),c);
});
for(const [name,column,index,field,expected] of [['start +1 minute',2,2,'start','08:41'],['start -1 minute',2,1,'start','08:39'],['end +5 minutes',3,3,'end','09:05'],['end -5 minutes',3,0,'end','08:55']])await test(`timing quick adjustment ${name}`,()=>{
 const {a,row,save}=timingUX();step(row,column,index);assert.equal(row.children[column].children[0].value,expected);save();assert.equal(a.run(`config.timingOverrides[0].${field}`),expected);
 const button=row.children[column].children[1].children[index];assert.match(button.attributes['aria-label'],/minute/);assert.equal(button.type,'button');
});
await test('whole activity shift preserves duration, then independent native time edits compose normally',()=>{
 const {a,c,row,save}=timingUX();row.children[4].children[1].children[3].onclick();assert.equal(row.children[2].children[0].value,'08:45');assert.equal(row.children[3].children[0].value,'09:05');
 row.children[3].children[0].value='09:06';save();const config=a.run('config');const event=core.timelineFor(config,'2026-10-07').events.find(e=>e.periodID==='activity-2');
 assert.equal(event.startAt,core.zonedTimestamp('2026-10-07','08:45',config.school.timeZone)+8000);assert.equal(event.endAt-event.startAt,21*60000);assert.deepEqual(config.portable.shared,c.portable.shared);
 const restored=profiles.importDisplayProfiles(profiles.exportProfiles(a.snapshot()))[0];assert.deepEqual(restored,config);
 a.node('#timing').onclick();const updated=a.node('#timing-fields').children[0].children.find(r=>r.children[0]?.textContent==='Wednesday · Arrival / Morning Work');assert.equal(updated.children[2].children[0].value,'08:45');updated.children.at(-1).onclick();assert.equal(updated.children[2].children[0].value,'08:40');assert.equal(updated.children[3].children[0].value,'09:00');save();assert.deepEqual(a.run('config'),c);
});
await test('point quick adjustment has one native time control and preserves reminder semantics',()=>{
 const {a,point,save}=timingUX();assert.equal(point.children.length,4);assert.equal(point.children[2].children[0].value,'09:20');step(point,2,3);save();const config=a.run('config'),timeline=core.timelineFor(config,'2026-10-07');assert.equal(config.timingOverrides[0].time,'09:25');assert.equal(timeline.points.find(p=>p.id==='bathroom-0920').at,core.zonedTimestamp('2026-10-07','09:25',config.school.timeZone)+8000);assert.equal(states.scheduleSnapshot(config,core.zonedTimestamp('2026-10-07','09:25',config.school.timeZone)+8000).current.title,'Morning Meeting / Circle');
});
await test('quick adjustment still rejects end before start without storing invalid data',()=>{
 const {a,row,save}=timingUX(),before=a.snapshot();for(let i=0;i<5;i++)step(row,2,3);save();assert.match(a.node('#form-error').textContent,/effective end/);assert.deepEqual(a.snapshot(),before);
});
await test('quick buttons never wrap times into a different school day',()=>{
 const {a,row}=timingUX();row.children[2].children[0].value='00:00';step(row,2,1);assert.equal(row.children[2].children[0].value,'00:00');assert.match(a.node('#form-error').textContent,/same day/);
 row.children[3].children[0].value='23:59';row.children[4].children[1].children[2].onclick();assert.equal(row.children[2].children[0].value,'00:00');assert.equal(row.children[3].children[0].value,'23:59');
});
await test('untouched and reset timing controls preserve dated source variants and partial overrides',()=>{
 const a=app(),c=schools.doyleConfiguration(read('../public/builtins/doyle/prek-a.json'),'A'),template=c.portable.shared.schoolDefinitionSnapshot.scheduleTemplates.find(t=>t.id==='wednesday');
 template.periodsByEffectiveDate={'2026-10-08':structuredClone(template.periods)};template.periodsByEffectiveDate['2026-10-08'].find(p=>p.id==='wednesday-2').start='08:41';
 a.add(c);a.node('#timing').onclick();const save=()=>a.node('#timing-form').onsubmit({preventDefault(){}});save();assert.deepEqual(a.run('config'),c);
 const item=timing.timingCatalog(c).find(e=>e.templateID==='wednesday' && e.label==='Arrival / Morning Work');const edited=timing.setTimingOverrides(c,[{type:item.type,id:item.id,templateID:item.templateID,end:'09:05'}]);
 a.run('save('+JSON.stringify(edited)+')');a.node('#timing').onclick();save();assert.deepEqual(a.run('config.timingOverrides'),edited.timingOverrides);
 a.node('#timing').onclick();const row=a.node('#timing-fields').children[0].children.find(r=>r.children[0]?.textContent==='Wednesday · Arrival / Morning Work');row.children.at(-1).onclick();save();assert.deepEqual(a.run('config'),c);
});
await test('Schedule groups timing controls in requested order with keyboard access',()=>{
 const a=app();a.add(manual);const html=a.node('#display').innerHTML,menu=html.slice(html.indexOf('id="schedule-menu"'),html.indexOf('<button id="settings"'));
 assert.deepEqual([...menu.matchAll(/(?:<button[^>]*role="menuitem"[^>]*>|<a[^>]*role="menuitem"[^>]*>)([^<]+)/g)].map(m=>m[1]),['Edit Schedule','Switch Schedule','Export / Backup Schedule','Bell Timing Adjustment','Activity Timing Overrides','Contact Support','Remove This Schedule']);
 a.node('#schedule-toggle').onclick();a.node('#export').onkeydown({key:'ArrowDown',preventDefault(){}});assert.equal(a.sandbox.document.activeElement,a.node('#bell-timing'));a.run('update()');assert.equal(a.sandbox.document.activeElement,a.node('#bell-timing'));
 a.node('#bell-timing').onkeydown({key:'ArrowDown',preventDefault(){}});assert.equal(a.sandbox.document.activeElement,a.node('#timing'));a.node('#bell-timing').onclick();assert.equal(a.run('scheduleMenuOpen'),false);assert.match(a.markup(),/<h2>Bell Timing Adjustment<\/h2>/);
});
await test('Display Settings contains visual preferences only and preserves existing timing values on save',()=>{
 const a=app(),c=structuredClone(manual);c.bellTimingAdjustmentSeconds=8;c.timingOverrides=[{type:'template',templateID:'regular',id:c.periods[0].id,start:'07:35'}];a.add(c);a.node('#settings').onclick();
 assert.ok(!a.markup().includes('Bell Timing Adjustment'));assert.ok(!a.markup().includes('bellAdjustment'));for(const text of ['Accent color','Clock','Display size','Schedule-row labels','School Day Progress','School Year Progress','Show rooms','Show Today’s Schedule','Show school name'])assert.ok(a.markup().includes(text));
 a.node('#settings-form').onsubmit({preventDefault(){},currentTarget:{accent:{value:'blue'},clock:{value:'24'},size:{value:'compact'},scheduleLabels:{value:'periods'},rooms:{checked:false},schedule:{checked:true},school:{checked:true},schoolDayProgress:{checked:true},schoolYearProgress:{checked:false}}});
 assert.equal(a.run('config.bellTimingAdjustmentSeconds'),8);assert.deepEqual(a.run('config.timingOverrides'),c.timingOverrides);assert.equal(a.run('config.preferences.accent'),'blue');assert.equal(a.snapshot().savedProfiles.length,1);
});
await test('dedicated timing dialogs load saved values, remain independent, and restore backups unchanged',()=>{
 const {a,c,row,save}=timingUX();step(row,2,3);save();const prior=a.run('config');a.node('#bell-timing').onclick();assert.match(a.markup(),/required value="8"/);
 const bell=a.node('#bell-adjustment');bell.value='8';a.node('#bell-later').onclick();a.node('#bell-timing-form').onsubmit({preventDefault(){}});const changed=a.run('config');assert.equal(changed.bellTimingAdjustmentSeconds,9);assert.deepEqual(changed.timingOverrides,prior.timingOverrides);assert.deepEqual(changed.preferences,prior.preferences);assert.deepEqual(changed.portable.shared,c.portable.shared);
 const restored=profiles.importDisplayProfiles(profiles.exportProfiles(a.snapshot()))[0];assert.deepEqual(restored,changed);const reload=app(a.storage);assert.deepEqual(reload.run('config'),changed);reload.node('#bell-timing').onclick();assert.match(reload.markup(),/required value="9"/);reload.node('#cancel').onclick();reload.node('#timing').onclick();assert.match(reload.markup(),/<h2>Activity Timing Overrides<\/h2>/);
 const event=core.timelineFor(changed,'2026-10-07').events.find(e=>e.periodID==='activity-2');assert.equal(event.startAt,core.zonedTimestamp('2026-10-07','08:45',changed.school.timeZone)+9000);
 a.node('#bell-timing').onclick();a.node('#bell-reset').onclick();a.node('#bell-timing-form').onsubmit({preventDefault(){}});assert.equal(a.run('config.bellTimingAdjustmentSeconds'),0);assert.deepEqual(a.run('config.timingOverrides'),prior.timingOverrides);
});
await test('dedicated bell adjustment validates range, cancels safely, and applies Demo without saving profiles',()=>{
 const a=app(),c={...manual,bellTimingAdjustmentSeconds:-8};a.add(c);const before=a.snapshot();a.node('#bell-timing').onclick();assert.match(a.markup(),/required value="-8"/);a.node('#bell-adjustment').value='31';a.node('#bell-timing-form').onsubmit({preventDefault(){}});assert.match(a.node('#form-error').textContent,/-30 to \+30/);assert.deepEqual(a.snapshot(),before);a.node('#cancel').onclick();assert.deepEqual(a.snapshot(),before);
 a.run('isDemo=true;config=normalize('+JSON.stringify(demo)+')');a.run('render()');a.node('#bell-timing').onclick();a.node('#bell-adjustment').value='-8';a.node('#bell-timing-form').onsubmit({preventDefault(){}});assert.equal(a.run('config.bellTimingAdjustmentSeconds'),-8);assert.deepEqual(a.snapshot(),before);
});
await test('setup school directory offers all schools, request link, and independent setup actions',()=>{
 const a=app(),html=a.node('#app').innerHTML;
 assert.deepEqual([...html.matchAll(/data-school="([^"]+)"/g)].map(m=>m[1]).sort(),['doyle','ferryway','gms','rmhs','walton','wmhs','woodville','wshs']);
 assert.match(html,/<h2 id="school-directory-title" class="setup-heading">Choose your school<\/h2>/);
 assert.match(html,/<input id="school-search" type="search"/);
 assert.match(html,/<a href="https:\/\/bellsync.app\/request-school" target="_blank" rel="noopener noreferrer">Request your school<\/a>/);
 assert.ok(html.indexOf('data-school="walton"')<html.indexOf('Missing your school?'));assert.ok(html.indexOf('Missing your school?')<html.indexOf('Other ways to set up'));
 for(const id of ['setup-here','load-native','load-web','demo'])assert.ok(html.includes(`id="${id}"`));
 const before=a.snapshot();a.run('schoolChoices()');assert.deepEqual(a.snapshot(),before);
 a.run('openAdd()');assert.match(a.markup(),/Choose your school/);for(const id of ['new-setup','native-import','web-import','add-demo'])assert.ok(a.markup().includes(`id="${id}"`));assert.deepEqual(a.snapshot(),before);
});
await test('setup hierarchy preserves responsive school directory and accessible focus',()=>{
 const css=fs.readFileSync(new URL('../styles.css',import.meta.url),'utf8');
 assert.match(css,/\.school-list\s*\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(css,/@media\s*\(max-width:600px\)\s*\{[^}]*\.school-list\s*\{[^}]*grid-template-columns:minmax\(0,1fr\)/s);
 assert.match(css,/\.school-list button:hover,\.school-list button:focus-visible\s*\{[^}]*border-color:var\(--mint\)/);
 assert.match(css,/\.school-directory input\[type=search\]/);
});
const gradeGroups={woodville:[['PreK',['pkcj','pksw']],['Kindergarten',['kdg','kkb','klb','kmg']],['Grade 1',['1ac','1cc','1kd','1kh']],['Grade 2',['2bm','2cd','2pr','2tm']],['Grade 3',['3eg','3kb','3kw','3mu']],['Grade 4',['4ap','4dg','4ke','4mb']]],walton:[['Kindergarten',['kd','kg']],['Grade 1',['1g','1r']],['Grade 2',['2c','2i']],['Grade 3',['3b','3c']],['Grade 4',['4b','4l']],['Other schedules',['math-interventionist']]]};
for(const school of ['woodville','walton'])await test(`${school} groups every profile by grade with accessible labels`,async()=>{
 const a=app();await a.node(`[data-school="${school}"]`).onclick();await new Promise(resolve=>setImmediate(resolve));const html=a.markup();
 const groups=[...html.matchAll(/<section class="setup-grade"[^>]*><h3[^>]*>([^<]+)<\/h3><div class="school-list setup-rows">([\s\S]*?)<\/div><\/section>/g)];
 assert.deepEqual(groups.map(g=>[g[1],[...g[2].matchAll(/data-classroom="([^"]+)"/g)].map(m=>m[1])]),gradeGroups[school]);
 const buttons=[...html.matchAll(/<button type="button" data-classroom="([^"]+)" aria-label="([^"]+)">[\s\S]*?<strong>([^<]+)<\/strong>/g)];assert.equal(buttons.length,school==='woodville'?22:11);
 for(const [,code,accessible,label] of buttons){assert.equal(label,code==='math-interventionist'?'Math Interventionist (Provisional Daily)':`Schedule ${code.replace(/^(pk|k|[1-4])/,'').toUpperCase()}`);assert.ok(accessible.endsWith(label));assert.ok(!label.includes(school));}
 assert.match(html,/Choose a schedule/);assert.match(html,/Contact Support/);assert.equal(a.snapshot(),null);
});
for(const school of ['woodville','walton'])await test(`${school} every choice previews/saves the original profile, returns to grouped picker and reuses direct URLs`,async()=>{
 const choices=schools.snapshotChoices(school,read(`../public/builtins/${school}/profiles.json`));
 for(const choice of choices){
 const a=app();await a.node(`[data-school="${school}"]`).onclick();await new Promise(resolve=>setImmediate(resolve));await a.node(`[data-classroom="${choice.code}"]`).onclick();
 const raw=read(`../public/builtins/${school}/${choice.file}`),expected=schools.snapshotConfiguration(choice,raw),preview=schools.schoolSchedulePreview(expected,null,core.dateInZone(Date.now(),expected.school.timeZone));
 assert.equal(a.snapshot(),null);assert.match(a.markup(),/Use This Schedule/);assert.ok(a.node('#setup-preview-list').innerHTML.includes(core.escapeHTML(core.eventTitle(preview.events[0]))));assert.ok(a.markup().includes(choice.code==='math-interventionist'?'Math Interventionist (Provisional Daily)':`Schedule ${choice.code.replace(/^(pk|k|[1-4])/,'').toUpperCase()}`));
 a.node('#builtin-back').onclick();assert.match(a.markup(),/class="setup-grade"/);await a.node(`[data-classroom="${choice.code}"]`).onclick();a.node('#builtin-use').onclick();assert.equal(a.snapshot().savedProfiles.length,1);assert.deepEqual(a.run('config'),expected);
 const url=app(a.storage,null,`?school=${school}&profile=${choice.code}`);await new Promise(resolve=>setImmediate(resolve));assert.equal(url.snapshot().savedProfiles.length,1);assert.equal(url.run('config.school.id'),choice.schoolProfileID);assert.deepEqual(url.run('config.portable.shared'),raw);
 await url.run(`chooseBuiltinProfile('${school}')`);await url.node(`[data-classroom="${choice.code}"]`).onclick();url.node('#builtin-use').onclick();assert.equal(url.snapshot().savedProfiles.length,1);
 }
});
await test('grouped and ungrouped pickers retain responsive school lists',async()=>{
 const css=fs.readFileSync(new URL('../styles.css',import.meta.url),'utf8');assert.match(css,/\.school-list button:hover,\.school-list button:focus-visible/);
 for(const school of ['doyle','ferryway']){const a=app();await a.node(`[data-school="${school}"]`).onclick();await new Promise(resolve=>setImmediate(resolve));assert.ok(!a.markup().includes('setup-grade'));assert.match(a.markup(),/class="school-list setup-rows"/);assert.match(a.markup(),/Contact Support/);}
});
await test('Doyle neutral Schedule A–I buttons preserve preview, Back, save and every direct profile URL',async()=>{
 const a=app();a.node('[data-school="doyle"]').onclick();const html=a.markup();
 assert.deepEqual([...html.matchAll(/<button type="button" data-doyle="([A-I])">[\s\S]*?<strong>([^<]+)<\/strong>/g)].map(m=>[m[1],m[2]]),schools.DOYLE_PROFILES.map(code=>[code,`Schedule ${code}`]));
 assert.match(html,/Choose a schedule/);assert.match(html,/Contact Support/);
 for(const code of schools.DOYLE_PROFILES){a.run('chooseDoyleProfile()');await a.node(`[data-doyle="${code}"]`).onclick();assert.match(a.markup(),/Use This Schedule/);if(code==='A')assert.match(a.node('#setup-preview-list').innerHTML,/Bathroom/);a.node('#doyle-back').onclick();assert.match(a.markup(),/Schedule I/);await a.node(`[data-doyle="${code}"]`).onclick();a.node('#doyle-use').onclick();assert.equal(a.run('config.profileName'),`Doyle PreK ${code}`);
 const count=a.snapshot().savedProfiles.length,reload=app(a.storage,null,`?school=doyle&profile=${code}`);await new Promise(resolve=>setImmediate(resolve));assert.equal(reload.run('config.profileName'),`Doyle PreK ${code}`);assert.equal(reload.snapshot().savedProfiles.length,count);}
 assert.equal(a.snapshot().savedProfiles.length,9);
});
await test('Galvin neutral Grade 5–8 choices preserve all grade-specific bells, lunch, save and support',async()=>{
 for(const grade of [5,6,7,8]){const a=app();a.node('[data-school="gms"]').onclick();const html=a.markup();
 assert.deepEqual([...html.matchAll(/<button type="button" data-grade="([5-8])">[\s\S]*?<strong>([^<]+)<\/strong>/g)].map(m=>[m[1],m[2]]),[5,6,7,8].map(g=>[String(g),`Grade ${g}`]));assert.match(html,/Contact Support/);assert.match(html,/Choose a grade/);
 await a.node(`[data-grade="${grade}"]`).onclick();assert.match(a.markup(),/managed-editor/);assert.equal(a.snapshot(),null);a.node('#managed-editor').onsubmit({preventDefault(){}});const actual=a.run('config');
 assert.equal(actual.schoolMetadata.grade,grade);const native=schools.builtInConfiguration('gms',read('../public/builtins/gms/schedule.json'),read('../public/builtins/gms/calendar.json'),grade);assert.deepEqual(actual.templates,native.templates);assert.deepEqual(actual.schoolMetadata,native.schoolMetadata);assert.equal(a.snapshot().savedProfiles.length,1);assert.deepEqual(a.alerts,[]);}
});
await test('Reading selector, preview, lunch Save/Cancel and saved-profile reuse',async()=>{
 const a=app();await a.node('[data-school="rmhs"]').onclick();await new Promise(resolve=>setImmediate(resolve));
 assert.match(a.markup(),/Grades 9–11/);assert.match(a.markup(),/Grade 12/);
 await a.node('[data-classroom="grades9-11"]').onclick();assert.match(a.markup(),/First Lunch initially/);
 a.node('#builtin-use').onclick();const before=a.snapshot(),id=before.activeProfileID;a.clickEdit();
 let select=a.node('#customize-lunch').children.find(n=>n.className==='customize-lunch-row').children[0];select.value='L2';select.onchange();a.node('#cancel').onclick();assert.deepEqual(a.snapshot(),before);
 a.clickEdit();select=a.node('#customize-lunch').children.filter(n=>n.className==='customize-lunch-row').at(-1).children[0];select.value='L3';select.onchange();a.node('#portable-editor').onsubmit({preventDefault(){}});
 assert.equal(a.snapshot().activeProfileID,id);assert.equal(a.snapshot().savedProfiles[0].configuration.portable.shared.assignments.all.E.lunch,'L3');
 const reload=app(a.storage,null,'?school=rmhs&profile=grades9-11');await new Promise(resolve=>setImmediate(resolve));assert.equal(reload.snapshot().savedProfiles.length,1);assert.equal(reload.snapshot().activeProfileID,id);assert.deepEqual(reload.alerts,[]);
});
console.log(`\n${passed} editor routing tests passed.`);
