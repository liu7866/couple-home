import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const source = await readFile('public/album.js', 'utf8');
const date = Date.UTC(2026, 9, 27);
const photos = [
  { id: 'beach-photo', caption: '周末', created_at: date, ai: { description: '沙滩与落日', category: '风景', tags: ['海边'], updatedAt: 1 } },
  { id: 'dinner-photo', caption: '一起吃晚餐', created_at: date, ai: { description: '热汤和烤面包', category: '美食', tags: ['晚餐'], updatedAt: 1 } },
  { id: 'new-photo', caption: '还没整理的小猫', created_at: Date.UTC(2026, 8, 20), ai: null },
];
function fixture(data = photos, { hash = '#/album', storage, legacy = false } = {}) {
  const nodes = new Map(), calls = [], notes = [], listeners = new Map(); let submit, formHTML, searchHandler;
  const get = selector => {
    if (legacy && ['#album-density', '#album-order'].includes(selector)) return null;
    if (!nodes.has(selector)) nodes.set(selector, { value: '', dataset: {}, textContent: '', setAttribute(name, value) { this[name] = value; } });
    return nodes.get(selector);
  };
  const context = vm.createContext({ state: { photos: structuredClone(data) }, me: { canManagePasswords: true }, ready: true, albumMonth: '', albumLimit: 12,
    $: get, Date, Map, Set, JSON, console, localStorage: storage, location: { hash }, window: { addEventListener(event, handler) { listeners.set(event, handler); } },
    renderContent: (selector, html) => { get(selector).innerHTML = html; }, esc: String, toast: text => notes.push(text),
    needReady: () => context.ready, requestModalClose: () => true, modal() {}, form: (html, fn) => { formHTML = html; submit = fn; }, close() {},
    renderAlbum: () => context.LittleDaysAlbum?.renderTools(), loadPagesPhotos() {}, refreshNow: async () => {}, confirm: () => true,
    api: async (path, options = {}) => {
      calls.push({ path, options });
      if (path === '/api/album-ai' && !options.method) return { enabled: true, provider: 'https://ai.example', canAnalyze: true, pendingIds: context.state.photos.filter(p => !p.ai).map(p => p.id), indexed: context.state.photos.filter(p => p.ai).length };
      if (path === '/api/album-search') return searchHandler(JSON.parse(options.body));
      return { ok: true };
    },
  });
  vm.runInContext(source, context);
  return { context, get, calls, notes, get submit() { return submit; }, get formHTML() { return formHTML; }, set search(fn) { searchHandler = fn; },
    visit: hash => { context.location.hash = hash; listeners.get('little-days-page-change')(); },
    order: value => { const select = get('#album-order'); select.value = value; select.onchange({ target: select }); },
    filter: month => [...context.LittleDaysAlbum.filter(context.state.photos, month || '')].map(p => p.id),
    input: value => { get('#album-query').value = value; get('#album-query').oninput({ target: { value } }); },
    flush: async () => { await Promise.resolve(); await Promise.resolve(); },
  };
}

