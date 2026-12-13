const $=s=>document.querySelector(s), OLD_KEY='our-little-days-v1';
const {requestFailureMessage,photoNearViewport,createDraftStore}=LittleDaysHelpers;
const STANDALONE_MODE=window.LITTLE_DAYS_STANDALONE===true;
const API_ORIGIN=window.LITTLE_DAYS_API_ORIGIN||'',PAGES_MODE=!!API_ORIGIN,ownerSignIn=STANDALONE_MODE?'#':API_ORIGIN+'/signin-with-chatgpt?return_to=%2F';
const DEVICE_KEY='little-days-device-session:'+API_ORIGIN;let rememberedSession=null;try{const saved=JSON.parse(localStorage.getItem(DEVICE_KEY)||'null');if(saved&&saved.expiresAt>Date.now()&&/^[a-f0-9]{64}$/.test(saved.token))rememberedSession=saved;else localStorage.removeItem(DEVICE_KEY)}catch{}
let pagesToken=rememberedSession?.token||'';function forgetDevice(){pagesToken='';rememberedSession=null;try{localStorage.removeItem(DEVICE_KEY)}catch{}}
const photoCache=new Map();
function backendFetch(path,options={}){const headers=new Headers(options.headers||{});if(PAGES_MODE&&pagesToken)headers.set('Authorization','Bearer '+pagesToken);return fetch(API_ORIGIN+path,{...options,headers,credentials:PAGES_MODE?'omit':'same-origin'})}
function photoSource(id){return PAGES_MODE?(photoCache.get(id)?.url||'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'):'/api/photos/'+encodeURIComponent(id)}
let photoLoadRunning=false,photoLoadAgain=false;
const photoFailures=new Map();
// Keep visible photos plus a small, recently viewed buffer. The placeholder
// keeps the tile's dimensions and lets a later scroll request the photo again.
function trimPhotoCache(visible,images){
 const evicted=new Set();
 let count=0,bytes=0;
 for(const [id,entry] of [...photoCache].reverse()){
  if(!entry.url||visible.has(id))continue;
  if(++count<=16&&(bytes+=entry.bytes||0)<=12*1024*1024)continue;
  photoCache.delete(id);
  URL.revokeObjectURL(entry.url);
  evicted.add(id);
 }
 if(evicted.size)for(const img of images){
  if(evicted.has(img.dataset.photoId))img.src=photoSource(img.dataset.photoId);
 }
}

async function loadPagesPhotos(){
 if(!PAGES_MODE||!pagesToken||!ready||!document.body.dataset.roomPage)return;
 const ids=new Set(state.photos.map(p=>p.id));
 for(const id of photoFailures.keys())if(!ids.has(id))photoFailures.delete(id);
 for(const [id,p]of photoCache)if(!ids.has(id)){
  if(p.url)URL.revokeObjectURL(p.url);
  photoCache.delete(id);
 }
 if(photoLoadRunning){photoLoadAgain=true;return}
 const images=[...document.querySelectorAll('[data-photo-id]')];
 const visible=new Set(images.filter(img=>photoNearViewport(img,window.innerHeight)).map(img=>img.dataset.photoId));
 const waiting=[];
 for(const id of visible){
  if(!ids.has(id))continue;
  const entry=photoCache.get(id);
  if(entry){
   photoCache.delete(id);
   photoCache.set(id,entry);
  }else if(Date.now()>=(photoFailures.get(id)?.retryAt||0))waiting.push(id);
 }
 trimPhotoCache(visible,images);
 if(!waiting.length)return;
 const token=pagesToken;
 photoLoadRunning=true;
 let index=0;
 try{
  await Promise.all(Array.from({length:Math.min(3,waiting.length)},async()=>{
   while(index<waiting.length&&ready&&pagesToken===token){
    const id=waiting[index++];
    if(photoCache.has(id)||!state.photos.some(p=>p.id===id))continue;
    const entry={url:''};
    photoCache.set(id,entry);
    try{
     const result=await backendFetch('/api/photos/'+encodeURIComponent(id),{signal:AbortSignal.timeout(20000)});
     if(photoCache.get(id)!==entry)continue;
     if(result.status===401){showLogin('登录已过期，请重新回家。');return}
     if(!result.ok||!(result.headers.get('content-type')||'').startsWith('image/'))throw new Error('照片暂时未能读取');
     const blob=await result.blob();
     if(photoCache.get(id)!==entry)continue;
     entry.url=URL.createObjectURL(blob);
     entry.bytes=blob.size;
     photoFailures.delete(id);
     document.querySelectorAll('[data-photo-id]').forEach(img=>{
      if(img.dataset.photoId===id)img.src=entry.url;
     });
    }catch{
     if(photoCache.get(id)!==entry)continue;
     if(entry.url)URL.revokeObjectURL(entry.url);
     photoCache.delete(id);
     const count=(photoFailures.get(id)?.count||0)+1;
     photoFailures.set(id,{count,retryAt:Date.now()+Math.min(120000,12000*2**Math.min(count-1,4))});
    }
   }
  }));
 }finally{
  photoLoadRunning=false;
  if(photoLoadAgain){photoLoadAgain=false;queueMicrotask(loadPagesPhotos)}
 }
}
// Keep stable photo and card nodes across polls, so images and keyboard focus survive.
const renderedContent=new WeakMap();
function renderContent(selector,html){const el=$(selector);if(renderedContent.get(el)===html)return;el.innerHTML=html;renderedContent.set(el,html)}
window.addEventListener('little-days-page-change',loadPagesPhotos);
let photoScrollFrame=0;function schedulePhotoLoad(){if(!PAGES_MODE||!ready||photoScrollFrame)return;photoScrollFrame=requestAnimationFrame(()=>{photoScrollFrame=0;loadPagesPhotos()})}
window.addEventListener('scroll',schedulePhotoLoad,{passive:true});window.addEventListener('resize',schedulePhotoLoad,{passive:true});$('#modal').addEventListener('scroll',schedulePhotoLoad,{passive:true});

