import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { applyOperation, initialState } from '../lib/home-domain.mjs';

const source=await readFile('public/edit-review.js','utf8');
const app=await readFile('public/app.js','utf8');
const pet=await readFile('public/pet-view.js','utf8');
const id='record-001', user={slot:1,userId:'demo'};
function fixture() {
  const elements=new Map();
  const node=()=>({
    isConnected:true, children:[], dataset:{}, setAttribute(name,value){this[name]=value;},
    set textContent(value){this.text=value;this.children=[];},get textContent(){return this.text;},
    append(...args){this.children.push(...args);}, contains(child){return this.children.includes(child);},
    dispatchEvent(){this.changed=true;},querySelector(){return {focus(){}};},
  });
  const $=selector=>{
    if(!elements.has(selector))elements.set(selector,node());
    return elements.get(selector);
  };
  const c=vm.createContext({
    $, state:initialState(), ready:true,sessionGeneration:1,document:{createElement:node},Event,
    refreshNow:async()=>{}, formSnapshot:()=>c.input, input:'draft', ROOM_DECOR:[['plant','绿植'],['rug','地毯']],
  });
  vm.runInContext(pet,c);
  vm.runInContext(source,c);
  const active=$('#active-form'),error=$('.error');
  $('#modal').open=true;
  active.elements={namedItem:$};
  active.replaceStages=stages=>{active.stages=stages;};
  const compare=async(kind,payload)=>{
    await c.LittleDaysReview.compare(active,error,{kind,payload},c.input);
    return error.children.at(-1);
  };
  function select(row,version){
    const button=error.children[row].children[version==='mine'?2:1];
    button.onclick();
    assert.equal(button['aria-pressed'],'true');
  }
  return {c,active,$,error,compare,select};
}

test('a conflict keeps unrelated edits, waits for explicit choices and never posts by itself', async()=>{
  const {c,active,$,error,compare,select}=fixture();
  const expected={title:'初夏',date:'2026-06-10',text:'傍晚'};
  c.state.stories=[{id,...expected,title:'海边',text:'<山路>',author:'kept'}];
  const payload={id,expected,title:'一起散步',text:'晚风',date:'2026-06-11'};
  const accept=await compare('story.edit',payload);
  assert.equal(error.children.length,3);
  assert.equal(accept.disabled,true);
  assert.equal(error.children[1].children[1].children[1].textContent,'<山路>');
  select(0,'saved');
  assert.equal(accept.disabled,true);
  select(1,'mine');
  assert.equal(accept.disabled,false);
  assert.equal(payload.expected.title,'初夏');
  $('text').value='晚风';
  accept.onclick();
  assert.equal(active.changed,true);
  assert.equal($('title').value,'海边');
  assert.equal($('text').value,'晚风');
  assert.equal(expected.title,'海边');
  assert.equal(expected.text,'<山路>');
  assert.equal(c.state.stories[0].text,'<山路>');
  const apply=()=>applyOperation(c.state,{kind:'story.edit',payload:{...payload,title:$('title').value}},user);
  assert.equal(apply().stories[0].date,'2026-06-11');
  c.state.stories[0].text='第三次编辑';
  assert.throws(apply,e=>e.status===409);
});

test('input changes, a failed refresh, removal and identity changes never advance the edit version',async()=>{
  for(const mode of ['input','offline','removed','switch','during']){
    const {c,active,error,compare,select}=fixture(), expected={text:'旅行'};
    c.state.wishes=mode==='removed'?[]:[{id,text:'书店',done:true}];
    c.refreshNow=async()=>{
      if(mode==='offline')throw Error('offline');
      if(mode==='during')c.input='typed more';
    };
    const button=await compare('wish.edit',{id,expected,text:'散步'});
    if(['switch','input'].includes(mode)){
      select(0,'mine');
      if(mode==='switch')c.sessionGeneration++;
      else c.input='changed';
      button.onclick();
    }else assert.equal(error.children.length,0);
    assert.equal(active.changed,undefined);
    assert.deepEqual(expected,{text:'旅行'});
  }
});

