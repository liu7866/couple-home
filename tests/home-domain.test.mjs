import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, applyOperation, publicState, petNow, sharedToday, HomeError, restoreState } from '../lib/home-domain.mjs';
const now=Date.parse('2026-10-23T16:30:00Z');
const alice={userId:'alice',slot:1,displayName:'Alice'},bob={userId:'bob',slot:2,displayName:'Bob'};
const op=(kind,payload,id=crypto.randomUUID())=>({id,kind,payload});

test('both members can customize stages and full backups restore them without changing growth',()=>{
 const stages=[{name:'蛋糕',start:0,kind:'bunny',shape:'baby',color:'#AABBCC',accessory:'bow'},{name:'星星',start:120,kind:'cat',shape:'grown',color:'#102030',accessory:'star'}];
 let s=initialState(now);s.pet.xp=125;const payload={name:'小团',petKind:'cat',color:'cream',stages};
 s=applyOperation(s,op('pet.settings',payload),alice,now);assert.equal(s.pet.xp,125);assert.equal(s.pet.stages[0].color,'#aabbcc');
 const changed=structuredClone(stages);changed[1].name='月亮';s=applyOperation(s,op('pet.settings',{...payload,stages:changed}),bob,now);
 assert.equal(publicState(s,now,1).pet.stages[1].name,'月亮');assert.deepEqual(restoreState(s,alice,now+1).pet.stages,s.pet.stages);
 const legacy=initialState(now);assert.equal(restoreState(legacy,alice,now+1).pet.stages,undefined);
 for(const invalid of [[stages[0]], [{...stages[0],start:1},stages[1]],[stages[0],{...stages[1],start:0}],[stages[0],{...stages[1],color:'red;evil'}]])assert.throws(()=>applyOperation(s,op('pet.settings',{...payload,stages:invalid}),bob,now),HomeError);
});

test('home settings check both names, the start date and intro without blocking unrelated activity',()=>{
 const home=initialState(now);
 const expected={names:[...home.names],start:home.start,intro:home.intro};
 const save=state=>applyOperation(state,op('settings',{...expected,intro:'每天见面',expected}),bob,now);
 for(const change of [{names:['阿春','我']},{names:['你','阿秋']},{start:'2025-01-01'},{intro:'新家'}]){
   const updated=applyOperation(home,op('settings',{...expected,...change,expected}),alice,now);
   assert.throws(()=>save(updated),e=>e instanceof HomeError&&e.status===409);
   for(const [key,value]of Object.entries(change))assert.deepEqual(updated[key],value);
 }
 const happy=applyOperation(home,op('mood',{mood:'想你'}),alice,now);
 const saved=save(happy);
 assert.equal(saved.intro,'每天见面');
 assert.deepEqual(saved.moods,happy.moods);
 assert.ok(!('expected' in saved));
 // A legacy client or a full backup does not have an open settings form.
 const legacy=applyOperation(saved,op('settings',{...expected,intro:'旧版'}),alice,now);
 assert.equal(restoreState({...legacy,expected},alice,now).intro,'旧版');
 for(const invalid of [null,{}, {...expected,names:['只有一个']},{...expected,start:null},{...expected,intro:undefined}]){
   assert.throws(()=>applyOperation(home,op('settings',{...expected,expected:invalid}),alice,now),e=>e.status===400);
 }
});

