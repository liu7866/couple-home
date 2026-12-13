import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const app = await readFile('public/app.js', 'utf8');
const dashboard = await readFile('public/dashboard.js', 'utf8');

function fixture(day = '2026-12-12') {
  const nodes = new Map(), preferences = new Map();
  function get(key) {
    if (!nodes.has(key)) nodes.set(key, {
      dataset: {}, listeners: {}, clicks: 0, removeAttribute(name){delete this[name];},classList:{remove(){},toggle(){}},
      click() { this.clicks++; this.onclick?.(); },
      addEventListener(name, handle) { this.listeners[name] = handle; },
      querySelectorAll() { return []; }, append() {},
    });
    return nodes.get(key);
  }
  const context = vm.createContext({
    $: get, ready:true, API_ORIGIN:'', today: () => day, me: {slot: 1}, window: {visualViewport: {scale: 1}},
    state: { stories: [], letters: [], photos: [], pet: {name:'小兔'}, wishes: [{done: true}, {done:false}], anniversaries: [] },
    document: { body:get('body'), querySelectorAll: () => [], createElement: get },
    localStorage: { getItem: key => preferences.get(key), setItem: (key, value) => preferences.set(key, value) },
    location: { hash: '' }, requestModalClose: () => false, logoutHome: () => get('logout').click(),
  });
  vm.runInContext(app.slice(app.indexOf('const daynum='), app.indexOf('function toast(')), context);
  vm.runInContext(app.slice(app.indexOf('function nextAnnual('), app.indexOf('function renderMemberStatus(')), context);
  vm.runInContext(dashboard, context);
  return { get, context, api: context.LittleDaysDashboard, preferences };
}

test('annual countdown respects future first occurrences and sorts all dates without changing records', () => {
  const {context} = fixture();
  context.state.anniversaries = [{date:'2029-12-13',title:'未来'}, {date:'2019-12-12',title:'今天'}];
  context.state.start = '2019-12-11';
  const rows = context.upcomingAnniversaries();
  assert.deepEqual(Array.from(rows, row => row.date), ['2026-12-12','2027-12-11','2029-12-13']);
  assert.equal(rows[0].days, 0);
  assert.equal(rows[1].original, '2019-12-11');
  assert.equal(context.state.anniversaries.length, 2);
  assert.equal(context.state.anniversaries[0].title, '未来');
});

test('leap day reminders use February end, returning to the 29th in leap years', () => {
  assert.equal(fixture('2027-02-28').context.nextAnnual('2024-02-29').days, 0);
  assert.equal(fixture('2027-03-01').context.nextAnnual('2024-02-29').date, '2028-02-29');
});

test('dashboard shows pending wishes and routes the daily question without disclosing answers', () => {
  const {context, get, api} = fixture();
  assert.equal(get('#brief-wishes').textContent, '1 个待完成');
  context.state.daily = {'2026-12-12':{question:'今天的天气？', answers:{1:{text:'晴天'}}}};
  api.render();
  assert.equal(get('#date-idea').textContent,'今天的天气？');
  assert.match(get('#random-date').textContent,/已回答/);
  get('#random-date').click();
  assert.equal(get('#answer-daily').clicks, 1);
  context.state.daily['2026-12-12'].revealed = true;
  api.render();
  get('#random-date').click();
  assert.equal(context.location.hash,'/together');
});

test('device palette is allowlisted and logout observes the unsaved changes guard', () => {
  const {get, context, api, preferences} = fixture();
  get('body').dataset.palette = 'unexpected';
  const item = get('swatch');
  item.dataset.paletteChoice = 'sage';
  get('div').querySelectorAll = () => [item];
  api.settings();
  assert.equal(get('body').dataset.palette, 'rose');
  item.onclick();
  assert.equal(preferences.get('little-days:palette'), 'sage');
  get('#settings-logout').click();
  assert.equal(get('logout').clicks, 0);
  context.requestModalClose = () => true;
  get('#settings-logout').click();
  assert.equal(get('logout').clicks, 1);
});

test('photo viewer changes only on horizontal single-finger swipes at normal zoom', () => {
  const {get, context, api} = fixture();
  api.bindSwipe();
  const events = get('.photo-viewer > img').listeners;
  function swipe(dx, dy, fingers = 1) {
    events.touchstart({touches:Array(fingers).fill({clientX:100,clientY:100})});
    events.touchend({touches:[], changedTouches:[{clientX:100+dx,clientY:100+dy}]});
  }
  swipe(-56,10); swipe(50,0); swipe(12,0); swipe(55,100); swipe(-90,0,2);
  context.window.visualViewport.scale=2;
  swipe(75,0);
  assert.equal(get('#photo-next').clicks, 1);
  assert.equal(get('#photo-previous').clicks, 1);
});

const features = await readFile('public/features.js','utf8');

