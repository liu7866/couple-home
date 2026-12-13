import {HomeError,sharedToday,editableRecord} from './home-domain.mjs';
export const DAILY_QUESTIONS=['今天什么时候最想抱抱对方？','如果明天能一起出发，你想去哪里？','最近对方做的哪件小事让你开心？','下一次见面，你最想一起做什么？','你希望我们一起养成什么小习惯？','用一道菜形容今天的我们，你会选什么？','想对一个月后的我们说什么？','你最喜欢我们相处时的哪个瞬间？','最近有什么小愿望想告诉对方？','你想重温哪一次约会？','对方的哪个优点让你觉得安心？','今天有什么事想被认真听一听？','给下一次约会起一个名字吧。','我们的家里，你想留一个怎样的角落？'];
export const ROOM_ITEMS=[{id:'cushion',name:'奶油小软垫',icon:'☁',xp:0},{id:'plant',name:'窗边小绿植',icon:'♧',xp:50},{id:'rug',name:'心形小地毯',icon:'♡',xp:100},{id:'lamp',name:'晚安小夜灯',icon:'☾',xp:200},{id:'photo',name:'我们的合影框',icon:'▧',xp:300},{id:'stars',name:'星星小挂饰',icon:'✧',xp:500}];
const text=(value,max=100)=>{if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw new HomeError('请填写合适长度的内容。');return value.trim()};
const id=value=>{if(typeof value!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/.test(value))throw new HomeError('记录编号无效。');return value};
const date=value=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw new HomeError('请选择有效日期。');return value};
const capped=(list,row,max=300)=>{if(list.length>=max)throw new HomeError('记录已满，请先备份整理。');if(list.some(x=>x.id===row.id))throw new HomeError('记录编号重复。');list.push(row)};
const calendarFields=['title','date','type','note'];
function calendarDetails(p){
 if(!['meet','date','birthday','other'].includes(p.type))throw new HomeError('请选择日程类型。');
 const note=p.note===undefined?'':p.note;
 if(typeof note!=='string'||note.trim().length>500)throw new HomeError('日程备注请控制在 500 字以内。');
 return {title:text(p.title,60),date:date(p.date),type:p.type,note:note.trim()};
}
function positions(layout={}) {
 if (!layout || typeof layout!=='object' || Array.isArray(layout) ||
     Object.keys(layout).some(key=>!ROOM_ITEMS.some(item=>item.id===key)))
  throw new HomeError('家具位置无效。');
 const result={};
 for (const {id} of ROOM_ITEMS) {
  if (!Object.hasOwn(layout,id)) continue;
  const x=layout[id], margin=id==='rug'?38:id==='cushion'?25:16;
  if(!Number.isInteger(x)||x<margin||x>100-margin) throw new HomeError('家具位置超出了小窝。');
  result[id]=x;
 }
 return result;
}
export function ensureFeatures(s){s.daily||={};s.dateIdeas||=[];s.calendar||=[];s.coupons||=[];s.corners||={};s.pet.room||={items:['cushion'],theme:'cream'};return s}
export function questionForDay(day){let h=0;for(const c of day)h=(h*31+c.charCodeAt(0))>>>0;return DAILY_QUESTIONS[h%DAILY_QUESTIONS.length]}
export function featurePublicState(s,slot,now=Date.now()){ensureFeatures(s);s.dailyPrompt={day:sharedToday(now),question:questionForDay(sharedToday(now))};for(const row of Object.values(s.daily)){const both=!!row.answers?.[1]&&!!row.answers?.[2];row.answeredSlots=[1,2].filter(k=>!!row.answers?.[k]);row.revealed=both;row.answers=Object.fromEntries(Object.entries(row.answers||{}).filter(([k])=>both||Number(k)===slot))}return s}
export function applyFeatureOperation(s,op,member,now){
 ensureFeatures(s);const p=op.payload||{},slot=member.slot,day=sharedToday(now);
 switch(op.kind){
 case 'daily.answer':{const target=p.day===undefined?day:date(p.day);if(target>day||target!==day&&!s.daily[target])throw new HomeError('只能补答已有的往日问题。');const answer=text(p.answer,1000);if(!s.daily[target]&&Object.keys(s.daily).length>=1500)throw new HomeError('问答记录已满，请先备份。');const row=s.daily[target]||{question:questionForDay(target),answers:{}};row.answers[slot]={text:answer,at:now};s.daily[target]=row;break}
 case 'idea.add':capped(s.dateIdeas,{id:id(p.id),text:text(p.text,150),by:slot,createdAt:now,done:false});break;
 case 'idea.draw':{const pool=s.dateIdeas.filter(x=>!x.done);if(!pool.length)throw new HomeError('先放入一个想一起做的小点子吧。');const chosen=pool[crypto.getRandomValues(new Uint32Array(1))[0]%pool.length];s.dateDraw={id:chosen.id,at:now,by:slot};break}
 case 'idea.done':{const row=s.dateIdeas.find(x=>x.id===id(p.id));if(!row)throw new HomeError('这个灵感已不存在。',409);if(p.expected!==undefined){
   const prev=p.expected;
   if(typeof prev?.done!=='boolean'||typeof prev.storyId!=='string'||typeof prev.photoId!=='string')throw new HomeError('缺少修改前的回忆关联。');
   if(row.done!==prev.done||(row.storyId||'')!==prev.storyId||(row.photoId||'')!==prev.photoId)throw new HomeError('约会的完成状态或回忆关联已变化。',409);
  }
  if(!row.done)row.completedAt=now;row.done=true;row.storyId=typeof p.storyId==='string'?id(p.storyId):'';if(row.storyId&&!s.stories.some(x=>x.id===row.storyId))throw new HomeError('请选择已有的故事。');row.photoId=typeof p.photoId==='string'?id(p.photoId):'';if(row.photoId&&(!Array.isArray(member.photoIds)||!member.photoIds.includes(row.photoId)))throw new HomeError('请选择已有的照片。');break}
 case 'idea.remove':{const index=s.dateIdeas.findIndex(x=>x.id===id(p.id));if(index<0)throw new HomeError('灵感已移除。',409);if(s.dateIdeas[index].by!==slot||s.dateIdeas[index].done)throw new HomeError('只能移除自己写下且未完成的灵感。',403);s.dateIdeas.splice(index,1);if(s.dateDraw?.id===p.id)delete s.dateDraw;break}
 case 'calendar.add':capped(s.calendar,{id:id(p.id),...calendarDetails(p),by:slot});break;
 case 'calendar.edit':{
  const row=editableRecord(s.calendar,p,calendarFields);
  Object.assign(row,calendarDetails(p));
  break;
 }
 case 'calendar.remove':{
  // Older clients remove by ID. New clients also check the visible details.
  const key=id(p.id);
  if(p.expected!==undefined)editableRecord(s.calendar,p,calendarFields);
  const index=s.calendar.findIndex(row=>row.id===key);
  if(index<0)throw new HomeError('日程已移除。',409);
  s.calendar.splice(index,1);
  break;
 }
 case 'coupon.add':capped(s.coupons,{id:id(p.id),title:text(p.title,40),note:typeof p.note==='string'?p.note.trim().slice(0,300):'',from:slot,to:slot===1?2:1,status:'available',createdAt:now});break;
 case 'coupon.claim':{const c=s.coupons.find(x=>x.id===id(p.id));if(!c||c.to!==slot)throw new HomeError('这张小券是送给另一位的。',403);if(c.status!=='available')throw new HomeError('小券状态已更新，请刷新。',409);c.status='claimed';c.claimedAt=now;break}
 case 'coupon.redeem':{const c=s.coupons.find(x=>x.id===id(p.id));if(!c||c.from!==slot)throw new HomeError('请送出小券的人确认兑现。',403);if(c.status!=='claimed')throw new HomeError('先由对方领取，再一起兑现。',409);c.status='redeemed';c.redeemedAt=now;break}
 case 'corner.save':{s.corners[slot]={nickname:text(p.nickname,30),food:typeof p.food==='string'?p.food.trim().slice(0,200):'',avoid:typeof p.avoid==='string'?p.avoid.trim().slice(0,200):'',surprise:typeof p.surprise==='string'?p.surprise.trim().slice(0,500):'',updatedAt:now};break}
 case 'room.decorate':{
  const before=p.expected,room=s.pet.room;
  if(before!==undefined){
   if(typeof before?.theme!=='string'||!Array.isArray(before.items)||new Set(before.items).size!==before.items.length)throw new HomeError('缺少编辑前的小窝布置。');
   if(p.layout!==undefined && JSON.stringify(positions(before.layout))!==JSON.stringify(positions(room.layout)))
    throw new HomeError('另一台设备已移动家具。',409);
   if(room.theme!==before.theme||room.items.length!==before.items.length||room.items.some(key=>!before.items.includes(key)))throw new HomeError('另一台设备已修改小窝布置。',409);
  }
  if(!['cream','rose','sage'].includes(p.theme)||!Array.isArray(p.items)||p.items.length>6||new Set(p.items).size!==p.items.length)throw new HomeError('请选择小窝装饰。');for(const key of p.items){const item=ROOM_ITEMS.find(i=>i.id===key);if(!item||s.pet.xp<item.xp)throw new HomeError('这件装饰还没有解锁，一起慢慢养成吧。')}const layout=positions(p.layout===undefined?room.layout:p.layout);
  s.pet.room={theme:p.theme,items:p.items};
  if(Object.keys(layout).length)s.pet.room.layout=layout;
  break}
 default:return false;
 }return true;
}
export function validateFeatureBackup(data,member,now){
 const seed={names:['你','我'],stories:[],pet:{xp:data.pet?.xp||0}};ensureFeatures(seed);
 for(const key of ['dateIdeas','calendar','coupons']){if(data[key]!==undefined&&(!Array.isArray(data[key])||data[key].length>300))throw new HomeError('扩展记录格式无效。')}
 for(const row of data.dateIdeas||[]){applyFeatureOperation(seed,{kind:'idea.add',payload:row},{...member,slot:[1,2].includes(row.by)?row.by:1},now);const saved=seed.dateIdeas.at(-1);saved.done=!!row.done;if(Number.isFinite(row.completedAt))saved.completedAt=row.completedAt;saved.createdAt=Number.isFinite(row.createdAt)?row.createdAt:now;saved.storyId=row.storyId?id(row.storyId):'';saved.photoId=row.photoId?id(row.photoId):''}
 for(const row of data.calendar||[])applyFeatureOperation(seed,{kind:'calendar.add',payload:row},{...member,slot:[1,2].includes(row.by)?row.by:1},now);
 for(const row of data.coupons||[]){if(![1,2].includes(row.from)||row.to!==(row.from===1?2:1)||!['available','claimed','redeemed'].includes(row.status))throw new HomeError('小券状态无效。');applyFeatureOperation(seed,{kind:'coupon.add',payload:row},{...member,slot:row.from},now);Object.assign(seed.coupons.at(-1),{status:row.status,...Object.fromEntries(['createdAt','claimedAt','redeemedAt'].filter(k=>Number.isFinite(row[k])&&row[k]>=0).map(k=>[k,row[k]]))})}
 if(data.daily!==undefined&&(!data.daily||typeof data.daily!=='object'||Array.isArray(data.daily)||Object.keys(data.daily).length>1500))throw new HomeError('双人问答格式无效。');
 for(const [day,row]of Object.entries(data.daily||{})){date(day);const answers={};for(const slot of [1,2])if(row.answers?.[slot]){const a=row.answers[slot];answers[slot]={text:text(a.text,1000),at:Number.isFinite(a.at)?a.at:now}}seed.daily[day]={question:text(row.question,200),answers}}
 for(const slot of [1,2])if(data.corners?.[slot])applyFeatureOperation(seed,{kind:'corner.save',payload:data.corners[slot]},{...member,slot},now);
 if(data.pet?.room)applyFeatureOperation(seed,{kind:'room.decorate',payload:data.pet.room},member,now);
 return seed;
}
export function mergeFeatureBackup(s,data,member,now){ensureFeatures(s);const valid=validateFeatureBackup(data,member,now);for(const key of ['dateIdeas','calendar','coupons'])for(const row of valid[key])if(!(key==='coupons'&&!member.canManageSharedImport&&(row.from!==member.slot||row.status!=='available'))&&!s[key].some(x=>x.id===row.id)){if(s[key].length>=300)throw new HomeError('合并后的扩展记录过多。');s[key].push(row)}for(const[day,row]of Object.entries(valid.daily)){const slots=member.canManageSharedImport?[1,2]:[member.slot];if(!s.daily[day]&&slots.some(slot=>row.answers[slot])){if(Object.keys(s.daily).length>=1500)throw new HomeError('合并后的问答记录过多。');s.daily[day]={question:row.question,answers:{}}}for(const slot of slots)if(s.daily[day]&&!s.daily[day].answers[slot]&&row.answers[slot])s.daily[day].answers[slot]=row.answers[slot]}for(const slot of(member.canManageSharedImport?[1,2]:[member.slot]))if(!s.corners[slot]&&valid.corners[slot])s.corners[slot]=valid.corners[slot];}
