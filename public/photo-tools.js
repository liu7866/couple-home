// Shared albums are independent of optional AI tags. Filters stay in memory.
(function (root) {
  const group = $('#album-group'), stars = $('#album-stars');
  let notes = new Map(), favorite = false;
  const category = id => notes.get(id)?.category || '';
  function matches(id) {
    return (!favorite || !!notes.get(id)?.star) && (!group.value || group.value === category(id));
  }
  function badge(id) {
    const row = notes.get(id);
    return row ? '<p class="photo-badge">' + (row.star ? '♥ 收藏 ' : '') + esc(row.category) + '</p>' : '';
  }
  function update() {
    notes = new Map((state.photoNotes || []).map(row => [row.id, row]));
    const selected = group.value;
    const groups = new Map();
    let count = 0;
    for (const {category, star} of notes.values()) {
      if (category) groups.set(category, 1 + (groups.get(category) || 0));
      if (star) count++;
    }
    renderContent('#album-group','<option value="">全部自定义分类</option>' +
      [...groups].sort(([a],[b])=>a.localeCompare(b,'zh')).map(([name,n])=>
        '<option value="'+esc(name)+'">'+esc(name)+' · '+n+'</option>').join(''));
    group.value = groups.has(selected) ? selected : '';
    stars.textContent = (favorite ? '♥ 已筛选收藏' : '♡ 只看收藏') + ' · ' + count;
    stars.setAttribute('aria-pressed',String(favorite));
  }
  function clear() {
    favorite = false;
    group.value = '';
    notes.clear();
    stars.setAttribute('aria-pressed','false');
    stars.textContent = '♡ 只看收藏';
    renderContent('#album-group','<option value="">全部自定义分类</option>');
  }
  function paint() { albumLimit = 12; renderAlbum(); loadPagesPhotos(); }
  group.onchange = paint;
  stars.onclick = () => { favorite = !favorite; paint(); };
  function edit(id) {
    const expected = {category:category(id),star:!!notes.get(id)?.star};
    const options = [...new Set([...notes.values()].map(row=>row.category).filter(Boolean))];
    modal('整理这张照片');
    form('<label class="form-field">自定义分类<input maxlength="24" name="category" list="photo-groups" placeholder="例如，第一次旅行" value="'+esc(expected.category)+'"></label>'+
      '<datalist id="photo-groups">'+options.map(name=>'<option value="'+esc(name)+'"></option>').join('')+'</datalist>'+
      '<label class="draft-choice"><input type="checkbox" name="star" '+(expected.star?'checked':'')+'>加入两个人的收藏</label>'+
      '<p class="form-help">两个人都能查看和修改。留空会移出自定义分类，AI 标签会保留。</p>',async data=>{
        await mutate('photo.organize',{id,expected,category:data.get('category').trim(),star:data.has('star')});
        close();
        toast('两个人的相册已更新 ♡');
      });
    $('#active-form button[type="submit"]').textContent = '保存整理';
  }
  async function download(id,button) {
    const generation = sessionGeneration;
    const live = () => generation === sessionGeneration && ready && button.isConnected &&
      $('#modal').open && state.photos.some(row=>row.id===id);
    button.disabled = true;
    try {
      const res = await backendFetch('/api/photos/'+encodeURIComponent(id),{cache:'no-store',signal:AbortSignal.timeout(60000)});
      if (!res.ok || !/^image\/jpeg(?:;|$)/i.test(res.headers.get('content-type')||'')) throw Error();
      const blob = await res.blob();
      const header = new Uint8Array(await blob.slice(0,3).arrayBuffer());
      if (header[0]!==255 || header[1]!==216 || header[2]!==255) throw Error();
      if (!live()) return;
      const link=document.createElement('a'), url=URL.createObjectURL(blob);
      setTimeout(()=>URL.revokeObjectURL(url),60000);
      link.href=url;
      link.download='我们的小日子-'+id+'.jpg';
      document.body.append(link);
      try { link.click(); } finally { link.remove(); }
      toast('已发起下载，请在下载列表中确认。');
    } catch { if (live()) toast('照片下载未完成，请检查网络或重新登录。'); }
    finally { button.disabled=false; }
  }
  function attach(id) {
    const bar=$('.photo-viewer-actions');
    bar.insertAdjacentHTML('beforebegin','<div class="photo-actions">'+badge(id)+
      '<button type="button" class="outline" id="photo-organize">分类与收藏</button>'+
      '<button type="button" class="outline" id="photo-download">下载照片 ↓</button></div>');
    $('#photo-organize').onclick=()=>edit(id);
    $('#photo-download').onclick=event=>download(id,event.currentTarget);
  }
  root.LittleDaysPhotos={category,matches,badge,update,clear,attach};
  if (ready) paint();
})(globalThis);
