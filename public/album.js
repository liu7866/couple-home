(function (root) {
  const categories = ['人物', '美食', '旅行', '风景', '日常', '宠物', '节日', '其他'];
  let query = '', category = '', matches = null, searchIndex = '', searchVersion = 0, epoch = 0, searching = false;
  let config = null, checking = null, checkedAt = 0, checkedIndex = '', pendingIds = null, organizing = false, preparing = false;
  const orderSelect = $('#album-order'), densityButton = $('#album-density');
  const densityKey = 'little-days-album-density';
  let order = 'newest', compact = false;
  let batch = null;
  try { compact = localStorage.getItem(densityKey) === 'compact'; } catch {}
  function applyDensity() {
    $('#photo-list').dataset.density = compact ? 'compact' : 'normal';
    if (densityButton) {
      densityButton.setAttribute('aria-pressed', String(compact));
      densityButton.textContent = compact ? '舒展排列' : '紧凑排列';
    }
  }
  const onAlbum = () => location.hash === '#/album' || location.hash === '#album';
  const indexVersion = photos => JSON.stringify(photos.map(photo => [photo.id, photo.ai?.updatedAt]));
  function filter(photos, month) {
    if (matches && searchIndex !== indexVersion(photos)) matches = null;
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const rank = matches ? new Map(matches.map((match, i) => [match.id, i])) : null;
    const result = photos.filter(photo => {
      if (root.LittleDaysPhotos && !root.LittleDaysPhotos.matches(photo.id)) return false;
      if (month && !new Date(photo.created_at + 8 * 3600000).toISOString().startsWith(month)) return false;
      if (category === 'unindexed') {
        if (photo.ai && !pendingIds?.has(photo.id)) return false;
      } else if (category && photo.ai?.category !== category) return false;
      if (rank) return rank.has(photo.id);
      if (!words.length) return true;
      const text = [photo.caption, root.LittleDaysPhotos?.category(photo.id), photo.ai?.description, ...(photo.ai?.tags || [])].join(' ').toLocaleLowerCase();
      return words.every(word => text.includes(word));
    });
    if (rank) result.sort((a, b) => rank.get(a.id) - rank.get(b.id));
    else result.sort((a, b) => order === 'oldest' ? a.created_at - b.created_at : b.created_at - a.created_at);
    return result;
  }
  function paint() { albumLimit = 12; renderAlbum(); loadPagesPhotos(); }
  function clearFilters() {
    searchVersion++; query = ''; category = ''; matches = null; searching = false; searchIndex = '';
    albumMonth = ''; order = 'newest';
    root.LittleDaysPhotos?.clear();
    $('#album-query').value = ''; $('#album-category').value = ''; $('#album-month').value = '';
    if (orderSelect) { orderSelect.value = order; orderSelect.disabled = false; }
  }
  function reset() {
    batch?.dispose();
    clearFilters(); epoch++;
    config = null; checking = null; checkedAt = 0; checkedIndex = ''; pendingIds = null; organizing = false; preparing = false;
  }
  function check(force = false) {
    if (!ready || !onAlbum() || organizing) return;
    if (checking) return checking;
    const index = indexVersion(state.photos);
    if (!force && index === checkedIndex && Date.now() - checkedAt < 60000) return;
    checking = refreshStatus(epoch, index);
    return checking;
  }
  async function refreshStatus(started, index) {
    try {
      const data = await api('/api/album-ai');
      if (started !== epoch) return;
      config = data; pendingIds = data.enabled ? new Set(data.pendingIds) : null;
    } catch {
      if (started !== epoch) return;
      config = null; pendingIds = null;
    }
    checking = null; checkedAt = Date.now(); checkedIndex = index;
    // A second member may have uploaded or indexed photos while this request was pending.
    if (category === 'unindexed' && onAlbum()) { renderAlbum(); loadPagesPhotos(); }
    else renderTools();
  }
  function renderTools() {
    if (batch && !batch.current()) batch.dispose();
    const counts = new Map(); let organized = 0;
    for (const photo of state.photos) if (photo.ai) {
      counts.set(photo.ai.category, (counts.get(photo.ai.category) || 0) + 1);
      organized++;
    }
    renderContent('#album-category', '<option value="">全部分类</option><option value="unindexed">尚未整理</option>' +
      categories.map(name => `<option value="${name}">${name}（${counts.get(name) || 0}）</option>`).join(''));
    $('#album-category').value = category;
    if (orderSelect) {
      orderSelect.value = order;
      orderSelect.disabled = !!matches || searching;
      orderSelect.title = orderSelect.disabled ? 'AI 搜索按相关度排列，文字搜索可按时间排列。' : '';
    }
    const ai = ready && !!config?.enabled;
    $('#album-semantic').hidden = !ai;
    $('#album-semantic').disabled = !ai || searching;
    $('#album-organize').hidden = !ai || !me?.canManagePasswords;
    $('#album-organize').disabled = !ai || preparing || organizing;
    // Keep local metadata removable after the deployment's AI settings are turned off.
    $('#album-ai-clear').hidden = !me?.canManagePasswords || !organized;
    $('#album-ai-note').hidden = !ai;
    $('#album-ai-note').textContent = ai
      ? `已索引 ${config.indexed} / ${state.photos.length} 张。AI 搜索会发送搜索词，整理会发送确认的照片和备注至 ${config.provider}，可能产生费用。`
      : '';
    $('#album-search-note').textContent = searching ? '正在找相近的回忆……' : matches ? `找到 ${matches.length} 张相关照片，按相关度排列。可继续筛选月份和分类。` : query ? '正在按备注、描述和标签查找。' : '';
    void check();
  }
  async function semantic() {
    if (!needReady() || searching) return;
    const text = $('#album-query').value.trim(); if (!text) return toast('先描述一下想找的照片吧。');
    if (!config?.enabled) return toast('请部署者先配置 AI 服务，也可以直接用文字搜索。');
    const currentEpoch = epoch, version = ++searchVersion, index = indexVersion(state.photos); searching = true; renderTools();
    try {
      const data = await api('/api/album-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: text }) });
      if (currentEpoch !== epoch || version !== searchVersion) return;
      if (index !== indexVersion(state.photos)) return toast('相册刚刚更新了，再找一次吧。');
      query = text; matches = data.matches; searchIndex = index; paint();
      if (!data.indexed) toast('先请管理员整理几张照片，再来找回忆吧。');
    } catch (error) { if (currentEpoch === epoch && version === searchVersion) toast(error.message); }
    finally { if (currentEpoch === epoch && version === searchVersion) { searching = false; renderTools(); } }
  }
  async function organize() {
    if (!needReady() || !me?.canManagePasswords || preparing || organizing) return;
    const started = epoch;
    preparing = true; $('#album-organize').disabled = true;
    try { await check(true); }
    finally { if (started === epoch) { preparing = false; renderTools(); } }
    if (started !== epoch || !onAlbum() || !config?.enabled || !me?.canManagePasswords) return;
    if (checking) return toast('相册刚刚更新了，等照片同步后再试一次。');
    const photos = filter(state.photos, albumMonth).filter(photo => pendingIds.has(photo.id)).slice(0, 5);
    if (!photos.length) return toast('当前筛选内的照片都已整理，也可以换个月份看看。');
    if (!requestModalClose()) return;
    modal('给回忆分个类');
    form(`<p class="form-help">本次整理当前筛选中的 ${photos.length} 张未完成照片，每批最多 5 张。会发送照片和备注至 ${esc(config.provider)}，保存 AI 生成的描述、标签和分类。可能产生该服务的费用，结果也可能不准确。</p><label class="remember-choice"><input type="checkbox" name="consent" required> 我同意将这 ${photos.length} 张照片和备注交给该 AI 服务分析</label><p id="album-progress" class="form-help" role="status"></p><button type="button" class="text-button" id="album-stop" hidden>完成当前照片后停止</button>`, async data => {
      if (started !== epoch || !ready || !me?.canManagePasswords || organizing) return;
      if (data.get('consent') !== 'on') throw Error('请先确认照片分析。');
      const currentEpoch = epoch; let stopped = false, completed = 0;
      organizing = true; $('#modal').dataset.busy = '1'; $('#album-stop').hidden = false;
      $('#album-stop').onclick = () => { stopped = true; $('#album-stop').disabled = true; };
      try {
        for (const photo of photos) {
          if (stopped || currentEpoch !== epoch) break;
          $('#album-progress').textContent = `正在整理第 ${completed + 1} / ${photos.length} 张……`;
          await api('/api/album-ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photoId: photo.id, consent: true }) });
          if (currentEpoch !== epoch) return;
          completed++; await refreshNow();
        }
        if (currentEpoch === epoch) { $('#modal').dataset.busy = '0'; close(); toast(`已整理 ${completed} 张照片，结果已保存。`); }
      } catch (error) {
        if (currentEpoch === epoch) $('#album-progress').textContent = `已完成 ${completed} 张。${error.message} 可重试，已完成的不会重复分析。`;
        throw error;
      } finally {
        if (currentEpoch === epoch) { organizing = false; $('#modal').dataset.busy = '0'; $('#album-stop').hidden = true; checkedAt = 0; void check(true); }
      }
    });
    $('#active-form button[type="submit"]').textContent = '确认并开始整理';
  }
  function openBatch() {
    if (!needReady()) return;
    const dialog = $('#modal');
    if (dialog.open && !requestModalClose()) return;
    batch?.dispose();
    modal('把照片收藏进相册');
    // FileList cannot represent a list edited with drag/drop and removal.
    // Keep the pending count in FormData so closing an unsaved form warns.
    form(
      '<label class="batch-drop"><strong>选择照片或拖到这里</strong><span>可以多次添加，每次收藏最多 20 张，原图每张不超过 20 MB。</span>' +
      '<input id="batch-files" type="file" accept="image/*" multiple></label>' +
      '<input type="hidden" name="batchCount" value="0">' +
      field('共用备注（可选）', 'caption', 'text', '', 'maxlength="80" placeholder="没有单独填写的照片会用这一句"') +
      '<p class="batch-summary"></p><ul class="batch-list" aria-label="待收藏的照片"></ul>' +
      '<progress id="upload-progress" max="100" value="0" aria-label="收藏进度" hidden></progress>' +
      '<p class="form-help" id="upload-status" role="status"></p>', save);
    const active = $('#active-form'), slot = me.slot, rows = [];
    const drop = $('.batch-drop'), picker = $('#batch-files'), shared = active.elements.namedItem('caption');
    const count = active.elements.namedItem('batchCount'), list = $('.batch-list'), summary = $('.batch-summary');
    const progress = $('#upload-progress'), note = $('#upload-status'), submit = $('#active-form button[type="submit"]');
    let busy = false, preparingPhotos = Promise.resolve();
    batch = { current, dispose };
    function current() {
      return batch?.dispose === dispose && ready && me?.slot === slot && active.isConnected && dialog.open;
    }
    function release(row) {
      if (row.url) URL.revokeObjectURL(row.url);
      row.file = row.blob = row.url = null;
      row.remove.onclick = null;
      row.node.remove();
    }
    function dispose() {
      if (batch?.dispose !== dispose) return;
      batch = null;
      dialog.removeEventListener('close', onClose);
      rows.forEach(release); rows.length = 0;
      picker.onchange = drop.ondrop = drop.ondragover = drop.ondragleave = null;
      picker.value = shared.value = note.textContent = '';
      count.value = '0';
      if (active.isConnected) {
        dialog.dataset.busy = '0';
        if (dialog.open) close();
      }
    }
    function onClose() {
      // A previous dialog's queued close event may arrive after reopening.
      if (!dialog.open || !active.isConnected) dispose();
    }
    dialog.addEventListener('close', onClose);
    function status(row, state, message) {
      row.node.dataset.status = state;
      row.node.querySelector('.batch-state').textContent = message;
    }
    function update() {
      const saved = rows.filter(row => row.saved).length, pending = rows.length - saved;
      count.value = String(pending);
      if (!pending && saved) shared.value = '';
      summary.textContent = saved ? '已收藏 ' + saved + ' 张，待处理 ' + pending + ' 张' : '已选择 ' + rows.length + ' / 20 张，准备好后再收藏。';
      picker.disabled = busy || rows.length === 20;
      shared.disabled = busy;
      for (const row of rows) row.caption.disabled = row.remove.disabled = busy || row.saved;
      submit.textContent = busy ? '正在收藏…' : !pending && saved ? '刷新相册' :
        rows.some(row => row.node.dataset.status === 'failed') ? '重试未完成的照片' : '收藏照片';
    }
    function lock(value) {
      busy = value; dialog.dataset.busy = value ? '1' : '0'; update();
    }
    function changed() {
      progress.hidden = true;
      note.textContent = '';
      active.querySelector('.form-error').hidden = true;
    }
    async function prepare(row) {
      if (!current() || !rows.includes(row)) return;
      try {
        const jpeg = await compressPhoto(row.file);
        if (!current() || !rows.includes(row)) return;
        if (jpeg === row.file || jpeg?.type !== 'image/jpeg' || !(jpeg.size >= 3 && jpeg.size <= 4 * 1024 * 1024)) {
          throw Error('无法生成有效的压缩照片。');
        }
        row.url = URL.createObjectURL(jpeg);
        row.node.querySelector('img').src = row.url;
        row.blob = jpeg;
        status(row, 'waiting', '待收藏');
      } catch {
        if (current() && rows.includes(row)) status(row, 'failed', '无法读取，请移除后重新选择。');
      } finally { row.file = null; }
    }
    function append(file) {
      const node = document.createElement('li');
      node.className = 'batch-photo';
      node.innerHTML = '<img alt="" loading="lazy" decoding="async"><div class="batch-info"><span class="batch-name"></span>' +
        '<input type="text" maxlength="80" placeholder="单独备注（可选）"><span class="batch-state"></span></div>' +
        '<button type="button" class="batch-remove">移除</button>';
      const row = { node, file, caption: node.querySelector('input'), remove: node.querySelector('button'), saved: false };
      node.querySelector('.batch-name').textContent = file.name;
      row.caption.setAttribute('aria-label', file.name + ' 的单独备注');
      row.remove.setAttribute('aria-label', '移除 ' + file.name);
      row.remove.onclick = () => {
        if (!current() || busy || row.saved || !rows.includes(row)) return;
        rows.splice(rows.indexOf(row), 1); release(row);
        changed(); update();
      };
      rows.push(row); list.append(node); status(row, 'waiting', '正在准备预览…');
      // Decode one original at a time. The preview and every retry use the
      // very same compressed JPEG, never a raw file or a second encoding.
      preparingPhotos = preparingPhotos.then(() => prepare(row));
    }
    function select(files) {
      if (!current() || busy || !files?.length) return;
      changed();
      if (rows.length + files.length > 20) {
        note.textContent = '一次最多收藏 20 张，本次选择未添加。请分批选择。'; return;
      }
      let invalid = 0;
      for (const file of files) {
        if (!file.type?.startsWith('image/') || !(file.size > 0 && file.size <= 20 * 1024 * 1024)) invalid++;
        else append(file);
      }
      note.textContent = invalid ? '已跳过 ' + invalid + ' 个文件，请选择非空且不超过 20 MB 的图片。' : '';
      update();
    }
    picker.onchange = () => { select(picker.files); picker.value = ''; };
    drop.ondragover = event => { event.preventDefault(); if (!busy) drop.classList.add('is-dragging'); };
    drop.ondragleave = () => drop.classList.remove('is-dragging');
    drop.ondrop = event => {
      event.preventDefault(); drop.classList.remove('is-dragging'); select(event.dataTransfer?.files);
    };
    update();

    async function save() {
      if (!current() || busy) return;
      if (!rows.length) throw Error('请先选择照片。');
      lock(true); note.textContent = '正在准备照片…';
      try {
        await preparingPhotos;
        if (!current()) return;
        if (rows.some(row => !row.saved && !row.blob)) {
          note.textContent = ''; throw Error('请先移除无法读取的照片。');
        }
        progress.hidden = false;
        let failed;
        for (const [i, row] of rows.entries()) {
          if (row.saved) continue;
          const caption = row.caption.value.trim() || shared.value.trim();
          const report = percent => {
            if (!current() || !busy || row.saved) return;
            progress.value = (i * 100 + percent) / rows.length;
            if (percent === 0) note.textContent = '正在收藏第 ' + (i + 1) + ' / ' + rows.length + ' 张…';
            status(row, 'uploading', '正在收藏 ' + percent + '%');
          };
          report(0);
          try {
            const result = await uploadPhoto(row.blob, caption, true, report);
            if (!current()) return;
            if (!result?.id) throw Error('尚未收到照片保存确认。');
            row.saved = true; row.duplicate = !!result.existed; row.caption.value = caption;
            row.blob = null; row.remove.hidden = true;
            status(row, 'saved', row.duplicate ? '相册已有，已跳过' : '已收藏');
            progress.value = (i + 1) * 100 / rows.length; update();
          } catch (error) {
            if (!current()) return;
            failed = error; status(row, 'failed', '尚未确认保存，可重试。'); break;
          }
        }
        const saved = rows.filter(row => row.saved).length;
        note.textContent = '已处理 ' + saved + ' / ' + rows.length + ' 张。';
        if (saved) { clearFilters(); albumLimit = Math.max(12, saved); }
        try { await refreshNow(); }
        catch { if (!failed && current()) throw Error('照片已收藏，暂时无法刷新相册。再次刷新不会重复上传。'); }
        if (!current()) return;
        if (failed) throw Error((failed.message || '没有保存成功。') + ' 重试时只会处理未完成的照片。');
        const duplicates = rows.filter(row => row.duplicate).length;
        dispose();
        toast(duplicates ? '新增 ' + (saved - duplicates) + ' 张，已跳过 ' + duplicates + ' 张重复照片' : saved + ' 张回忆已收藏，可以继续添加 ♡');
      } finally {
        if (current()) lock(false);
        else dispose();
      }
    }
  }
  root.LittleDaysAlbum = { filter, renderTools, reset, openBatch };
  applyDensity();
  if (densityButton) densityButton.onclick = () => {
    compact = !compact;
    applyDensity();
    try { localStorage.setItem(densityKey, compact ? 'compact' : 'normal'); } catch {}
    loadPagesPhotos();
  };
  if (orderSelect) orderSelect.onchange = () => {
    order = orderSelect.value === 'oldest' ? 'oldest' : 'newest';
    paint();
  };
  $('#album-query').oninput = event => { searchVersion++; searching = false; query = event.target.value.trim(); matches = null; paint(); };
  $('#album-search-form').onsubmit = event => { event.preventDefault(); searchVersion++; searching = false; query = $('#album-query').value.trim(); matches = null; paint(); };
  $('#album-semantic').onclick = semantic;
  $('#album-search-clear').onclick = () => { clearFilters(); paint(); };
  $('#album-category').onchange = event => { category = event.target.value; paint(); };
  $('#album-organize').onclick = () => organize().catch(error => toast(error.message));
  $('#album-ai-clear').onclick = async () => {
    if (!needReady() || !me?.canManagePasswords || organizing || !confirm('清除所有 AI 描述、标签和索引？原照片和备注会保留。')) return;
    const currentEpoch = epoch;
    try {
      await api('/api/album-ai', { method: 'DELETE' }); if (currentEpoch !== epoch) return;
      matches = null; category = ''; await refreshNow(); await check(true); toast('AI 整理结果已清除，照片仍在相册里。');
    } catch (error) { if (currentEpoch === epoch) toast(error.message); }
  };
  window.addEventListener('little-days-page-change', () => { void check(); });
  renderTools();
})(globalThis);
