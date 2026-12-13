import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
const require=createRequire(import.meta.url),fromWrangler=createRequire(require.resolve('wrangler'));
const {Miniflare}=fromWrangler('miniflare');
const files=await readdir(resolve('dist/server'),{recursive:true});
const modules=['index.js',...files.filter(f=>f!=='index.js'&&/\.m?js$/.test(f))].map(path=>({type:'ESModule',path:resolve('dist/server',path)}));
const mf=new Miniflare({
  modules,modulesRoot:resolve('dist/server'),
  compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],r2Buckets:['BUCKET'],bindings:{OWNER_LOGIN_EMAIL:'alice@example.test',PAGES_ORIGIN:'https://your-account.github.io'},
});
const db=await mf.getD1Database('DB');
for(const file of (await readdir(resolve('drizzle'))).filter(x=>x.endsWith('.sql')).sort()){
 const sql=await readFile(resolve('drizzle',file),'utf8');
 for(const statement of sql.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.prepare(statement).run();
}
const origin='https://home.test';
const cookies=new Map();let partnerPassword='Warm-cottage#2026';
const identity=user=>user?{'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.test'}:{};
const auth=user=>({...identity(user),...(cookies.has(user)?{Cookie:cookies.get(user)}:{})});
const get=(path,user)=>mf.dispatchFetch(origin+path,{headers:auth(user)});
const post=(user,kind,payload)=>mf.dispatchFetch(origin+'/api/home',{method:'POST',headers:{...auth(user),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({id:crypto.randomUUID(),kind,payload})});
test.after(()=>mf.dispose());

test('HTTP routes require identity and same-origin writes',async()=>{
 assert.equal((await get('/api/home')).status,401);
 const denied=await mf.dispatchFetch(origin+'/api/home',{method:'POST',headers:{...identity('alice'),Origin:'https://other.test','Content-Type':'application/json'},body:'{}'});
 assert.equal(denied.status,403);
 const a=await get('/api/home','alice');assert.equal(a.status,200);assert.equal((await a.json()).me.slot,1);
 const created=await mf.dispatchFetch(origin+'/api/passwords',{method:'POST',headers:{...identity('alice'),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({slot:2,password:partnerPassword})});assert.equal(created.status,200);assert.deepEqual(await created.json(),{ok:true,slot:2});
 const login=await mf.dispatchFetch(origin+'/api/auth',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({slot:2,password:partnerPassword})});assert.equal(login.status,200);const cookie=login.headers.get('set-cookie');assert.ok(cookie.includes('HttpOnly'));assert.ok(cookie.includes('Secure'));assert.ok(cookie.includes('SameSite=Strict'));cookies.set('bob',cookie.split(';')[0]);
 const b=await get('/api/home','bob');assert.equal(b.status,200);assert.equal((await b.json()).me.slot,2);
 assert.equal((await get('/api/home','charlie')).status,401);
});

test('two signed-in devices share changes, pet care and sealed letters',async()=>{
 const changed=await post('alice','settings',{names:['小月','小林'],start:'2026-01-01',intro:'今天也很喜欢你'});assert.equal(changed.status,200);
 const edits=await Promise.all([post('alice','pet.care',{action:'feed'}),post('bob','pet.care',{action:'feed'})]);
 for(const r of edits)assert.equal(r.status,200);
 let s=(await(await get('/api/home','bob')).json()).state;assert.deepEqual(s.names,['小月','小林']);assert.equal(s.pet.xp,20);assert.equal(s.pet.careLog.length,2);
 const letter=await post('alice','letter.add',{id:crypto.randomUUID(),author:'小月',text:'未来见',openDate:'2099-01-01'});assert.equal(letter.status,200);
 s=(await(await get('/api/home','bob')).json()).state;assert.equal(s.letters[0].locked,true);assert.equal(s.letters[0].text,'');
});

test('D1 preserves a partner’s rescheduled dates when stale HTTP edits and deletions conflict',async()=>{
 for(const [kind,key,details] of [
   ['calendar','calendar',{type:'date',note:'河边散步'}],
   ['anniversary','anniversaries',{}],
 ]){
   const id=crypto.randomUUID(),original={title:'散步',date:'2027-01-31',...details};
   const moved={...original,date:'2027-02-01'};
   assert.equal((await post('bob',kind+'.add',{id,...original})).status,200);
   const seen=await (await get('/api/home','alice')).json();
   const expected=seen.state[key].find(row=>row.id===id);
   assert.equal(expected.date,original.date);
   assert.equal((await post('alice',kind+'.edit',{id,expected,...moved})).status,200);
   assert.equal((await post('bob',kind+'.edit',{id,expected:original,...original,title:'旧页面'})).status,409);
   assert.equal((await post('bob',kind+'.remove',{id,expected:original})).status,409);
   const current=await (await get('/api/home','bob')).json();
   assert.equal(current.revision,seen.revision+1);
   assert.deepEqual(current.state[key].find(row=>row.id===id),{...expected,...moved});
   assert.equal((await post('bob',kind+'.remove',{id,expected:moved})).status,200);
 }
});

test('private photo uploads round-trip through R2 and repeat imports deduplicate',async()=>{
 const jpeg=new Uint8Array([255,216,255,224,12,34,255,217]);
 const upload=async (bytes,createdAt)=>{const f=new FormData();f.append('photo',new Blob([bytes],{type:'image/jpeg'}),'memory.jpg');f.append('caption','一起看海');f.append('merge','1');if(createdAt!==undefined)f.append('created_at',String(createdAt));const encoded=new Request(origin+'/api/photos',{method:'POST',body:f});return mf.dispatchFetch(origin+'/api/photos',{method:'POST',headers:{...identity('alice'),Origin:origin,...Object.fromEntries(encoded.headers)},body:await encoded.arrayBuffer()})};
 assert.equal((await upload(new Uint8Array([255]))).status,400);assert.equal((await upload(jpeg,-1)).status,400);const originalDate=Date.UTC(2025,2,8);const r=await upload(jpeg,originalDate);assert.equal(r.status,200);const p=await r.json();
 const duplicate=await upload(jpeg);assert.equal(duplicate.status,200);const q=await duplicate.json();assert.equal(q.id,p.id);assert.equal(q.existed,true);
 const sameCaption=await upload(new Uint8Array([255,216,255,224,90,80,255,217]));assert.equal(sameCaption.status,200);assert.notEqual((await sameCaption.json()).id,p.id);
 const photo=await get('/api/photos/'+p.id,'bob');assert.equal(photo.status,200);assert.equal(photo.headers.get('content-type'),'image/jpeg');assert.deepEqual(new Uint8Array(await photo.arrayBuffer()),jpeg);
 assert.equal((await get('/api/photos/'+p.id)).status,401);
 const list=(await(await get('/api/home','bob')).json()).state.photos;assert.equal(list.length,2);assert.ok(list.every(photo=>Number.isFinite(photo.created_at)&&photo.created_at>0));const stored=await db.prepare('SELECT created_at FROM photos WHERE id=?').bind(p.id).first();assert.equal(list.find(photo=>photo.id===p.id).created_at,stored.created_at);assert.equal(stored.created_at,originalDate);assert.equal((await upload(jpeg,originalDate+86400000)).status,200);assert.equal((await db.prepare('SELECT created_at FROM photos WHERE id=?').bind(p.id).first()).created_at,originalDate);
 const note={id:p.id,category:'漫步海边',star:true};
 const edit={...note,expected:{category:'',star:false}};
 assert.equal((await post('bob','photo.organize',edit)).status,200);
 assert.deepEqual((await(await get('/api/home','alice')).json()).state.photoNotes,[note]);
 assert.equal((await post('alice','photo.organize',{...edit,star:false})).status,409);
 const removed=await mf.dispatchFetch(origin+'/api/photos/'+p.id,{method:'DELETE',headers:{...auth('bob'),Origin:origin}});assert.equal(removed.status,200);
 assert.equal((await get('/api/photos/'+p.id,'alice')).status,404);
 assert.equal((await post('alice','photo.organize',edit)).status,409);
 assert.deepEqual(JSON.parse((await db.prepare('SELECT data FROM room_state WHERE id=1').first()).data).photoNotes,[]);
});


test('password management is owner-only and changing a password revokes prior sessions',async()=>{
 assert.equal((await get('/api/passwords')).status,403);
 assert.equal((await get('/api/passwords','bob')).status,403);
 const data=(await(await get('/api/passwords','alice')).json()).passwords;assert.equal(data[0].slot,2);assert.ok(!('password_hash'in data[0]));
 const newPassword='New-cottage#2026';
 const replacement=await mf.dispatchFetch(origin+'/api/passwords',{method:'POST',headers:{...identity('alice'),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({slot:2,password:newPassword})});assert.equal(replacement.status,200);
 assert.equal((await get('/api/home','bob')).status,401);
 const oldLogin=await mf.dispatchFetch(origin+'/api/auth',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({slot:2,password:partnerPassword})});assert.equal(oldLogin.status,401);
 const login=await mf.dispatchFetch(origin+'/api/auth',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({slot:2,password:newPassword})});assert.equal(login.status,200);cookies.set('bob',login.headers.get('set-cookie').split(';')[0]);
 const restored=await get('/api/home','bob');assert.equal(restored.status,200);const s=await restored.json();assert.equal(s.state.pet.xp,20);assert.equal(s.me.slot,2);assert.equal(s.me.canManagePasswords,false);
 const rows=await db.prepare('SELECT password_hash,salt FROM member_passwords').all();assert.ok(rows.results.every(r=>r.password_hash!==newPassword&&r.password_hash!==partnerPassword&&r.password_hash.length===64&&r.salt.length===64));
 const logout=await mf.dispatchFetch(origin+'/api/auth',{method:'DELETE',headers:{...auth('bob'),Origin:origin}});assert.equal(logout.status,200);assert.equal((await get('/api/home','bob')).status,401);
});

test('weak passwords and legacy keys are rejected; both slots can use passwords',async()=>{
 const set=async(slot,password)=>mf.dispatchFetch(origin+'/api/passwords',{method:'POST',headers:{...identity('alice'),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({slot,password})});
 assert.equal((await set(1,'short')).status,400);
 const password='Moonlight-garden#2026';assert.equal((await set(1,password)).status,200);
 const login=await mf.dispatchFetch(origin+'/api/auth',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({slot:1,password})});assert.equal(login.status,200);
 const home=await mf.dispatchFetch(origin+'/api/home',{headers:{Cookie:login.headers.get('set-cookie').split(';')[0]}});assert.equal(home.status,200);assert.equal((await home.json()).me.slot,1);
 const legacy=await mf.dispatchFetch(origin+'/api/auth',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({key:'home-'+'a'.repeat(64)})});assert.equal(legacy.status,401);
});

