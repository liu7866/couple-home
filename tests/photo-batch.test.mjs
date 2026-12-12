import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { setImmediate as tick } from 'node:timers/promises';

const source = await readFile('public/album.js', 'utf8');
const photo = (name, size = 800, type = 'image/png') => ({ name, size, type });
const jpeg = file => ({ ...file, size: 128, type: 'image/jpeg' });

function fixture() {
  const nodes = new Map(), listeners = new Map(), uploads = [], previews = new Set(), compressed = [], messages = [];
  let submit, markup, nextUrl = 0, refreshes = 0;
  const element = () => {
    const children = new Map();
    return {
      value: '', dataset: {}, isConnected: true, classList: { add() {}, remove() {} },
      setAttribute(name, value) { this[name] = value; },
      querySelector(name) {
        if (!children.has(name)) children.set(name, element());
        return children.get(name);
      },
    };
  };
  const get = selector => {
    if (!nodes.has(selector)) nodes.set(selector, element());
    return nodes.get(selector);
  };
  const dialog = get('#modal'), list = get('.batch-list'), picker = get('#batch-files');
  dialog.addEventListener = (type, listener) => listeners.set(type, listener);
  dialog.removeEventListener = (type, listener) => { if (listeners.get(type) === listener) listeners.delete(type); };
  const close = () => { dialog.open = false; listeners.get('close')?.(); };
  const rows = [];
  list.append = node => {
    rows.push(node);
    node.remove = () => { rows.splice(rows.indexOf(node), 1); node.isConnected = false; };
  };
  const context = vm.createContext({
    state: { photos: [] }, me: { slot: 1 }, ready: true, albumMonth: '2026-03', albumLimit: 24,
    location: { hash: '#/home' }, window: { addEventListener() {} }, document: { createElement: element },
    $: get, needReady: () => true, renderContent() {}, toast: message => messages.push(message),
    modal() { dialog.open = true; }, close, requestModalClose: () => false,
    form(html, callback) {
      markup = html; submit = callback;
      get('#active-form').elements = { namedItem: get };
    },
    field: () => '', refreshNow: async () => { refreshes++; },
    URL: {
      createObjectURL(blob) {
        assert.equal(blob.type, 'image/jpeg');
        const url = 'blob:demo-' + (++nextUrl); previews.add(url); return url;
      },
      revokeObjectURL(url) { assert.ok(previews.delete(url), 'each URL is released exactly once'); },
    },
    compressPhoto: async file => { compressed.push(file.name); return jpeg(file); },
    uploadPhoto: async (blob, caption, merge, progress) => { uploads.push({ blob, caption, merge }); progress(100); return { id: blob.name }; },
  });
  vm.runInContext(source, context);
  const open = () => context.LittleDaysAlbum.openBatch();
  open();
  return {
    context, get, dialog, rows, uploads, previews, compressed, messages, markup, close, open,
    get refreshes() { return refreshes; },
    save: () => submit(),
    choose(...files) { picker.files = files; picker.onchange(); },
    drop(...files) {
      let prevented = false;
      get('.batch-drop').ondrop({ preventDefault() { prevented = true; }, dataTransfer: { files } });
      assert.equal(prevented, true);
    },
  };
}

test('file selection and drop append previews, preserve captions and mark unsaved work until removed', async () => {
  const f = fixture();
  assert.match(f.markup, /type="file"[^>]*multiple/);
  assert.match(f.markup, /type="hidden" name="batchCount"/);
  f.choose(photo('a'), photo('b'));
  f.rows[1].querySelector('input').value = ' 森林里的小屋 ';
  f.get('caption').value = '周末';
  f.drop(photo('<i>不会解析为标签</i>'));
  await tick();
  assert.equal(f.get('batchCount').value, '3');
  assert.equal(f.rows[2].querySelector('.batch-name').textContent, '<i>不会解析为标签</i>');
  assert.equal(f.previews.size, 3);
  for (const row of f.rows) assert.ok(f.previews.has(row.querySelector('img').src));
  f.rows[0].querySelector('button').onclick();
  assert.equal(f.previews.size, 2); assert.equal(f.get('batchCount').value, '2');
  assert.equal(f.uploads.length, 0);
  await f.save();
  assert.deepEqual(f.uploads.map(item => item.caption), ['森林里的小屋', '周末']);
  assert.ok(f.uploads.every(({ blob, merge }) => merge && blob.type === 'image/jpeg'));
  assert.equal(f.previews.size, 0); assert.equal(f.get('batchCount').value, '0');
  assert.equal(f.dialog.open, false); assert.equal(f.context.albumMonth, '');
  f.open(); f.choose(photo('d')); await f.save();
  assert.equal(f.uploads.length, 3); assert.equal(f.uploads.at(-1).caption, '');
});

test('a retry skips confirmed photos and uses the identical compressed bytes of the failed one', async () => {
  const f = fixture();
  f.choose(photo('a'), photo('b'), photo('c'));
  const send = f.context.uploadPhoto;
  let failed;
  f.context.uploadPhoto = async (...args) => {
    if (!failed && args[0].name === 'b') { failed = args[0]; throw Error('网络中断'); }
    const result = await send(...args);
    return { ...result, existed: args[0].name === 'a' };
  };
  await assert.rejects(f.save(), /网络中断/);
  assert.equal(f.dialog.dataset.busy, '0'); assert.equal(f.refreshes, 1);
  assert.equal(f.get('batchCount').value, '2');
  assert.deepEqual(f.rows.map(row => row.dataset.status), ['saved', 'failed', 'waiting']);
  assert.equal(f.rows[0].querySelector('input').disabled, true);
  assert.equal(f.rows[1].querySelector('input').disabled, false);
  f.rows[1].querySelector('input').value = '第二张';
  await f.save();
  assert.deepEqual(f.uploads.map(item => item.blob.name), ['a', 'b', 'c']);
  assert.deepEqual(f.compressed, ['a', 'b', 'c']);
  assert.equal(f.uploads[1].blob, failed); assert.equal(f.uploads[1].caption, '第二张');
  assert.match(f.messages[0], /新增 2 张.*1 张重复/); assert.equal(f.previews.size, 0);
});