test('pet design checks hidden stages as well as names and built-in appearance',()=>{
 const home=initialState(now);
 const original={name:home.pet.name,petKind:home.pet.kind,color:home.pet.color,stages:null};
 const stages=[{name:'团子',start:0,kind:'cat',shape:'baby',color:'#aabbcc',accessory:'bow'},
   {name:'月亮',start:500,kind:'bunny',shape:'grown',color:'#112233',accessory:'star'}];
 const edit=(state,expected,change={},member=alice)=>applyOperation(state,op('pet.settings',{...original,stages,...change,expected}),member,now);
 for(const change of [{name:'小橘'},{petKind:'bunny'},{color:'sage'}]){
   const legacy=edit(home,undefined,{stages:undefined,...change});
   assert.throws(()=>edit(legacy,original,{},bob),e=>e.status===409);
 }
 const designed=edit(home,original);
 assert.throws(()=>edit(designed,original,{},bob),e=>e.status===409);
 const expected={...original,stages:stages.map(stage=>Object.fromEntries(Object.entries(stage).reverse()))};
 for(const change of [{name:'星星'},{start:400},{kind:'cat'},{shape:'young'},{color:'#336699'},{accessory:'none'}]){
   const changed=edit(designed,expected,{stages:[stages[0],{...stages[1],...change}]});
   assert.throws(()=>edit(changed,expected,{name:'云朵'},bob),e=>e.status===409);
   assert.deepEqual(changed.pet.stages[1],{...stages[1],...change});
 }
 const added=edit(designed,expected,{stages:[...stages,{...stages[1],start:700}]});
 assert.throws(()=>edit(added,expected,{},bob),e=>e.status===409);
 assert.throws(()=>edit(home,expected,{},bob),e=>e.status===409);
 for(const invalid of [null,{}, {...original,color:null},{...original,stages:undefined},{...original,stages:[stages[0]]}]){
   assert.throws(()=>edit(home,invalid),e=>e.status===400);
 }
});

test('care, crossing a growth threshold and decorating during a design edit preserve live pet state',()=>{
 let home=initialState(now);
 home.pet.xp=195;
 const expected={name:home.pet.name,petKind:home.pet.kind,color:home.pet.color,stages:null};
 home=applyOperation(home,op('pet.care',{action:'feed'}),alice,now+1000);
 home=applyOperation(home,op('room.decorate',{theme:'sage',items:['cushion']}),alice,now+2000);
 const edited=applyOperation(home,op('pet.settings',{name:'月亮',petKind:'cat',color:'cream',expected}),bob,now+3000);
 assert.equal(edited.pet.xp,205);
 assert.deepEqual(edited.pet,{...home.pet,name:'月亮'});
 assert.deepEqual(restoreState(edited,alice,now+4000).pet.careLog,home.pet.careLog);
});

test('two members keep separate moods and both contributions',()=>{
 let s=initialState(now);
 s=applyOperation(s,op('mood',{mood:'想你'}),alice,now);
 s=applyOperation(s,op('mood',{mood:'晴朗'}),bob,now);
 s=applyOperation(s,op('wish.add',{id:crypto.randomUUID(),text:'看海'}),alice,now);
 s=applyOperation(s,op('story.add',{id:crypto.randomUUID(),title:'散步',text:'今天一起散步',date:'2026-10-23'}),bob,now);
 assert.deepEqual(s.moods['2026-10-24'],{1:'想你',2:'晴朗'});
 assert.equal(s.wishes.length,1);assert.equal(s.stories.length,1);
});

test('both members can edit a story without losing the original author or its date idea',()=>{
 const id=crypto.randomUUID(),idea=crypto.randomUUID();
 const expected={title:'看海',date:'2026-06-02',text:'晚霞很美'};
 let s=applyOperation(initialState(now),op('story.add',{id,...expected}),alice,now);
 s=applyOperation(s,op('idea.add',{id:idea,text:'去看海'}),bob,now);
 s=applyOperation(s,op('idea.done',{id:idea,storyId:id}),bob,now);
 const edit={id,expected,title:' 一起看海 ',date:'2026-06-03',text:' 日落时分 ',author:'another'};
 const changed=applyOperation(s,op('story.edit',edit),bob,now);
 assert.deepEqual(changed.stories,[{id,author:alice.userId,title:'一起看海',date:'2026-06-03',text:'日落时分'}]);
 assert.equal(changed.dateIdeas[0].storyId,id);
 assert.equal(s.stories[0].text,expected.text);
 const restored=restoreState(changed,alice,now);
 assert.equal(restored.dateIdeas[0].storyId,restored.stories[0].id);
 assert.equal(restored.stories[0].title,'一起看海');
 assert.throws(()=>applyOperation(changed,op('story.edit',edit),alice,now),e=>e.status===409);
 const removed=applyOperation(changed,op('story.remove',{id}),alice,now);
 assert.equal(removed.dateIdeas[0].storyId,'');
 assert.equal(removed.dateIdeas[0].done,true);
 assert.throws(()=>applyOperation(removed,op('story.edit',edit),bob,now),e=>e.status===409);
});

