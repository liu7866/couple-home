import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('custom identity labels are assigned as text while the selected numeric member remains stable', async () => {
  const source = await readFile('public/entry.js', 'utf8');
  const options = [{ value: '1', textContent: '成员一' }, { value: '2', textContent: '成员二' }];
  const select = { value: '2', options };
  const context = vm.createContext({ window: {}, document: { querySelector: selector => { assert.equal(selector, '#login-slot'); return select; } } });
  vm.runInContext(source, context);
  context.window.LittleDaysEntry.applyNames(['<b>管理员</b>', '小月亮']);
  assert.equal(options[0].textContent, '<b>管理员</b>'); assert.equal(options[1].textContent, '小月亮'); assert.equal(select.value, '2');
});

test('an existing home always offers password help without reopening account initialization', async () => {
  const source = await readFile('public/entry.js', 'utf8');
  const actions = { children: [], replaceChildren(){this.children=[]}, append(value){this.children.push(value)} };
  const context = vm.createContext({ window: {}, document: { querySelector: selector => selector === '#entry-actions' ? actions : null,
    createElement: tag => ({ tag }) } });
  vm.runInContext(source, context); const entry = context.window.LittleDaysEntry;
  let helped = 0; entry.passwordHelp = () => helped++;
  entry.showEntryActions({ setupRequired: false });
  const button = actions.children.find(value => value.tag === 'button'); assert.equal(button.textContent, '设置 / 找回密码 ↗');
  button.onclick(); assert.equal(helped, 1);
  entry.showEntryActions({ setupRequired: true });
  assert.equal(actions.children.some(value => value.tag === 'button'), false); assert.match(actions.children[0].textContent, /首次使用/);
});

test('successful first password setup opens room settings after the authenticated refresh', async () => {
  const source = await readFile('public/entry.js', 'utf8'), steps = [], button = {};
  const setup = { querySelector: () => button, reset(){steps.push('reset')}, remove(){delete elements['#setup-form']} };
  const actions = { children: [], replaceChildren(){this.children=[]}, append(value){this.children.push(value)} };
  const heading = { innerHTML: '我的小屋<br>欢迎回来' };
  const elements = { '#login-gate': {}, '#key-login-form': {}, '#forgot-password': {}, '#login-note': {}, '.key-login-card h1': heading, '#entry-help': {}, '#setup-form': setup, '#entry-actions': actions };
  const values = { 'setup-password1':'Owner-fixture#2026', 'setup-confirm1':'Owner-fixture#2026', 'setup-password2':'Partner-fixture#2026', 'setup-confirm2':'Partner-fixture#2026' };
  const context = vm.createContext({ window: {}, document: { body: { classList: { add(){} } }, querySelector: selector => elements[selector], createElement: tag => ({ tag }) },
    FormData: class { get(name){return values[name]||''} }, api: async path => {assert.equal(path, '/api/setup');steps.push('setup')},
    refreshNow: async () => steps.push('refresh'), editSettings: () => steps.push('settings'), toast: () => {} });
  vm.runInContext(source, context);
  const entry = context.window.LittleDaysEntry;
  entry.showEntryActions({ setupRequired: true });
  entry.showSetup(false);
  assert.match(heading.innerHTML, /设置两把钥匙/);
  assert.equal(elements['#key-login-form'].hidden, true);
  await setup.onsubmit({ preventDefault(){} });
  assert.deepEqual(steps, ['setup','reset','refresh','settings']); assert.equal(button.disabled, false);
  // Changing the administrator password can reopen this login gate without a page reload.
  assert.equal(elements['#setup-form'], undefined);
  assert.equal(elements['#key-login-form'].hidden, false);
  assert.equal(elements['#forgot-password'].hidden, false);
  assert.equal(heading.innerHTML, '我的小屋<br>欢迎回来');
  assert.match(elements['#entry-help'].textContent, /管理员/);
  assert.match(actions.children[0].textContent, /已有小屋/);
  assert.equal(actions.children[1].id, 'entry-password-settings');
  let helped = false; entry.passwordHelp = () => { helped = true; };
  actions.children[1].onclick();
  assert.equal(helped, true);
});

test('the complete browser script set opens settings and pet design after authentication',async()=>{
 // Evaluate the scripts together. Isolated handler tests stub shared functions and miss broken wiring.
 const nodes=new Map();
 function element(){
  return {dataset:{},style:{setProperty(){}},options:[],children:[],classList:{toggle(){},add(){},remove(){}},
   addEventListener(){},setAttribute(){},removeAttribute(){},before(){},remove(){},prepend(){},append(){},replaceChildren(){},focus(){},scrollIntoView(){},
   querySelector:get,querySelectorAll:()=>[],showModal(){this.open=true},close(){this.open=false}};
 }
 function get(selector){
  if(selector==='#setup-form'||selector==='#decor-preview')return null;
  if(!nodes.has(selector))nodes.set(selector,element());
  return nodes.get(selector);
 }
 const document={documentElement:element(),body:element(),querySelector:get,querySelectorAll:()=>[],createElement:element,getElementById:id=>get('#'+id),addEventListener(){}};
 const context=vm.createContext({document,Event,location:{hash:''},setTimeout(){},clearTimeout(){},setInterval(){},scrollTo(){},dispatchEvent(){},addEventListener(){},
  FormData:class{*[Symbol.iterator](){}},LITTLE_DAYS_STANDALONE:true,AbortSignal,Headers,
  fetch:async path=>{
   if(path==='/api/entry')return Response.json({setupRequired:false,identityNames:['成员一','成员二']});
   if(path==='/api/home')return Response.json({state:vm.runInContext('empty()',context),revision:0,members:[],me:{slot:1,canManagePasswords:true}});
   return Response.json({enabled:false});
  }});
 context.window=context;
 const template=await readFile('app/home.html','utf8');
 const scripts=[...template.matchAll(/<script src="\/([\w-]+\.js)/g)].map(m=>m[1]);
 scripts.splice(scripts.indexOf('app.js'),0,'entry.js');
 for(const script of scripts)vm.runInContext(await readFile('public/'+script,'utf8'),context,{filename:script});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(get('#login-gate').hidden,true);
 get('#settings').onclick();assert.equal(get('#modal').open,true);
 assert.equal(document.body.dataset.mode,'light');assert.equal(typeof get('#look-mode').onchange,'function');
 assert.match(get('#modal-title').textContent,/布置/);assert.match(get('#modal-content').innerHTML,/name1/);
 get('#close-modal').onclick();get('#pet-settings').onclick();
 assert.match(get('#modal-title').textContent,/设计宠物/);assert.match(get('#modal-content').innerHTML,/stageStart/);
});