test('keyword, category and month filters combine while requiring no AI calls', async () => {
  const f = fixture(); await f.flush();
  f.input('海边'); assert.deepEqual(f.filter(), ['beach-photo']);
  f.input('热汤'); assert.deepEqual(f.filter(), ['dinner-photo']);
  f.input(''); f.get('#album-category').onchange({ target: { value: 'unindexed' } }); assert.deepEqual(f.filter(), ['new-photo']);
  assert.deepEqual(f.filter('2026-10'), []);
  f.get('#album-category').onchange({ target: { value: '' } }); assert.equal(f.filter('2026-10').length, 2);
  assert.ok(f.calls.every(call => call.path === '/api/album-ai' && !call.options.method));
});
test('unindexed filter includes old metadata when the current model requires reindexing', async () => {
 const f=fixture();await f.flush();f.context.LittleDaysAlbum.reset();
 f.context.api=async()=>({enabled:true,provider:'https://ai.example',canAnalyze:true,pendingIds:['beach-photo','new-photo'],indexed:1});
 f.context.LittleDaysAlbum.renderTools();await f.flush();f.get('#album-category').onchange({target:{value:'unindexed'}});
 assert.deepEqual(f.filter(),['beach-photo','new-photo']);
});
test('semantic results use provider rank, retain filters, and invalidate when album indexes change', async () => {
  const f = fixture(); await f.flush(); f.search = async () => ({ matches: [{ id: 'dinner-photo' }, { id: 'beach-photo' }], indexed: 2 });
  f.input('想起那一天'); await f.get('#album-semantic').onclick(); assert.deepEqual(f.filter(), ['dinner-photo', 'beach-photo']);
  f.get('#album-category').onchange({ target: { value: '风景' } }); assert.deepEqual(f.filter(), ['beach-photo']);
  f.context.state.photos[0].ai.updatedAt++;
  assert.deepEqual(f.filter(), [], 'stale semantic matches must be discarded');
});
test('typing, reset and logout cannot restore stale in-flight semantic results', async () => {
  const f = fixture(); await f.flush(); let finish;
  f.search = () => new Promise(resolve => { finish = resolve; });
  f.input('海岸'); const pending = f.get('#album-semantic').onclick();
  f.input('晚餐'); finish({ matches: [{ id: 'beach-photo' }], indexed: 2 }); await pending;
  assert.deepEqual(f.filter(), ['dinner-photo']);
  const again = f.get('#album-semantic').onclick(); f.context.LittleDaysAlbum.reset(); f.context.ready = false;
  finish({ matches: [{ id: 'beach-photo' }], indexed: 2 }); await again;
  assert.equal(f.get('#album-query').value, ''); assert.deepEqual(f.filter(), ['beach-photo', 'dinner-photo', 'new-photo']);
});
test('AI organization requires explicit consent, limits each batch, and stops after the current photo', async () => {
  const f = fixture(Array.from({ length: 8 }, (_, i) => ({ id: 'fixture-' + i, caption: '', created_at: date, ai: null }))); await f.flush();
  await f.get('#album-organize').onclick(); assert.ok(f.formHTML.includes('5 张')); assert.ok(f.formHTML.includes('required'));
  await assert.rejects(() => f.submit({ get: () => null }), /确认/);
  assert.equal(f.calls.filter(call => call.options.method === 'POST').length, 0);
  const original = f.context.api;
  f.context.api = async (path, options = {}) => {
    if (options.method === 'POST') { f.get('#album-stop').onclick(); const body = JSON.parse(options.body); assert.equal(body.consent, true); }
    return original(path, options);
  };
  await f.submit({ get: () => 'on' }); assert.equal(f.calls.filter(call => call.options.method === 'POST').length, 1);
  assert.equal(f.get('#modal').dataset.busy, '0');
});
test('rapid organization clicks only open one confirmation and old forms cannot start a new session', async () => {
  const f = fixture(); await f.flush();
  let approvals = 0;
  f.context.modal = () => { approvals++; };
  const organize = f.get('#album-organize');
  const first = organize.onclick(), second = organize.onclick();
  assert.equal(organize.disabled, true);
  await Promise.all([first, second]);
  assert.equal(approvals, 1);
  assert.equal(organize.disabled, false);
  f.context.LittleDaysAlbum.reset();
  await f.submit({ get: () => 'on' });
  assert.equal(f.calls.filter(call => call.options.method === 'POST').length, 0);
});
test('unconfigured AI leaves ordinary search available and never analyzes automatically', async () => {
  const f = fixture(); await f.flush(); f.context.LittleDaysAlbum.reset();
  f.context.api = async () => ({ enabled: false, provider: '', canAnalyze: true, pendingIds: [], indexed: 0 });
  f.context.LittleDaysAlbum.renderTools(); await f.flush();
  assert.equal(f.get('#album-semantic').disabled, true); assert.equal(f.get('#album-organize').disabled, true);
  assert.equal(f.get('#album-semantic').hidden, true);
  assert.equal(f.get('#album-organize').hidden, true);
  assert.equal(f.get('#album-ai-note').hidden, true);
  assert.equal(f.get('#album-ai-note').textContent, '');
  assert.equal(f.get('#album-ai-clear').hidden, false);
  assert.match(f.get('#album-category').innerHTML, /美食（1）/);
  f.input('晚餐'); assert.deepEqual(f.filter(), ['dinner-photo']);
});

test('new uploads appear on the first page and do not disturb the source or semantic ranking',async()=>{
 const items=Array.from({length:15},(_,i)=>({id:'memory-'+i,caption:'回忆',created_at:date+i}));
 const f=fixture(items);await f.flush();
 assert.equal(f.filter()[0],'memory-14');assert.equal(f.context.state.photos[0].id,'memory-0');
 f.input('回忆');assert.equal(f.filter()[0],'memory-14');
 f.search=async()=>({matches:[{id:'memory-0'},{id:'memory-14'}],indexed:15});
 await f.get('#album-semantic').onclick();assert.deepEqual(f.filter(),['memory-0','memory-14']);
 f.context.LittleDaysAlbum.reset();assert.equal(f.filter()[0],'memory-14');
});