test('story edits validate the original fields, date, title and body before saving',()=>{
 const id=crypto.randomUUID(),expected={title:'去海边',date:'2026-01-01',text:'冬天'};
 const state=applyOperation(initialState(now),op('story.add',{id,...expected}),alice,now);
 const apply=changes=>applyOperation(state,op('story.edit',{id,expected,...expected,...changes}),alice,now);
 for(const patch of [{expected:undefined},{expected:{text:expected.text}},{title:' '},{title:'长'.repeat(41)},
   {text:''},{text:'长'.repeat(1501)},{date:'2026-02-29'},{id:'!'}])assert.throws(()=>apply(patch),e=>e.status===400);
 for(const key of ['date','text','title'])assert.throws(()=>apply({expected:{...expected,[key]:'旧值'}}),e=>e.status===409);
 assert.equal(apply({title:'第一次看海'}).stories[0].title,'第一次看海');
});

test('changing wish text can coexist with marking complete but never overwrites another text edit',()=>{
 const id=crypto.randomUUID(),expected={text:'周末去书店'};
 const s=applyOperation(initialState(now),op('wish.add',{id,...expected}),alice,now);
 const done=applyOperation(s,op('wish.toggle',{id,done:true}),alice,now+10);
 const edit={id,expected,text:' 周末去旧书店 ',done:false,author:'another',createdAt:0,completedAt:0};
 const changed=applyOperation(done,op('wish.edit',edit),bob,now+20);
 assert.deepEqual(changed.wishes,[{id,text:'周末去旧书店',author:alice.userId,createdAt:now,done:true,completedAt:now+10}]);
 assert.throws(()=>applyOperation(changed,op('wish.edit',edit),alice,now),e=>e.status===409);
 for(const patch of [{expected:{}},{text:' '},{text:'长'.repeat(101)}]){
   assert.throws(()=>applyOperation(s,op('wish.edit',{...edit,...patch}),bob,now),e=>e.status===400);
 }
 const removed=applyOperation(changed,op('wish.remove',{id}),bob,now);
 assert.throws(()=>applyOperation(removed,op('wish.edit',edit),alice,now),e=>e.status===409);
 assert.throws(()=>applyOperation(s,op('letter.edit',edit),alice,now),HomeError);
});

test('anniversary edits preserve IDs and unrelated writes, and reject stale edits and removals',()=>{
 const id=crypto.randomUUID(),expected={title:'第一次旅行',date:'2024-02-29'};
 const original=applyOperation(initialState(now),op('anniversary.add',{id,...expected}),alice,now);
 const active=applyOperation(original,op('mood',{mood:'平静'}),alice,now);
 const next={title:'海边旅行',date:'2024-03-01'};
 const edited=applyOperation(active,op('anniversary.edit',{id,expected,...next,title:' 海边旅行 '}),bob,now);
 assert.deepEqual(edited.anniversaries,[{id,...next}]);
 assert.deepEqual(edited.moods,active.moods);
 // A full restore recreates record IDs during import.
 assert.deepEqual(restoreState(edited,alice,now).anniversaries.map(({title,date})=>({title,date})),[next]);
 for(const stale of [expected,{...next,date:expected.date},{...next,title:expected.title}]){
   for(const kind of ['anniversary.edit','anniversary.remove']){
     assert.throws(()=>applyOperation(edited,op(kind,{id,expected:stale,...expected}),alice,now),e=>e.status===409);
   }
 }
 const removed=applyOperation(edited,op('anniversary.remove',{id,expected:next}),alice,now);
 assert.deepEqual(removed.anniversaries,[]);
 assert.throws(()=>applyOperation(removed,op('anniversary.edit',{id,expected:next,...expected}),bob,now),e=>e.status===409);
 assert.deepEqual(applyOperation(edited,op('anniversary.remove',{id}),alice,now).anniversaries,[]);
});

