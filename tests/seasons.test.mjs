import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { initialState,applyOperation,restoreState,visibleNotes } from '../lib/home-domain.mjs';

const read=name=>readFile('public/'+name,'utf8');
const [app,features,seasons,art,play,tools,prefs]=await Promise.all(
  ['app.js','features.js','seasons.js','pet-view.js','pet-play.js','photo-tools.js','preferences.js'].map(read));
const member={slot:2,userId:'test-user',photoIds:['photo-111','photo-222']};
const change=(s,kind,payload)=>applyOperation(s,{kind,payload,id:'operation1'},member);
const plain=x=>JSON.parse(JSON.stringify(x));

test('album labels are shared, validated, protected from stale edits and portable across backups',()=>{
  const empty={category:'',star:false};
  const note={id:'photo-111',category:'街角',star:true};
  const state=change(initialState(),'photo.organize',{...note,expected:empty});
  assert.deepEqual(restoreState(state,member).photoNotes,[note]);
  assert.deepEqual(visibleNotes(state,[]),[]);
  assert.deepEqual(visibleNotes(state,[{id:'photo-111'}]),[note]);
  assert.throws(()=>change(state,'photo.organize',{...note,expected:empty}),{status:409});
  for(const patch of [{star:1},{category:'a'.repeat(25)},{category:'\n'},{id:'missing1'}])
    assert.throws(()=>change(state,'photo.organize',{...note,...patch,expected:note}));
  const newer=change(state,'photo.organize',{...note,category:'今天',expected:note});
  assert.equal(change(newer,'import',{data:state}).photoNotes[0].category,'今天');
  assert.deepEqual(change(state,'photo.organize',{id:note.id,...empty,expected:note}).photoNotes,[]);
});

test('furniture offsets are bounded, protected and restored, including when an old client changes theme',()=>{
  const state=initialState();
  state.pet.xp=500;
  const expected=state.pet.room;
  const payload={...expected,expected,layout:{cushion:61,plant:20,rug:38,lamp:80}};
  const edited=change(state,'room.decorate',payload);
  assert.deepEqual(edited.pet.room.layout,payload.layout);
  assert.deepEqual(restoreState(edited,member).pet.room.layout,payload.layout);
  assert.deepEqual(change(edited,'room.decorate',{...expected,theme:'rose'}).pet.room.layout,payload.layout);
  assert.throws(()=>change(edited,'room.decorate',payload),{status:409});
  for(const layout of [{rug:20},{lamp:'40'},{plant:16.5},{unknown:35},{cushion:101},[]])
    assert.throws(()=>change(state,'room.decorate',{...payload,layout}));
});

test('all three outfits work for each body type, with server validation and SVG previews',()=>{
  const c=vm.createContext({});
  vm.runInContext(art,c);
  const view=c.LittleDaysPetView;
  for(const accessory of ['sweater','sailor','cape']) {
    const state=initialState(), stages=view.stagesFor(state.pet).map(row=>({...row,accessory}));
    const next=change(state,'pet.settings',{name:'阿团',petKind:'cat',color:'cream',stages});
    for (const stage of stages) {
      const svg=view.art({...next.pet,xp:stage.start});
      assert.match(svg,/class="pet-outfit"/);
      assert.doesNotMatch(svg,/NaN|undefined/);
    }
  }
});

function setup() {
  const state={...initialState(),photos:[],start:'2024-02-29'};
  const nodes=new Map();
  const $=s=>{if(!nodes.has(s))nodes.set(s,{});return nodes.get(s)};
  const c=vm.createContext({state,$,ready:false,today:()=>'2027-02-28',daynum:s=>Date.parse(s)/86400000});
  for(const [src,start,end] of [[app,'function nextAnnual(','function renderMemberStatus('],
      [features,'function calendarEntries(','function calendarEventRow('],[features,'function monthRecords(','function adjacentMonth(']]) {
    vm.runInContext(src.slice(src.indexOf(start),src.indexOf(end)),c);
  }
  vm.runInContext(seasons,c);
  return {c,$,state,api:c.LittleDaysSeasons};
}