const empty=()=>({v:2,names:['你','我'],start:'',intro:'',stories:[],photos:[],wishes:[],letters:[],anniversaries:[],moods:{},pet:{name:'团团',kind:'cat',color:'cream',bornAt:Date.now(),updatedAt:Date.now(),fullness:75,happiness:80,energy:85,xp:0,sleepingUntil:0,careLog:[]}});
let state=empty(),me=null,members=[],revision=-1,ready=false,loginRequired=false,pending=0,polling=false,received=0,requestId=0,queue=Promise.resolve(),toastTimer;
let syncTag='',syncFailures=0,nextSyncAt=0;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const roleLabel=slot=>STANDALONE_MODE?((window.LittleDaysEntry?.identityNames||['成员一','成员二'])[Number(slot)-1]||'小屋成员'):Number(slot)===1?'成员一':Number(slot)===2?'成员二':'小屋成员';
const uid=()=>typeof crypto.randomUUID==='function'?crypto.randomUUID():Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const today=()=>new Date(Date.now()+8*3600e3).toISOString().slice(0,10);
const daynum=s=>Date.parse(s+'T00:00:00Z')/86400000;const fmt=s=>String(s??'').replaceAll('-','.');
function toast(msg){const spot=$('#modal').open?$('#modal'):document.body;spot.append?.($('#toast'));$('#toast').textContent=msg;$('#toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('visible'),3800)}
function status(text,error=false){$('#sync-status').textContent=text;$('#sync-refresh').classList.toggle('error',error)}
function resetRoomView() {
 sessionGeneration++;
 received=++requestId;
 revision=-1;
 syncTag='';
 ready=false;
 me=null;
 members=[];
 state=empty();
 albumLimit=12;
 globalThis.LittleDaysJournal?.reset();
 globalThis.LittleDaysAlbum?.reset();
 globalThis.LittleDaysDashboard?.clearCover();
 globalThis.LittleDaysSeasons?.reset();
 if(globalThis.LITTLE_DAYS_FEATURES_READY){
  calendarView=today().slice(0,7);
  calendarSelected='';
  roomPreview=null;
 }
 const dialog=$('#modal');
 if(dialog.open)dialog.close();
 dialog.dataset.busy='0';
 $('#modal-content').replaceChildren();
 $('#wish-input').value='';
 $('#toast').classList.remove('visible');
 for(const entry of photoCache.values())if(entry.url)URL.revokeObjectURL(entry.url);
 photoCache.clear();
 photoFailures.clear();
}
function showLogin(message='选择你的身份，输入密码就能回家。'){
 loginRequired=true;
 document.body.classList.add('home-locked');
 resetRoomView();
 if(PAGES_MODE)forgetDevice();
 $('#login-gate').hidden=false;
 $('#login-note').textContent=message;
}
function connection(message,login=false){const b=$('#connection-banner');b.hidden=false;b.replaceChildren();b.append(document.createTextNode(message));if(login){const a=document.createElement('a');a.href=ownerSignIn;a.target='_top';a.textContent=STANDALONE_MODE?'重新登录 →':'使用 ChatGPT 登录 →';if(STANDALONE_MODE)a.onclick=e=>{e.preventDefault();showLogin()};b.append(a)}}
let sessionGeneration=0;
function sessionChanged(){return Object.assign(new Error('登录身份已变化，请重新操作。'),{stale:true})}
function connectionProblem(message){const e=new Error(message);e.connection=true;return e}
async function api(path,options={}){
 const generation=sessionGeneration;
 let res;try{res=await backendFetch(path,{...options,cache:'no-store',signal:AbortSignal.timeout(20000)})}catch(error){if(generation!==sessionGeneration)throw sessionChanged();throw connectionProblem(requestFailureMessage(error))}
 if(generation!==sessionGeneration)throw sessionChanged();
 const type=res.headers.get('content-type')||'';
 if(!type.includes('application/json')){
  if(res.status===403)throw connectionProblem('小屋入口拒绝了这次访问，可能是平台安全防护拦截。密码尚未验证，请检查连接后重试。');
  throw connectionProblem('小屋接口暂时没有返回正常内容，可能是入口登录页或服务异常。请检查连接后重试。');
 }
 let data;try{data=await res.json()}catch{throw connectionProblem('小屋返回的内容不完整，请重新检查连接。')}
 if(generation!==sessionGeneration)throw sessionChanged();
 if(!res.ok){const e=new Error(data.error||'连接没有成功，请重试。');e.status=res.status;if(res.status===401&&path!=='/api/auth'&&!(path==='/api/recovery'&&options.method==='PUT'))showLogin(data.error);throw e}return data;
}
function showConnectionRetry(visible){$('#login-retry').hidden=!visible}

function accept(data,seq){
 if(seq<received||data.revision<revision)return;
 if(ready&&me?.slot&&data.me?.slot!==me.slot){
  resetRoomView();
  if(!data.state){showLogin('身份已变化，请重新登录。');return}
 }
 if(data.identityNames&&typeof window!=='undefined')window.LittleDaysEntry?.applyNames(data.identityNames);
 received=Math.max(received,seq);if(data.state)state=data.state;me=data.me;members=data.members;revision=data.revision;syncTag=data.syncTag||'';syncFailures=0;nextSyncAt=0;ready=true;loginRequired=false;
 document.body.classList.remove('home-locked');$('#login-gate').hidden=true;$('#connection-banner').hidden=true;showConnectionRetry(false);status('云端已同步');$('#sync-refresh').title='最近同步：'+new Date().toLocaleTimeString('zh-CN');
 if(data.unchanged){renderMemberStatus();loadPagesPhotos();return}
 const viewer=$('#modal').open&&$('.photo-viewer > img');
 if(viewer?.dataset?.photoId&&!state.photos.some(row=>row.id===viewer.dataset.photoId)){
  close();
  toast('这张照片已经移除。');
 }
 render();
}
async function sync(force=false){
 if(polling||pending||loginRequired||(!force&&Date.now()<nextSyncAt))return;
 polling=true;const id=++requestId;
 try{accept(await api('/api/home'+(ready&&syncTag?'?since='+encodeURIComponent(syncTag):'')),id)}
 catch(e){if(e.stale)return;status(e.status===401?'请先登录':'暂未连接',true);if(e.status!==401){syncFailures++;nextSyncAt=Date.now()+Math.min(120000,12000*2**Math.min(syncFailures,4));connection(e.message+' 连接恢复后会继续同步。');if(!ready){$('#login-note').textContent=e.message;showConnectionRetry(true)}}}
 finally{polling=false}
}
async function refreshNow(){const seq=++requestId;accept(await api('/api/home'),seq)}

function mutate(kind,payload){
 const op={id:uid(),kind,payload},generation=sessionGeneration;
 const task=queue.then(async()=>{
  if(!ready||generation!==sessionGeneration)throw sessionChanged();
  pending++;status('正在收藏…');
  const seq=++requestId;
  try{
   const options={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(op)};
   let result;
   try{result=await api('/api/home',options)}
   catch(err){
    if(err.status||err.stale||generation!==sessionGeneration)throw err;
    result=await api('/api/home',options);
   }
   accept(result,seq);
   if(generation!==sessionGeneration)throw sessionChanged();
   if(kind.endsWith('.add'))globalThis.LittleDaysJournal?.reveal(kind,payload.id);
   return true;
  }catch(e){
   if(e.status===409 && payload.expected && !kind.endsWith('.remove'))e.editConflict={kind,payload};
   if(generation===sessionGeneration)status('保存未完成',true);
   throw e;
  }finally{pending--}
 });
 queue=task.catch(()=>{});
 return task;
}
function close(){if($('#modal').dataset.busy==='1'){toast('正在整理或恢复，请稍候。');return}$('#modal').close()}function modal(title,html=''){$('#modal-title').textContent=title;$('#modal-content').innerHTML=html;$('#modal').showModal();$('#modal').scrollTop=0}
function formSnapshot(form){return JSON.stringify([...new FormData(form)].map(([key,value])=>[key,typeof value==='string'?value:{name:value.name,size:value.size,lastModified:value.name?value.lastModified:0}]))}
function unsavedModalForm(){const f=$('#active-form');return $('#modal').open&&f&&(f.dataset.saving==='1'||f.dataset.reviewed==='1'||formSnapshot(f)!==f.dataset.original)}
function requestModalClose(){const f=$('#active-form');if($('#modal').dataset.busy==='1'||f?.dataset.saving==='1'){toast('正在保存或整理，请稍候。');return false}if(unsavedModalForm()&&!confirm('内容还没有保存，确定放下这次编辑吗？'))return false;close();return true}
$('#modal').addEventListener('cancel',e=>{e.preventDefault();requestModalClose()});$('#close-modal').onclick=requestModalClose;$('#modal').addEventListener('click',e=>{if(e.target===$('#modal')){const r=$('#modal').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)requestModalClose()}});
window.addEventListener('beforeunload',e=>{if(unsavedModalForm()){e.preventDefault();e.returnValue=''}});
function field(label,name,type='text',value='',extra=''){return `<label class="form-field">${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`}
function form(html,onSubmit,draftKind=''){
 $('#modal-content').innerHTML=`<form id="active-form">${html}<div class="form-error" role="alert" hidden></div><div class="form-actions"><button type="button" class="outline" id="cancel">取消</button><button class="primary" type="submit">好好收藏 ♡</button></div></form>`;
 $('#cancel').onclick=requestModalClose;
 const activeForm=$('#active-form'),error=activeForm.querySelector('.form-error');
 activeForm.dataset.original=formSnapshot(activeForm);
 if(draftKind)attachDraft(activeForm,draftKind);
 activeForm.onsubmit=async e=>{
  e.preventDefault();
  if(activeForm.dataset.saving==='1'||activeForm.reviewPending?.())return;
  if($('#modal').dataset.busy==='1'){toast('正在整理文件，请稍候再保存。');return}
  const btn=e.submitter||activeForm.querySelector('[type=submit]');
  activeForm.dataset.saving='1';btn.disabled=true;error.hidden=true;
  const submitted=formSnapshot(activeForm);
  try{await onSubmit(new FormData(activeForm));activeForm.clearDraft?.()}
  catch(err){
   if(activeForm.isConnected&&$('#modal').open){
    error.textContent=err.message||'没有保存成功，请重试。';error.hidden=false;
    if(err.editConflict)await globalThis.LittleDaysReview?.compare(activeForm,error,err.editConflict,submitted);
    if(activeForm.isConnected)error.scrollIntoView({block:'nearest'});
   }
  }finally{activeForm.dataset.saving='0';btn.disabled=false}
 };
}
function needReady(){if(ready)return true;toast('请先登录并连接云端小屋。');return false}
function nextAnnual(date) {
 const now=today(), year=Math.max(Number(date.slice(0,4)),Number(now.slice(0,4)));
 let next=annualOccurrence(date,year);
 if(next<now)next=annualOccurrence(date,year+1);
 return {date:next,days:daynum(next)-daynum(now)};
}
// The first recorded day is inclusive. Always derive leap-day occurrences
// from the original date, so a February 28 fallback never becomes permanent.
function annualOccurrence(date,year) {
 const candidate=String(year).padStart(4,'0')+date.slice(4);
 if(candidate<date)return '';
 return candidate.endsWith('-02-29') && (year%4 || (!(year%100) && year%400))
   ? candidate.slice(0,-2)+'28' : candidate;
}
function upcomingAnniversaries(){
 const rows=[...state.anniversaries];
 if(state.start)rows.push({id:'start',title:'我们的恋爱纪念日',date:state.start});
 return rows.map(row=>({...row,original:row.date,...nextAnnual(row.date)})).sort((a,b)=>a.days-b.days);
}
function renderMemberStatus(){
 renderContent('#member-status',members.length?[1,2].map(slot=>{const m=members.find(x=>x.slot===slot);return `<span><i class="${m?.online?'online':''}"></i>${esc(state.names[slot-1])}${slot===me?.slot?'（我）':m?.joined?'':' · 等待入住'}</span>`}).join(''):'<span>登录后，就能把回忆同步到这里。</span>');
}
let albumMonth='',albumLimit=12;
function albumPhotos(){return typeof LittleDaysAlbum!=='undefined'?LittleDaysAlbum.filter(state.photos,albumMonth):state.photos.filter(p=>!albumMonth||new Date(p.created_at+8*3600e3).toISOString().startsWith(albumMonth))}
function renderAlbum(){
 const months=[...new Set(state.photos.filter(p=>Number.isFinite(p.created_at)).map(p=>new Date(p.created_at+8*3600e3).toISOString().slice(0,7)))].sort().reverse();
 if(albumMonth&&!months.includes(albumMonth)){albumMonth='';albumLimit=12}
 renderContent('#album-month','<option value="">全部回忆</option>'+months.map(month=>`<option value="${month}">${month.replace('-',' 年 ')} 月</option>`).join(''));$('#album-month').value=albumMonth;
 globalThis.LittleDaysPhotos?.update();
 const photos=albumPhotos(),shown=photos.slice(0,albumLimit);
 $('#album-count').textContent=photos.length?`${Math.min(albumLimit,photos.length)} / ${photos.length} 张回忆`:state.photos.length?'没有符合当前搜索或筛选的照片':'等你收藏第一张回忆';$('#album-count').textContent+=' · 可收藏 2,000 张';
 $('#album-more').hidden=shown.length>=photos.length;
 if(typeof LittleDaysAlbum!=='undefined')LittleDaysAlbum.renderTools();
 renderContent('#photo-list','<article class="photo-item album-add-tile"><button type="button" class="photo-empty" data-upload aria-label="继续添加照片"><span>＋</span><small>继续添加照片 · 可多选</small></button><p>让回忆慢慢装满这里</p></article>'+shown.map(p=>`<article class="photo-item has-photo"><button type="button" class="photo-open" data-view-photo="${esc(p.id)}" aria-label="查看大图：${esc(p.caption||'我们的回忆')}"><img data-photo-id="${esc(p.id)}" src="${photoSource(p.id)}" alt="${esc(p.caption||'我们的回忆')}" loading="lazy" decoding="async"></button><p>${esc(p.caption||'和你在一起的某一天。')}</p>${globalThis.LittleDaysPhotos?.badge(p.id)||''}${p.ai?`<p class="album-tags">${esc(p.ai.category)} · ${p.ai.tags.slice(0,3).map(esc).join(' · ')}</p>`:''}<button class="remove" data-remove-photo="${esc(p.id)}" aria-label="删除照片">移除</button></article>`).join(''));
}
$('#album-month').onchange=e=>{albumMonth=e.target.value;albumLimit=12;renderAlbum();loadPagesPhotos()};
$('#album-more').onclick=()=>{albumLimit+=12;renderAlbum();loadPagesPhotos()};
function viewPhoto(id){
 let photos=albumPhotos();let index=photos.findIndex(p=>p.id===id);if(index<0||!needReady())return;
 const draw=()=>{
  const target=photos[index].id,live=new Set(state.photos.map(row=>row.id));
  photos=photos.filter(row=>live.has(row.id));
  if(!photos.length){close();return}
  const current=photos.findIndex(row=>row.id===target);
  index=current<0?Math.min(index,photos.length-1):current;
  const p=photos[index];modal('这一刻，想和你再看一遍',`<div class="photo-viewer"><img data-photo-id="${esc(p.id)}" src="${photoSource(p.id)}" alt="${esc(p.caption||'我们的回忆')}"><p>${esc(p.caption||'和你在一起的某一天。')}</p>${p.ai?`<p class="photo-ai-description">AI 描述：${esc(p.ai.description)}</p>`:''}<div class="photo-viewer-nav"><button type="button" class="outline" id="photo-previous" ${index===0?'disabled':''}>← 上一张</button><span>${index+1} / ${photos.length}</span><button type="button" class="outline" id="photo-next" ${index===photos.length-1?'disabled':''}>下一张 →</button></div><div class="photo-viewer-actions"><button id="use-cover" class="outline" type="button">设为我的小屋封面</button><small>仅限本浏览器 · 登录后可见</small></div></div>`);$('#use-cover').onclick=()=>LittleDaysDashboard.chooseCover(p.id);$('#photo-previous').onclick=()=>{if(index>0){index--;draw()}};$('#photo-next').onclick=()=>{if(index<photos.length-1){index++;draw()}};globalThis.LittleDaysPhotos?.attach(p.id);globalThis.LittleDaysDashboard?.bindSwipe();loadPagesPhotos()};
 draw();const keyboard=e=>{if(!$('#modal').open||!$('#photo-next'))return;if(e.key==='ArrowLeft'&&index>0){e.preventDefault();index--;draw()}if(e.key==='ArrowRight'&&index<photos.length-1){e.preventDefault();index++;draw()}};$('#modal').addEventListener('keydown',keyboard);$('#modal').addEventListener('close',()=>$('#modal').removeEventListener('keydown',keyboard),{once:true});
}
function attachDraft(activeForm,kind){
 if(!me?.slot)return;
 let store;try{store=createDraftStore(localStorage,API_ORIGIN+':'+me.slot)}catch{return}
 const saved=store.read(kind),box=document.createElement('section');let waitingForDraft=!!saved;box.className='draft-box';
 box.innerHTML='<label class="draft-choice"><input type="checkbox" id="keep-draft"> 在这台私人设备保留草稿</label><p class="form-help">仅保留这份未发送的文字，7 天后过期；不会同步给对方。共享设备请勿勾选。</p><div class="draft-actions">'+(saved?'<button type="button" class="text-button" id="restore-draft">恢复上次草稿 ↗</button>':'')+'<button type="button" class="text-button" id="clear-draft">清除本机草稿</button></div><p class="draft-status" role="status">'+(saved?'这里有一份尚未发送的草稿。':'')+'</p>';
 activeForm.querySelector('.form-actions').before(box);const toggle=box.querySelector('input'),note=box.querySelector('.draft-status');
 const save=()=>{if(!toggle.checked||waitingForDraft)return;const ok=store.write(kind,Object.fromEntries(new FormData(activeForm)));note.textContent=ok?'草稿已留在本设备，尚未发送。':'此浏览器无法保存草稿，请先复制文字再离开。'};
 activeForm.addEventListener('input',event=>{if(event.target!==toggle)save()});toggle.onchange=()=>{if(toggle.checked&&waitingForDraft){toggle.checked=false;note.textContent='请先恢复或清除上次草稿，再保存这次编辑。';return}if(toggle.checked)save();else{store.remove(kind);note.textContent='已关闭本机草稿保存。'}};
 box.querySelector('#clear-draft').onclick=()=>{waitingForDraft=false;store.remove(kind);toggle.checked=false;box.querySelector('#restore-draft')?.remove();note.textContent='已清除本机草稿，当前输入的文字仍保留。'};
 if(saved)box.querySelector('#restore-draft').onclick=()=>{if(formSnapshot(activeForm)!==activeForm.dataset.original&&!confirm('恢复草稿会替换当前输入的内容，确定继续吗？'))return;waitingForDraft=false;toggle.checked=true;for(const [name,value]of Object.entries(saved)){const input=activeForm.elements.namedItem(name);if(input)input.value=value}save();box.querySelector('#restore-draft')?.remove()};
 activeForm.clearDraft=()=>{if(!waitingForDraft)store.remove(kind)};activeForm.dataset.original=formSnapshot(activeForm);
}
function render(){
 $('#couple-name').textContent=state.names.join(' & ');$('#edit-names').textContent=state.start?'修改纪念日 →':'设置第一天 →';
 const elapsed=state.start?Math.max(1,daynum(today())-daynum(state.start)+1):null;
 $('#days').innerHTML=elapsed?elapsed+'<small> 天</small>':'';$('#since').textContent=state.start?'从 '+fmt(state.start)+' 开始':'写下在一起的第一天，开启纪念日倒数。';
 $('#intro').textContent=state.intro||'一起吃过的饭、看过的落日，都值得被好好收藏。';
 const next=upcomingAnniversaries()[0];
 renderContent('#anniversary-content',next?`<div><span>${esc(next.title)}</span><p>${fmt(next.date)} ${next.id!=='start'?`<button class="text-button" data-edit-anniversary="${esc(next.id)}" aria-label="编辑纪念日">编辑</button>`:''}</p></div><strong>${next.days===0?'今天':next.days}${next.days===0?'':'<small>天后</small>'}</strong>`:'<div><span>把重要的日子，放在心上。</span><p>从第一个纪念日开始记录</p></div>');
 const moods=state.moods[today()]||{},mine=moods[me?.slot],other=moods[me?.slot===1?2:1];document.querySelectorAll('[data-mood]').forEach(b=>{b.classList.toggle('selected',b.dataset.mood===mine);b.setAttribute('aria-pressed',String(b.dataset.mood===mine))});$('#mood-note').textContent=mine?`我的心情：${mine} · 已同步 ♡`:'今天，还没有留下你的心情。';$('#partner-mood').textContent=other?`${state.names[me?.slot===1?1:0]}今天：${other}`:'也给对方，留一点表达的空间。';
 globalThis.LittleDaysJournal?.render();
 globalThis.LittleDaysDashboard?.render();
 globalThis.LittleDaysSeasons?.render();
 renderAlbum();
 renderMemberStatus();
 renderPet();loadPagesPhotos();renderBackupReminder();checkMigration();if(typeof renderTogether==='function'&&window.LITTLE_DAYS_FEATURES_READY)renderTogether();
}
function petArt(p){return LittleDaysPetView.art(p)}
let petLook='';function renderPet(){
 const original=state.pet;if(!original)return;const now=Date.now(),p=LittleDaysPetView.project(original,now),growth=LittleDaysPetView.currentStage(p),stage=growth.current.shape,motion=LittleDaysPetView.motion(p,now),character=$('#pet-character');
 $('#pet-name').textContent=p.name;$('#pet-level').textContent=`Lv. ${Math.floor(p.xp/100)+1} · ${growth.current.name}`;
 $('#pet-age').textContent=`住进小屋的第 ${Math.max(1,Math.floor((now-p.bornAt)/86400000)+1)} 天 · 成长值 ${p.xp}${growth.next?' / '+growth.next.start+' · 距离'+growth.next.name+'还差 '+(growth.next.start-p.xp):' · 继续积累陪伴'}`;
 renderContent('#pet-stats',[['饱饱的',p.fullness],['开心值',p.happiness],['小电量',p.energy]].map(([t,v])=>`<div class="pet-stat"><div><span>${t}</span><span>${Math.round(v)}%</span></div><div class="meter" role="meter" aria-label="${t}" aria-valuenow="${Math.round(v)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${v}%"></i></div></div>`).join(''));
 const look=JSON.stringify([p.name,growth.current]);if(look!==petLook){character.innerHTML=petArt(p);petLook=look}character.dataset.stage=stage;character.dataset.state=motion;character.classList.toggle('sleeping',motion==='sleep');
 $('#pet-bubble').textContent=({sleep:'呼噜呼噜……还有 '+Math.ceil((p.sleepingUntil-now)/1000)+' 秒睡醒，小电量正在恢复。',feed:'啊呜啊呜，好香的小零食！',play:'追上小球啦！一起再跑一圈～',pet:'蹭蹭你的手，最喜欢温柔的摸摸。',duet:'两个人都在，开心得转圈圈 ♡',tired:'有一点困，想盖好被子睡一觉。',hungry:'肚子咕噜咕噜，想要一点好吃的。',lonely:'想你们啦，来摸摸我或陪我玩吧。',idle:'等你们回来，陪我待一会儿 ♡'})[motion];
 const counts={feed:0,play:0,pet:0,sleep:0,duet:0};for(const l of p.careLog)if(l.action in counts)counts[l.action]++;const favorite=Object.entries(counts).sort((a,b)=>b[1]-a[1])[0];
 $('#pet-personality').textContent=favorite[1]?({feed:'贪吃的小甜心 · 最爱你们投喂的小零食',play:'活泼的小冒险家 · 最爱和你们玩耍',pet:'黏人的小棉花 · 最爱轻轻的摸摸',sleep:'安静的小暖炉 · 最爱安心睡在你们身边',duet:'幸福的小跟班 · 最爱两个人一起陪伴'}[favorite[0]]):'性格正在萌芽，陪伴会慢慢留下痕迹。';
 $('#pet-duet').textContent=p.duet&&now-p.duet.at<300000?(p.duet.slot===me?.slot?'♡ 已邀请，等另一位回应（5分钟内）':'♡ 回应邀请，一起陪它玩'):'♡ 两个人一起陪它玩';$('#pet-duet').disabled=motion==='sleep';
 document.querySelectorAll('[data-care]').forEach(button=>{const action=button.dataset.care,last=p.careLog.find(l=>l.slot===me?.slot&&l.action===action),left=last?Math.ceil((last.at+20000-now)/1000):0;button.disabled=petCareBusy||(motion==='sleep'&&action!=='pet')||left>0;button.title=left>0?'再等 '+left+' 秒':motion==='sleep'&&action!=='pet'?'正在睡觉，睡醒后再来吧':''});
 document.querySelectorAll('.room-resident').forEach(el=>{el.dataset.state=motion;el.classList.toggle('sleeping',motion==='sleep')});
 const log=p.careLog[0];$('#pet-last-care').textContent=log?`${log.actor}${careWords[log.action]} · ${relative(log.at)}`:'第一份照顾，等你们一起开始。';
}
let petCareBusy=false;
setInterval(()=>{if(ready&&!document.hidden&&document.body.dataset.roomPage==='pet')renderPet()},1000);
const careWords={feed:'给了它一份小零食',play:'陪它玩了一会儿',pet:'轻轻摸了摸它',sleep:'帮它盖好了小被子',duet:'一起陪它玩了双人小游戏'};function relative(t){const m=Math.max(0,Math.floor((Date.now()-t)/60000));return m<1?'刚刚':m<60?`${m} 分钟前`:m<1440?`${Math.floor(m/60)} 小时前`:new Date(t).toLocaleDateString('zh-CN')}
$('#pet-settings').onclick=()=>{
 if(!needReady())return;modal('一起设计宠物与成长阶段');
 const option=(v,label,current)=>`<option value="${v}" ${v===current?'selected':''}>${label}</option>`;
 const row=(s,i)=>`<fieldset class="pet-stage-editor" data-stage-row><legend>成长阶段 ${i+1}</legend><div class="pet-stage-preview" aria-label="阶段外观预览"></div>${field('阶段名称','stageName','text',s.name,'required maxlength="12"')}${field('从多少成长值开始','stageStart','number',s.start,'required min="0" max="100000000" step="1"')}<label class="form-field">动物<select name="stageKind">${option('cat','小猫',s.kind)}${option('bunny','小兔',s.kind)}</select></label><label class="form-field">体型<select name="stageShape">${option('baby','幼小',s.shape)}${option('young','少年',s.shape)}${option('grown','成年',s.shape)}</select></label><label class="form-field">毛色<input name="stageColor" type="color" value="${esc(s.color)}"></label><label class="form-field">装扮与服装<select name="stageAccessory">${option('default','阶段默认',s.accessory)}${option('none','不佩戴',s.accessory)}${option('bow','蝴蝶结',s.accessory)}${option('star','小星星',s.accessory)}${option('sweater','莓果毛衣',s.accessory)}${option('sailor','海风水手服',s.accessory)}${option('cape','星夜披风',s.accessory)}</select></label><button type="button" class="outline" data-remove-stage>移除此阶段</button></fieldset>`;
 const initial=LittleDaysPetView.stagesFor(state.pet);
 const expected={name:state.pet.name,petKind:state.pet.kind,color:state.pet.color,stages:state.pet.stages?.map(stage=>({...stage}))??null};
 form(field('宠物名字','name','text',state.pet.name,'required maxlength="12"')+'<p class="form-help">两人共享 2 至 5 个阶段，成长值从 0 依次增加。修改会保留成长和日记。若对方已改动设计，保存时会提醒你。</p><div id="pet-stage-list">'+initial.map(row).join('')+'</div><button type="button" class="outline" id="add-pet-stage">添加成长阶段</button>',async d=>{
   const names=d.getAll('stageName'),starts=d.getAll('stageStart'),kinds=d.getAll('stageKind'),shapes=d.getAll('stageShape'),colors=d.getAll('stageColor'),accessories=d.getAll('stageAccessory');
   const stages=names.map((name,i)=>({name,start:Number(starts[i]),kind:kinds[i],shape:shapes[i],color:colors[i],accessory:accessories[i]}));
   await mutate('pet.settings',{name:d.get('name'),petKind:expected.petKind,color:expected.color,stages,expected});close();toast('宠物形象与成长阶段已同步 ♡');
 });
 const list=$('#pet-stage-list'),active=$('#active-form');
 const preview=()=>{
  let previous=-1;
  list.querySelectorAll('[data-stage-row]').forEach((el,i)=>{
   el.querySelector('legend').textContent='成长阶段 '+(i+1);
   const start=el.querySelector('[name="stageStart"]');
   start.readOnly=i===0;
   if(start.readOnly)start.value='0';
   start.min=String(previous+1);
   start.setCustomValidity(!start.readOnly&&start.value!==''&&Number(start.value)<=previous?'成长值要高于上一阶段。':'');
   previous=Number(start.value);
   const get=name=>el.querySelector(`[name="${name}"]`).value;
   const look={name:get('stageName'),start:0,kind:get('stageKind'),shape:get('stageShape'),color:get('stageColor'),accessory:get('stageAccessory')};
   const picture=el.querySelector('.pet-stage-preview');
   const key=[look.kind,look.shape,look.color,look.accessory].join('/');
   if(picture.previewKey!==key){
    picture.previewKey=key;
    picture.innerHTML=LittleDaysPetView.art({...state.pet,name:active.elements.namedItem('name').value,xp:0,stages:[look]});
   }
   el.querySelector('[data-remove-stage]').disabled=list.children.length<=2;
  });
  $('#add-pet-stage').disabled=list.children.length>=5||previous>=100000000;
 };
 active.addEventListener('input',preview);active.addEventListener('change',preview);
 list.addEventListener('click',e=>{const button=e.target.closest('[data-remove-stage]');if(button&&list.children.length>2){button.closest('[data-stage-row]').remove();preview()}});
 $('#add-pet-stage').onclick=()=>{if(list.children.length>=5)return;const last=list.lastElementChild;const next=Math.min(100000000,Number(last.querySelector('[name="stageStart"]').value||0)+200);list.insertAdjacentHTML('beforeend',row({name:'新阶段',start:next,kind:'cat',shape:'grown',color:'#e9c49a',accessory:'default'},list.children.length));preview()};preview();
 const rebuild=globalThis.LittleDaysStudio?.attach(list,active,state.pet.xp);
 active.replaceStages=stages=>{
  list.innerHTML=stages.map(row).join('');
  preview();
  rebuild?.();
 };
};
$('#care-history').onclick=()=>{const logs=state.pet.careLog;modal('两个人的照顾日记',logs.length?logs.map(l=>`<div class="care-log">♡ ${esc(l.actor)}${careWords[l.action]}<small>${new Date(l.at).toLocaleString('zh-CN')} · 一点点陪伴，一起长大</small></div>`).join(''):'<p class="pet-help">还没有照顾记录。第一份小零食，第一下摸摸，都值得记下来。</p>')};
document.querySelectorAll('[data-care]').forEach(b=>b.onclick=async()=>{if(!needReady()||petCareBusy)return;petCareBusy=true;renderPet();try{await mutate('pet.care',{action:b.dataset.care});toast(b.dataset.care==='sleep'?'盖好小被子，让它安心睡一会儿 ♡':`${state.pet.name}收到了你的小小心意 ♡`)}catch(e){toast(e.message)}finally{petCareBusy=false;renderPet()}});
function editSettings(){
 if(!needReady())return;
 const expected={names:[...state.names],start:state.start,intro:state.intro};
 modal('布置我们的小屋');form(field(roleLabel(1)+'的名字','name1','text',state.names[0],'required maxlength="15"')+field(roleLabel(2)+'的名字','name2','text',state.names[1],'required maxlength="15"')+field('在一起的第一天','start','date',state.start,`max="${today()}"`)+field('首页的一句话','intro','text',state.intro,'maxlength="100" placeholder="一起吃过的饭、看过的落日……"')+'<p class="form-help">这些内容会同步到你们的云端小屋。两人各自的心情，会分开记录。</p>',async d=>{await mutate('settings',{expected,names:[d.get('name1'),d.get('name2')],start:d.get('start'),intro:d.get('intro')});close();toast('小屋更像你们的家了 ♡')});const div=document.createElement('div');div.className='backup-actions';div.innerHTML='<button class="outline" id="export">导出可读回忆 ↓</button><button class="outline" id="full-backup">下载完整备份 ↓</button><button class="outline" id="import">导入回忆 ↑</button><button class="outline" id="show-account">双人设置 ↗</button>';$('#modal-content').append(div);$('#export').onclick=exportData;$('#full-backup').onclick=fullBackupInfo;$('#import').onclick=importData;$('#show-account').onclick=()=>{if(requestModalClose())accountInfo()};if(STANDALONE_MODE)window.LittleDaysEntry?.attachSettings();globalThis.LittleDaysDashboard?.settings()}
$('#memory-open').onclick=()=>globalThis.LittleDaysJournal?.search();
$('#settings').onclick=editSettings;$('#edit-names').onclick=editSettings;
const logoutHome=async()=>{try{await api('/api/auth',{method:'DELETE'});const external=me?.loginMethod==='chatgpt';forgetDevice();showLogin('已退出登录。');if(external){location.assign(new URL('/signout-with-chatgpt?return_to=%2F',location.origin).href)}else location.reload()}catch(e){toast(e.message)}};
function accountInfo(){modal('两个人，一个小小的家',`<p class="form-help">各自选择自己的身份、输入密码，就能回到同一个小屋。当前身份：${esc(roleLabel(me?.slot))}。</p><div class="account-card">${esc(state.names[0])} & ${esc(state.names[1])}<span>照片、留言、心情和宠物成长，共同保存在云端。</span></div><p class="form-help">换设备时，用同一个身份和密码登录即可。忘记密码可使用提前保存的个人恢复码；也可以请管理员在小屋设置中重设。</p><p class="form-help">小屋约每 12 秒自动同步一次；返回页面时也会同步。</p><div class="backup-actions">${me?.canManagePasswords?'<button class="outline" id="manage-passwords">密码与恢复码 ♡</button>':STANDALONE_MODE?'<p class="form-help">请管理员登录后设置密码和恢复码。</p>':`<a class="outline" href="${ownerSignIn}" target="_top">管理员设置密码 ↗</a>`}</div><div class="backup-actions"><button class="outline" id="account-backup">下载完整备份 ↓</button></div><div class="account-links"><button id="copy-home" class="text-button">复制小屋链接 ↗</button><button id="home-logout" class="text-button">退出登录</button></div>`);$('#account-backup').onclick=fullBackupInfo;$('#copy-home').onclick=async()=>{try{await navigator.clipboard.writeText(new URL('./',location.href).href);toast('链接已复制，告诉对方对应的身份和密码即可')}catch{toast('请复制浏览器地址栏里的小屋链接')}};if($('#manage-passwords'))$('#manage-passwords').onclick=()=>{close();managePasswords()};$('#home-logout').onclick=logoutHome}$('#account-info').onclick=accountInfo;
async function managePasswords(){if(!me?.canManagePasswords)return;modal('为两个人设置小屋密码','<p class="form-help">正在打开密码设置……</p>');try{const data=await api('/api/passwords');$('#modal-content').innerHTML='<p class="form-help">独属于我们的密码，打开我们的日常。为两个人分别设置密码，回家时选择自己的身份即可。</p>'+[1,2].map(slot=>`<div class="key-person"><div><strong>${esc(roleLabel(slot))} · ${esc(state.names[slot-1])}${slot===me.slot?'（我）':''}</strong><small>${data.passwords.some(x=>x.slot===slot)?'已经设置登录密码':'还没有设置密码'}</small></div><button class="outline" data-set-password="${slot}">${data.passwords.some(x=>x.slot===slot)?'修改密码':'设置密码'} ↗</button><button class="text-button" data-recovery-slot="${slot}">生成 / 更换 12 位恢复码</button></div>`).join('')+'<p class="form-help">恢复码只显示一次，每次使用后会更新，请各自私下保存。修改密码会退出对应身份之前的登录，回忆和宠物都会保留。</p>';document.querySelectorAll('[data-set-password]').forEach(b=>b.onclick=()=>passwordForm(Number(b.dataset.setPassword)));document.querySelectorAll('[data-recovery-slot]').forEach(b=>b.onclick=()=>generateRecoveryCode(Number(b.dataset.recoverySlot)))}catch(e){$('#modal-content').textContent=e.message}}
function passwordForm(slot){close();modal(roleLabel(slot)+' · '+state.names[slot-1]+'的密码');form(field('新的登录密码','password','password','','required minlength="6" maxlength="128" autocomplete="new-password"')+field('再输入一次','confirmation','password','','required minlength="6" maxlength="128" autocomplete="new-password"')+'<p class="form-help">至少 6 个字符。修改后，对应身份之前的登录会退出；回忆和宠物继续保留。</p>',async d=>{if(d.get('password')!==d.get('confirmation'))throw new Error('两次密码不一样，请再确认一下。');await api('/api/passwords',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({slot,password:d.get('password')})});$('#active-form').reset();close();if(STANDALONE_MODE&&slot===me.slot)showLogin('密码已修改，请使用新密码重新登录。');else toast(roleLabel(slot)+'的密码已设置好 ♡')});$('#active-form button[type="submit"]').textContent='保存密码 ♡'}
$('#key-login-form').onsubmit=async e=>{e.preventDefault();const button=$('#key-login-button');button.disabled=true;$('#login-note').textContent='正在为你打开小屋……';showConnectionRetry(false);try{const login=await api('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({slot:Number($('#login-slot').value),password:$('#home-password').value,remember:$('#remember-device').checked})});loginRequired=false;if(PAGES_MODE){if(!login.token)throw new Error('登录通道尚未准备好，请稍后重试。');pagesToken=login.token;if($('#remember-device').checked){try{localStorage.setItem(DEVICE_KEY,JSON.stringify({token:login.token,expiresAt:login.expiresAt}))}catch{toast('此浏览器无法记住登录，当前页面仍可使用。')}}else try{localStorage.removeItem(DEVICE_KEY)}catch{}}$('#home-password').value='';$('#home-password').type='password';$('#password-visibility').textContent='显示';$('#password-visibility').setAttribute('aria-pressed','false');await refreshNow();toast('欢迎回家 ♡')}catch(err){$('#login-note').textContent=err.message;showConnectionRetry(!!err.connection)}finally{button.disabled=false}};
$('#password-visibility').onclick=()=>{const input=$('#home-password'),shown=input.type==='password';input.type=shown?'text':'password';$('#password-visibility').textContent=shown?'隐藏':'显示';$('#password-visibility').setAttribute('aria-pressed',String(shown))};
$('#add-story').onclick=()=>{if(!needReady())return;modal('记下一个心动瞬间');form(field('这一天','date','date',today(),'required')+field('给回忆起个名字','title','text','','required maxlength="40" placeholder="第一次一起看海"')+'<label class="form-field">想记住的细节<textarea name="text" maxlength="1500" required placeholder="那天的天气、对方说的话，还有你的心情……"></textarea></label>',async d=>{await mutate('story.add',{...Object.fromEntries(d),id:uid()});close();toast('一段回忆，已经为两个人收藏好了')},'story')};
$('#add-anniversary').onclick=()=>globalThis.LittleDaysDashboard?.editDate();
document.querySelectorAll('[data-mood]').forEach(b=>b.onclick=async()=>{if(!needReady())return;try{await mutate('mood',{mood:b.dataset.mood});toast('今天的心情，对方也能看到啦')}catch(e){toast(e.message)}});

$('#wish-form').onsubmit=async e=>{e.preventDefault();if(!needReady())return;const text=$('#wish-input').value.trim();if(!text)return;const btn=e.submitter;btn.disabled=true;try{await mutate('wish.add',{id:uid(),text});$('#wish-input').value='';toast('又多了一个一起期待的以后')}catch(err){toast(err.message)}finally{btn.disabled=false}};
$('#add-letter').onclick=()=>{if(!needReady())return;modal('写给最喜欢的那个人');form(field('署名','author','text',state.names[(me?.slot||1)-1],'required maxlength="20"')+'<label class="form-field">想说的话<textarea name="text" required maxlength="3000" placeholder="亲爱的，今天想对你说……"></textarea></label>'+field('约定打开日期（可选）','openDate','date','',`min="${today()}"`)+'<p class="form-help">未来信的正文会在云端收好，到了约定日期再一起打开。日期按北京时间计算。</p>',async d=>{await mutate('letter.add',{...Object.fromEntries(d),id:uid()});close();toast('你的心意，已经在小屋里收好了 ♡')},'letter')};
async function compressPhoto(file){if(!file.type.startsWith('image/')||file.size>20*1024*1024)throw new Error('请选择 20MB 以内的可读取图片。');const url=URL.createObjectURL(file);try{const img=new Image();img.src=url;await img.decode();const scale=Math.min(1,1600/Math.max(img.width,img.height));const c=document.createElement('canvas');c.width=Math.round(img.width*scale);c.height=Math.round(img.height*scale);const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);return await new Promise((ok,fail)=>c.toBlob(blob=>blob?ok(blob):fail(new Error('图片暂时无法处理。')),'image/jpeg',.82))}finally{URL.revokeObjectURL(url)}}
async function uploadPhoto(blob,caption,merge=true,onProgress=()=>{},createdAt){
 const generation=sessionGeneration;
 const token=pagesToken;
 const current=()=>generation===sessionGeneration&&token===pagesToken;
 const payload=new FormData();
 payload.append('photo',blob,'memory.jpg');payload.append('caption',caption);
 if(merge)payload.append('merge','1');
 if(createdAt!==undefined)payload.append('created_at',String(createdAt));
 const send=()=>new Promise((resolve,reject)=>{
  if(!current())return reject(sessionChanged());
  const xhr=new XMLHttpRequest();
  xhr.open('POST',API_ORIGIN+'/api/photos');xhr.timeout=60000;xhr.withCredentials=!PAGES_MODE;
  if(PAGES_MODE&&token)xhr.setRequestHeader('Authorization','Bearer '+token);
  xhr.upload.onprogress=e=>{if(current()&&e.lengthComputable)onProgress(Math.min(99,Math.round(e.loaded/e.total*100)))};
  xhr.onerror=()=>reject(new Error('网络中断，照片尚未确认保存。'));
  xhr.ontimeout=()=>reject(new Error('上传超时，照片尚未确认保存。'));
  xhr.onload=()=>{
   if(!current())return reject(sessionChanged());
   let result;
   try{result=JSON.parse(xhr.responseText)}catch{return reject(new Error('上传入口暂时不可用，请稍后重试。'))}
   if(xhr.status>=200&&xhr.status<300){onProgress(100);resolve(result);return}
   const err=new Error(result.error||'照片没有上传成功。');
   err.status=xhr.status;
   if(xhr.status===401)showLogin(err.message);
   reject(err);
  };
  xhr.send(payload);
 });
 try{return await send()}catch(e){
  if(e.status||!current())throw e;
  onProgress(0);
  return send();
 }
}
function addPhoto(){
 if(globalThis.LittleDaysAlbum?.openBatch)return globalThis.LittleDaysAlbum.openBatch();
 if(!needReady())return;modal('把照片收藏进相册');
 form(field('选择照片（一次最多 20 张）','photo','file','','required multiple accept="image/*"')+'<img id="photo-preview" class="upload-preview" alt="第一张待上传的照片预览" hidden>'+field('给这组照片写一句话','caption','text','','maxlength="80" placeholder="和你一起看过的第一个日落"')+'<p class="form-help">相册可收藏 2,000 张，每次可多选 20 张，单张原图不超过 20 MB。会自动压缩，逐张保存；失败后重试会跳过已保存的照片。</p><progress id="upload-progress" max="100" value="0" hidden></progress><p class="form-help" id="upload-status" role="status"></p>',async d=>{
  const files=d.getAll('photo').filter(f=>f.size),progress=$('#upload-progress'),note=$('#upload-status');if(!files.length)throw Error('请先选择照片。');if(files.length>20)throw Error('一次最多选择 20 张，可以分批继续添加。');if(files.some(f=>f.size>20*1024*1024))throw Error('有照片超过 20 MB，请选择小一些的原图。');
  $('#modal').dataset.busy='1';progress.hidden=false;let saved=0,duplicates=0;
  try{for(const [i,file]of files.entries()){note.textContent=`正在压缩第 ${i+1} / ${files.length} 张……`;const blob=await compressPhoto(file);const result=await uploadPhoto(blob,d.get('caption'),true,n=>{progress.value=(i*100+n)/files.length;note.textContent=`正在上传第 ${i+1} / ${files.length} 张 · ${n}%`});if(result?.existed)duplicates++;saved++}
   albumMonth='';albumLimit=Math.max(12,files.length);if(typeof LittleDaysAlbum!=='undefined')LittleDaysAlbum.reset();await refreshNow();$('#modal').dataset.busy='0';close();toast(duplicates?`新增 ${saved-duplicates} 张，已跳过 ${duplicates} 张重复照片`:`${saved} 张回忆已收藏，可以继续添加 ♡`)
  }catch(e){note.textContent=`已处理 ${saved} / ${files.length} 张。${e.message} 点击重新上传可继续，不会重复保存。`;$('#active-form button[type="submit"]').textContent='重新上传 ↻';try{await refreshNow()}catch{}throw e}finally{$('#modal').dataset.busy='0'}
 });
 let preview='';$('#active-form input[name="photo"]').onchange=e=>{if(preview)URL.revokeObjectURL(preview);const files=e.target.files;$('#photo-preview').hidden=!files.length;if(files.length){preview=URL.createObjectURL(files[0]);$('#photo-preview').src=preview}$('#upload-status').textContent=files.length?'已选择 '+files.length+' 张照片，可继续更换选择。':''};$('#modal').addEventListener('close',()=>{if(preview)URL.revokeObjectURL(preview)},{once:true});
}
$('#add-photo').onclick=addPhoto;
// The snapshot belongs to the confirmation, even if polling updates the list.
function confirmRemoval(kind,id) {
 const key={'story.remove':'stories','wish.remove':'wishes','anniversary.remove':'anniversaries',
  'letter.remove':'letters','photo.remove':'photos'}[kind];
 const row=state[key].find(item=>item.id===id);
 if(!row)return toast('这条记录已被移除。');
 const payload={id};
 let summary=row.title||row.caption||'这张照片',linked='';
 if(key==='stories'){
  const links=(state.dateIdeas||[]).filter(item=>item.storyId===id).map(item=>item.id).sort();
  payload.expected={title:row.title,date:row.date,text:row.text,links};
  if(links.length)linked='这也会解除与 '+links.length+' 次约会的关联。';
 }else if(key==='wishes'){
  payload.expected={text:row.text,done:row.done};
  summary=(row.done?'已完成 · ':'未完成 · ')+row.text;
 }else if(key==='anniversaries'){
  payload.expected={title:row.title,date:row.date};
  linked='双人日历中的每年提醒也会一起移除。';
 }else if(key==='letters')summary=row.author+' 的信';
 modal('把这条记录收走吗？','<p class="answer-note">'+esc((row.date?fmt(row.date)+' · ':'')+summary)+'</p>'+
  '<p class="form-help">'+linked+'移除会同步到两台设备，无法直接撤销。重要的回忆可以先导出保存。</p>'+
  '<div class="form-actions"><button class="outline" id="keep-item">留下它</button><button class="primary" id="confirm-remove">确认移除</button></div>');
 $('#keep-item').onclick=close;
 const button=$('#confirm-remove'),dialog=$('#modal');
 button.onclick=async()=>{
  if(button.disabled)return;
  button.disabled=true;
  dialog.dataset.busy='1';
  try{
   if(key==='photos'){
    await api('/api/photos/'+encodeURIComponent(id),{method:'DELETE'});
    await refreshNow();
   }else await mutate(kind,payload);
   if(!button.isConnected)return;
   dialog.dataset.busy='0';
   close();
   toast('已同步移除');
  }catch(err){
   if(!button.isConnected)return;
   if(err.status===409){
    const refreshed=await refreshNow().then(()=>true,()=>false);
    if(!button.isConnected)return;
    dialog.dataset.busy='0';
    close();
    toast(refreshed?'记录已有变化，已停止移除。请核对最新内容。':'移除未完成，请重新连接后核对记录。');
   }else if(!err.stale)toast(err.message);
  }finally{
   if(button.isConnected)dialog.dataset.busy='0';
   button.disabled=false;
  }
 };
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');
 if(!b)return;
 if(b.hasAttribute('data-upload'))return addPhoto();
 if(b.dataset.viewPhoto)return viewPhoto(b.dataset.viewPhoto);
 if(b.dataset.editAnniversary)return LittleDaysDashboard.editDate(b.dataset.editAnniversary);
 if(b.dataset.toggleWish){
  if(!needReady())return;
  const w=state.wishes.find(x=>x.id===b.dataset.toggleWish);
  if(!w)return;
  b.disabled=true;
  try{await mutate('wish.toggle',{id:w.id,done:!w.done})}
  catch(err){if(!err.stale)toast(err.message)}
  finally{b.disabled=false}
  return;
 }
 for(const [attr,kind] of [['removeStory','story.remove'],['removePhoto','photo.remove'],['removeWish','wish.remove'],['removeLetter','letter.remove'],['removeAnniversary','anniversary.remove']]){
  if(b.dataset[attr]&&needReady())return confirmRemoval(kind,b.dataset[attr]);
 }
});
async function blobData(blob){return new Promise((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=fail;r.readAsDataURL(blob)})}
function fullBackupInfo(){
 if(!needReady()||!requestModalClose())return;
 if(!me?.canManagePasswords){modal('下载完整备份',STANDALONE_MODE?'<p class="form-help">完整备份由管理员下载，包含全部记录、照片和宠物状态。请管理员使用自己的密码登录后下载。</p>':`<p class="form-help">完整备份由管理员下载，包含全部记录、照片和宠物状态。请管理员进入原站后操作。</p><a class="primary" href="${ownerSignIn}" target="_top">我是管理员 →</a>`);return}
 modal('把我们的小日子，好好收藏','<p class="form-help">将全部回忆、纪念日、心愿、心情、宠物状态和云端照片保存为一个 JSON 文件。照片包含在文件中，不是失效后无法打开的网址。</p><p class="form-help"><strong>也包含未到期未来信的原文和未揭晓的双人问答。</strong>完整备份仅由管理员下载。备份文件可以直接阅读，请保存在自己的设备或私人网盘，不要公开分享。登录密码与会话凭证不会导出。</p><p class="form-help">整理期间请保持页面打开，照片较多时需要等待。超过 1GB 的文件当前无法通过网页导入，请联系部署者使用服务器快照或云端备份。下载后可通过「导入回忆」合并文字和照片；选择备份文件后，可预览并选择合并回忆，或由管理员恢复文字、心情和宠物状态。照片始终合并保留。</p><button class="primary" id="download-full-backup">下载完整备份 ↓</button><p class="form-help" id="backup-progress" role="status" aria-live="polite"></p>');
 $('#download-full-backup').onclick=downloadFullBackup;
}
async function downloadFullBackup(){
 const button=$('#download-full-backup'),progress=$('#backup-progress');button.disabled=true;$('#close-modal').disabled=true;$('#modal').dataset.busy='1';
 try{
  progress.textContent='正在读取云端记录……';await queue;
  const snapshot=await api('/api/backup');const backup=structuredClone(snapshot.state),photos=backup.photos;backup.photos=[];
  backup.backup={format:'little-days-full-backup',version:1,exportedAt:snapshot.exportedAt,revision:snapshot.revision,updatedAt:snapshot.updatedAt,photoCount:photos.length,containsSealedLetters:true,photoChecksums:{},restoreMode:'preview-merge-or-restore-with-pet'};
  for(let i=0;i<photos.length;i++){
   const p=photos[i];progress.textContent=`正在整理照片 ${i+1} / ${photos.length}……`;
   const response=await backendFetch('/api/photos/'+encodeURIComponent(p.id),{cache:'no-store',signal:AbortSignal.timeout(60000)});
   if(!response.ok||!/^image\/jpeg(?:\s*;|$)/i.test(response.headers.get('content-type')||''))throw new Error('有照片未能完整下载，本次未生成备份。请稍后重试。');
   const blob=await response.blob();if(!blob.size)throw new Error('照片内容为空，本次未生成备份。请重试。');const bytes=new Uint8Array(await blob.arrayBuffer());if(bytes.length<3||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)throw new Error('照片格式不正确，本次未生成备份。请检查照片后重试。');
   backup.backup.photoChecksums[p.id]=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
   backup.photos.push({...p,data:await blobData(new Blob([blob],{type:'image/jpeg'}))});
  }
  progress.textContent='正在生成备份文件……';
  const file=new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}),tooLarge=file.size>1024*1024*1024,url=URL.createObjectURL(file),a=document.createElement('a');a.href=url;a.download=`我们的小日子-完整备份-${today()}.json`;document.body.append(a);a.click();a.remove();const download=document.createElement('a');download.href=url;download.download=a.download;download.className='outline';download.textContent='未弹出下载？点此保存文件 ↓';progress.after(download);const confirmed=document.createElement('button');confirmed.className='text-button';confirmed.textContent='我已确认文件保存成功 ✓';download.after(confirmed);confirmed.onclick=()=>{try{localStorage.setItem('little-days-last-backup',JSON.stringify({at:Date.now(),revision:snapshot.revision,photos:photos.length,records:backupRecordCount(backup)}))}catch{}renderBackupReminder();confirmed.disabled=true;confirmed.textContent='已记录本设备备份时间 ✓'};if(navigator.canShare&&typeof File!=='undefined'){const mobileFile=new File([file],a.download,{type:'application/json'});if(navigator.canShare({files:[mobileFile]})){const share=document.createElement('button');share.className='text-button';share.textContent='保存到手机文件或网盘 ↗';download.after(share);share.onclick=()=>navigator.share({files:[mobileFile]}).catch(()=>{})}}$('#modal').addEventListener('close',()=>URL.revokeObjectURL(url),{once:true});
  progress.textContent=`已发起下载：${photos.length} 张照片及全部记录。请在浏览器下载列表中确认文件已保存。`+(tooLarge?' 备份超过 1GB，网页暂时不能导入，请联系部署者使用服务器快照或云端备份。':'');toast(tooLarge?'备份超过 1GB，网页暂时不能导入。':'完整备份已生成，请确认下载保存成功 ♡');
 }catch(e){progress.textContent=e.message||'备份没有完成，请重试。'}finally{button.disabled=false;$('#close-modal').disabled=false;$('#modal').dataset.busy='0'}
}
async function exportData(){
 if(!needReady()||$('#modal').dataset.busy==='1')return;
 const button=$('#export'),dialog=$('#modal');button.disabled=true;dialog.dataset.busy='1';
 let note=$('#export-result');if(!note){note=document.createElement('div');note.id='export-result';note.className='export-result';note.setAttribute('role','status');$('#modal-content').append(note)}
 note.textContent='正在整理回忆与照片，请稍候……';
 try{
  await queue;const backup=structuredClone(state),photos=backup.photos;backup.photos=[];backup.letters=backup.letters.filter(l=>!l.locked);backup.note='未到约定日期的未来信仍保留云端，未包含在此导出中。导入会合并回忆，不会覆盖云端现有内容。';
  for(let i=0;i<photos.length;i++){
   const p=photos[i];note.textContent=`正在整理照片 ${i+1} / ${photos.length}……`;
   const res=await backendFetch('/api/photos/'+encodeURIComponent(p.id),{cache:'no-store',signal:AbortSignal.timeout(60000)});
   if(!res.ok||!/^image\/jpeg(?:\s*;|$)/i.test(res.headers.get('content-type')||''))throw new Error('部分照片未能完整下载，本次没有生成回忆文件，请稍后重试。');
   const blob=await res.blob();if(!blob.size)throw new Error('照片内容为空，本次没有生成回忆文件，请稍后重试。');const head=new Uint8Array(await blob.slice(0,3).arrayBuffer());if(head.length<3||head[0]!==255||head[1]!==216||head[2]!==255)throw new Error('照片格式不正确，本次没有生成回忆文件。请检查照片后重试。');
   backup.photos.push({...p,data:await blobData(new Blob([blob],{type:'image/jpeg'}))});
  }
  const link=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}));
  link.href=url;link.download=`我们的小日子-回忆-${today()}.json`;link.className='outline';link.textContent='点击保存回忆文件 ↓';
  note.textContent='回忆文件已生成，请在下载列表中确认保存成功。未到期的未来信继续留在云端。';note.append(link);link.click();
  dialog.addEventListener('close',()=>URL.revokeObjectURL(url),{once:true});
 }catch(error){note.textContent=error.message||'导出没有完成，请稍后重试。'}finally{button.disabled=false;dialog.dataset.busy='0'}
}