test('anniversary edits require original details and valid new values, including leap days',()=>{
 const id=crypto.randomUUID(),expected={title:'第一次见面',date:'2024-02-29'};
 const home=applyOperation(initialState(now),op('anniversary.add',{id,...expected}),alice,now);
 const edit=patch=>applyOperation(home,op('anniversary.edit',{id,...expected,expected,...patch}),alice,now);
 for(const patch of [{expected:undefined},{expected:null},{expected:{title:expected.title}},
   {date:'2025-02-29'},{title:' '},{title:'长'.repeat(31)},{id:'start'}]){
   assert.throws(()=>edit(patch),e=>e.status===400);
 }
 assert.throws(()=>applyOperation(home,op('anniversary.remove',{id,expected:{}}),alice,now),e=>e.status===400);
 assert.throws(()=>applyOperation(home,op('anniversary.add',{id,...expected}),alice,now),e=>e.status===400);
 assert.equal(edit({date:'2028-02-29'}).anniversaries[0].date,'2028-02-29');
});

test('a pending story deletion checks the visible text and the set of linked date ideas',()=>{
 const id=crypto.randomUUID(),ideaId=crypto.randomUUID(),otherId=crypto.randomUUID();
 const story={date:'2026-01-01',title:'元旦',text:'去看星星'};
 const remove=(home,expected)=>applyOperation(home,op('story.remove',{id,expected}),alice,now);
 let home=applyOperation(initialState(now),op('story.add',{id,...story}),alice,now);
 for(const idea of [ideaId,otherId])home=applyOperation(home,op('idea.add',{id:idea,text:'出发'}),bob,now);
 const linked=applyOperation(home,op('idea.done',{id:ideaId,storyId:id}),bob,now);
 const expected={...story,links:[ideaId]};
 assert.throws(()=>remove(linked,{...story,links:[]}),e=>e.status===409);
 assert.throws(()=>remove(linked,{...story,links:[otherId]}),e=>e.status===409);
 assert.throws(()=>remove(linked,{links:[ideaId]}),e=>e.status===400);
 for(const change of [{title:'新年'},{date:'2026-01-02'},{text:'一起去看星星'}]){
   const updated=applyOperation(linked,op('story.edit',{id,expected:story,...story,...change}),bob,now);
   assert.throws(()=>remove(updated,expected),e=>e.status===409);
   assert.equal(updated.dateIdeas[0].storyId,id);
 }
 const detached=applyOperation(linked,op('idea.done',{id:ideaId}),bob,now);
 assert.throws(()=>remove(detached,expected),e=>e.status===409);
 const both=applyOperation(linked,op('idea.done',{id:otherId,storyId:id}),bob,now);
 const removed=remove(both,{...story,links:[otherId,ideaId].sort()});
 assert.deepEqual(removed.stories,[]);
 assert.ok(removed.dateIdeas.every(idea=>idea.done&&idea.storyId===''));
});

test('a pending wish deletion detects both text changes and completion, and accepts legacy requests',()=>{
 const id=crypto.randomUUID(),expected={text:'看日出',done:false};
 const home=applyOperation(initialState(now),op('wish.add',{id,text:expected.text}),alice,now);
 const remove=(state,expected)=>applyOperation(state,op('wish.remove',{id,expected}),alice,now);
 const done=applyOperation(home,op('wish.toggle',{id,done:true}),bob,now);
 const changed=applyOperation(home,op('wish.edit',{id,expected,text:'看日落'}),bob,now);
 for(const stale of [done,changed])assert.throws(()=>remove(stale,expected),e=>e.status===409);
 for(const invalid of [null,{text:expected.text},{...expected,done:'false'}]){
   assert.throws(()=>remove(home,invalid),e=>e.status===400);
 }
 assert.deepEqual(remove(done,{...expected,done:true}).wishes,[]);
 assert.deepEqual(remove(changed).wishes,[]);
});

