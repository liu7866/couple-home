// No CacheStorage. Never intercept APIs, photos, cross-origin traffic or login redirects.
self.addEventListener('fetch', event => {
  const request=event.request, url=new URL(request.url);
  if (request.method!=='GET' || request.mode!=='navigate' || url.origin!==self.location.origin ||
      url.pathname!==new URL(self.registration.scope).pathname) return;
  event.respondWith(fetch(request).catch(()=>new Response(
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>小屋暂时离线</title><main style="font:18px/1.8 system-ui;padding:12vh 8vw;color:#543c34"><h1>小屋暂时离线</h1>'+
    '<p>请检查网络后重新打开。回忆和照片需要联网查看。</p><a href="./">重新连接</a></main></html>',
    {status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})));
});