test('only the displayed settings are compared, other information is never presented',async()=>{
  const {c,active,$,error,compare,select}=fixture();
  const expected={names:['甲','乙'],intro:'小屋',start:''};
  Object.assign(c.state,{names:['甲','月亮'],intro:'小屋',start:'2026-01-01'});
  Object.defineProperty(c.state,'letters',{get(){throw Error('private');}});
  const button=await compare('settings',{expected,names:['甲','乙'],intro:'我的家',start:''});
  assert.deepEqual(error.children.slice(0,2).map(g=>g.children[0].textContent),['成员二的名字','在一起的第一天']);
  select(0,'saved');select(1,'saved');
  button.onclick();
  assert.equal($('name2').value,'月亮');
  assert.equal($('start').value,'2026-01-01');
  assert.equal(active.dataset.reviewed,'1');
  assert.equal(expected.names[1],'月亮');
});

test('pet stage sets can be brought into the editor without touching care or growth',async()=>{
  const {c,active,compare,select}=fixture();
  const expected={name:'团团',petKind:'cat',color:'cream',stages:null};
  const stages=c.LittleDaysPetView.stagesFor(c.state.pet);
  c.state.pet.stages=structuredClone(stages);
  c.state.pet.stages[0].name='奶糖';c.state.pet.xp=420;
  const button=await compare('pet.settings',{...expected,expected,name:'新名字',stages});
  select(0,'saved');button.onclick();
  assert.equal(active.stages[0].name,'奶糖');
  assert.equal(c.state.pet.xp,420);
  assert.equal(expected.name,'团团');
  c.state.pet.stages[0].name='第三个名字';
  assert.equal(expected.stages[0].name,'奶糖');
});

test('decoration and idea changes preserve independent choices',async()=>{
  const {c,active,compare,select,$}=fixture();
  c.state.pet.room={theme:'rose',items:['plant']};
  const expected={theme:'cream',items:['rug']};
  const inputs=[{value:'plant',checked:false},{value:'rug',checked:true}];
  active.querySelectorAll=()=>inputs;
  const update=await compare('room.decorate',{expected,theme:'sage',items:['rug']});
  select(0,'mine');select(1,'saved');update.onclick();
  assert.deepEqual(inputs.map(x=>x.checked),[true,false]);
  assert.equal(expected.theme,'rose');
  c.state.dateIdeas=[{id,storyId:'story-123',done:true}];
  $('storyId').options=[{value:'story-123'}];
  const links={done:false,storyId:'',photoId:''};
  const use=await compare('idea.done',{id,expected:links,photoId:'photo-123'});
  select(0,'saved');use.onclick();
  assert.equal($('storyId').value,'story-123');
  assert.equal(links.done,true);
});

test('removal confirms a fixed snapshot, escapes the title, and refreshes on a stale response',async()=>{
  const {c,$}=fixture();
  let submit,refreshes=0,closed=false,html;
  c.state.stories=[{id,title:'<秋天>',text:'旧记录',date:'2026-10-01'}];
  c.state.dateIdeas=[{storyId:id,id:'idea-12345'}];
  Object.assign(c,{fmt:String,modal:(title,value)=>{html=value;},close:()=>{closed=true;},toast(){},
    refreshNow:async()=>{refreshes++;},mutate:async (kind,payload)=>{
      submit=structuredClone(payload);
      throw Object.assign(new Error('stale'),{status:409});
    }});
  vm.runInContext(app.slice(app.indexOf('const esc='),app.indexOf('const roleLabel='))+
    app.slice(app.indexOf('function confirmRemoval('),app.indexOf("document.addEventListener('click',async e=>")),c);
  c.confirmRemoval('story.remove',id);
  assert.match(html,/&lt;秋天&gt;/);
  assert.match(html,/解除与 1 次约会/);
  c.state.stories[0].text='新记录';c.state.dateIdeas=[];
  await $('#confirm-remove').onclick();
  assert.equal(submit.expected.text,'旧记录');
  assert.deepEqual(submit.expected.links,['idea-12345']);
  assert.equal(closed,true);
  assert.equal(refreshes,1);
  assert.equal($('#modal').dataset.busy,'0');
});
