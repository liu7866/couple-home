import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { initialState, applyOperation } from '../lib/home-domain.mjs';

const source = await readFile('public/journal.js', 'utf8');
const now = Date.parse('2026-12-12T00:00:00Z');
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function fixture(overrides = {}) {
  function element() {
    const children = new Map();
    return {
      value: '', hidden: false, textContent: '', innerHTML: '',
      setAttribute(name, value) { this[name] = value; },
      before(el) { this.tools = el; }, after(el) { this.more = el; },
      addEventListener(type, fn) { this[type] = fn; },
      focus() { this.focused = true; },
      querySelector(name) {
        if (!children.has(name)) children.set(name, element());
        return children.get(name);
      },
    };
  }
  const root = element(), $ = name => root.querySelector(name);
  const ui = { calls: [], closes: 0, refreshes: 0 };
  const context = vm.createContext({
    $, document: { createElement: element }, ready: true, state: { ...initialState(now), ...overrides },
    renderContent: (selector, html) => { $(selector).innerHTML = html; }, esc,
    fmt: value => value.replaceAll('-', '.'), today: () => '2026-12-12', needReady: () => true,
    modal(title) { ui.title = title; }, toast(message) { ui.message = message; },
    field: (_, key, type, value) => `<input name="${key}" type="${type}" value="${esc(value)}">`,
    form(html, submit) { ui.html = html; ui.submit = data => submit({ get: key => data[key] }); },
    close() { ui.closes++; }, refreshNow: async () => { ui.refreshes++; },
    mutate: async (kind, payload) => {
      ui.calls.push(kind);
      context.state = applyOperation(context.state, { kind, payload }, { userId: 'partner', slot: 2 }, now);
      context.LittleDaysJournal.render();
    },
  });
  vm.runInContext(source, context);
  function section(kind) {
    const list = $('#' + kind + '-list'), find = name => list.tools.querySelector('.journal-' + name);
    const query = find('query'), filter = find('filter'), sort = find('sort');
    return {
      list, query, filter, sort, count: find('count'), clear: find('reset'),
      get html() { return list.innerHTML; },
      search(text) { query.value = text; query.oninput({}); },
      select(value) { filter.value = value; filter.onchange(); },
      order(value) { sort.value = value; sort.onchange(); },
      edit(id) { list.click({ target: { closest: () => ({ getAttribute: name => name === 'data-edit-' + kind ? id : null }) } }); },
    };
  }
  return { context, $, ui, story: section('story'), wish: section('wish'), letter: section('letter'), journal: context.LittleDaysJournal };
}

test('journal empty states contain no fake records and controls appear when data arrives', () => {
  const { story, wish, letter, journal, context } = fixture();
  for (const section of [story, wish, letter]) {
    assert.equal(section.list.tools.hidden, true);
    assert.match(section.html, /journal-empty/);
    assert.doesNotMatch(section.html, /data-remove-|data-edit-|sample-tag/);
  }
  context.state.stories.push({ id: 'story-one', date: '2026-12-12', title: '第一次', text: '见面' });
  journal.render();
  assert.equal(story.list.tools.hidden, false);
  assert.match(story.html, /第一次/);
});

test('story filters find linked dates, search multiple terms, escape text, and keep source order', () => {
  const rows = [
    { id: 'story-one', date: '2026-01-03', title: '<a>旅行', text: 'morning' },
    { id: 'story-two', date: '2026-12-03', title: '旅行日记', text: 'December' },
    { id: 'story-end', date: '2026-12-03', title: '晚上', text: '饭后散步' },
  ];
  const { story, journal } = fixture({ stories: rows, dateIdeas: [{ storyId: 'story-two' }] });
  assert.ok(story.html.indexOf('晚上') < story.html.indexOf('旅行日记'));
  assert.ok(story.html.indexOf('旅行日记') < story.html.indexOf('morning'));
  assert.match(story.html, /&lt;a&gt;旅行/);
  assert.doesNotMatch(story.html, /<a>/);
  story.order('earliest');
  assert.ok(story.html.indexOf('morning') < story.html.indexOf('旅行日记'));
  story.select('linked');
  assert.match(story.html, /旅行日记/);
  assert.doesNotMatch(story.html, /morning|饭后/);
  story.search('旅行  ＤＥＣ 2026.12');
  journal.render();
  assert.match(story.html, /December/);
  story.select('solo');
  assert.match(story.html, /没有符合条件/);
  story.clear.onclick();
  assert.equal(story.query.focused, true);
  assert.match(story.html, /morning/);
  assert.deepEqual(rows.map(row => row.id), ['story-one', 'story-two', 'story-end']);
});