test('time ordering and reset work together with month, category and in-flight semantic searches', async () => {
  const f = fixture(); await f.flush();
  f.order('oldest');
  assert.deepEqual(f.filter(), ['new-photo', 'beach-photo', 'dinner-photo']);
  f.search = async () => ({ matches: [{ id: 'beach-photo' }, { id: 'new-photo' }], indexed: 2 });
  f.input('心情'); await f.get('#album-semantic').onclick();
  assert.equal(f.get('#album-order').disabled, true);
  assert.deepEqual(f.filter(), ['beach-photo', 'new-photo']);
  f.input(''); assert.equal(f.get('#album-order').disabled, false);
  assert.equal(f.filter()[0], 'new-photo');
  f.context.albumMonth = '2026-10'; f.get('#album-month').value = f.context.albumMonth;
  f.get('#album-category').onchange({ target: { value: '风景' } });
  let finish; f.search = () => new Promise(resolve => { finish = resolve; });
  f.input('夕阳'); const search = f.get('#album-semantic').onclick();
  f.get('#album-search-clear').onclick();
  finish({ matches: [{ id: 'beach-photo' }], indexed: 2 }); await search;
  assert.deepEqual(f.filter(), ['beach-photo', 'dinner-photo', 'new-photo']);
  assert.equal(f.context.albumMonth, '');
  for (const name of ['month','query','category']) assert.equal(f.get('#album-' + name).value, '');
  assert.equal(f.get('#album-order').value, 'newest');
  assert.equal(f.get('#album-order').disabled, false);
});

test('only grid density is saved locally and it does not reset pagination or search', async () => {
  const saved = new Map(), storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  const f = fixture(photos, { storage }); await f.flush();
  assert.equal(f.get('#photo-list').dataset.density, 'normal');
  assert.equal(f.get('#album-density').textContent, '紧凑排列');
  f.input('热汤'); f.order('oldest'); f.context.albumLimit = 36;
  f.get('#album-density').onclick();
  assert.equal(f.get('#album-density')['aria-pressed'], 'true');
  assert.equal(f.get('#album-density').textContent, '舒展排列');
  assert.deepEqual(f.filter(), ['dinner-photo']); assert.equal(f.context.albumLimit, 36);
  assert.deepEqual([...saved], [['little-days-album-density', 'compact']]);
  const restored = fixture(photos, { storage }); await restored.flush();
  assert.equal(restored.get('#photo-list').dataset.density, 'compact');
  assert.equal(restored.get('#album-density')['aria-pressed'], 'true');
  assert.deepEqual(restored.filter(), ['beach-photo', 'dinner-photo', 'new-photo']);
  restored.get('#album-density').onclick();
  assert.equal(restored.get('#album-density')['aria-pressed'], 'false');
  assert.equal(restored.get('#photo-list').dataset.density, 'normal');
});

test('unavailable browser storage and old markup keep local album tools functional', async () => {
  const f = fixture(photos, { storage: { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); } } });
  f.get('#album-density').onclick(); assert.equal(f.get('#photo-list').dataset.density, 'compact');
  const legacy = fixture(photos, { legacy: true }); await legacy.flush();
  legacy.input('晚餐'); assert.deepEqual(legacy.filter(), ['dinner-photo']);
  legacy.get('#album-search-clear').onclick(); assert.equal(legacy.filter().length, 3);
});

test('AI status loads only in the album and refreshes after a partner adds or indexes photos', async () => {
  const f = fixture(photos, { hash: '#/pet' });
  f.context.LittleDaysAlbum.renderTools(); f.visit('#/home'); await f.flush();
  assert.equal(f.calls.length, 0);
  f.visit('#/album'); await f.flush();
  assert.equal(f.calls.length, 1);
  assert.equal(f.get('#album-semantic').hidden, false);
  f.visit('#/wishes'); f.visit('#/album'); await f.flush();
  assert.equal(f.calls.length, 1, 'no duplicate status fetch for unchanged photos');
  f.get('#album-category').onchange({ target: { value: 'unindexed' } });
  f.context.state.photos.push({ id: 'partner-photo', created_at: date + 10, ai: null });
  f.context.LittleDaysAlbum.renderTools(); await f.flush();
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.filter(), ['partner-photo', 'new-photo']);
  f.visit('#/home');
  f.context.state.photos.at(-1).ai = { updatedAt: 2, category: '其他' };
  f.context.LittleDaysAlbum.renderTools(); await f.flush();
  assert.equal(f.calls.length, 2);
  f.visit('#album'); await f.flush();
  assert.equal(f.calls.length, 3); assert.deepEqual(f.filter(), ['new-photo']);
  assert.ok(f.calls.every(call => call.path === '/api/album-ai' && !call.options.method));
});
