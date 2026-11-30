"""Offline generation from reviewed official table extracts; no inferred rotation."""
import json,pathlib,datetime,copy,collections
root=pathlib.Path(__file__).resolve().parents[1]
def load(name):return json.loads((root/'docs/sources/rmhs'/name).read_text())
def rows(name):return {int(r[0]):r[1:] for r in load(name)['rows'] if r[0].isdigit()}
# Retain the batch's 15 independently reviewed regular templates.
seed=json.loads((root/'docs/sources/rmhs/regular-seed.json').read_text())
templates=copy.deepcopy(seed['schoolDefinitionSnapshot']['scheduleTemplates']);defs=copy.deepcopy(seed['schoolDefinitionSnapshot']['periodDefinitions'])
for p in defs:p['acceptsPersonalAssignment']=p['id'] in 'CDE'
def row(p,s,e,i=None):return dict(id=i or p,periodID=p,start=s,end=e)
def add(id,name,periods,lunch=None):
 t=dict(id=id,displayName=name,periods=periods)
 if lunch:t['rmhsLunchPeriod']=lunch
 templates.append(t)
for t in templates:
 t['rmhsLunchPeriod']={'1':'E','2':'E','3':'E','4':'C','5':'D'}[t['id'][3]]
# Exact Day Zero class/lunch boundaries, distinct source period identities.
for suffix,order in [('september','ABCDEFG'),('june','ABDCEFG')]:
 for lunch in range(1,4):
  lunchblock=order[3]; p=[row(c,*times) for c,times in zip(order[:3],[('08:30','09:18'),('09:21','10:09'),('10:12','11:00')])]
  if lunch==1:p += [row('lunch','11:03','11:33'),row(lunchblock,'11:33','12:33')]
  elif lunch==2:p += [row(lunchblock,'11:03','11:33',lunchblock+'-before'),row('lunch','11:33','12:03'),row(lunchblock,'12:03','12:33',lunchblock+'-after')]
  else:p += [row(lunchblock,'11:03','12:03'),row('lunch','12:03','12:33')]
  p += [row(c,*times) for c,times in zip(order[4:],[('12:36','13:24'),('13:27','14:15'),('14:18','15:05')])]
  labels=dict(zip(order,['A3','B1','C1','D5','E1','F1','G1'] if suffix=='september' else ['A4','B4','D4','C4','E5','F5','G4']))
  for item in p:
   if item['periodID'] in labels:item['displayName']=labels[item['periodID']]
  add(f'zero-{suffix}-lunch{lunch}',f'Day Zero · {suffix} · Lunch {lunch}',p,lunchblock)
# Two-hour delay templates are verified but have no inferred activation dates.
for day,order in enumerate(['BCEDFG',['A','D','E','Flex','F','G'],'ABE C F G'.replace(' ',''),['A','B','C','D','Flex','G'],'AB D C E F'.replace(' ','')],1):
 for lunch in range(1,4):
  block=order[2];p=[row(order[0],'10:30','11:05'),row(order[1],'11:08','11:40')]
  if lunch==1:p += [row('lunch','11:43','12:13'),row(block,'12:16','13:19')]
  elif lunch==2:p += [row(block,'11:43','12:16',block+'-before'),row('lunch','12:16','12:46'),row(block,'12:49','13:19',block+'-after')]
  else:p += [row(block,'11:43','12:46'),row('lunch','12:49','13:19')]
  p += [row(c,*t) for c,t in zip(order[3:],[('13:22','13:54'),('13:57','14:29'),('14:32','15:05')])]
  add(f'delay{day}-lunch{lunch}',f'Two-hour delay · Day {day} · Lunch {lunch}',p,block)
# Fully specified short days without lunch.
defs.append(dict(id='rally',displayName='Pep Rally',kind='other',acceptsPersonalAssignment=False))
add('thanksgiving','November 25 · 11:15 dismissal',[row(c,*t) for c,t in zip(['A','B','C','rally'],[('08:30','09:08'),('09:11','09:49'),('09:52','10:30'),('10:33','11:15')])])
add('december-short','December 23 · 11:15 dismissal',[row(c,*t) for c,t in zip('BCDEFG',[('08:30','08:55'),('08:58','09:23'),('09:26','09:51'),('09:54','10:19'),('10:22','10:47'),('10:50','11:15')])])
for c in 'ABCDEFG':defs.append(dict(id=c+'-exam',displayName=c+' Block Exam',kind='academic',acceptsPersonalAssignment=False))
defs.append(dict(id='makeup-exam',displayName='Make-Up Exam',kind='academic',acceptsPersonalAssignment=False))
for i,(a,b) in enumerate([('A','B'),('C','D'),('E','F'),('G',None)],1):add('exam'+str(i),'Exam '+str(i),[row(a+'-exam','09:00','11:00'),row('lunch','11:00','12:00'),row(b+'-exam' if b else 'makeup-exam','12:00','14:00')])
# Read calendar by its printed month columns; merged exam cells are not rotation increments.
r=rows('dated-rotation.json');codes={}
for starts,months in [(range(5,14,2),[(2026,9),(2026,10),(2026,11)]),(range(18,27,2),[(2026,12),(2027,1),(2027,2)]),(range(31,40,2),[(2027,3),(2027,4),(2027,5)]),(range(44,53,2),[(2027,6)])]:
 for n in starts:
  for m,(year,month) in enumerate(months):
   for wd in range(5):
    v=r[n][m*6+wd].strip();code=r[n+1][m*6+wd].strip()
    if not v.isdigit():continue
    mm=8 if month==9 and v=='31' else month
    key=f'{year}-{mm:02}-{int(v):02}';assert datetime.date.fromisoformat(key).weekday()==wd,key
    codes[key]=code