test('updating a date idea checks completion and both links without resetting its original completion time',()=>{
 const id=crypto.randomUUID(),storyId=crypto.randomUUID(),photoId=crypto.randomUUID();
 const partner={...bob,photoIds:[photoId]},expected={done:false,storyId:'',photoId:''};
 let home=applyOperation(initialState(now),op('idea.add',{id,text:'逛书店'}),alice,now);
 home=applyOperation(home,op('story.add',{id:storyId,date:'2026-03-03',title:'书店',text:'新书'}),alice,now);
 const update=(state,expected,links={})=>applyOperation(state,op('idea.done',{id,expected,...links}),partner,now+10);
 const done=applyOperation(home,op('idea.done',{id}),alice,now);
 assert.throws(()=>update(done,expected),e=>e.status===409);
 const linked=update(done,{...expected,done:true},{storyId,photoId});
 assert.equal(linked.dateIdeas[0].completedAt,now);
 const snapshot={done:true,storyId,photoId};
 for(const stale of [{...snapshot,photoId:''},{...snapshot,storyId:''}]){
   assert.throws(()=>update(linked,stale),e=>e.status===409);
 }
 for(const invalid of [null,{done:false},{...expected,done:0},{...expected,photoId:null}]){
   assert.throws(()=>update(home,invalid),e=>e.status===400);
 }
 const removed=applyOperation(linked,op('story.remove',{id:storyId}),alice,now);
 assert.throws(()=>update(removed,snapshot),e=>e.status===409);
 const detached=update(linked,snapshot);
 assert.deepEqual(detached.dateIdeas,[{...linked.dateIdeas[0],storyId:'',photoId:''}]);
});

test('room decoration compares the theme and unordered item set independently of pet care',()=>{
 const home=initialState(now);home.pet.xp=100;
 const room={theme:'rose',items:['cushion','plant']};
 const decorated=applyOperation(home,op('room.decorate',room),alice,now);
 const cared=applyOperation(decorated,op('pet.care',{action:'feed'}),alice,now+10);
 const next={theme:'sage',items:['rug']};
 const update=expected=>applyOperation(cared,op('room.decorate',{...next,expected}),bob,now+20);
 for(const stale of [{...room,theme:'cream'},{...room,items:['plant']},{...room,items:['plant','rug']}]){
   assert.throws(()=>update(stale),e=>e.status===409);
 }
 for(const invalid of [null,{}, {theme:'rose'}, {...room,items:['plant','plant']}]){
   assert.throws(()=>update(invalid),e=>e.status===400);
 }
 const changed=update({...room,items:['plant','cushion']});
 assert.deepEqual(changed.pet,{...cared.pet,room:next});
});

test('timed letters never return text before the agreed shared date',()=>{
 let s=applyOperation(initialState(now),op('letter.add',{id:crypto.randomUUID(),author:'A',text:'a secret for tomorrow',openDate:'2026-10-25'}),alice,now);
 const sealed=publicState(s,now);assert.equal(sealed.letters[0].text,'');assert.equal(sealed.letters[0].locked,true);
 assert.equal(s.letters[0].text,'a secret for tomorrow');
 assert.equal(publicState(s,Date.parse('2026-10-24T16:00:00Z')).letters[0].text,'a secret for tomorrow');
});

test('pet cooldown belongs to the signed-in member and is enforced on server',()=>{
 let s=applyOperation(initialState(now),op('pet.care',{action:'feed'}),alice,now);
 assert.throws(()=>applyOperation(s,op('pet.care',{action:'feed',userId:'bob'}),alice,now+1000),e=>e.status===429);
 s=applyOperation(s,op('pet.care',{action:'feed'}),bob,now+1000);
 assert.equal(s.pet.xp,20);assert.deepEqual(s.pet.careLog.map(x=>x.slot),[2,1]);
 assert.equal(s.pet.fullness,100);assert.ok(!('cooldowns'in publicState(s).pet));
});

