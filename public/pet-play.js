(function (root) {
  const defaults={cushion:50,plant:16,rug:50,lamp:84,photo:80,stars:50};
  function sliders(room) {
    return '<details class="furniture"><summary>摆放家具 · 调整左右位置</summary><p class="form-help">勾选装饰后可移动。位置会随小窝一起保存。</p>'+
      ROOM_DECOR.map(([id,name])=>{
        const min=id==='rug'?38:id==='cushion'?25:16;
        const x=room.layout?.[id];
        return '<label>'+name+'<input type="range" name="place-'+id+'" data-piece="'+id+
          '" min="'+min+'" max="'+(100-min)+'" value="'+(x??defaults[id])+
          '"><input type="hidden" name="position-'+id+'" value="'+(x??'')+'"><output></output></label>';
      }).join('')+'<button type="button" class="text-button" id="default-layout">恢复原始位置</button></details>';
  }
  const inputs=()=>document.querySelectorAll('#active-form [data-piece]');
  function positions() {
    const layout={};
    for (const input of inputs()) {
      const id=input.dataset.piece, set=input.nextElementSibling;
      const enabled=$('#active-form [name="item"][value="'+id+'"]').checked;
      input.disabled=!enabled;
      input.parentElement.hidden=!enabled;
      if (set.value!=='') layout[id]=Number(set.value);
      set.nextElementSibling.textContent=set.value===''?'默认':set.value+'%';
    }
    return layout;
  }
  function reposition(layout) {
    for (const input of inputs()) {
      const id=input.dataset.piece;
      input.value=layout[id]??defaults[id];
      input.nextElementSibling.value=layout[id]??'';
    }
  }
  function bind(preview) {
    for (const input of inputs()) input.oninput=()=>{
      input.nextElementSibling.value=input.value;
      preview();
    };
    $('#default-layout').onclick=()=>{reposition({});preview()};
  }
  function play() {
    if (!needReady()) return;
    const generation=sessionGeneration;
    const deck=['草莓 🍓','月亮 🌙','树叶 🍃','毛线 🧶'];
    deck.push(...deck);
    for (let i=deck.length-1;i>0;i--) {
      const j=Math.floor(Math.random()*(i+1));
      [deck[i],deck[j]]=[deck[j],deck[i]];
    }
    modal('和'+state.pet.name+'玩翻翻乐',
      '<p class="form-help">找到四对相同的图案。通关算一次陪玩，睡眠和休息规则与平时相同。</p>'+
      '<div class="match-board">'+deck.map((_,i)=>'<button type="button" aria-label="翻开第 '+(i+1)+' 张">?</button>').join('')+
      '</div><p role="status" id="match-score">试着翻开第一张吧</p><button class="outline" id="replay">重新洗牌</button>');
    let first=null, waiting=false, turns=0, pairs=0;
    const board=$('.match-board'), score=$('#match-score'), retry=$('#replay');
    const live=()=>ready && sessionGeneration===generation && board.isConnected && $('#modal').open;
    retry.onclick=play;
    const buttons=[...board.querySelectorAll('button')];
    buttons.forEach((button,i)=>button.onclick=async()=>{
      if (!live() || waiting || button.disabled || first===i) return;
      button.textContent=deck[i].split(' ')[1];
      button.setAttribute('aria-label',deck[i]);
      button.classList.add('flipped');
      if (first===null) { first=i; return; }
      const previous=first;
      first=null;
      turns++;
      if (deck[i]===deck[previous]) {
        button.disabled=buttons[previous].disabled=true;
        pairs++;
      } else {
        waiting=true;
        setTimeout(()=>{
          if (!live()) return;
          for (const n of [i,previous]) {
            buttons[n].textContent='?';
            buttons[n].classList.remove('flipped');
            buttons[n].setAttribute('aria-label','翻开第 '+(n+1)+' 张');
          }
          waiting=false;
        },850);
      }
      score.textContent='找到 '+pairs+' / 4 对 · 翻了 '+turns+' 轮';
      if (pairs!==4) return;
      waiting=retry.disabled=true;
      try {
        if (state.pet.sleepingUntil>Date.now()) throw Error('小家伙睡着了，醒来再陪它玩吧。');
        await mutate('pet.care',{action:'play'});
        if (live()) score.textContent+=' · 通关！已记入陪伴日记 ♡';
      } catch (err) { if (live()) score.textContent+=' · 通关！'+err.message; }
      finally { retry.disabled=false; }
    });
  }
  root.LittleDaysPlay={sliders,positions,reposition,bind};
  $('#pet-match').onclick=play;
})(globalThis);