test('monthly overview counts only included content and keeps private notes out of the summary', () => {
  const {context, get} = fixture();
  context.state.photos = [{ created_at: Date.parse('2026-11-30T17:00:00Z') }];
  context.state.letters = [{ text: '秘密' }];
  context.state.pet.careLog = [];
  context.state.daily = {'2026-12-03':{revealed:true}, '2026-12-12':{revealed:false}};
  context.renderContent = (id, html) => { get(id).innerHTML = html; };
  context.state.calendar=[{type:'birthday',date:'2024-12-01',title:'秘密',note:'秘密'}];
  vm.runInContext(features.slice(features.indexOf('function calendarEntries('),features.indexOf('function calendarEventRow(')),context);
  vm.runInContext(features.slice(features.indexOf('function monthRecords'),features.indexOf("$('#preview-memory-book').onclick")),context);
  get('#book-now').click();
  const result = get('#book-contents').innerHTML;
  assert.match(result,/照片 <b>1/);
  assert.match(result,/揭晓问答 <b>1/);
  assert.match(result,/约定 <b>1/);
  assert.doesNotMatch(result,/秘密|信件|完成心愿/);
  assert.equal(get('#book-next').disabled, true);
  get('#book-prev').click();
  assert.equal(get('#memory-month').value, '2026-11');
  assert.match(get('#book-contents').innerHTML, /还没有/);
  get('#book-next').click();
  assert.equal(get('#memory-month').value, '2026-12');
  assert.equal(context.adjacentMonth('2026-01',-1),'2025-12');
  assert.equal(context.adjacentMonth('2026-12',1),'2027-01');
});

test('calendar uses the viewed month by default and follows the saved event date', async () => {
  const {context, get} = fixture();
  let submit, refreshed = false;
  Object.assign(context, {
    calendarView:'2027-02', calendarSelected:'', needReady:()=>true, modal(){}, close(){}, toast(){},
    uid:()=> 'event', esc:String, mutate:async()=>{}, renderSharedCalendar(){ refreshed=true; },
    field:(label,key,type,value) => { if(key==='date')assert.equal(value,'2027-02-01'); return ''; },
    form:(html, action)=> {submit = action;},
  });
  vm.runInContext(features.slice(features.indexOf('function showCalendarDate('),features.indexOf("$('#add-coupon').onclick")),context);
  get('#add-calendar').click();
  await submit(new Map([['date','2027-03-20']]));
  assert.ok(refreshed);
  assert.equal(context.calendarView,'2027-03');
  assert.equal(context.calendarSelected,'2027-03-20');
});

test('cover stores just a photo id per member and restores the illustration after a deletion',()=>{
 const {context,api,get,preferences}=fixture();
 Object.assign(context,{photoSource:id=>'blob:'+id,close(){},loadPagesPhotos(){},toast(){}});
 context.localStorage.removeItem=key=>preferences.delete(key);
 context.state.photos=[{id:'sea',caption:'海边'}];
 api.chooseCover('sea');
 assert.deepEqual([...preferences.values()],['sea']);
 assert.equal(get('#hero-cover').src,'blob:sea');
 context.me.slot=2;api.render();
 assert.equal(get('#hero-cover').src,undefined);
 assert.equal(get('#original-cover').hidden,true);
 context.me.slot=1;api.render();
 assert.equal(get('#hero-cover').hidden,false);
 context.state.photos=[];api.render();
 assert.equal(get('#hero-cover').src,undefined);
 assert.equal(preferences.size,0);
});

test('a blocked storage API keeps the current cover in memory and allows restoring the illustration',()=>{
 const {context,api,get}=fixture();
 Object.assign(context,{photoSource:id=>'blob:'+id,close(){},loadPagesPhotos(){},toast(){}});
 context.localStorage.setItem=()=>{throw Error('unavailable');};
 context.state.photos=[{id:'today'}];
 api.chooseCover('today');
 api.render();
 assert.equal(get('#hero-cover').src,'blob:today');
 get('#original-cover').click();
 assert.equal(get('#hero-cover').hidden,true);
 assert.equal(get('#hero-cover').src,undefined);
});

test('anniversary editor keeps the original date on a sync and refocuses the displayed year',async()=>{
 const {api,context,get}=fixture('2026-12-12');
 const row={id:'anniv-001',date:'2024-02-29',title:'夜游'};
 let saved,submit,selected;
 context.state.anniversaries.push(row);
 get('body').dataset.roomPage='together';
 get('#active-form input[name="title"]').focus=()=>{};
 Object.assign(context,{calendarView:'2027-02',needReady:()=>true,modal(){},close(){},toast(){},
   field:()=>'',form:(_,handler)=>{submit=handler;},mutate:(kind,data)=>{saved=structuredClone({kind,data});},
   showCalendarDate:value=>{selected=value;},
 });
 api.editDate(row.id);
 row.title='已改';
 await submit(new Map([['title','散步'],['date','2024-02-29']]));
 assert.equal(saved.kind,'anniversary.edit');
 assert.equal(saved.data.expected.title,'夜游');
 assert.equal(saved.data.expected.date,'2024-02-29');
 assert.equal(saved.data.title,'散步');
 assert.equal(selected,'2027-02-28');
});