test('a long absence never kills the pet or drops stats below their gentle floor',()=>{
 const p=petNow(initialState(now).pet,now+365*86400000);
 assert.equal(p.fullness,20);assert.equal(p.happiness,20);assert.equal(p.energy,20);
});

test('sleep and care converge using elapsed server time',()=>{
 let s=initialState(now);s.pet.energy=40;s=applyOperation(s,op('pet.care',{action:'sleep'}),alice,now);
 assert.throws(()=>applyOperation(s,op('pet.care',{action:'play'}),bob,now+1000),e=>e.status===409);
 const rested=petNow(s.pet,now+6*60e3);assert.ok(rested.energy>48);assert.ok(rested.energy<=100);
});

test('frequent care during sleep retains fractional recovery through a backup and restore',()=>{
 let s=initialState(now);s.pet.energy=30;
 s=applyOperation(s,op('pet.care',{action:'sleep'}),alice,now);
 for(let i=1;i<=12;i++){
  const at=now+i*25000;
  s=applyOperation(s,op('pet.care',{action:'pet'}),i%2?alice:bob,at);
  if(i===6)s=restoreState(JSON.parse(JSON.stringify(s)),alice,at);
 }
 const wake=now+300000;
 assert.ok(Math.abs(s.pet.energy-(30+8+12*3+59.4/12))<1e-9);
 assert.equal(publicState(s,wake,1).pet.energy,79);
 assert.equal(s.pet.careLog.length,13);
});

test('care and duet rewards stop at the maximum restorable growth value',()=>{
 for(const duet of [false,true]){
  let s=initialState(now);s.pet.xp=99999999;
  if(duet){
   s=applyOperation(s,op('pet.duet',{}),alice,now);
   s=applyOperation(s,op('pet.duet',{}),bob,now+1000);
  }else s=applyOperation(s,op('pet.care',{action:'feed'}),alice,now);
  assert.equal(s.pet.xp,100000000);
  s=applyOperation(s,op('pet.care',{action:'pet'}),alice,now+2000);
  const restored=restoreState(s,alice,now+2000);
  assert.equal(restored.pet.xp,100000000);
  assert.deepEqual(restored.pet.careLog.map(l=>l.action),['pet',duet?'duet':'feed']);
 }
});

test('merge preserves customized home details without a start date and seeds a new home',()=>{
 const backup={...initialState(now),names:['月','林'],start:'2026-01-01',intro:'备份的介绍'};
 const merge=current=>applyOperation(current,op('import',{data:backup}),alice,now);
 for(const changed of [{names:['花','我']},{names:['你','草']},{intro:'现在的介绍'}]){
  const current={...initialState(now),...changed},merged=merge(current);
  assert.deepEqual(merged.names,current.names);
  assert.equal(merged.intro,current.intro);
  assert.equal(merged.start,'');
 }
 const standalone=merge({...initialState(now),names:['成员一','成员二']});
 assert.deepEqual(standalone.names,backup.names);
 const fresh=merge(initialState(now));
 assert.deepEqual(fresh.names,backup.names);
 assert.equal(fresh.start,backup.start);
 assert.equal(fresh.intro,backup.intro);
});

