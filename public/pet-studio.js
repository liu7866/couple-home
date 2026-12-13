// The original fieldsets remain in form order, including stages outside the active view.
(function (root) {
  const swatches = [
    ['燕麦','#e9c49a'],['奶白','#fff3db'],['蜜桃','#dfb8ab'],
    ['青梨','#c3c8a4'],['雾蓝','#9eb8cb'],['可可','#754f45'],
  ];
  const motions = [
    ['idle','安静陪伴'],['feed','吃零食'],['play','追小球'],
    ['pet','被摸摸'],['duet','双人陪伴'],['sleep','睡觉'],
    ['tired','犯困'],['hungry','肚子饿'],['lonely','想你了'],
  ];
  function node(tag, className, label) {
    const el=document.createElement(tag);
    if (className) el.className=className;
    if (label) el.textContent=label;
    if (tag==='button') el.type='button';
    return el;
  }
  const field=(row,name)=>row.querySelector(`[name="${name}"]`);

  function attach(list, active, xp=0) {
    if (!list.children.length || list.dataset.studio) return;
    list.dataset.studio='true';
    active.classList.add('pet-studio');
    const stages=node('div','studio-stages');
    stages.setAttribute('role','group');
    stages.setAttribute('aria-label','选择成长阶段');
    list.before(stages);
    const controls=new WeakMap();
    let selected, mood='idle';

    function prepare(row) {
      const tab=node('button','studio-step');
      const title=node('span'),number=node('b');
      tab.append(number,title);
      tab.onclick=()=>show(row);
      const preview=row.querySelector('.pet-stage-preview');
      const panel=node('div','studio-scene'), info=node('div','studio-scene-info');
      const heading=node('strong'), caption=node('span');
      const label=node('label',null,'动作预览'), select=node('select');
      for (const [value,text] of motions) {
        const option=node('option',null,text);
        option.value=value;
        select.append(option);
      }
      // No name on the select: a preview never changes the pet's saved state or form dirtiness.
      select.onchange=()=>{mood=select.value;preview.dataset.state=mood};
      label.append(select);
      info.append(heading,caption,label);
      preview.before(panel);
      panel.append(preview,info);

      const palette=node('div','studio-colors');
      palette.setAttribute('role','group');
      palette.setAttribute('aria-label','预设毛色');
      const color=field(row,'stageColor');
      for (const [name,value] of swatches) {
        const button=node('button','studio-color');
        button.setAttribute('aria-label',name+'色');
        button.title=name+'色';
        button.style.setProperty('--swatch',value);
        button.onclick=()=>{
          color.value=value;
          color.dispatchEvent(new Event('input',{bubbles:true}));
        };
        palette.append(button);
      }
      row.querySelector('[data-remove-stage]').before(palette);
      controls.set(row,{tab,title,number,heading,caption,preview,select,palette,color});
    }

    function show(row) {
      selected=row;
      for (const item of list.children) {
        const current=item===selected;
        item.hidden=!current;
        const {tab,select,preview}=controls.get(item);
        tab.setAttribute('aria-pressed',String(current));
        if (current) {
          select.value=mood;
          preview.dataset.state=mood;
        }
      }
    }

    function refresh() {
      const rows=Array.from(list.children);
      const thresholds=rows.map(row=>Number(field(row,'stageStart').value));
      const ordered=thresholds.every((value,i)=>i===0?value===0:value>thresholds[i-1]&&Number.isSafeInteger(value)&&value<=100000000);
      const current=ordered?thresholds.findLastIndex(value=>value<=xp):-1;
      for (const [i,row] of rows.entries()) {
        const {tab,title,number,heading,caption,color,palette}=controls.get(row);
        const input=field(row,'stageName'),label=input.value.trim();
        input.setCustomValidity(label?'':'请填写阶段名称。');
        const name=label||'未命名';
        row.id='pet-stage-'+(i+1);
        tab.setAttribute('aria-controls',row.id);
        tab.setAttribute('aria-label',`第 ${i+1} 阶段，${name}${i===current?'，当前阶段':''}`);
        tab.title=name;
        number.textContent=i+1;
        title.textContent=name;
        heading.textContent=!ordered?'请检查成长值':i===current?'当前阶段':i<current?'已度过的阶段':'还差 '+(thresholds[i]-xp)+' 点';
        caption.textContent='当前成长值 '+xp;
        for (const [index,button] of Array.from(palette.children).entries()) {
          button.setAttribute('aria-pressed',String(swatches[index][1]===color.value));
        }
      }
      return rows[Math.max(0,current)];
    }

    function rebuild() {
      const rows=Array.from(list.children);
      for (const row of rows) if(!controls.has(row)) prepare(row);
      stages.replaceChildren(...rows.map(row=>controls.get(row).tab));
      const current=refresh();
      show(selected&&rows.includes(selected)?selected:current);
    }

    rebuild();
    active.addEventListener('input',refresh);
    active.addEventListener('change',refresh);
    stages.addEventListener('keydown',e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      e.preventDefault();
      const items=Array.from(stages.children);
      const i=items.indexOf(e.target),step=e.key==='ArrowRight'?1:-1;
      const next=items[e.key==='Home'?0:e.key==='End'?items.length-1:(i+step+items.length)%items.length];
      next.focus();next.click();
    });
    // Registered after the editor's own add/remove callbacks, so the new row order is final.
    active.querySelector('#add-pet-stage').addEventListener('click',()=>{
      rebuild();show(list.lastElementChild);
      controls.get(selected).tab.focus();
    });
    list.addEventListener('click',e=>{
      if(!e.target.closest('[data-remove-stage]') || list.contains(selected))return;
      const index=Array.from(stages.children).indexOf(controls.get(selected).tab);
      rebuild();
      show(list.children[Math.min(index,list.children.length-1)]);
      controls.get(selected).tab.focus();
    });
    // Native validation dispatches an invalid event for each failing field.
    // Reveal the first failure before the browser attempts to focus that input.
    let invalidField;
    active.addEventListener('invalid',e=>{
      if(invalidField){e.preventDefault();return}
      invalidField=e.target;
      const row=invalidField.closest('[data-stage-row]');
      if(row)show(row);
      setTimeout(()=>{invalidField=null},0);
    },true);
    active.querySelector('button[type="submit"]').textContent='保存宠物设计';
    return rebuild;
  }
  root.LittleDaysStudio={attach};
})(globalThis);
