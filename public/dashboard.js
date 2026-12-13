// Home shortcuts use the same forms, permissions and sync queue as each room.
(function (root) {
  const palettes = { rose: '玫瑰', sage: '松绿', plum: '暮紫' };
  const preference = 'little-days:palette';
  function paint(name) {
    document.body.dataset.palette = Object.hasOwn(palettes, name) ? name : 'rose';
    document.querySelectorAll('[data-palette-choice]').forEach(item => {
      item.setAttribute('aria-pressed', String(item.dataset.paletteChoice === document.body.dataset.palette));
    });
  }
  try { paint(localStorage.getItem(preference)); } catch { paint('rose'); }

  function settings() {
    const options = document.createElement('div');
    options.className = 'personalize';
    options.innerHTML = '<fieldset><legend>这台设备的配色</legend>' +
      Object.entries(palettes).map(([key, title]) =>
        '<button type="button" data-palette-choice="' + key + '"><i></i>' + title + '</button>'
      ).join('') + '</fieldset><button type="button" class="outline" id="settings-logout">退出登录</button>';
    $('#modal-content').append(options);
    paint(document.body.dataset.palette);
    options.querySelectorAll('[data-palette-choice]').forEach(item => {
      item.onclick = () => {
        paint(item.dataset.paletteChoice);
        try { localStorage.setItem(preference, document.body.dataset.palette); }
        catch { toast('浏览器限制了本地存储，配色只在当前页面生效。'); }
      };
    });
    root.LittleDaysPreferences?.settings(options);
    $('#settings-logout').onclick = () => {
      if (requestModalClose()) return logoutHome();
    };
  }

  const actions = [
    ['add-story', '写故事', '记住今天的细节'],
    ['add-photo', '存照片', '一次可以选多张'],
    ['add-letter', '留悄悄话', '也能写给未来'],
    ['new-wish', '许个愿', '下次一起做'],
    ['add-anniversary', '记个日子', '每年一起庆祝'],
    ['answer-daily', '答今日一问', '两人回答后揭晓'],
  ];
  $('#compose').onclick = () => {
    if (!needReady()) return;
    modal('今天想记下什么？', '<div class="room-menu">' + actions.map(([id, name, hint]) =>
      '<button type="button" data-compose="' + id + '"><strong>' + name + '</strong><small>' + hint + '</small></button>'
    ).join('') + '</div>');
    document.querySelectorAll('[data-compose]').forEach(button => {
      button.onclick = () => {
        const target = button.dataset.compose;
        if (target !== 'new-wish') {
          $('#' + target).click();
          return;
        }
        modal('一起许个愿');
        form(field('我们的心愿', 'text', 'text', '', 'required maxlength="100"'), async data => {
          await mutate('wish.add', { id: uid(), text: data.get('text').trim() });
          close();
          toast('已放进心愿清单 ♡');
        });
      };
    });
  };
  $('#desktop-more').onclick = () => $('#mobile-more').click();

  function openCalendar(day) {
    if (!needReady() || !showCalendarDate(day)) return;
    const generation=sessionGeneration;
    function focusDay() {
      if (!ready || generation!==sessionGeneration || document.body.dataset.roomPage!=='together') return;
      const target=$('[data-calendar-date][aria-pressed="true"]') || $('#calendar-jump');
      target.focus({preventScroll:true});
      $('.calendar-card').scrollIntoView({block:'start'});
    }
    if (document.body.dataset.roomPage==='together') focusDay();
    else {
      window.addEventListener('little-days-page-change',focusDay,{once:true});
      location.hash='/together';
    }
  }

  function editDate(id, initialDate) {
    if (!needReady()) return;
    if (id === 'start') return editSettings();
    const row = id && state.anniversaries.find(item => item.id === id);
    if (id && !row) return toast('这条纪念日已移除。');
    const expected = row && { title: row.title, date: row.date };
    const fromCalendar = document.body.dataset.roomPage === 'together';
    modal(id ? '编辑纪念日' : '添加一个值得期待的日子');
    form(field('纪念日名称', 'title', 'text', row?.title || '', 'required maxlength="30" placeholder="你的生日 / 第一次牵手"') +
      field('最初的日期', 'date', 'date', row?.date || initialDate || today(), 'required min="0001-01-01" max="9999-12-31"') +
      '<p class="form-help">从这一天起，每年都会出现在双人日历。2 月 29 日在平年显示为 2 月 28 日。</p>', async data => {
      const fields = Object.fromEntries(data);
      if (id) await mutate('anniversary.edit', {id, expected, ...fields});
      else await mutate('anniversary.add', {id:uid(), ...fields});
      if (fromCalendar) {
        const occurrence = annualOccurrence(fields.date, Number(calendarView.slice(0,4)));
        showCalendarDate(occurrence || fields.date);
      }
      close();
      toast(id ? '已更新两个人的纪念日 ♡' : '重要的日子，记住了 ♡');
    });
    $('#active-form button[type="submit"]').textContent = id ? '保存修改' : '加入纪念日';
    $('#active-form input[name="title"]').focus();
  }

  function drawDates() {
    const items = upcomingAnniversaries();
    renderContent('#anniversary-list', items.map(row => {
      const id = esc(row.id), title = esc(row.title);
      return '<article><div><strong>' + title + '</strong><small>' + esc(fmt(row.original)) +
        ' 起 · 下次 ' + esc(fmt(row.date)) + '</small></div><span>' +
        (row.days ? row.days + ' 天后' : '今天') + '</span>' +
        '<div class="date-actions"><button type="button" class="text-button" data-edit-anniversary="' +
        id + '" aria-label="编辑' + title + '">编辑</button>' +
        (id === 'start' ? '' : '<button class="remove" data-remove-anniversary="' + id + '" aria-label="移除' + title + '">移除</button>') +
        '</div></article>';
    }).join('') || '<p class="form-help">把生日、第一次见面等重要日子记在这里。</p>');
  }
  $('#calendar-annual').onclick = () => editDate('', calendarSelected ||
    (calendarView === today().slice(0,7) ? today() : calendarView + '-01'));
  $('#all-anniversaries').onclick = () => {
    if (!needReady()) return;
    modal('全部纪念日', '<button class="outline" id="another-date">＋ 添加纪念日</button><div id="anniversary-list"></div>');
    $('#another-date').onclick = () => $('#add-anniversary').click();
    drawDates();
  };

  // Store only a photo ID. Images are fetched after login through the normal photo loader.
  let coverOwner = '', coverId = '';
  function clearCover() {
    coverOwner = coverId = '';
    const img = $('#hero-cover');
    img.hidden = true;
    img.onload = img.onerror = null;
    img.removeAttribute('src');
    delete img.dataset.photoId;
    $('#original-cover').hidden = true;
  }

  function displayCover() {
    if (!ready || !me?.slot) return;
    const key = 'little-days:cover:' + API_ORIGIN + ':' + me.slot;
    if (key !== coverOwner) {
      clearCover();
      coverOwner = key;
      try { coverId = localStorage.getItem(key) || ''; } catch { /* In-memory selection still works. */ }
    }
    const photo = state.photos.find(item => item.id === coverId);
    if (!photo) {
      if (coverId) chooseCover('');
      return;
    }
    const img = $('#hero-cover');
    if (img.dataset.photoId === coverId) return;
    img.dataset.photoId = coverId;
    img.alt = photo.caption || '小屋封面';
    img.onload = () => {
      if (img.dataset.photoId !== coverId) return;
      img.classList.toggle('loaded', !img.src.startsWith('data:image/gif'));
    };
    img.onerror = () => img.classList.remove('loaded');
    img.classList.remove('loaded');
    img.src = photoSource(coverId);
    img.hidden = false;
    $('#original-cover').hidden = false;
  }

  function chooseCover(id) {
    if (!ready || !me?.slot || !coverOwner) return;
    if (id && !state.photos.some(row => row.id === id)) {
      toast('这张照片已被移除，请重新选择。');
      return;
    }
    const key = coverOwner;
    clearCover();
    coverOwner = key;
    coverId = id;
    let saved = true;
    try {
      if (id) localStorage.setItem(key, id);
      else localStorage.removeItem(key);
    } catch { saved = false; }
    displayCover();
    loadPagesPhotos();
    if (id) close();
    toast(!saved ? '浏览器限制了本地存储，本次选择仅在当前页面生效。' :
      id ? '已设为你在此浏览器的小屋封面。' : '已恢复湖畔小屋插画。');
  }
  $('#original-cover').onclick = () => chooseCover('');

  function render() {
    displayCover();
    const now = today();
    const day = new Date(now + 'T00:00:00Z');
    $('#garden-date').textContent = (day.getUTCMonth() + 1) + ' 月 ' + day.getUTCDate() + ' 日  ·  星期' + '日一二三四五六'[day.getUTCDay()];
    $('#day-label').textContent = state.start ? '在一起的第' : '一起，写下第一天。';
    const question = state.daily?.[state.dailyPrompt?.day || now];
    $('#date-idea').textContent = state.dailyPrompt?.question || question?.question || '今天，你最想和对方分享什么？';
    $('#random-date').textContent = question?.revealed ? '看看我们的答案 →' :
      question?.answers?.[me?.slot] ? '已回答 · 修改答案' : '写下我的答案 →';
    $('#random-date').onclick = () => {
      if (question?.revealed) location.hash = '/together';
      else $('#answer-daily').click();
    };
    const briefs = {
      stories: state.stories.length + ' 篇故事',
      album: state.photos.length + ' 张照片',
      wishes: state.wishes.filter(x => !x.done).length + ' 个待完成',
      letters: state.letters.length + ' 封信',
      pet: state.pet.name,
      book: now.slice(0, 7).replace('-', ' 年 ') + ' 月',
    };
    for (const [id, value] of Object.entries(briefs)) $('#brief-' + id).textContent = value;
    if ($('#modal').open && document.getElementById('anniversary-list')) drawDates();
  }

  // A horizontal single-finger gesture changes photos. Keep scroll and pinch zoom native.
  function bindSwipe() {
    const image = $('.photo-viewer > img');
    let start;
    image.addEventListener('touchstart', event => {
      start = event.touches.length === 1 ? event.touches[0] : null;
    }, { passive: true });
    image.addEventListener('touchcancel', () => { start = null; });
    image.addEventListener('touchend', event => {
      const origin = start;
      start = null;
      if (!origin || event.touches.length || window.visualViewport?.scale > 1) return;
      const end = event.changedTouches[0];
      const dx = end.clientX - origin.clientX;
      if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(end.clientY - origin.clientY) * 1.5) return;
      $(dx < 0 ? '#photo-next' : '#photo-previous').click();
    }, { passive: true });
  }

  root.LittleDaysDashboard = { render, bindSwipe, settings, clearCover, chooseCover, editDate, openCalendar };
  render();
})(globalThis);
