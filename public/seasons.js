// All date boundaries follow the shared room's UTC+8 calendar.
(function (root) {
  const picker=$('#report-year'), strip=$('#season-strip');
  const dayOf=at=>Number.isFinite(at)&&at>=0&&at<253402271999999?new Date(at+8*3600000).toISOString().slice(0,10):'';
  const labels={stories:'故事',photos:'照片',wishes:'心愿达成',daily:'揭晓问答',dates:'日程',coupons:'小券兑现',care:'照顾记录'};
  const addPhoto=p=>'<img loading="lazy" data-photo-id="'+esc(p.id)+'" src="'+photoSource(p.id)+'" alt="'+esc(p.caption||'我们的回忆')+'">';
  const story=s=>'<article class="answer-note"><small>'+esc(s.date)+'</small><h4>'+esc(s.title)+'</h4><p>'+esc(s.text)+'</p></article>';
  function onThisDay(day) {
    const same=date=>date<day && date.slice(4)===day.slice(4);
    const rows=[];
    for (const item of state.stories) if(same(item.date)) rows.push({date:item.date,item,photo:false});
    for (const item of state.photos) {
      const date=dayOf(item.created_at);
      if(same(date)) rows.push({date,item,photo:true});
    }
    return rows.sort((a,b)=>b.date.localeCompare(a.date));
  }
  function flashback() {
    if (!needReady()) return;
    const rows=onThisDay(today());
    let limit=0;
    modal('那年今日','<p class="form-help">按故事日期和照片上传日期回顾 · 共 '+rows.length+' 段回忆</p><div id="remembered"></div><button type="button" class="outline" id="remember-more">再翻一些 ↓</button>');
    function more() {
      const next=rows.slice(limit,limit+8);
      $('#remembered').insertAdjacentHTML('beforeend',next.map(({date,item,photo})=>photo?
        '<figure>'+addPhoto(item)+'<figcaption>'+esc(date)+' · '+esc(item.caption||'一张合照')+'</figcaption></figure>':story(item)).join(''));
      limit+=next.length;
      $('#remember-more').hidden=limit>=rows.length;
      loadPagesPhotos();
    }
    $('#remember-more').onclick=more;
    more();
  }
  function reminders(lead) {
    if (lead<0) return [];
    const birthdays=(state.calendar||[]).filter(row=>row.type==='birthday').map(row=>({...row,...nextAnnual(row.date)}));
    return [...upcomingAnniversaries(),...birthdays].filter(row=>row.days>=0 && row.days<=lead)
      .sort((a,b)=>a.days-b.days);
  }
  function home() {
    const past=onThisDay(today()), due=reminders(root.LittleDaysPreferences.lead());
    const open=past.length?'<button type="button" class="memory-stub" id="remember-today"><small>那年今日 · '+past.length+' 段回忆</small><strong>'+
      esc(past[0].date.slice(0,4))+' 年 · '+esc(past[0].photo?past[0].item.caption||'那一天的合照':past[0].item.title)+' ↗</strong></button>':'';
    const buttons=due.map(row=>'<button type="button" class="date-stub" data-remind="'+esc(row.date)+'"><small>'+
      (row.type==='birthday'?'生日':'纪念日')+' · '+(row.days===0?'今天':row.days+' 天后')+'</small><strong>'+esc(row.title)+' ↗</strong></button>');
    const more=due.length>3?'<details><summary>还有 '+(due.length-3)+' 个日子</summary>'+buttons.slice(3).join('')+'</details>':'';
    strip.hidden=!open&&!due.length;
    renderContent('#season-strip',open+buttons.slice(0,3).join('')+more);
    if(open) $('#remember-today').onclick=flashback;
    for (const btn of strip.querySelectorAll('[data-remind]')) btn.onclick=()=>LittleDaysDashboard.openCalendar(btn.dataset.remind);
  }

  // Select only material already shared with both members. Never inspect letters or unrevealed answers.
  function years() {
    const day=today(), current=day.slice(0,4), set=new Set([current]);
    const add=date=>{if(date && date<=day)set.add(date.slice(0,4))};
    // Allow a quiet year with only recurring events to be selected too.
    const first=[state.start,...state.anniversaries.map(row=>row.date),
      ...(state.calendar||[]).filter(row=>row.type==='birthday').map(row=>row.date)].filter(Boolean).sort()[0];
    if(first) for(let y=Number(current)-1;y>=Math.max(Number(first.slice(0,4)),Number(current)-99);y--)
      set.add(String(y).padStart(4,'0'));
    add(state.start);
    for (const row of [...state.stories,...(state.calendar||[]),...state.anniversaries]) add(row.date);
    for (const p of state.photos) add(dayOf(p.created_at));
    for (const w of state.wishes) if(w.done)add(dayOf(w.completedAt));
    for (const c of state.coupons||[]) if(c.status==='redeemed')add(dayOf(c.redeemedAt));
    for (const log of state.pet.careLog) add(dayOf(log.at));
    for (const [day,row] of Object.entries(state.daily||{})) if(row.revealed)add(day);
    return [...set].sort().reverse();
  }
  function report(year) {
    const data=monthRecords(year), end=today();
    data.stories=data.stories.filter(s=>s.date<=end).sort((a,b)=>a.date.localeCompare(b.date));
    data.photos=data.photos.filter(p=>dayOf(p.created_at)<=end).sort((a,b)=>a.created_at-b.created_at);
    data.dates=data.dates.filter(row=>row.date<=end);
    data.wishes=data.wishes.filter(row=>dayOf(row.completedAt)<=end);
    data.coupons=data.coupons.filter(row=>dayOf(row.redeemedAt)<=end);
    data.care=data.care.filter(row=>dayOf(row.at)<=end);
    data.daily=data.daily.filter(([day])=>day<=end);
    const months=Array(12).fill(0);
    const count=date=>{if (date && date<=end && date.startsWith(year)) months[Number(date.slice(5,7))-1]++};
    for (const row of [...data.stories,...data.dates]) count(row.date);
    for (const p of data.photos) count(dayOf(p.created_at));
    for (const w of data.wishes) count(dayOf(w.completedAt));
    for (const c of data.coupons) count(dayOf(c.redeemedAt));
    for (const log of data.care) count(dayOf(log.at));
    for (const [day] of data.daily) count(day);
    const active=months.filter(Boolean).length;
    const text=Object.keys(labels).map(key=>labels[key]+' '+data[key].length).join(' · ');
    const first=state.start && state.start>year+'-01-01'?state.start:year+'-01-01';
    const last=year===end.slice(0,4)?end:year+'-12-31';
    const together=state.start && first<=last?'这一年一起走过 '+(daynum(last)-daynum(first)+1)+' 天。':'';
    const headline=together+(active?'有 '+active+' 个月留下了记录。':'这一年还没有可收录的记录。');
    const busiest=months.indexOf(Math.max(...months))+1;
    const highlight=active>1?'记录最多的是 '+busiest+' 月，共 '+months[busiest-1]+' 条。':'';
    const summary=headline+highlight+'\n'+text+'\n'+months.map((n,i)=>n?(i+1)+' 月 '+n+' 条':'').filter(Boolean).join(' · ');
    return {data,months,headline:headline+highlight,text,summary,active};
  }
  function paint() {
    const year=picker.value;
    if(!year)return;
    const {months,headline,text,active}=report(year);
    const peak=Math.max(1,...months);
    const chart=months.map((n,i)=>{
      const month=year+'-'+String(i+1).padStart(2,'0');
      return '<button type="button" data-book-month="'+month+'" aria-label="'+(i+1)+' 月，'+n+' 条记录" '+(n?'':'disabled')+'>'+
        '<b>'+(n||'')+'</b><i style="height:'+Math.max(3,Math.round(n/peak*65))+'px"></i><span>'+(i+1)+'月</span></button>';
    }).join('');
    renderContent('#annual-report','<p class="report-intro">'+headline+'</p><p>'+text+'</p>'+
      (active?'<div class="year-bars" role="group" aria-label="按月查看记录">'+chart+'</div>':'')+
      '<small>点月份看当月回忆。按上传日统计照片，日程含已到的生日和纪念日，照顾记录只统计最近保留的 100 条。</small>');
    $('#preview-year').disabled=!active;
    for(const btn of document.querySelectorAll('[data-book-month]'))btn.onclick=()=>{
      $('#memory-month').value=btn.dataset.bookMonth;
      renderBookContents();
      $('#memory-month').focus();
      $('#book-contents').scrollIntoView({block:'center'});
    };
  }
  function preview() {
    if(!needReady())return;
    const year=picker.value, {data,summary}=structuredClone(report(year)), names=[...state.names];
    const favorites=new Set((state.photoNotes||[]).filter(row=>row.star).map(row=>row.id));
    const photos=[...data.photos].sort((a,b)=>Number(favorites.has(b.id))-Number(favorites.has(a.id))||b.created_at-a.created_at).slice(0,24);
    modal(year+' 年 · 两个人的回忆册','<div class="book-summary"><strong>'+esc(names.join(' & '))+'</strong><p>'+esc(summary)+'</p></div>'+
      '<div class="book-preview-photos">'+photos.slice(0,6).map(addPhoto).join('')+'</div>'+data.stories.slice(0,2).map(story).join('')+
      '<p class="form-help">预览只展示部分内容。下载含年度报告、故事和已揭晓的问答等，不含信件。照片优先选收藏，其余从新到旧。文件含私人内容，请妥善保管。</p>'+
      '<label class="form-field">收录照片<select id="year-photos"><option value="24">精选 '+photos.length+' 张（最多 24 张）</option>'+
      (photos.length>6?'<option value="6">精选 6 张</option>':'')+'<option value="0">只要文字</option></select></label>'+
      '<button class="primary" id="download-memory-book">下载年度回忆册 ↓</button><p id="book-progress" class="form-help" role="status"></p>');
    $('#download-memory-book').onclick=()=>{
      const chosen=photos.slice(0,Number($('#year-photos').value));
      return downloadMemoryBook(year,{...data,photos:chosen},names,summary+'\n本册收录 '+chosen.length+' 张照片。');
    };
    loadPagesPhotos();
  }
  function render() {
    if(!ready||!me)return;
    home();
    const selected=picker.value, available=years();
    renderContent('#report-year',available.map(year=>'<option value="'+esc(year)+'">'+esc(year)+' 年</option>').join(''));
    picker.value=available.includes(selected)?selected:available[0];
    paint();
  }
  function reset() {
    for(const selector of ['#season-strip','#report-year','#annual-report']) renderContent(selector,'');
    strip.hidden=true;
  }
  picker.onchange=paint;
  $('#preview-year').onclick=preview;
  root.LittleDaysSeasons={render,reset,reminders,report,onThisDay};
  if(ready) render();
})(globalThis);