test('on this day observes UTC+8 and excludes today, other days, future and private entries',()=>{
  const {api,state}=setup();
  state.photos=[{created_at:Date.parse('2026-02-27T16:00:00Z')},{created_at:Date.parse('2026-02-27T15:59:59Z')}];
  state.stories=['2026-02-28','2027-02-28','2028-02-28'].map(date=>({date}));
  const rows=api.onThisDay('2027-02-28');
  assert.equal(rows.length,2);
  assert.deepEqual(plain(rows.map(x=>x.date)),['2026-02-28','2026-02-28']);
});

test('birthday reminders include leap days, respect the window and can be turned off',()=>{
  const {api,state}=setup();
  state.calendar=[{date:'2020-02-29',type:'birthday'},{date:'2020-03-01',type:'birthday'},
    {date:'2028-02-28',type:'birthday'},{date:'2027-02-28',type:'other'}];
  assert.equal(api.reminders(-1).length,0);
  assert.equal(api.reminders(0).length,2);
  assert.deepEqual(plain(api.reminders(1).map(r=>r.days)),[0,0,1]);
});

test('year totals exclude future dates, sealed letters and answers that have not been shared',()=>{
  const {api,state}=setup();
  state.calendar=[{date:'2021-01-03',type:'birthday'},{date:'2027-03-01',type:'meet',title:'secret'}];
  state.stories=[{date:'2027-01-17'},{date:'2027-03-15',title:'secret'}];
  state.letters=[{date:'2027-01-01',text:'secret'}];
  state.daily={'2027-02-01':{revealed:false,question:'secret'},'2027-01-12':{revealed:true}};
  const report=api.report('2027');
  assert.doesNotMatch(JSON.stringify(report),/secret/);
  assert.deepEqual(plain(report.months.slice(0,3)),[3,1,0]);
  assert.match(report.summary,/59 天/);
  assert.match(report.summary,/最多的是 1 月/);
});

test('matching pairs grants a single play even on repeated clicks and uses the existing sleep rules',async()=>{
  const {$,c,state}=setup();
  const buttons=Array.from({length:8},()=>({setAttribute(){},classList:{add(){},remove(){}}}));
  const calls=[];
  Object.assign(c,{ready:true,sessionGeneration:2,needReady:()=>true,modal(){},Math:{random:()=>.999,floor:Math.floor},
    mutate:async(kind,payload)=>calls.push([kind,payload.action])});
  $('.match-board').querySelectorAll=()=>buttons;
  $('.match-board').isConnected=$('#modal').open=true;
  vm.runInContext(play,c);
  for (const sleeping of [false,true]) {
    state.pet.sleepingUntil=sleeping?Date.now()+100000:0;
    $('#pet-match').onclick();
    for(const b of buttons)b.disabled=false;
    for (const i of [0,0,4,1,5,2,6,3,7,7])await buttons[i].onclick();
    if(sleeping)assert.match($('#match-score').textContent,/睡着/);
  }
  assert.deepEqual(calls,[['pet.care','play']]);
});

test('manual category and favorites filters compose and downloads never cross account switches',async()=>{
  const {$,c,state}=setup();
  const calls=[];
  state.photoNotes=[{id:'photo-111',star:true,category:'海边'},{id:'photo-222',star:false,category:'海边'}];
  state.photos=state.photoNotes;
  Object.assign(c,{renderContent(){},esc:String,renderAlbum(){},loadPagesPhotos(){},sessionGeneration:1,
    AbortSignal,backendFetch:async(path,opts)=>{
      calls.push([path,opts.cache]);
      return new Response(new Uint8Array([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}});
    },URL:{createObjectURL:()=>{calls.push('created');return 'blob:test'},revokeObjectURL(){}},setTimeout(){},toast(){},
    document:{createElement:()=>({click(){calls.push('saved')},remove(){}}),body:{append(){}}}});
  $('#album-stars').setAttribute=()=>{};
  vm.runInContext(tools,c);
  c.ready=true;
  const api=c.LittleDaysPhotos;
  api.update();
  $('#album-group').value='海边';
  $('#album-stars').onclick();
  assert.equal(api.matches('photo-111'),true);
  assert.equal(api.matches('photo-222'),false);
  api.clear(); api.update();
  assert.equal(api.matches('photo-222'),true);
  $('.photo-viewer-actions').insertAdjacentHTML=()=>{};
  $('#modal').open=true;
  api.attach('photo-111');
  const button=$('#photo-download');
  button.isConnected=true;
  const first=button.onclick({currentTarget:button});
  c.sessionGeneration++;
  await first;
  assert.deepEqual(calls,[['/api/photos/photo-111','no-store']]);
  await button.onclick({currentTarget:button});
  assert.equal(calls.at(-1),'saved');
});

