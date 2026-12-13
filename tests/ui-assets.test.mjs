import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import { mapUIAssets, standaloneAssets, pwaAssets, uiAssets } from '../scripts/ui-assets.mjs';

const template = await readFile('app/home.html', 'utf8');
const assetLinks = html => Array.from(html.matchAll(/(?:src|href)="(\.?\/[^"?]+\.(?:css|js)(?:\?[^"]*)?)"/g), match => match[1]);
async function temporaryDirectory(t) {
  const path = await mkdtemp(join(tmpdir(), 'little-days-assets-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}
function runExport(script, output, origin = '') {
  const result = spawnSync(process.execPath, [resolve('scripts', script), output], {
    encoding: 'utf8', env: { ...process.env, API_ORIGIN: origin },
  });
  if (result.error) throw result.error;
  return result;
}

test('asset transforms preserve versioned links and literal dollar sequences and reject missing or unexpected assets', () => {
  const marker = "/* $& $$ $1 $' */";
  const transformed = mapUIAssets(template, tag => tag + marker);
  assert.deepEqual(assetLinks(transformed), assetLinks(template));
  assert.equal(transformed.split(marker).length - 1, uiAssets.length);
  assert.throws(() => mapUIAssets(template.replace('/app.js', '/unexpected.js'), tag => tag), /未知/);
  assert.throws(() => mapUIAssets(template.replace(/<script src="\/app\.js.*?<\/script>/, ''), tag => tag), /缺少/);
});

test('standalone serves each versioned script and style from the build, keeping other files private', async t => {
  const { createApplication } = await import('../dist-node/application.mjs');
  const origin = 'http://127.0.0.1:3018';
  const app = createApplication({ root: resolve('dist-node'), origin, dataDir: await temporaryDirectory(t) });
  try {
    // Dispatch in memory. No port is opened and no live server is contacted.
    const request = path => app.dispatch(new Request(origin + path));
    const html = await (await request('/')).text();
    const links = assetLinks(html);
    assert.deepEqual(links.filter(path => path !== '/entry.js'), assetLinks(template));
    assert.ok(links.includes('/entry.js') && links.indexOf('/entry.js') < links.findIndex(path => path.startsWith('/app.js')));
    assert.match(html, /window\.LITTLE_DAYS_STANDALONE=true/);
    assert.doesNotMatch(html, /signin-with-chatgpt/);
    assert.deepEqual([...links, ...pwaAssets.map(name=>'/'+name)].map(path => path.split('?')[0].slice(1)).sort(), [...standaloneAssets].sort());
    for (const path of [...links, ...pwaAssets.map(name=>'/'+name)]) {
      const name = path.split('?')[0].slice(1);
      const response = await request(path);
      assert.equal(response.status, 200, path);
      const mime = name.endsWith('.css') ? 'text/css' : name.endsWith('.js') ? 'text/javascript' : name.endsWith('.webmanifest') ? 'application/manifest+json' : 'image/svg+xml';
      assert.equal(response.headers.get('content-type').split(';')[0], mime);
      assert.ok(Buffer.from(await response.arrayBuffer()).equals(await readFile(join('public', name))), name);
    }
    for (const path of ['/ui-assets.mjs', '/server.mjs', '/package.json']) assert.equal((await request(path)).status, 404);
  } finally { await app.close(); }
});

test('Pages requires an explicit HTTPS origin and keeps assets relative to the project path', async t => {
  const output = await temporaryDirectory(t);
  const origin = 'https://home.example';
  for (const invalid of ['', 'http://home.example', origin + '/', origin + '/api']) {
    const result = runExport('export-github-pages.mjs', output, invalid);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /API_ORIGIN/);
  }
  assert.deepEqual(await readdir(output), []);
  const result = runExport('export-github-pages.mjs', output, origin);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual((await readdir(output)).sort(), ['index.html', '.nojekyll', 'README.md', ...uiAssets, ...pwaAssets].sort());
  const html = await readFile(join(output, 'index.html'), 'utf8');
  assert.deepEqual(assetLinks(html), assetLinks(template).map(path => '.' + path));
  assert.ok(html.includes('window.LITTLE_DAYS_API_ORIGIN="' + origin + '"'));
  assert.ok(html.indexOf('window.LITTLE_DAYS_API_ORIGIN') < html.indexOf('<script src='));
  assert.ok(html.includes('href="' + origin + '/signin-with-chatgpt?return_to=%2F"'));
  for (const name of [...uiAssets,...pwaAssets]) assert.ok((await readFile(join(output, name))).equals(await readFile(join('public', name))), name);
});

test('offline preview embeds every script and style and handles images entirely in page memory', async t => {
  const output = await temporaryDirectory(t);
  const result = runExport('build-review.mjs', output);
  assert.equal(result.status, 0, result.stderr);
  const html = await readFile(join(output, 'index.html'), 'utf8');
  assert.ok(html === await readFile(join(output, 'couple-home-next-preview.html'), 'utf8'));
  assert.match(html, /Content-Security-Policy" content="default-src 'none';[^"]*img-src data: blob:; connect-src data: blob:;/);
  assert.doesNotMatch(html, /<script\s+src=|<link rel="stylesheet"|XMLHttpRequest|localStorage|\/sign(?:in|out)-with-chatgpt/);
  assert.doesNotMatch(html,/<link rel="(?:manifest|icon)"/);
  assert.match(html, /const uploadPhoto = reviewUploadPhoto/);
  assert.match(html, /const backendFetch = reviewFetch, photoSource = reviewPhotoSource/);
  const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), match => match[1]);
  assert.equal(scripts.length, uiAssets.filter(name => name.endsWith('.js')).length + 1);
  for (const source of scripts) new vm.Script(source);
  for (const name of uiAssets.filter(name => name !== 'app.js')) {
    const source = await readFile(join('public', name), 'utf8');
    assert.ok(html.includes(source.replace(/\blocalStorage\b/g, 'reviewStorage')), name);
  }
  const fixture = scripts.find(source => source.includes('window.reviewFetch'));
  const context = vm.createContext({ crypto, Blob, URL, Response, structuredClone, document: { querySelector: () => ({}) } });
  context.window = context;
  vm.runInContext(fixture, context);
  const photo = new Blob([new Uint8Array([255, 216, 255, 217])], { type: 'image/jpeg' });
  const saved = await context.reviewUploadPhoto(photo, '测试照片', true, undefined, 123456);
  assert.equal((await context.reviewUploadPhoto(photo, '测试照片')).existed, true);
  const home = async () => (await context.reviewFetch('/api/home')).json();
  const snapshot = await home();
  assert.deepEqual(snapshot.state.photos, [{ id: saved.id, caption: '测试照片', created_at: 123456 }]);
  assert.match(context.reviewPhotoSource(saved.id), /^blob:/);
  const path = '/api/photos/' + saved.id;
  assert.deepEqual(await (await context.reviewFetch(path)).arrayBuffer(), await photo.arrayBuffer());
  context.refreshNow = home;
  const partner = await context.switchReviewPerson();
  assert.equal(partner.me.slot, 2);
  assert.equal(partner.me.canManagePasswords, false);
  assert.deepEqual(partner.state.photos, snapshot.state.photos);
  assert.equal((await context.reviewFetch(path, { method: 'DELETE' })).status, 200);
  assert.equal(context.reviewPhotoSource(saved.id), '');
  assert.equal((await context.reviewFetch(path)).status, 404);
  assert.deepEqual((await home()).state.photos, []);
});