special_unavailable={k:'Early release: exact class/lunch passing boundaries not published' for k in ['2026-09-17','2026-09-25','2026-10-30','2026-12-11','2027-02-05','2027-03-19','2027-04-09','2027-05-14']}
special_unavailable.update({k:'Testing day: grade-specific arrival and class/lunch boundaries require confirmation' for k in ['2026-10-21','2027-03-23','2027-03-24','2027-05-18','2027-05-19','2027-06-01','2027-06-02']})
special_unavailable.update({'2026-10-16':'Unity Day document is blank','2026-11-20':'Conferences: attendance and bells not established','2027-06-21':'Makeup/last-day applicability unresolved','2027-06-28':'Possible extended last day; attendance not confirmed'})
manifest=[]
for code,label,senior in [('grades9-11','Grades 9–11',False),('grade12','Grade 12',True)]:
 raw=copy.deepcopy(seed);d=raw['schoolDefinitionSnapshot'];id='rmhs.'+code;raw.update(schoolProfileID=id,schoolContentVersion='2026-2027.1',scheduleName='Reading Memorial · '+label);d.update(id=id,contentVersion=raw['schoolContentVersion'],periodDefinitions=defs,scheduleTemplates=templates,scheduledPointEvents=[],cycle={'kind':'sameEveryDay','dayIDs':['all','0','1','2','3','4','5','exam'],'dayDisplayNames':{'all':'Lunch by block','0':'Day Zero',**{str(i):'Day '+str(i) for i in range(1,6)},'exam':'Exams'}},calendarRule={'mode':'explicitDates','schoolWeekdays':[2,3,4,5,6],'personalAssignmentLayout':'sharedPeriods'})
 raw['assignments']={'all':{c:{'title':c,'room':'','block':c,'lunch':'L1'} for c in 'CDE'}}
 d['lunchRules']=[{'periodID':c,'options':[{'id':'L'+str(i),'displayName':'Lunch '+str(i),'start':s,'end':e} for i,(s,e) in enumerate([('11:33','12:03'),('12:03','12:33'),('12:33','13:03')],1)]} for c in 'CDE']
 cal={}
 for key,c in codes.items():
  if c in ['H','V','PD']:e={'kind':'noSchool','note':{'H':'Holiday','V':'Vacation','PD':'Teacher inservice'}[c]}
  elif c in '12345' and c:e={'kind':'scheduled','cycleDayID':c,'templateID':'day'+c+'-lunch1'}
  else:e={'kind':'scheduleUnavailable','cycleDayID':'0','note':'Schedule not established'}
  cal[key]=e
 for key,template in [('2026-09-02','zero-september-lunch1'),('2027-06-11','zero-june-lunch1'),('2026-11-25','thanksgiving'),('2026-12-23','december-short')]:cal[key]={'kind':'scheduled','cycleDayID':codes[key],'templateID':template}
 for key,note in special_unavailable.items():cal[key]={'kind':'scheduleUnavailable','cycleDayID':codes.get(key) if codes.get(key) in ['0','1','2','3','4','5'] else '0','note':note}
 for dates in [['2027-01-19','2027-01-20','2027-01-21','2027-01-22'],(['2027-05-20','2027-05-21','2027-05-24','2027-05-25'] if senior else ['2027-06-14','2027-06-15','2027-06-16','2027-06-17'])]:
  for i,key in enumerate(dates,1):cal[key]={'kind':'scheduled','cycleDayID':'exam','templateID':'exam'+str(i),'note':'Published exam dates; June finals assume no snow-day changes'}
 if senior:
  for key,e in cal.items():
   if key>'2027-05-25' and e['kind']!='noSchool':cal[key]={'kind':'scheduleUnavailable','cycleDayID':'0','note':'Senior instruction after finals not established'}
 d['calendarExceptions']=dict(sorted(cal.items()));d['activityPresentation']={'setupDetail':'Published rotation dates; unresolved special days unavailable. Choose C/D/E lunch in Customize Schedule. First Lunch is the initial setting.','unavailableScheduleTitle':'Reading Schedule Unavailable'}
 (root/'public/builtins/rmhs'/f'{code}.json').write_text(json.dumps(raw,indent=2,ensure_ascii=False)+'\n');manifest.append({'code':code,'label':raw['scheduleName'],'schoolProfileID':id})
 print(code,collections.Counter(e['kind'] for e in cal.values()))
(root/'public/builtins/rmhs/profiles.json').write_text(json.dumps(manifest,indent=2,ensure_ascii=False)+'\n')
(root/'docs/sources/rmhs/rotation-codes.json').write_text(json.dumps(codes,indent=2)+'\n')
