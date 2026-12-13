// Keep search terms in this tab only. All three lists share the authenticated
// state, the existing add/remove actions and the same modal editing flow.
(function (root) {
  const pageSize = 24;
  const sections = {
    story: {
      key: 'stories', label: '故事', unit: '篇', placeholder: '搜索标题、内容或日期',
      filters: [['linked', '已关联约会'], ['solo', '独立记录']],
      empty: '故事从哪一天开始？点「记下一个瞬间」，写下第一段回忆。',
    },
    wish: {
      key: 'wishes', label: '心愿', unit: '个', placeholder: '搜索心愿',
      filters: [['open', '未完成'], ['done', '已完成']],
      empty: '还没有心愿。写下下次想一起做的事吧。',
    },
    letter: {
      key: 'letters', label: '悄悄话', unit: '封', placeholder: '搜索已开启的信和署名',
      filters: [['opened', '已开启'], ['sealed', '待开启']],
      empty: '信箱还是空的。写一句悄悄话，或给未来的你们寄封信。',
    },
  };
  const views = {};
  const normalize = value => value.normalize('NFKC').toLowerCase().trim();
  const sealed = row => Boolean(row.locked || row.openDate > today());

  function matches(kind, row, filter, words, links) {
    if (kind === 'letter' && sealed(row)) {
      // Never inspect an unopened letter's body, even in an older local preview.
      return !words.length && filter !== 'opened';
    }
    if (kind === 'letter' && filter === 'sealed') return false;
    if (kind === 'wish' && filter && row.done !== (filter === 'done')) return false;
    if (kind === 'story' && filter && links.has(row.id) !== (filter === 'linked')) return false;
    if (!words.length) return true;
    const parts = kind === 'wish' ? [row.text] : [kind === 'story' ? row.title : row.author, row.text, row.date, fmt(row.date)];
    const haystack = normalize(parts.join(' '));
    return words.every(word => haystack.includes(word));
  }

  function visibleRows(kind, rows, links) {
    const { query, filter, sort } = views[kind];
    const words = normalize(query.value).split(/\s+/).filter(Boolean);
    const found = rows.filter(row => matches(kind, row, filter.value, words, links));
    // Same-day records follow insertion order. Never reorder the source arrays.
    if (sort.value === 'latest') found.reverse();
    const direction = sort.value === 'latest' ? -1 : 1;
    return found.sort((a, b) => direction * (kind === 'wish'
      ? (a.createdAt || 0) - (b.createdAt || 0) : a.date.localeCompare(b.date)));
  }

  function item(kind, row, links) {
    const id = esc(row.id);
    if (kind === 'story') {
      return `<article class="story">
        <div class="journal-meta"><time datetime="${esc(row.date)}">${esc(fmt(row.date))}</time>
          ${links.has(row.id) ? '<small class="journal-tag">约会</small>' : ''}
          <button class="text-button journal-edit" type="button" data-edit-story="${id}" aria-label="编辑故事「${esc(row.title)}」">编辑</button>
          <button class="remove" type="button" data-remove-story="${id}" aria-label="移除故事「${esc(row.title)}」">移除</button>
        </div>
        <h3>${esc(row.title)}</h3><p>${esc(row.text)}</p></article>`;
    }
    if (kind === 'wish') {
      const text = esc(row.text);
      return `<div class="wish-row${row.done ? ' done' : ''}">
        <button class="wish-toggle" type="button" data-toggle-wish="${id}" aria-label="${row.done ? '取消完成' : '完成'}「${text}」" aria-pressed="${Boolean(row.done)}">${row.done ? '✓' : ''}</button>
        <span>${text}</span>
        <button class="text-button journal-edit" type="button" data-edit-wish="${id}" aria-label="编辑心愿「${text}」">编辑</button>
        <button class="remove" type="button" data-remove-wish="${id}" aria-label="移除心愿「${text}」">×</button></div>`;
    }
    const locked = sealed(row);
    return `<article class="letter${locked ? ' locked' : ''}">
      <button class="remove" type="button" data-remove-letter="${id}" aria-label="移除${esc(fmt(row.date))}的信">移除</button>
      <time datetime="${esc(row.date)}">${esc(row.author)} · ${esc(fmt(row.date))}${row.openDate ? ' · ' + esc(fmt(row.openDate)) + ' 开启' : ''}</time>
      <p>${locked ? '✉ 这封信还在等约定的那一天。' : esc(row.text)}</p></article>`;
  }

  function draw(kind, revealId) {
    // An input or composition event may finish after the login gate opened.
    if (!ready) return;
    const config = sections[kind], view = views[kind], rows = state[config.key];
    const links = kind === 'story' ? new Set((state.dateIdeas || []).map(idea => idea.storyId)) : null;
    const found = visibleRows(kind, rows, links);
    // A backdated memory may belong to a later page, even just after saving.
    if (revealId) view.limit = Math.max(view.limit, found.findIndex(row => row.id === revealId) + 1);
    const active = Boolean(view.query.value || view.filter.value || view.sort.value !== 'latest');
    view.tools.hidden = !rows.length && !active;
    view.clear.hidden = !active;
    view.count.textContent = (found.length === rows.length ? '' : '找到 ') + found.length + ' ' + config.unit;
    const empty = rows.length ? '没有符合条件的' + config.label + '，试试重置筛选。' : config.empty;
    const html = found.slice(0, view.limit).map(row => item(kind, row, links)).join('');
    renderContent('#' + kind + '-list', html || `<p class="journal-empty form-help">${empty}</p>`);
    view.more.hidden = found.length <= view.limit;
    if (!view.more.hidden) view.more.textContent = '再看 ' + Math.min(found.length - view.limit, pageSize) + ' ' + config.unit + ' ↓';
    if (kind === 'wish') $('#wish-count').textContent = rows.filter(row => row.done).length + ' / ' + rows.length;
  }

  function clearFilters(kind) {
    const v = views[kind];
    v.limit = pageSize;
    v.query.value = v.filter.value = '';
    v.sort.value = 'latest';
    v.query.disabled = false;
    v.query.placeholder = sections[kind].placeholder;
  }

  function mount(kind, config) {
    const list = $('#' + kind + '-list'), tools = document.createElement('div');
    tools.className = 'journal-tools';
    tools.hidden = true;
    tools.setAttribute('role', 'search');
    tools.setAttribute('aria-label', '筛选' + config.label);
    tools.innerHTML = `
      <input class="journal-query" type="search" aria-label="搜索${config.label}" maxlength="100" autocomplete="off">
      <select class="journal-filter" aria-label="${config.label}分类"><option value="">全部${config.label}</option>
        ${config.filters.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}
      </select>
      <select class="journal-sort" aria-label="${config.label}排序">
        <option value="latest">最新在前</option><option value="earliest">最早在前</option>
      </select>
      <button class="text-button journal-reset" type="button" hidden>重置筛选</button>
      <span class="journal-count" role="status"></span>`;
    list.before(tools);
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'outline journal-more';
    more.hidden = true;
    list.after?.(more);
    const v = views[kind] = {
      tools, more, query: tools.querySelector('.journal-query'), filter: tools.querySelector('.journal-filter'),
      sort: tools.querySelector('.journal-sort'), clear: tools.querySelector('.journal-reset'), count: tools.querySelector('.journal-count'),
    };
    clearFilters(kind);
    const changed = () => { v.limit = pageSize; draw(kind); };
    v.query.oninput = event => { if (!event.isComposing) changed(); };
    v.query.oncompositionend = changed;
    v.sort.onchange = changed;
    v.filter.onchange = () => {
      if (kind === 'letter') {
        v.query.disabled = v.filter.value === 'sealed';
        if (v.query.disabled) v.query.value = '';
        v.query.placeholder = v.query.disabled ? '待开启的信暂不参与搜索' : config.placeholder;
      }
      changed();
    };
    v.clear.onclick = () => { clearFilters(kind); draw(kind); v.query.focus(); };
    more.onclick = () => { v.limit += pageSize; draw(kind); };
    if (kind !== 'letter') list.addEventListener('click', event => {
      const button = event.target.closest('[data-edit-' + kind + ']');
      if (button && needReady()) edit(kind, button.getAttribute('data-edit-' + kind));
    });
  }

  function edit(kind, id) {
    const row = state[sections[kind].key].find(record => record.id === id);
    if (!row) return toast('这条记录已被移除。');
    const story = kind === 'story';
    const expected = story ? { title: row.title, date: row.date, text: row.text } : { text: row.text };
    modal('编辑' + sections[kind].label);
    const html = story
      ? field('故事日期', 'date', 'date', row.date, 'required') + field('标题', 'title', 'text', row.title, 'required maxlength="40"') +
        `<label class="form-field">故事内容<textarea name="text" required maxlength="1500">${esc(row.text)}</textarea></label>`
      : field('心愿', 'text', 'text', row.text, 'required maxlength="100"');
    form(html, async data => {
      try {
        await mutate(kind + '.edit', { id, expected, text: data.get('text'), ...(story ? { title: data.get('title'), date: data.get('date') } : {}) });
      } catch (error) {
        if (error.status === 409 && !error.editConflict) await refreshNow().catch(() => {});
        throw error;
      }
      close();
      toast('修改已同步给对方。');
    });
    $('#active-form button[type="submit"]').textContent = '保存修改';
    $('#active-form input[name="' + (story ? 'title' : 'text') + '"]').focus();
  }

  // Only traverse known, shared collections. Daily answers and sealed mail are
  // outside the search corpus, including their titles, dates and result counts.
  const sources = {
    story: ['stories', '故事'], wish: ['wishes', '心愿'], letter: ['letters', '已开启的信'],
    photo: ['photos', '照片'], calendar: ['calendar', '日历'], anniversary: ['anniversaries', '纪念日'],
  };
  const eventTypes = { meet: '相见', date: '约会', birthday: '生日', other: '日常' };
  const batchSize = 12;
  let finder = null;

  function localDay(timestamp) {
    const date = new Date(timestamp + 8 * 3600000);
    return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
  }

  function describe(kind, row) {
    switch (kind) {
      case 'story': return [row.date, row.title, row.text];
      case 'wish': return [localDay(row.createdAt), row.text, row.done ? '已完成' : '未完成'];
      case 'letter': return [row.date, row.author, row.text];
      case 'anniversary': {
        const next = nextAnnual(row.date);
        return [row.date, row.title, '每年 · 下次 ' + fmt(next.date) + (next.days ? ' · ' + next.days + ' 天后' : ' · 今天'), next.date];
      }
      case 'calendar': {
        const next=row.type==='birthday'?nextAnnual(row.date).date:'';
        return [row.date,row.title,[eventTypes[row.type],next?'下次 '+fmt(next):'',row.note].filter(Boolean).join(' · '),next];
      }
      case 'photo': {
        const tags = [globalThis.LittleDaysPhotos?.category(row.id), row.ai?.category, ...(row.ai?.tags || [])].filter(Boolean).join(' · ');
        return [localDay(row.created_at), row.caption || '未填写备注的照片', [tags, row.ai?.description].filter(Boolean).join('\n')];
      }
    }
  }

  function findMemories(query, selected) {
    const words = normalize(query).split(/\s+/).filter(Boolean);
    const records = [], day = today();
    for (const [kind, [key, label]] of Object.entries(sources)) {
      if (selected && kind !== selected) continue;
      let rows = state[key] || [];
      if (kind === 'anniversary' && state.start) {
        rows = [...rows, { id: 'start', title: '我们的恋爱纪念日', date: state.start }];
      }
      for (const row of rows) {
        if (kind === 'letter' && (row.locked || row.openDate > day)) continue;
        const [date, title, text, occurrence] = describe(kind, row);
        if (words.length) {
          const full = normalize([label, date, fmt(date), title, text, occurrence].join(' '));
          if (!words.every(word => full.includes(word))) continue;
        }
        const calendarDay = occurrence || (kind === 'calendar' ? date : '');
        records.push({ label, date, title, text, calendarDay, photo: kind === 'photo' ? row.id : '' });
      }
    }
    return records.reverse().sort((a, b) => b.date.localeCompare(a.date));
  }

  function preview(value, limit) {
    const chars = Array.from(value.replace(/\s+/g, ' '));
    return esc(chars.length > limit ? chars.slice(0, limit).join('') + '…' : chars.join(''));
  }

  function memoryResult({ label, date, title, text, photo, calendarDay }) {
    const jump = calendarDay ? '<button class="text-button" type="button" data-memory-day="' + esc(calendarDay) + '">在双人日历查看 →</button>' : '';
    const image = photo ? ` data-memory-photo="${esc(photo)}"` : '';
    const longTitle = Array.from(title).length > 36;
    return `<details class="memory-result"${image}><summary>
      <small>${label}${date ? ' · ' + esc(fmt(date)) : ''}</small>
      <strong>${preview(title, 36)}</strong>${text ? '<span>' + preview(text, 64) + '</span>' : ''}
      </summary><div class="memory-detail">${longTitle ? '<p>' + esc(title) + '</p>' : ''}${text ? '<p>' + esc(text) + '</p>' : ''}${jump}</div></details>`;
  }

  function dismissSearch() {
    if (!finder) return;
    const { query, results } = finder;
    finder = null;
    query.value = '';
    if (!query.isConnected) return;
    results.replaceChildren();
    $('#modal-content').replaceChildren();
    if ($('#modal').open) $('#modal').close();
  }

  function currentSearch(view) {
    return view === finder && ready && view.slot === me?.slot && view.query.isConnected && $('#modal').open;
  }

  function showMatches(view) {
    if (!currentSearch(view)) return;
    const rows = findMemories(view.query.value, view.kind.value);
    const shown = Math.min(rows.length, view.limit);
    view.count.textContent = rows.length ? `已显示 ${shown} / ${rows.length} 条 · 展开查看详情` : '没有找到回忆，试试其他关键词或分类。';
    renderContent('#memory-results', rows.slice(0, shown).map(memoryResult).join(''));
    view.more.hidden = shown === rows.length;
  }

  function loadMemoryPhoto(event, view) {
    const details = event.target, id = details.dataset.memoryPhoto;
    if (!id || !details.open || !currentSearch(view)) return;
    const photo = state.photos.find(row => row.id === id);
    if (!photo) return showMatches(view);
    const detail = details.querySelector('.memory-detail');
    if (!detail.querySelector('img')) {
      const image = document.createElement('img');
      image.alt = photo.caption || '相册照片';
      image.dataset.photoId = id;
      image.src = photoSource(id);
      detail.prepend(image);
    }
    loadPagesPhotos();
  }

  function search() {
    if (!needReady() || $('#modal').open) return;
    dismissSearch();
    modal('查找回忆', `<div class="memory-search"><div class="memory-controls" role="search">
      <input type="search" id="memory-query" aria-label="查找回忆" placeholder="输入关键词或日期，多个词用空格隔开" maxlength="100" autocomplete="off" spellcheck="false">
      <select id="memory-kind" aria-label="回忆类型"><option value="">全部类型</option>
        ${Object.entries(sources).map(([kind, [, label]]) => `<option value="${kind}">${label}</option>`).join('')}
      </select></div>
      <p class="memory-count" id="memory-count" role="status"></p>
      <div class="memory-results" id="memory-results"></div>
      <button type="button" class="outline" id="memory-more" hidden>查看更多</button></div>`);
    const view = finder = {
      query: $('#memory-query'), kind: $('#memory-kind'), count: $('#memory-count'),
      results: $('#memory-results'), more: $('#memory-more'), limit: batchSize, slot: me?.slot,
    };
    const changed = () => { view.limit = batchSize; showMatches(view); };
    view.query.oninput = event => { if (!event.isComposing) changed(); };
    view.query.oncompositionend = changed;
    view.kind.onchange = changed;
    view.more.onclick = () => { view.limit += batchSize; showMatches(view); };
    view.results.addEventListener('click', event => {
      const day = event.target.closest('[data-memory-day]')?.dataset.memoryDay;
      if (!day || !currentSearch(view)) return;
      dismissSearch();
      LittleDaysDashboard.openCalendar(day);
    });
    view.results.addEventListener('toggle', event => loadMemoryPhoto(event, view), true);
    showMatches(view);
    view.query.focus();
  }

  $('#modal').addEventListener('close', () => { if (!$('#modal').open) dismissSearch(); });
  root.addEventListener?.('little-days-page-change', dismissSearch);
  root.addEventListener?.('pagehide', dismissSearch);

  function render() {
    for (const kind of Object.keys(views)) draw(kind);
    if (finder) {
      if (currentSearch(finder)) showMatches(finder);
      else dismissSearch();
    }
  }
  function reset() {
    dismissSearch();
    for (const [kind, view] of Object.entries(views)) {
      clearFilters(kind);
      view.more.hidden = view.tools.hidden = true;
      view.count.textContent = '';
      renderContent('#' + kind + '-list', '');
    }
    $('#wish-count').textContent = '';
  }
  function reveal(operation, id) {
    const kind = operation.split('.')[0];
    if (!Object.hasOwn(views, kind)) return;
    clearFilters(kind);
    draw(kind, id);
  }
  for (const [kind, config] of Object.entries(sections)) mount(kind, config);
  root.LittleDaysJournal = { render, reset, reveal, search };
  render();
})(globalThis);
