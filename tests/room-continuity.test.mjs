import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const source=await readFile('public/app.js','utf8');
function block(start,end) {
 const a=source.indexOf(start), b=source.indexOf(end,a);
 assert.ok(a>=0 && b>a,start);
 return source.slice(a,b);
}

function fixture() {
 const requests=[], uploads=[], nodes=new Map(), toasts=[];
 const $ = id => {
  if(!nodes.has(id)) nodes.set(id,{
   hidden:false, dataset:{}, classList:{add(){},remove(){},toggle(){}},
   replaceChildren(){this.innerHTML='';},close(){this.open=false;},
  });
  return nodes.get(id);
 };
 const context=vm.createContext({
  $, Response, AbortSignal, FormData, Blob, URL, queueMicrotask, document:{body:$('body')},
  state:{names:['甲','乙'],start:'2020-03-12',intro:'最初'}, empty:()=>({names:['你','我']}),
  members:[], me:{slot:1}, ready:true, loginRequired:false, received:1, requestId:1, revision:1,
  syncTag:'', pending:0, queue:Promise.resolve(), uid:()=> 'test-action-42', albumLimit:24,
  photoFailures:new Map(), photoCache:new Map(), PAGES_MODE:false, pagesToken:'', API_ORIGIN:'',
  render(){}, showConnectionRetry(){}, status(){}, toast:text=>toasts.push(text), close(){},
  requestFailureMessage:()=> '连接失败', field:()=>'', modal(){}, needReady:()=>true, roleLabel:String, today:()=> '2026-12-12',
  backendFetch:(url,options)=>new Promise((resolve,reject)=>requests.push({url,options,resolve,reject})),
  XMLHttpRequest:class {
   constructor(){this.upload={};}
   open(){} setRequestHeader(){}
   send(){uploads.push(this);}
  },
 });
 vm.runInContext(block('function resetRoomView()', 'async function sync(')+
  block('function mutate(', 'function close()')+
  block('async function uploadPhoto(', 'function addPhoto('),context);
 return {context,$,requests,uploads,toasts};
}

for (const status of [200,401]) {
 test('a delayed HTTP '+status+' response cannot reopen or lock a different session',async()=>{
  const {context:c,requests,$}=fixture();
  const stale=c.api('/api/home');
  c.showLogin('登录已过期');
  const next={revision:2,me:{slot:2},members:[],state:{photos:[],names:['新','家']}};
  c.accept(next,++c.requestId);
  requests[0].resolve(Response.json({error:'旧会话'},{status}));
  await assert.rejects(()=>stale,e=>e.stale===true);
  assert.equal(c.ready,true);
  assert.equal(c.me.slot,2);
  assert.equal($('#login-gate').hidden,true);
  assert.equal(c.state,next.state);
 });
}

test('offline retries and queued writes stop after a member change',async()=>{
 const {context:c,requests,$}=fixture();
 $('#wish-input').value='还没提交';
 $('#modal').open=true;
 const a=c.mutate('wish.add',{text:'one'}),b=c.mutate('wish.add',{text:'two'});
 const results=Promise.allSettled([a,b]);
 await new Promise(setImmediate);
 assert.equal(requests.length,1);
 c.accept({revision:2,me:{slot:2},members:[],state:{photos:[]}},++c.requestId);
 requests[0].reject(new Error('offline'));
 assert.ok((await results).every(x=>x.status==='rejected'&&x.reason.stale));
 assert.equal(requests.length,1);
 assert.equal($('#wish-input').value,'');
 assert.equal($('#modal').open,false);
 assert.equal(c.pending,0);
});

test('a transient failure still retries a write once with its original id',async()=>{
 const {context:c,requests}=fixture();
 const task=c.mutate('wish.add',{id:'wish-01',text:'散步'});
 await new Promise(setImmediate);
 requests[0].reject(new Error('offline'));
 await new Promise(setImmediate);
 assert.equal(requests.length,2);
 assert.equal(requests[1].options.body,requests[0].options.body);
 requests[1].resolve(Response.json({revision:2,me:{slot:1},members:[],state:{photos:[]}}));
 assert.ok(await task);
 assert.equal(c.pending,0);
});

test('late photo failures cannot retry as the new member or expire the new login',async()=>{
 for(const late of ['network','expired']){
  const {context:c,uploads}=fixture();
  const task=c.uploadPhoto(new Blob(['jpeg'],{type:'image/jpeg'}),'虚构');
  c.accept({revision:3,me:{slot:2},members:[],state:{photos:[]}},++c.requestId);
  if(late==='network')uploads[0].onerror();
  else {
   uploads[0].status=401;
   uploads[0].responseText='{"error":"旧身份过期"}';
   uploads[0].onload();
  }
  await assert.rejects(()=>task);
  assert.equal(uploads.length,1);
  assert.equal(c.ready,true);
  assert.equal(c.me.slot,2);
 }
});

test('settings submit the snapshot from when the form was opened, even after a background refresh',async()=>{
 const {context:c}=fixture();
 let save, operation;
 Object.assign(c,{STANDALONE_MODE:false,form:(_,submit)=>{save=submit;},
  mutate:(kind,payload)=>{operation={kind,payload};},exportData(){},fullBackupInfo(){},importData(){}});
 c.document.createElement=()=>({});
 c.$('#modal-content').append=()=>{};
 vm.runInContext(block('function editSettings()', "$('#memory-open').onclick="),c);
 c.editSettings();
 c.state.names[0]='另一个名字';c.state.intro='已更改';
 await save(new Map([['name1','甲'],['name2','乙'],['intro','我的修改'],['start','2020-03-12']]));
 assert.equal(operation.kind,'settings');
 assert.deepEqual(JSON.parse(JSON.stringify(operation.payload.expected)),{names:['甲','乙'],start:'2020-03-12',intro:'最初'});
 assert.equal(operation.payload.intro,'我的修改');
});