let legacy=null;try{legacy=JSON.parse(localStorage.getItem(OLD_KEY)||'null')}catch{}
function checkMigration(){let dismissed=false;try{dismissed=!!localStorage.getItem('little-days-migrated')}catch{}$('#migration-banner').hidden=!(ready&&legacy&&!dismissed&&(legacy.start||legacy.stories?.length||legacy.photos?.length||legacy.letters?.length||legacy.wishes?.length))}
function importConfirm(data,isLegacy=false){
 if(![1,2].includes(data?.v)||!Array.isArray(data.names)||!Array.isArray(data.photos)||data.photos.length>2000||!['stories','wishes','letters','anniversaries'].every(k=>Array.isArray(data[k]))){toast('备份内容不完整，请选择有效文件。');return}
 if(data.photoNotes!==undefined){
  const ids=new Set(data.photos.map(photo=>photo?.id));
  if(!Array.isArray(data.photoNotes)||data.photoNotes.length>2000||data.photoNotes.some(row=>
    !row||!ids.has(row.id)||typeof row.category!=='string'||row.category.length>24||/[\u0000-\u001f]/.test(row.category)||typeof row.star!=='boolean')){
   toast('照片分类或收藏信息不完整，尚未导入任何内容。');return;
  }
 }
 const meta=data.backup;
 const readable=data.note!==undefined||data.dailyPrompt!==undefined||data.letters.some(l=>l?.locked!==undefined)||
  Object.values(data.daily||{}).some(row=>row?.answeredSlots!==undefined||row?.revealed!==undefined);
 const full=meta?.format==='little-days-full-backup';
 const canRestore=me?.canManagePasswords&&data.v===2&&data.pet&&!isLegacy&&!readable&&
  (meta===undefined||(full&&meta.version===1&&meta.containsSealedLetters===true));
 const checks=meta?.photoChecksums;
 if(full||checks!==undefined||meta?.photoCount!==undefined){
  const ids=new Set(data.photos.map(photo=>photo?.id));
  if(meta.photoCount!==data.photos.length||ids.size!==data.photos.length||
     !checks||typeof checks!=='object'||Array.isArray(checks)||Object.keys(checks).length!==ids.size||
     data.photos.some(p=>typeof p?.id!=='string'||!p.id||!Object.hasOwn(checks,p.id)||typeof checks[p.id]!=='string'||!/^[0-9a-f]{64}$/.test(checks[p.id]))){
   toast('备份照片数量、编号或校验清单不完整，尚未导入任何内容。');return;
  }
 }
 const previewRevision=revision;modal('先看看，要带回哪些回忆',`<div class="account-card">${esc(data.names.join(' & '))}<span>故事 ${data.stories.length} · 留言 ${data.letters.length} · 心愿 ${data.wishes.length} · 纪念日 ${data.anniversaries.length} · 照片 ${data.photos.length}</span><span>心情 ${Object.keys(data.moods||{}).length} 天 · 问答 ${Object.keys(data.daily||{}).length} 天 · 灵感 ${data.dateIdeas?.length||0} · 日程 ${data.calendar?.length||0} · 小券 ${data.coupons?.length||0} · 宠物 ${esc(data.pet?.name||'未包含')} · 成长值 ${Number(data.pet?.xp)||0}</span></div><p class="form-help">默认合并回忆，保留云端已有记录与宠物。普通成员只合并自己的答案和档案；请管理员导入完整双人备份。照片始终合并，不删除现有照片。失败后可重试，已导入的内容会跳过。</p>${readable?'<p class="form-help">可读回忆不含未到期的信件或对方未揭晓的答案，只能合并。需要覆盖恢复时请选择管理员下载的完整备份。</p>':''}${canRestore?'<label class="form-field">恢复方式<select id="restore-mode"><option value="merge">合并回忆，保留现在的宠物</option><option value="restore">恢复备份的文字、设置、心情和宠物</option></select></label><p class="form-help">恢复会替换当前文字、名字、心情和宠物（包括成长值）。建议先下载当前完整备份。照片不会删除；登录密码与恢复码不变。</p><label class="form-field" id="restore-confirm-label" hidden>确认恢复，请输入“恢复小屋”<input id="restore-confirm" autocomplete="off"></label>':''}<p id="restore-progress" class="form-help" role="status"></p><div class="form-actions"><button class="outline" id="cancel-import">取消</button><button class="primary" id="confirm-import">带回我们的小屋</button></div>`);
 if($('#restore-mode'))$('#restore-mode').onchange=()=>{$('#restore-confirm-label').hidden=$('#restore-mode').value!=='restore'};
 $('#cancel-import').onclick=close;$('#confirm-import').onclick=async()=>{const btn=$('#confirm-import'),note=$('#restore-progress'),restore=canRestore&&$('#restore-mode')?.value==='restore';if(restore&&$('#restore-confirm').value!=='恢复小屋'){note.textContent='请先输入“恢复小屋”确认。';return}btn.disabled=true;$('#modal').dataset.busy='1';try{
 note.textContent='正在校验备份与照片……';for(const p of data.photos){if(!p||typeof p!=='object')throw new Error('备份中的照片记录无效，尚未开始恢复。');if(p.created_at!==undefined&&(!Number.isSafeInteger(p.created_at)||p.created_at<=0||p.created_at>Date.now()))throw new Error('备份中的照片日期无效，尚未开始恢复。');if(typeof p.data!=='string'||!/^data:image\/jpeg(?:;[^,;]+)*;base64,[A-Za-z0-9+/=]+$/i.test(p.data))throw new Error('备份中有照片数据缺失，尚未开始恢复。');const blob=await(await fetch(p.data)).blob();if(!blob.size||blob.size>4*1024*1024)throw new Error('备份中有照片格式或大小不正确，尚未开始恢复。');const head=new Uint8Array(await blob.slice(0,3).arrayBuffer());if(head.length<3||head[0]!==255||head[1]!==216||head[2]!==255)throw new Error('备份中有照片格式不正确，尚未开始恢复。');const checksum=checks?.[p.id];if(checksum){const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');if(actual!==checksum)throw new Error('照片校验失败，文件可能已损坏。尚未开始恢复。')}}
 if(restore&&revision!==previewRevision)throw new Error('预览后小屋已更新，请重新选择备份并预览。');
 const photoIds=new Map();for(let i=0;i<data.photos.length;i++){const p=data.photos[i];note.textContent=`正在合并照片 ${i+1} / ${data.photos.length}……`;if(!state.photos.some(x=>x.id===p.id)){const blob=await(await fetch(p.data)).blob();const result=await uploadPhoto(new Blob([blob],{type:'image/jpeg'}),p.caption||'',true,()=>{},p.created_at);photoIds.set(p.id,result.id)}else photoIds.set(p.id,p.id)}const importedData={...data,photoNotes:data.photoNotes?.map(note=>({...note,id:photoIds.get(note.id)})),dateIdeas:data.dateIdeas?.map(x=>({...x,photoId:x.photoId?(photoIds.get(x.photoId)||x.photoId):''}))};
 if(restore){note.textContent='正在恢复文字、心情和宠物……';const seq=++requestId;accept(await api('/api/restore',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmation:'恢复小屋',expectedRevision:previewRevision,data:{...importedData,photos:[]}})}),seq)}else await mutate('import',{data:{...importedData,photos:[]}});
 if(isLegacy)try{localStorage.setItem('little-days-migrated','1')}catch{}await refreshNow();$('#modal').dataset.busy='0';close();toast(restore?'回忆、心情和宠物已恢复，照片已合并 ♡':'回忆已合并，宠物继续陪你们长大 ♡');
 }catch(e){note.textContent=e.message+' 已上传的照片会保留，重试不会重复导入。';btn.disabled=false}finally{$('#modal').dataset.busy='0'}};
}
function importData(){if(!requestModalClose())return;const input=document.createElement('input');input.type='file';input.accept='.json,application/json';input.onchange=async()=>{const f=input.files[0];if(!f)return;if(f.size>1024*1024*1024){toast('备份超过 1GB，当前浏览器无法导入。请保留文件并联系管理员迁移。');return}try{const data=JSON.parse(await f.text());if(![1,2].includes(data.v))throw new Error();importConfirm(data)}catch{toast('这份文件不是有效的小屋备份。')}};input.click()}
function backupRecordCount(data){return ['stories','letters','wishes','anniversaries','dateIdeas','calendar','coupons'].reduce((n,k)=>n+(data[k]?.length||0),0)+Object.keys(data.moods||{}).length+Object.keys(data.daily||{}).length}
function renderBackupReminder(){const el=$('#backup-reminder-text');if(!el)return;let last=null;try{last=JSON.parse(localStorage.getItem('little-days-last-backup')||'null')}catch{}const changes=last?Math.max(0,state.photos.length-last.photos)+Math.max(0,backupRecordCount(state)-last.records):0;el.textContent=!last?'还没有确认过备份，把珍贵的小日子多留一份吧。':`本设备上次确认备份：${new Date(last.at).toLocaleDateString('zh-CN')}${Date.now()-last.at>7*86400000||changes>=10?' · 最近又有了新回忆，记得更新备份 ♡':''}`}
$('#backup-reminder-button').onclick=fullBackupInfo;
$('#pet-duet').onclick=async()=>{if(!needReady())return;const button=$('#pet-duet');button.disabled=true;try{await mutate('pet.duet',{});toast(state.pet.duet?'邀请已送出，等另一位在 5 分钟内回应 ♡':'两份陪伴，小家伙都收到啦 ♡')}catch(e){toast(e.message)}finally{button.disabled=false}};
function recoveryDisplay(code){return /^[2-9A-HJ-NP-Z]{12}$/.test(code)?code.match(/.{4}/g).join("-"):code}
function recoveryResult(code,title='请收好新的恢复码'){
 code=recoveryDisplay(code);
 modal(title,`<p class="form-help">恢复码相当于这位成员的备用钥匙，只显示这一次，请私下保存。旧码已经失效；不要把它放进公开仓库或发到群里。</p><code class="recovery-code">${esc(code)}</code><div class="backup-actions"><button class="outline" id="copy-recovery">复制恢复码</button><button class="outline" id="save-recovery">下载到文件 ↓</button></div>`);
 $('#copy-recovery').onclick=async()=>{try{await navigator.clipboard.writeText(code);toast('恢复码已复制，请妥善保管')}catch{toast('请长按上方恢复码手动复制')}};
 $('#save-recovery').onclick=()=>{const a=document.createElement('a'),url=URL.createObjectURL(new Blob(['我们的小日子 · 个人恢复码\n'+code+'\n请私下保存，每次使用后换成新码。'],{type:'text/plain;charset=utf-8'}));a.href=url;a.download='小屋-个人恢复码.txt';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)};
}
async function generateRecoveryCode(slot){if(!confirm('生成新恢复码后，这位成员的旧恢复码会失效。请在显示后立即保存。'))return;try{const result=await api('/api/recovery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({slot})});close();recoveryResult(result.code,roleLabel(slot)+'的个人恢复码')}catch(e){toast(e.message)}}
$('#forgot-password').onclick=()=>{
 modal('用个人恢复码找回密码');form(`<p class="form-help">输入对应身份提前保存的个人恢复码，即可设置新密码。新码为 12 位，大小写、空格和分隔线均可；旧的 64 位码仍可使用。未保存恢复码时，请联系管理员或部署者。</p><label class="form-field">你的身份<select name="slot"><option value="1">${esc(roleLabel(1))}</option><option value="2">${esc(roleLabel(2))}</option></select></label>`+field('个人恢复码','code','text','','required minlength="12" maxlength="128" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="12 位恢复码，也支持旧的 64 位码"')+field('新的登录密码','password','password','','required minlength="6" maxlength="128" autocomplete="new-password"')+field('再输入一次','confirmation','password','','required minlength="6" maxlength="128" autocomplete="new-password"'),async d=>{if(d.get('password')!==d.get('confirmation'))throw new Error('两次密码不一致。');const result=await api('/api/recovery',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({slot:Number(d.get('slot')),code:d.get('code'),password:d.get('password')})});forgetDevice();close();recoveryResult(result.code,'密码已重设，请保存更新后的恢复码')});$('#active-form button[type="submit"]').textContent='重设密码并更新恢复码';
};
$('#migrate-local').onclick=()=>importConfirm(legacy,true);$('#sync-refresh').onclick=()=>sync(true);$('#retry-connection').onclick=async()=>{if(polling)return;if(STANDALONE_MODE&&window.LittleDaysEntry){await window.LittleDaysEntry.start();return;}loginRequired=false;nextSyncAt=0;$('#login-note').textContent='正在检查小屋连接……';showConnectionRetry(false);await sync(true)};document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync(true)});window.addEventListener('online',()=>sync(true));window.addEventListener('offline',()=>{status('等待网络',true);connection('网络暂时断开。连上后会自动取回云端回忆。')});render();if(STANDALONE_MODE&&window.LittleDaysEntry)window.LittleDaysEntry.start();else sync();setInterval(()=>{if(!document.hidden)sync()},12000);
// Decorative only: preserve native clicks, form submission and keyboard activation.
document.addEventListener('click',event=>{
 const target=event.target instanceof Element?event.target.closest('button,a.primary,a.outline,.shortcut-links a,header nav a,.room-location a,.mobile-dock a,.room-menu a'):null;
 if(!target||target.matches(':disabled,[aria-disabled="true"]')||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const rect=target.getBoundingClientRect();if(!rect.width||!rect.height)return;
 target.classList.add('tap-surface');target.querySelectorAll(':scope > .tap-ripple').forEach(wave=>wave.remove());
 const wave=document.createElement('span'),size=Math.min(420,Math.max(rect.width,rect.height)*1.8);wave.className='tap-ripple';wave.setAttribute('aria-hidden','true');
 wave.style.width=wave.style.height=size+'px';wave.style.left=(event.detail?Math.max(0,Math.min(rect.width,event.clientX-rect.left)):rect.width/2)+'px';wave.style.top=(event.detail?Math.max(0,Math.min(rect.height,event.clientY-rect.top)):rect.height/2)+'px';
 target.append(wave);setTimeout(()=>{wave.remove();if(!target.querySelector(':scope > .tap-ripple'))target.classList.remove('tap-surface')},700);
},{capture:true,passive:true});