test('system preference follows changes, lead time belongs to a single member, and the demo never registers a worker',()=>{
  const media={matches:true,addEventListener(_,fn){this.change=fn}};
  const body={dataset:{},style:{setProperty(){}}};
  const c=vm.createContext({matchMedia:()=>media,$:()=>null,document:{body,documentElement:{style:{}}},
    me:{slot:1},API_ORIGIN:'',localStorage:{getItem:id=>id.endsWith(':1')?'0':null}});
  vm.runInContext(prefs,c);
  assert.equal(body.dataset.mode,'dark');
  media.matches=false;media.change();
  assert.equal(body.dataset.mode,'light');
  assert.equal(c.LittleDaysPreferences.lead(),0);
  c.me.slot=2;
  assert.equal(c.LittleDaysPreferences.lead(),7);
});

test('install scope works at a project subpath and only offline root navigations receive a public fallback',async()=>{
  const manifest=JSON.parse(await read('manifest.webmanifest'));
  assert.equal(manifest.start_url,'./');
  assert.equal(manifest.scope,'./');
  assert.equal(manifest.display,'standalone');
  const origin='https://home.example',scope=origin+'/project/';
  let handle;
  const c=vm.createContext({self:{location:{origin},registration:{scope},addEventListener:(name,fn)=>handle=fn},
    URL,Response,fetch:async()=>{throw Error('offline')}});
  vm.runInContext(await read('sw.js'),c);
  function request(url,mode='navigate',method='GET'){
    let response;
    handle({request:{url,mode,method},respondWith:r=>response=r});
    return response;
  }
  for(const path of ['api/home','api/photos/1','signin-with-chatgpt'])assert.equal(request(scope+path),undefined);
  assert.equal(request('https://other.example/project/'),undefined);
  assert.equal(request(scope,'cors'),undefined);
  assert.equal(request(scope,'navigate','POST'),undefined);
  const offline=await request(scope);
  assert.equal(offline.status,503);
  assert.equal(offline.headers.get('cache-control'),'no-store');
  assert.match(await offline.text(),/小屋暂时离线/);
});

test('annual HTML export escapes text, omits private material and aborts a pending download on logout',async()=>{
  const {c,$,api,state}=setup(), files=[];
  state.letters=[{text:'sealed'}];
  state.daily={'2027-01-02':{revealed:false,answers:{1:{text:'sealed'}}}};
  state.stories=[{title:'<script>',date:'2027-02-01',text:'A & B'}];
  Object.assign(c,{Blob,AbortSignal,sessionGeneration:1,ready:true,document:{createElement:()=>({click(){}})},
    URL:{createObjectURL:blob=>{files.push(blob);return 'blob:test'},revokeObjectURL(){}},
    backendFetch:async()=>new Response(new Uint8Array([255,216,255]),{headers:{'Content-Type':'image/jpeg'}}),
    blobData:async()=>'data:image/jpeg;base64,/9j/',careWords:{},$:s=>s==='#book-file'?null:$(s)});
  Object.assign($('#modal'),{open:true,dataset:{},addEventListener(){}});
  $('#book-progress').after=el=>{$('#book-progress').link=el};
  vm.runInContext(app.slice(app.indexOf('const esc='),app.indexOf('const roleLabel=')),c);
  vm.runInContext(features.slice(features.indexOf('async function downloadMemoryBook'),features.indexOf('window.LITTLE_DAYS_FEATURES_READY=true')),c);
  const {data,summary}=api.report('2027');
  await c.downloadMemoryBook('2027',data,['A','B'],summary);
  assert.equal(files.length,1);
  const html=await files[0].text();
  assert.match(html,/年度恋爱报告/);
  assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/sealed|<script>|\/api\//);
  assert.match($('#book-progress').link.download,/年度回忆册/);
  const pending=c.downloadMemoryBook('2027',{...data,photos:[{id:'photo-111'}]},['A','B'],summary);
  c.sessionGeneration++;
  await pending;
  assert.equal(files.length,1);
});
