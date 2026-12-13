import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile('public/journal.js', 'utf8');
const app = await readFile('public/app.js', 'utf8');
const day = '2026-12-12';
const now = Date.parse('2026-12-11T16:10:00Z');

function fixture(data = {}) {
  const events = {}, elements = new Map();
  function element() {
    return {
      value: '', textContent: '', innerHTML: '', hidden: false, dataset: {}, isConnected: true,
      listeners: {}, setAttribute() {}, before() {}, after() {}, focus() { this.focused = true; },
      addEventListener(name, fn) { this.listeners[name] = fn; },
      querySelector() { return element(); },
      replaceChildren() { this.innerHTML = ''; },
      close() { this.open = false; this.listeners.close?.(); },
    };
  }
  const $ = selector => {
    if (!elements.has(selector)) elements.set(selector, element());
    return elements.get(selector);
  };
  const photos = [], dialog = $('#modal');
  const context = vm.createContext({
    $, document: { createElement: element }, ready: true, me: { slot: 1 },
    state: { stories: [], wishes: [], letters: [], calendar: [], photos: [], ...data },
    esc: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    fmt: value => value.replaceAll('-', '.'), today: () => day,
    addEventListener: (name, fn) => { events[name] = fn; },
    renderContent: (selector, html) => { $(selector).innerHTML = html; },
    modal: (title, html) => { dialog.open = true; dialog.title = title; $('#modal-content').innerHTML = html; },
    needReady: () => context.ready,
    photoSource: id => { photos.push(id); return 'test:' + id; },
    loadPagesPhotos: () => { photos.push('pages'); },
    albumPhotos: () => { throw Error('album filters must not affect this search'); },
  });
  vm.runInContext(app.slice(app.indexOf('const daynum='),app.indexOf('const fmt=')) +
    app.slice(app.indexOf('function nextAnnual('),app.indexOf('function upcomingAnniversaries(')), context);
  vm.runInContext(source, context);
  const journal = context.LittleDaysJournal;
  journal.search();
  const query = $('#memory-query'), kind = $('#memory-kind'), results = $('#memory-results');
  return {
    $, context, dialog, events, journal, photos, query, results, more: $('#memory-more'),
    get html() { return results.innerHTML; },
    get count() { return $('#memory-count').textContent; },
    search(text, isComposing = false) { query.value = text; query.oninput({ isComposing }); },
    select(value) { kind.value = value; kind.onchange(); },
  };
}

test('memory search spans all five types, normalizes keywords, and uses UTC+8 dates', () => {
  const ui = fixture({
    stories: [{ id: 'story', date: '2025-12-01', title: '冬天', text: '清晨看雪' }],
    wishes: [{ id: 'wish', text: '夏天看海', done: false, createdAt: now }],
    letters: [{ id: 'mail', date: '2025-12-03', author: '月亮', text: '清晨看海', locked: false }],
    photos: [{ id: 'photo', caption: '去海边', created_at: now, ai: { category: '旅行', tags: ['清晨', 'Beach'], description: '夏天' } }],
    calendar: [{ id: 'event', date: '2025-12-04', title: '海底世界', note: '记得订票', type: 'date' }],
  });
  assert.equal(ui.dialog.title, '查找回忆');
  assert.equal(ui.query.focused, true);
  assert.match(ui.count, /5 \/ 5/);
  assert.ok(ui.html.indexOf('夏天看海') < ui.html.indexOf('冬天'));
  ui.search('2026.12.12 夏天');
  assert.match(ui.count, /2 \/ 2/);
  ui.select('wish');
  assert.match(ui.count, /1 \/ 1/);
  assert.match(ui.html, /夏天看海/);
  ui.select('photo');
  ui.search('海边   旅行 ＢＥＡＣＨ');
  assert.match(ui.html, /去海边/);
  ui.select('');
  ui.search('约会 订票');
  assert.match(ui.html, /海底世界/);
  ui.search('月亮 清晨');
  assert.match(ui.html, /清晨看海/);
  ui.search('冬天 雪', true);
  assert.match(ui.html, /清晨看海/);
  ui.query.oncompositionend();
  assert.match(ui.html, /清晨看雪/);
  ui.search('找不到');
  assert.equal(ui.html, '');
  assert.match(ui.count, /没有找到/);
});