test('a failed refresh never uploads confirmed photos a second time', async () => {
  const f = fixture();
  f.choose(photo('only'));
  const refresh = f.context.refreshNow;
  f.context.refreshNow = async () => { throw Error('断网'); };
  await assert.rejects(f.save(), /再次刷新不会重复上传/);
  assert.equal(f.get('batchCount').value, '0'); assert.equal(f.dialog.open, true);
  f.context.refreshNow = refresh;
  await f.save();
  assert.equal(f.uploads.length, 1); assert.equal(f.previews.size, 0); assert.equal(f.dialog.open, false);
});

test('a missing confirmation id cannot advance the batch and rows can still be removed', async () => {
  const f = fixture(), send = f.context.uploadPhoto;
  f.choose(photo('bad'), photo('good'));
  f.context.uploadPhoto = async () => ({});
  await assert.rejects(f.save(), /保存确认/);
  assert.equal(f.get('batchCount').value, '2');
  f.rows[0].querySelector('button').onclick();
  f.context.uploadPhoto = send;
  await f.save();
  assert.deepEqual(f.uploads.map(item => item.blob.name), ['good']);
});

test('the twenty photo limit includes earlier picks and preserves the queue on excess drops', async () => {
  const f = fixture();
  f.choose(...Array.from({ length: 19 }, (_, i) => photo(String(i))));
  f.drop(photo('excess 1'), photo('excess 2'));
  assert.equal(f.rows.length, 19); assert.match(f.get('#upload-status').textContent, /20 张/);
  f.drop(photo('last', 20 * 1024 * 1024));
  assert.equal(f.get('#batch-files').disabled, true);
  await f.save();
  assert.equal(f.context.albumLimit, 20); assert.equal(f.uploads.length, 20);
  assert.equal(f.uploads.at(-1).blob.name, 'last'); assert.equal(f.previews.size, 0);
});

test('limit checks and failed image decoding cannot send empty images, originals or invalid JPEGs', async () => {
  const f = fixture();
  f.choose(...Array.from({ length: 21 }, (_, i) => photo('x' + i)));
  assert.match(f.get('#upload-status').textContent, /20 张/);
  f.drop(photo('empty', 0), photo('large', 20 * 1024 * 1024 + 1), photo('other', 3, 'text/plain'));
  assert.equal(f.rows.length, 0);
  await assert.rejects(f.save(), /选择照片/);
  f.context.compressPhoto = async file => {
    if (file.name === 'broken') throw Error('cannot decode');
    if (file.name === 'raw') return file;
    if (file.name === 'empty') return { size: 0, type: 'image/jpeg' };
    if (file.name === 'large') return { size: 4 * 1024 * 1024 + 1, type: 'image/jpeg' };
    return jpeg(file);
  };
  f.choose(photo('broken'), photo('raw', 20, 'image/jpeg'), photo('empty'), photo('large'), photo('ok'));
  await assert.rejects(f.save(), /无法读取/);
  assert.equal(f.uploads.length, 0); assert.equal(f.previews.size, 1);
  for (const row of f.rows.slice(0, 4)) row.querySelector('button').onclick();
  await f.save();
  assert.deepEqual(f.uploads.map(item => item.blob.name), ['ok']); assert.equal(f.previews.size, 0);
});

test('closing or removing a row during compression releases previews and ignores late results', async () => {
  const f = fixture();
  f.choose(photo('first')); await tick();
  let finish;
  f.context.compressPhoto = file => new Promise(resolve => { finish = () => resolve(jpeg(file)); });
  f.choose(photo('other')); await tick();
  f.rows[1].querySelector('button').onclick(); finish(); await tick();
  assert.equal(f.previews.size, 1);
  f.choose(photo('late')); await tick();
  f.close(); finish(); await tick();
  assert.equal(f.previews.size, 0); assert.equal(f.rows.length, 0); assert.equal(f.uploads.length, 0);
});

test('duplicate submits, drops and session switches cannot continue a previous upload queue', async () => {
  for (const reset of [false, true]) {
    const f = fixture();
    let finish, sent = 0;
    f.context.uploadPhoto = () => new Promise(resolve => { sent++; finish = () => resolve({ id: 'ok' }); });
    f.choose(photo('a'), photo('b'));
    const pending = f.save(); await tick();
    assert.equal(f.dialog.dataset.busy, '1');
    f.drop(photo('extra')); await f.save(); assert.equal(sent, 1);
    assert.equal(f.rows.length, 2);
    if (reset) f.context.LittleDaysAlbum.reset();
    else { f.context.me.slot = 2; f.context.LittleDaysAlbum.renderTools(); }
    assert.equal(f.previews.size, 0); assert.equal(f.dialog.open, false);
    finish(); await pending;
    assert.equal(sent, 1); assert.equal(f.refreshes, 0); assert.equal(f.messages.length, 0);
  }
});