test('search excludes unopened letters without ever touching the sealed body', () => {
  const sealed = { id: 'sealed-id', date: '2026-12-01', author: '未来', openDate: '2099-01-01', locked: true,
    get text() { throw Error('body not available until opening day'); } };
  const readable = { id: 'public-id', date: '2026-12-02', author: '月亮', text: '一起<散步>' };
  const { letter } = fixture({ letters: [sealed, readable] });
  assert.match(letter.html, /2099.01.01/);
  assert.doesNotMatch(letter.html, /data-edit-/);
  letter.search('未来');
  assert.doesNotMatch(letter.html, /sealed-id|public-id/);
  letter.search('月亮');
  assert.match(letter.html, /一起&lt;散步&gt;/);
  letter.select('sealed');
  assert.equal(letter.query.disabled, true);
  assert.equal(letter.query.value, '');
  assert.match(letter.html, /sealed-id/);
  assert.doesNotMatch(letter.html, /public-id/);
  letter.select('opened');
  assert.equal(letter.query.disabled, false);
  assert.doesNotMatch(letter.html, /sealed-id/);
});

test('a newly added backdated story is visible even beyond the first page', () => {
  const stories = Array.from({ length: 30 }, (_, index) => ({
    id: 'story-id-' + index, date: '2026-12-01', title: '日常', text: '记录' + index,
  }));
  const { story, journal } = fixture({ stories });
  story.search('日常');
  stories.push({ id: 'story-old', date: '2020-01-01', title: '第一次见面', text: '补记' });
  journal.reveal('story.add', 'story-old');
  assert.equal(story.query.value, '');
  assert.match(story.html, /第一次见面/);
  assert.equal(story.list.more.hidden, true);
});

test('wish pagination is bounded, completion counters stay global and logout clears private search results', () => {
  const wishes = Array.from({ length: 31 }, (_, index) => ({ id: 'wish-id-' + index, text: '心愿' + index, createdAt: index, done: index < 2 }));
  const { wish, journal, $, context } = fixture({ wishes });
  assert.equal(wish.html.match(/data-toggle-wish/g).length, 24);
  assert.equal(wish.list.more.hidden, false);
  wish.list.more.onclick();
  assert.equal(wish.html.match(/data-toggle-wish/g).length, 31);
  assert.equal(wish.list.more.hidden, true);
  wish.select('done');
  assert.equal(wish.html.match(/data-toggle-wish/g).length, 2);
  assert.equal($('#wish-count').textContent, '2 / 31');
  wish.select('open');
  wish.search('心愿30');
  assert.equal(wish.html.match(/data-toggle-wish/g).length, 1);
  journal.reveal('wish.add');
  assert.equal(wish.filter.value, '');
  assert.equal(wish.query.value, '');
  assert.equal(wish.html.match(/data-toggle-wish/g).length, 24);
  wish.search('心愿20');
  journal.reset();
  context.ready = false;
  wish.query.oncompositionend();
  journal.render();
  assert.equal(wish.query.value, '');
  assert.equal(wish.html, '');
  assert.equal($('#wish-count').textContent, '');
});

test('edit dialogs retain their original preconditions during a sync and keep unsaved text on conflict', async () => {
  const original = { id: 'story-one', date: '2026-09-09', title: '秋天', text: '</textarea><img src=x>', author: 'original' };
  const { ui, story, wish, context, journal } = fixture({ stories: [original], wishes: [{ id: 'wish-one', text: '旅行', done: true }] });
  story.edit(original.id);
  assert.match(ui.html, /&lt;\/textarea&gt;&lt;img/);
  const data = { title: '秋天', date: '2026-09-09', text: '初秋的桂花' };
  context.state.stories[0].title = '新标题';
  journal.render();
  await assert.rejects(ui.submit(data), e => e.status === 409);
  assert.equal(ui.closes, 0);
  assert.equal(ui.refreshes, 1);
  story.edit(original.id);
  await ui.submit(data);
  assert.equal(ui.closes, 1);
  assert.match(story.html, /初秋的桂花/);
  assert.equal(context.state.stories[0].author, 'original');
  wish.edit('wish-one');
  await ui.submit({ text: '春天去旅行' });
  assert.match(wish.html, /春天去旅行/);
  assert.equal(context.state.wishes[0].done, true);
  assert.deepEqual(ui.calls, ['story.edit', 'story.edit', 'wish.edit']);
});