test('readable exports can merge but cannot replace a home with a partial snapshot',()=>{
 let full=applyOperation(initialState(now),op('letter.add',{id:crypto.randomUUID(),author:'月',text:'未来见',openDate:'2099-01-01'}),alice,now);
 full=applyOperation(full,op('daily.answer',{answer:'未揭晓'}),bob,now);
 delete full.pet.cooldowns;
 const day=sharedToday(now),readable=publicState(full,now,1);
 readable.letters=readable.letters.filter(l=>!l.locked);
 readable.note='未到约定日期的未来信仍保留云端，未包含在此导出中。';
 const merged=applyOperation(full,op('import',{data:readable}),alice,now);
 assert.deepEqual(merged.letters,full.letters);
 assert.deepEqual(merged.daily,full.daily);
 for(const data of [
  readable,{...full,note:readable.note},{...full,dailyPrompt:readable.dailyPrompt},
  ...[true,false].map(locked=>({...full,letters:[{...full.letters[0],locked}]})),
  ...[{answeredSlots:[2]},{revealed:false}].map(fields=>({...full,daily:{[day]:{...full.daily[day],...fields}}}))
 ])assert.throws(()=>restoreState(data,alice,now),e=>e instanceof HomeError&&e.status===400&&/合并/.test(e.message));
 for(const data of [full,{...full,backup:{format:'little-days-full-backup',version:1,containsSealedLetters:true}}]){
  const restored=restoreState(data,alice,now);
  assert.equal(restored.letters[0].text,'未来见');
  assert.equal(restored.daily[day].answers[2].text,'未揭晓');
 }
});

test('imports merge and deduplicate without deleting cloud records or the pet',()=>{
 let s=initialState(now);s=applyOperation(s,op('wish.add',{id:crypto.randomUUID(),text:'看海'}),bob,now);s.pet.xp=250;
 const data={v:1,names:['月','林'],start:'2026-01-01',intro:'你好',stories:[],wishes:[{text:'看海',done:true},{text:'看日出',done:false}],letters:[],anniversaries:[],photos:[]};
 s=applyOperation(s,op('import',{data}),alice,now);
 s=applyOperation(s,op('import',{data}),alice,now);
 assert.equal(s.wishes.length,2);assert.equal(s.pet.xp,250);assert.equal(s.names[0],'月');
});

test('invalid dates, unauthorized actors and oversized inputs are rejected',()=>{
 const s=initialState(now);
 assert.throws(()=>applyOperation(s,op('settings',{names:['a','b'],start:'2026-02-30'}),alice,now),HomeError);
 assert.throws(()=>applyOperation(s,op('settings',{names:['a','b'],start:'9999-99-99'}),alice,now),HomeError);
 assert.throws(()=>applyOperation(s,op('mood',{mood:'晴朗'}),{...bob,slot:3},now),e=>e.status===401);
 assert.throws(()=>applyOperation(s,op('wish.add',{id:crypto.randomUUID(),text:'x'.repeat(101)}),bob,now),HomeError);
 assert.equal(sharedToday(now),'2026-10-24');
});

test('duet needs two distinct members and expired invitations do not grant growth',()=>{
 let s=applyOperation(initialState(now),op('pet.duet',{}),alice,now);assert.equal(s.pet.xp,0);assert.equal(s.pet.duet.slot,1);
 assert.throws(()=>applyOperation(s,op('pet.duet',{}),alice,now+21000),HomeError);
 s=applyOperation(s,op('pet.duet',{}),bob,now+1000);assert.equal(s.pet.xp,20);assert.equal(s.pet.duet,null);assert.equal(s.pet.careLog[0].action,'duet');
 let expired=applyOperation(initialState(now),op('pet.duet',{}),alice,now);expired=applyOperation(expired,op('pet.duet',{}),bob,now+300001);assert.equal(expired.pet.xp,0);assert.equal(expired.pet.duet.slot,2);
});

test('merging a backup restores missing mood slots but preserves newer shared moods',()=>{
 const current=initialState(now);current.moods={'2026-10-20':{1:'晴朗'}};const backup=initialState(now);backup.moods={'2026-10-20':{1:'想你',2:'需要抱抱'},'2026-10-21':{1:'平静'}};
 const merged=applyOperation(current,op('import',{data:backup}),alice,now);assert.equal(merged.moods['2026-10-20'][1],'晴朗');assert.equal(merged.moods['2026-10-20'][2],'需要抱抱');assert.equal(merged.moods['2026-10-21'][1],'平静');assert.deepEqual(merged.pet,current.pet);
});
