import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { mapUIAssets, uiAssets } from './ui-assets.mjs';

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('drizzle-kit'))('esbuild');
const bundle = await build({
  entryPoints: ['lib/home-domain.mjs'], bundle: true, write: false,
  format: 'iife', globalName: 'ReviewDomain', platform: 'browser',
});
const fixture = await readFile('scripts/review-fixture.js', 'utf8');
const sources = new Map(await Promise.all(uiAssets.map(async name =>
  [name, await readFile(resolve('public', name), 'utf8')])));

// Fail closed if the application layout changes. Photo uploads use XHR in
// production, so replacing the JSON API client alone would not isolate them.
function replaceBlock(source, start, end, replacement) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  if (from < 0 || to <= from) throw new Error('离线模式无法替换：' + start);
  return source.slice(0, from) + replacement + '\n' + source.slice(to);
}

let app = replaceBlock(sources.get('app.js'), 'function backendFetch(', 'let photoLoadRunning=',
  'const backendFetch = reviewFetch, photoSource = reviewPhotoSource;');
app = replaceBlock(app, 'async function uploadPhoto(', 'function addPhoto(', 'const uploadPhoto = reviewUploadPhoto;');
app = replaceBlock(app, 'const logoutHome=', 'function accountInfo(',
  "const logoutHome = () => toast('离线演示未登录真实账号，可在页首切换身份。');");
app = app.replace("API_ORIGIN+'/signin-with-chatgpt?return_to=%2F'", "'#'")
  .replaceAll('云端已同步', '演示已更新')
  .replace('共同保存在云端。', '仅在当前演示页面暂存。')
  .replace('这些内容会同步到你们的云端小屋。', '这些内容仅在演示页面暂存。')
  .replace('小屋约每 12 秒自动同步一次；返回页面时也会同步。', '本页未连接真实账号，刷新后会重置所有演示内容。')
  .replace('仅保留这份未发送的文字，7 天后过期；不会同步给对方。共享设备请勿勾选。', '草稿只在当前演示页面有效，刷新后清空。')
  .replace('移除会同步到两台设备', '移除后两位演示成员都看不到这条记录')
  .replace('正在上传第', '正在暂存第');
if (/XMLHttpRequest|fetch\(API_ORIGIN|\/sign(?:in|out)-with-chatgpt/.test(app)) {
  throw new Error('演示页面仍包含真实连接入口。');
}
sources.set('app.js', app);

const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src data: blob:; form-action 'none'; base-uri 'none'";
const banner = '<aside style="padding:12px 18px;background:#694b3e;color:#fff9ed;font-size:13px;display:flex;gap:10px 20px;justify-content:center;align-items:center;flex-wrap:wrap"><span>离线演示 · 记录和照片仅在本页暂存，刷新后清空</span><button id="review-person" onclick="switchReviewPerson()" style="color:inherit;border:1px solid #ffffff77;border-radius:20px;padding:7px 14px">当前演示：小月 · 切换身份</button></aside>';
const template = (await readFile('app/home.html', 'utf8'))
  .replace(/<link rel="(?:manifest|icon)"[^>]*>/g, '')
  .replace('<head>', () => '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '">')
  .replace(/<a class="owner-login-link"[^>]*>.*?<\/a>/, '')
  .replace('正在连接云端', '正在加载演示')
  .replace('照片和文字会保存到你们的云端小屋，两台设备都能看到。', '演示照片只在当前页面暂存，不会上传。刷新后清空。')
  .replace('密码登录 · 回忆与宠物状态云端同步', '离线演示 · 刷新后重置')
  .replace('<header>', () => banner + '<header>');
if (!template.includes(policy) || !template.includes(banner)) throw new Error('离线预览模板缺少安全设置或演示说明。');

function script(source) {
  return '<script>' + source.replace(/<\/script/gi, '<\\/script') + '\n</script>';
}
const html = mapUIAssets(template, (tag, name) => {
  const source = sources.get(name);
  if (name.endsWith('.css')) return '<style>' + source.replace(/<\/style/gi, '<\\/style') + '</style>';
  const before = name === 'app.js' ? script(bundle.outputFiles[0].text + '\n' + fixture) : '';
  return before + script(source.replace(/\blocalStorage\b/g, 'reviewStorage'));
});
const out = resolve(process.argv[2] || 'outputs/review');
await mkdir(out, { recursive: true });
await writeFile(resolve(out, 'couple-home-next-preview.html'), html);
await writeFile(resolve(out, 'index.html'), html);
console.log(JSON.stringify({ preview: resolve(out, 'couple-home-next-preview.html') }));
