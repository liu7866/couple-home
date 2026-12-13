// Keep the draft and the version being reviewed in the open form only.
// Acceptance prepares a new submission. It never posts or bypasses the next version check.
(function (root) {
  const labels = {
    name1:'成员一的名字', name2:'成员二的名字', start:'在一起的第一天', intro:'首页的一句话',
    name:'宠物名字', stages:'成长阶段和形象', title:'名称', text:'内容', date:'日期',
    type:'日程类型', note:'备注', theme:'小窝配色', items:'小窝装饰', layout:'家具位置',category:'自定义分类',star:'收藏状态',
    done:'完成状态', storyId:'关联故事', photoId:'关联照片',
  };
  const types = {meet:'相见', date:'约会', birthday:'生日', other:'日常'};
  const themes = {cream:'奶油色', rose:'蜜桃色', sage:'抹茶色'};
  const shapes = {baby:'幼小', young:'少年', grown:'成年'};
  const accessories = {default:'阶段默认', none:'不佩戴', bow:'蝴蝶结', star:'小星星', sweater:'莓果毛衣', sailor:'海风水手服', cape:'星夜披风'};
  function stageText(stage) {
    return [stage.name, stage.start+' 点', stage.kind==='cat'?'小猫':'小兔',
      shapes[stage.shape], stage.color, accessories[stage.accessory]].join(' · ');
  }
  function describe(key,value) {
    if (key==='stages') return value.map(stageText).join('\n');
    if (key==='star') return value?'收藏':'未收藏';
    if (key==='layout') return ROOM_DECOR.filter(([id])=>value[id]!=null).map(([id,name])=>name+' '+value[id]+'%').join('、')||'原始位置';
    if (key==='theme') return themes[value];
    if (key==='items') return ROOM_DECOR.filter(([id])=>value.includes(id)).map(([,name])=>name).join('、') || '无装饰';
    if (key==='type') return types[value];
    if (key==='done') return value?'已完成':'未完成';
    if (key==='storyId') return value ? state.stories.find(x=>x.id===value)?.title || '已移除' : '未关联';
    if (key==='photoId') return value ? state.photos.find(x=>x.id===value)?.caption || '无备注照片' : '未关联';
    return value || '（空白）';
  }

  // Only fields present in the matching editor can appear here. In particular,
  // never include a raw room snapshot, login data, daily answers or sealed mail.
  function latest(kind,id) {
    switch (kind) {
      case 'settings': return {names:[...state.names],start:state.start,intro:state.intro};
      case 'pet.settings': {
        const {name,kind:petKind,color,stages}=state.pet;
        return {name,petKind,color,stages:stages?.map(row=>({...row}))??null};
      }
      case 'photo.organize': {
        if (!state.photos.some(row=>row.id===id)) return;
        const note=state.photoNotes?.find(row=>row.id===id);
        return {category:note?.category||'',star:!!note?.star};
      }
      case 'room.decorate': return {theme:state.pet.room.theme,items:[...state.pet.room.items],layout:{...state.pet.room.layout}};
      case 'idea.done': {
        const row=state.dateIdeas.find(item=>item.id===id);
        return row && {done:row.done,storyId:row.storyId||'',photoId:row.photoId||''};
      }
      case 'story.edit': case 'wish.edit': case 'calendar.edit': case 'anniversary.edit': {
        const [collection,fields]={
          'story.edit':['stories',['title','date','text']], 'wish.edit':['wishes',['text']],
          'calendar.edit':['calendar',['title','date','type','note']], 'anniversary.edit':['anniversaries',['title','date']],
        }[kind];
        const row=state[collection].find(item=>item.id===id);
        return row && Object.fromEntries(fields.map(key=>[key,row[key]??'']));
      }
    }
  }
  function flat(kind,data) {
    if (kind==='settings') return {name1:data.names[0],name2:data.names[1],start:data.start,intro:data.intro};
    if (kind==='pet.settings') return {name:data.name,stages:LittleDaysPetView.stagesFor({...data,kind:data.petKind})};
    if (kind==='room.decorate') return {theme:data.theme,items:[...data.items].sort(),layout:data.layout||{}};
    if (kind==='idea.done') return {done:data.done??true,storyId:data.storyId||'',photoId:data.photoId||''};
    return data;
  }
  function differences(kind,original,draft,current) {
    const before=flat(kind,original), mine=flat(kind,draft), saved=flat(kind,current);
    return Object.keys(saved).filter(key=>JSON.stringify(before[key])!==JSON.stringify(saved[key]) &&
      JSON.stringify(mine[key])!==JSON.stringify(saved[key])).map(key=>({key,mine:mine[key],saved:saved[key]}));
  }
  function apply(active,key,value) {
    if (key==='layout') return LittleDaysPlay.reposition(value);
    if (key==='star') {active.elements.namedItem('star').checked=value;return}
    if (key==='stages') return active.replaceStages(value);
    if (key==='items') {
      for (const input of active.querySelectorAll('[name="item"]')) {
        input.checked=value.includes(input.value);
        // A new decoration may have been unlocked since this form opened.
        if (input.checked) input.disabled=false;
      }
      return;
    }
    const field=active.elements.namedItem(key);
    if (key==='storyId'||key==='photoId') {
      if (value && !Array.from(field.options).some(option=>option.value===value)) {
        field.add(new Option(describe(key,value),value));
      }
    }
    field.value=value;
  }
  function node(tag,content,className) {
    const el=document.createElement(tag);
    if (className) el.className=className;
    el.textContent=content;
    return el;
  }
  function button(content) {
    const el=node('button',content,'outline');
    el.type='button';
    return el;
  }

  async function compare(active,error,{kind,payload},submitted) {
    const generation=sessionGeneration;
    const live=()=>ready && sessionGeneration===generation && active.isConnected &&
      $('#modal').open && $('#active-form')===active;
    if (!live()) return;
    error.textContent='有更新，正在读取最新内容。你的输入已保留。';
    try { await refreshNow(); } catch {
      if (live()) error.textContent='暂时无法取得最新版本。你的输入还在，连接恢复后请再点保存。';
      return;
    }
    if (!live()) return;
    const current=latest(kind,payload.id);
    if (!current) {
      error.textContent='这条记录已被移除。请先复制想留下的内容，再新建一条记录。';
      return;
    }
    const original=payload.expected;
    const rows=differences(kind,original,payload,current);
    const choices=new Map();
    const snapshot=formSnapshot(active);
    if (snapshot!==submitted) {
      error.textContent='表单有新修改。输入已保留，请再点保存以重新核对。';
      return;
    }
    const resolve=button(rows.length?'应用选择，继续编辑':'继续编辑');
    error.textContent=rows.length?'有内容被改过了。逐项选好要保留的版本，其他输入保持不变。':'最新改动与你的输入一致，可以继续编辑。';
    for (const {key,mine,saved} of rows) {
      const group=node('fieldset','','revision-field');
      group.append(node('legend',labels[key]));
      const options=[];
      for (const [caption,version,value] of [['用已保存的','saved',saved],['保留我的','mine',mine]]) {
        const option=button('');
        option.append(node('b',caption),node('span',describe(key,value)));
        option.setAttribute('aria-pressed','false');
        option.onclick=()=>{
          choices.set(key,version);
          for (const item of options) item.setAttribute('aria-pressed',String(item===option));
          resolve.disabled=choices.size!==rows.length;
        };
        options.push(option);
        group.append(option);
      }
      error.append(group);
    }
    resolve.disabled=rows.length>0;
    resolve.onclick=()=>{
      if (!live() || active.dataset.saving==='1' || resolve.disabled || !error.contains(resolve)) return;
      if (formSnapshot(active)!==snapshot) {
        error.textContent='你又修改了表单。输入已保留，请再点保存以重新核对。';
        return;
      }
      for (const {key,saved} of rows) if (choices.get(key)==='saved') apply(active,key,saved);
      // The server must still reject changes made after this specific snapshot.
      Object.assign(original,current);
      active.dataset.reviewed='1';
      active.dispatchEvent(new Event('change',{bubbles:true}));
      error.textContent='选择已填入表单。确认后请再点保存，才会同步给对方。';
      active.querySelector('button[type="submit"]').focus();
    };
    error.append(resolve);
    // Do not clear an unfinished comparison with an accidental second submit.
    active.reviewPending=()=>{
      if (!error.contains(resolve) || formSnapshot(active)!==snapshot) return false;
      error.scrollIntoView({block:'nearest'});
      if (!resolve.disabled) resolve.focus();
      else error.querySelector('[aria-pressed="false"]')?.focus();
      return true;
    };
  }
  root.LittleDaysReview={compare};
})(globalThis);
