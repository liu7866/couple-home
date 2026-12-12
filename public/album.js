(function (root) {
  const categories = ['人物', '美食', '旅行', '风景', '日常', '宠物', '节日', '其他'];
  let query = '', category = '', matches = null, searchIndex = '', searchVersion = 0, epoch = 0, searching = false;
  let config = null, checking = null, checkedAt = 0, checkedIndex = '', pendingIds = null, organizing = false, preparing = false;
  const orderSelect = $('#album-order'), densityButton = $('#album-density');
  const densityKey = 'little-days-album-density';
  let order = 'newest', compact = false;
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
      if (month && !new Date(photo.created_at + 8 * 3600000).toISOString().startsWith(month)) return false;
      if (category === 'unindexed') {
        if (photo.ai && !pendingIds?.has(photo.id)) return false;
      } else if (category && photo.ai?.category !== category) return false;
      if (rank) return rank.has(photo.id);
      if (!words.length) return true;
      const text = [photo.caption, photo.ai?.description, ...(photo.ai?.tags || [])].join(' ').toLocaleLowerCase();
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
    $('#album-query').value = ''; $('#album-category').value = ''; $('#album-month').value = '';
    if (orderSelect) { orderSelect.value = order; orderSelect.disabled = false; }
  }
  function reset() {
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
  root.LittleDaysAlbum = { filter, renderTools, reset };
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