test('anonymous visitors receive a password page and cannot fetch shared data',async()=>{
 const root=await get('/');assert.equal(root.status,200);const html=await root.text();assert.ok(html.includes('小屋密码'));assert.ok(!html.includes('小月'));assert.ok(!html.includes('小林'));assert.ok(!html.includes('未来见'));
 const blocked=await get('/api/home');assert.equal(blocked.status,401);
 for(let i=0;i<11;i++){const r=await mf.dispatchFetch(origin+'/api/auth',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','cf-connecting-ip':'203.0.113.88'},body:JSON.stringify({slot:2,password:'not-the-right-password'})});assert.equal(r.status,i===10?429:401)}
});


test('GitHub Pages login, photos and writes use a restricted bearer session',async()=>{
 const pages='https://your-account.github.io';
 const preflight=await mf.dispatchFetch(origin+'/api/home',{method:'OPTIONS',headers:{Origin:pages,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'}});assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),pages);assert.ok(preflight.headers.get('access-control-allow-headers').includes('Authorization'));
 const denied=await mf.dispatchFetch(origin+'/api/home',{method:'OPTIONS',headers:{Origin:'https://other.example','Access-Control-Request-Method':'POST'}});assert.equal(denied.status,403);assert.equal(denied.headers.get('access-control-allow-origin'),null);
 const login=await mf.dispatchFetch(origin+'/api/auth',{method:'POST',headers:{Origin:pages,'Content-Type':'application/json','cf-connecting-ip':'203.0.113.99'},body:JSON.stringify({slot:2,password:'New-cottage#2026'})});assert.equal(login.status,200);assert.equal(login.headers.get('access-control-allow-origin'),pages);assert.equal(login.headers.get('set-cookie'),null);const token=(await login.json()).token;assert.match(token,/^[a-f0-9]{64}$/);
 const headers={Origin:pages,Authorization:'Bearer '+token};
 const home=await mf.dispatchFetch(origin+'/api/home',{headers});assert.equal(home.status,200);const data=await home.json();assert.equal(data.me.slot,2);assert.equal(data.state.pet.xp,20);
 const photo=await mf.dispatchFetch(origin+data.state.photos[0].url,{headers});assert.equal(photo.status,200);assert.equal(photo.headers.get('access-control-allow-origin'),pages);assert.equal(photo.headers.get('content-type'),'image/jpeg');
 const write=await mf.dispatchFetch(origin+'/api/home',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({id:crypto.randomUUID(),kind:'wish.add',payload:{id:crypto.randomUUID(),text:'在 GitHub 小屋一起看星星'}})});assert.equal(write.status,200);assert.ok((await write.json()).state.wishes.some(w=>w.text.includes('GitHub')));
 const outsider=await mf.dispatchFetch(origin+'/api/home',{headers:{Origin:'https://other.example',Authorization:'Bearer '+token}});assert.equal(outsider.status,401);assert.equal(outsider.headers.get('access-control-allow-origin'),null);
 const withoutOrigin=await mf.dispatchFetch(origin+'/api/home',{headers:{Authorization:'Bearer '+token}});assert.equal(withoutOrigin.status,401);
 const logout=await mf.dispatchFetch(origin+'/api/auth',{method:'DELETE',headers});assert.equal(logout.status,200);assert.equal((await mf.dispatchFetch(origin+'/api/home',{headers})).status,401);
});

test('complete archive is owner-only and preserves sealed letters and full pet without credential tables',async()=>{
 const denied=await get('/api/backup');assert.equal(denied.status,403);
 const partner=await get('/api/backup','bob');assert.equal(partner.status,403);
 const response=await get('/api/backup','alice');assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
 const archive=await response.json();assert.equal(archive.state.v,2);assert.ok(archive.state.letters.some(l=>l.text==='未来见'&&l.openDate==='2099-01-01'));assert.equal(archive.state.pet.xp,20);assert.ok(!('cooldowns' in archive.state.pet));assert.ok(archive.state.photos.length>0);
 assert.ok(!JSON.stringify(archive).includes('password_hash'));assert.ok(!JSON.stringify(archive).includes('token_hash'));
 const publicHome=await get('/api/home','alice');assert.ok((await publicHome.json()).state.letters.filter(l=>l.openDate==='2099-01-01').every(l=>l.text===''));
});

test('remember-device is opt-in, bounded to 30 days and logout revokes the token',async()=>{
 const pages='https://your-account.github.io',request={method:'POST',headers:{Origin:pages,'Content-Type':'application/json','cf-connecting-ip':'203.0.113.101'},body:JSON.stringify({slot:2,password:'New-cottage#2026',remember:true})};
 const response=await mf.dispatchFetch(origin+'/api/auth',request);assert.equal(response.status,200);const data=await response.json();assert.ok(data.expiresAt>Date.now()+29*86400000&&data.expiresAt<=Date.now()+30*86400000);const headers={Origin:pages,Authorization:'Bearer '+data.token};assert.equal((await mf.dispatchFetch(origin+'/api/home',{headers})).status,200);await mf.dispatchFetch(origin+'/api/auth',{method:'DELETE',headers});assert.equal((await mf.dispatchFetch(origin+'/api/home',{headers})).status,401);
});
test('owner preview restoration replaces pet and moods, preserves photos, and rejects stale revision',async()=>{
 const archive=await(await get('/api/backup','alice')).json(),before=await(await get('/api/home','alice')).json();archive.state.pet.xp=42;archive.state.moods={'2026-10-20':{1:'想你',2:'晴朗'}};
 const request=(revision,user='alice')=>mf.dispatchFetch(origin+'/api/restore',{method:'POST',headers:{...identity(user),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({confirmation:'恢复小屋',expectedRevision:revision,data:archive.state})});
 assert.equal((await request(before.revision,'bob')).status,403);const restored=await request(before.revision);assert.equal(restored.status,200);const result=await restored.json();assert.equal(result.state.pet.xp,42);assert.equal(result.state.moods['2026-10-20'][1],'想你');assert.equal(result.state.photos.length,before.state.photos.length);assert.ok(result.state.letters.some(l=>l.openDate==='2099-01-01'&&l.locked&&l.text===''));
 assert.equal((await request(before.revision)).status,409);const current=await(await get('/api/home','alice')).json();archive.state.pet.xp=-1;const invalid=await request(current.revision);assert.equal(invalid.status,400);assert.equal((await(await get('/api/home','alice')).json()).state.pet.xp,42);
});
test('one-time recovery works without ChatGPT, rotates codes, and revokes existing sessions',async()=>{
 const ownerHeaders={...identity('alice'),Origin:origin,'Content-Type':'application/json'};
 const denied=await mf.dispatchFetch(origin+'/api/recovery',{method:'POST',headers:{...identity('bob'),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({slot:2})});assert.equal(denied.status,403);
 const create=await mf.dispatchFetch(origin+'/api/recovery',{method:'POST',headers:ownerHeaders,body:JSON.stringify({slot:2})});assert.equal(create.status,200);const code=(await create.json()).code;assert.match(code,/^[2-9A-HJ-NP-Z]{12}$/);
 const login=await mf.dispatchFetch(origin+'/api/auth',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','cf-connecting-ip':'203.0.113.102'},body:JSON.stringify({slot:2,password:'New-cottage#2026',remember:true})});assert.equal(login.status,200);const oldCookie=login.headers.get('set-cookie').split(';')[0];
 const preflight=await mf.dispatchFetch(origin+'/api/recovery',{method:'OPTIONS',headers:{Origin:'https://your-account.github.io','Access-Control-Request-Method':'PUT','Access-Control-Request-Headers':'content-type'}});assert.equal(preflight.status,204);assert.ok(preflight.headers.get('access-control-allow-methods').includes('PUT'));
 const reset=codeValue=>mf.dispatchFetch(origin+'/api/recovery',{method:'PUT',headers:{Origin:'https://your-account.github.io','Content-Type':'application/json','cf-connecting-ip':'203.0.113.103'},body:JSON.stringify({slot:2,code:codeValue,password:'Rec123'})});
 const response=await reset(code.match(/.{4}/g).join(" - ").toLowerCase());assert.equal(response.status,200);const next=(await response.json()).code;assert.notEqual(next,code);assert.equal((await reset(code)).status,401);assert.equal((await mf.dispatchFetch(origin+'/api/home',{headers:{Cookie:oldCookie}})).status,401);
 const newLogin=await mf.dispatchFetch(origin+'/api/auth',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','cf-connecting-ip':'203.0.113.104'},body:JSON.stringify({slot:2,password:'Rec123'})});assert.equal(newLogin.status,200);assert.ok(!newLogin.headers.get('set-cookie').includes('Max-Age'));
 const archive=await(await get('/api/backup','alice')).json();assert.ok(!JSON.stringify(archive).includes(next));assert.ok(!JSON.stringify(archive).includes('code_hash'));
 const ownerReset=await mf.dispatchFetch(origin+'/api/passwords',{method:'POST',headers:ownerHeaders,body:JSON.stringify({slot:2,password:'Owner-reset-cottage#2026'})});assert.equal(ownerReset.status,200);assert.equal((await reset(next)).status,401);
});

test('daily answers persist in D1 but HTTP snapshots hide the other answer until both reply',async()=>{
 const answer=await post('alice','daily.answer',{answer:'第一位的私密答案'});assert.equal(answer.status,200);const first=await answer.json(),day=first.state.dailyPrompt.day;
 const login=await mf.dispatchFetch(origin+'/api/auth',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','cf-connecting-ip':'203.0.113.105'},body:JSON.stringify({slot:2,password:'Owner-reset-cottage#2026'})});assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
 const hidden=await mf.dispatchFetch(origin+'/api/home',{headers:{Cookie:cookie}});const other=await hidden.json();assert.equal(other.state.daily[day].answers[1],undefined);assert.equal(other.state.daily[day].revealed,false);
 const reply=await mf.dispatchFetch(origin+'/api/home',{method:'POST',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({id:crypto.randomUUID(),kind:'daily.answer',payload:{answer:'第二位的答案'}})});assert.equal(reply.status,200);const together=await reply.json();assert.equal(together.state.daily[day].revealed,true);assert.equal(together.state.daily[day].answers[1].text,'第一位的私密答案');assert.equal(together.state.daily[day].answers[2].text,'第二位的答案');
});

 test('malformed owner restore requests fail as client input without changing the room',async()=>{const before=await(await get('/api/home','alice')).json();for(const body of ['{','null','{}']){const result=await mf.dispatchFetch(origin+'/api/restore',{method:'POST',headers:{...identity('alice'),Origin:origin,'Content-Type':'application/json'},body});assert.equal(result.status,400)}const after=await(await get('/api/home','alice')).json();assert.equal(after.revision,before.revision)});


test('conditional polling omits unchanged content, requires authentication, and notices writes',async()=>{
 let view=await (await get('/api/home','alice')).json();assert.match(view.syncTag,/^[a-f0-9]{64}$/);
 let response=await get('/api/home?since='+view.syncTag,'alice');let data=await response.json();
 // A minute boundary intentionally refreshes time-dependent content.
 if(!data.unchanged){view=data;data=await(await get('/api/home?since='+view.syncTag,'alice')).json()}
 assert.equal(data.unchanged,true);assert.equal('state'in data,false);assert.equal(data.me.slot,1);assert.ok(Array.isArray(data.members));
 assert.equal((await get('/api/home?since='+view.syncTag)).status,401);
 const login=await mf.dispatchFetch(origin+'/api/auth',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','cf-connecting-ip':'203.0.113.106'},body:JSON.stringify({slot:2,password:'Owner-reset-cottage#2026'})});assert.equal(login.status,200);cookies.set('bob',login.headers.get('set-cookie').split(';')[0]);
 const bob=await(await get('/api/home?since='+view.syncTag,'bob')).json();assert.ok(bob.state);assert.notEqual(bob.syncTag,view.syncTag);
 const saved=await post('alice','wish.add',{id:crypto.randomUUID(),text:'新的期待'});assert.equal(saved.status,200);
 const changed=await(await get('/api/home?since='+view.syncTag,'alice')).json();assert.ok(changed.state.wishes.some(w=>w.text==='新的期待'));assert.notEqual(changed.syncTag,view.syncTag);
});

test('malformed JSON bodies return client errors without changing passwords or shared records',async()=>{
 const before=await(await get('/api/home','alice')).json();
 const tables=['member_passwords','home_sessions','recovery_codes'],counts=async()=>Promise.all(tables.map(async table=>(await db.prepare('SELECT COUNT(*) AS n FROM '+table).first()).n));
 const originalCounts=await counts(),failures=[];let address=180;
 for(const [route,method]of [['auth','POST'],['passwords','POST'],['recovery','POST'],['recovery','PUT'],['home','POST'],['restore','POST']]){
  for(const body of ['{','null','[]','"not-an-object"','42','true']){
   const response=await mf.dispatchFetch(origin+'/api/'+route,{method,headers:{...auth('alice'),Origin:origin,'Content-Type':'application/json','cf-connecting-ip':'203.0.113.'+address++},body});
   if(response.status!==400)failures.push({route,method,body,status:response.status});
  }
 }
 assert.deepEqual(await counts(),originalCounts);
 assert.equal((await(await get('/api/home','alice')).json()).revision,before.revision);
 assert.deepEqual(failures,[]);
});

test('optional album AI routes remain private and disabled when no provider is configured',async()=>{
 assert.equal((await get('/api/album-ai')).status,401);
 const status=await(await get('/api/album-ai','alice')).json();assert.equal(status.enabled,false);assert.equal(status.provider,'');
 const denied=await mf.dispatchFetch(origin+'/api/album-search',{method:'POST',headers:{...auth('alice'),Origin:'https://evil.test','Content-Type':'application/json'},body:JSON.stringify({query:'海边'})});assert.equal(denied.status,403);
 const disabled=await mf.dispatchFetch(origin+'/api/album-search',{method:'POST',headers:{...auth('alice'),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({query:'海边'})});assert.equal(disabled.status,503);
 const consent=await mf.dispatchFetch(origin+'/api/album-ai',{method:'POST',headers:{...auth('alice'),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({photoId:'fixture-photo'})});assert.equal(consent.status,400);
});

test('a partial readable export cannot replace sealed content through the restore endpoint',async()=>{
 const before=await (await get('/api/backup','alice')).json();
 const partial=await (await get('/api/home','alice')).json();
 partial.state.letters=partial.state.letters.filter(row=>!row.locked);
 const response=await mf.dispatchFetch(origin+'/api/restore',{method:'POST',headers:{...identity('alice'),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({confirmation:'恢复小屋',expectedRevision:before.revision,data:partial.state})});
 assert.equal(response.status,400);assert.match((await response.json()).error,/合并/);
 const after=await (await get('/api/backup','alice')).json();
 assert.equal(after.revision,before.revision);assert.deepEqual(after.state,before.state);
});