test('sealed mail and daily responses are absent from all search output and counts', () => {
  const mail = { id: 'sealed', locked: true, author: '保密署名', date: '2026-10-01', openDate: '2099-11-11',
    get text() { throw Error('a sealed letter must not be inspected'); } };
  const ui = fixture({ letters: [mail] });
  Object.defineProperty(ui.context.state, 'daily', { get() { throw Error('daily answers must not be inspected'); } });
  ui.context.state.letters.push({ id: 'older', author: '另一个署名', date: '2026-11-10', openDate: '2099-12-01', text: '私密内容' });
  ui.journal.render();
  assert.equal(ui.html, '');
  assert.doesNotMatch(ui.count, /[1-9]/);
  ui.select('letter');
  for (const word of ['署名', '私密', '2099', '2026', 'sealed']) {
    ui.search(word);
    assert.equal(ui.html, '');
  }
  ui.context.state.letters.push({ id: 'new', author: '今日署名', date: day, openDate: day, locked: false, text: '可以看了' });
  ui.search('署名');
  assert.match(ui.count, /1 \/ 1/);
  assert.match(ui.html, /可以看了/);
  ui.context.state.letters.at(-1).locked = true;
  ui.journal.render();
  assert.equal(ui.html, '');
});

test('memory summaries are paginated and escaped, with full text available on expansion', () => {
  const long = '<img onerror=x>' + '🐾'.repeat(100) + '末尾';
  const ui = fixture({ stories: Array.from({ length: 30 }, (_, i) => ({
    id: 'item' + i, title: '<em>标题</em>', date: day, text: long,
  })) });
  assert.match(ui.count, /12 \/ 30/);
  assert.equal(ui.html.match(/<details /g).length, 12);
  assert.doesNotMatch(ui.html, /<img|<em>|�/);
  assert.match(ui.html, /&lt;em&gt;标题/);
  assert.match(ui.html, /…<\/span>/);
  assert.match(ui.html, /末尾<\/p>/);
  assert.equal(ui.more.hidden, false);
  ui.more.onclick();
  assert.match(ui.count, /24 \/ 30/);
  ui.more.onclick();
  assert.equal(ui.more.hidden, true);
  ui.search('末尾');
  assert.match(ui.count, /12 \/ 30/);
});

test('expanding a photo loads just the requested image irrespective of album filters', () => {
  const ui = fixture({ photos: [{ id: 'photo', caption: '相片', created_at: now }] });
  assert.match(ui.html, /data-memory-photo="photo"/);
  assert.doesNotMatch(ui.html, /<img/);
  assert.deepEqual(ui.photos, []);
  let image;
  const detail = { querySelector: () => image, prepend: node => { image = node; } };
  const target = { open: true, dataset: { memoryPhoto: 'photo' }, querySelector: () => detail };
  ui.results.listeners.toggle({ target });
  assert.equal(image.src, 'test:photo');
  assert.equal(image.alt, '相片');
  assert.equal(image.dataset.photoId, 'photo');
  assert.deepEqual(ui.photos, ['photo', 'pages']);
  ui.dialog.close();
  ui.results.listeners.toggle({ target });
  assert.deepEqual(ui.photos, ['photo', 'pages']);
});

test('closing, signing out, switching rooms or changing identity clears private input and stale handlers', () => {
  for (const leave of [
    ui => ui.dialog.close(), ui => ui.journal.reset(), ui => ui.events['little-days-page-change'](),
    ui => ui.events.pagehide(), ui => { ui.context.me.slot = 2; ui.journal.render(); },
  ]) {
    const ui = fixture({ wishes: [{ id: 'wish', text: '私人心愿', done: true, createdAt: now }] });
    ui.search('私人');
    assert.match(ui.html, /私人心愿/);
    leave(ui);
    assert.equal(ui.query.value, '');
    assert.equal(ui.dialog.open, false);
    assert.equal(ui.$('#modal-content').innerHTML, '');
    ui.query.oncompositionend();
    assert.equal(ui.html, '');
    ui.context.ready = false;
    ui.journal.search();
    assert.equal(ui.dialog.open, false);
  }
});

test('search combines anniversary names, original dates and the next occurrence, then focuses that day',()=>{
  const ui=fixture({
    start:'2020-06-18',
    anniversaries:[{id:'leap-day',title:'第一次见面',date:'2024-02-29'}],
    calendar:[{id:'calendar',date:'2027-02-28',title:'相见',type:'meet',note:'带伞'}],
  });
  ui.select('anniversary');
  assert.match(ui.count,/2 \/ 2/);
  assert.match(ui.html,/我们的恋爱纪念日/);
  ui.search('2024.02.29 纪念日');
  assert.match(ui.html,/第一次见面/);
  ui.search('2027-02-28');
  assert.match(ui.html,/data-memory-day="2027-02-28"/);
  assert.match(ui.count,/1 \/ 1/);
  ui.select('');
  assert.match(ui.count,/2 \/ 2/);
  const calls=[];
  ui.context.LittleDaysDashboard={openCalendar:day=>calls.push(day)};
  const jump=()=>ui.results.listeners.click({target:{closest:()=>({dataset:{memoryDay:'2027-02-28'}})}});
  jump();
  assert.equal(ui.dialog.open,false);
  assert.equal(ui.query.value,'');
  jump();
  assert.deepEqual(calls,['2027-02-28']);
});
