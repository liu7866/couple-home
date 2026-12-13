(function (root) {
  const scheme=root.matchMedia?.('(prefers-color-scheme: dark)') || {matches:false};
  const defaults={mode:'system',ground:'paper',font:'classic',paint:'#f7ecdf'};
  const choices={
    mode:{system:'跟随系统',light:'浅色',dark:'深色'},
    ground:{paper:'纯色信纸',dots:'星点',grid:'方格',sky:'晨雾',custom:'自选底色'},
    font:{classic:'经典宋体标题',sans:'简洁黑体',serif:'书页宋体',round:'圆体（设备支持时）'},
  };
  const appearance={...defaults};
  const key='little-days:appearance';
  const steps=[-1,0,1,3,7,14,30];
  const values=new Map();
  const leadKey=()=>'little-days:reminder:'+API_ORIGIN+':'+me?.slot;
  function lead() {
    const id=leadKey();
    if(values.has(id))return values.get(id);
    try {
      const stored=localStorage.getItem(id);
      if(stored!==null && steps.includes(Number(stored)))return Number(stored);
    } catch {}
    return 7;
  }
  function persist(id,value) {
    try { localStorage.setItem(id,value); }
    catch { toast('本机存储不可用，此选择仅在当前页面有效。'); }
  }
  try {
    const saved=JSON.parse(localStorage.getItem(key)||'{}');
    for (const name of Object.keys(choices)) {
      if (Object.hasOwn(choices[name],saved[name]))appearance[name]=saved[name];
    }
    if (/^#[a-f0-9]{6}$/i.test(saved.paint)) appearance.paint=saved.paint;
  } catch {}
  function paint() {
    const dark=appearance.mode==='system'?scheme.matches:appearance.mode==='dark';
    const body=document.body;
    body.dataset.mode=dark?'dark':'light';
    body.dataset.ground=appearance.ground;
    body.dataset.font=appearance.font;
    body.style.setProperty('--user-paper',appearance.paint);
    document.documentElement.style.colorScheme=body.dataset.mode;
    const meta=$('meta[name="theme-color"]');
    if(meta)meta.content=dark?'#211e24':'#faf6ef';
  }
  paint();
  scheme.addEventListener?.('change',paint);

  let installEvent,installed=false;
  const installable=!!$('link[rel="manifest"]') && root.isSecureContext;
  if(installable) {
    root.addEventListener('beforeinstallprompt',event=>{
      event.preventDefault();
      installEvent=event;
      const button=$('#install-house');
      if(button)button.hidden=false;
    });
    root.addEventListener('appinstalled',()=>{
      installed=true;
      installEvent=null;
      const button=$('#install-house');
      if(button)button.hidden=true;
      toast('已添加小屋 ♡');
    });
    if ('serviceWorker' in navigator)
      navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).catch(()=>{});
  }
  function installation() {
    if (!$('link[rel="manifest"]')) return '';
    if (!installable) return '<p>使用 HTTPS 打开小屋后，可尝试添加到手机桌面。</p>';
    if (installed || root.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone)
      return '<p>你已经可以从桌面打开小屋。</p>';
    return '<button type="button" class="outline" id="install-house" '+(installEvent?'':'hidden')+'>安装小屋</button>'+
      '<details><summary>添加到手机桌面</summary><p>在 iPhone 上用 Safari 打开，点分享，选择「添加到主屏幕」。在安卓上打开浏览器菜单，选择「安装应用」或「添加到主屏幕」。</p>'+
      '<p>请在个人设备使用。登录和查看回忆都需要联网，安装不会备份照片或开启推送。</p></details>';
  }
  function select(name,title) {
    return '<label>'+title+'<select id="look-'+name+'">'+Object.entries(choices[name]).map(([value,label])=>
      '<option value="'+value+'" '+(value===appearance[name]?'selected':'')+'>'+label+'</option>').join('')+'</select></label>';
  }
  function settings(options) {
    const box=document.createElement('div');
    box.className='device-settings';
    box.innerHTML='<div class="looks">'+select('mode','显示模式')+select('ground','背景')+select('font','字体')+
      '<label id="paper-color">背景底色<input type="color" value="'+appearance.paint+'"></label></div>'+
      '<button type="button" class="text-button" id="reset-look">恢复默认外观</button>'+
      '<label class="form-field">生日和纪念日 · 首页提醒<select id="remind-days">'+steps.map(n=>
        '<option value="'+n+'" '+(n===lead()?'selected':'')+'>'+(n===-1?'关闭':n===0?'只在当天':'提前 '+n+' 天')+'</option>').join('')+'</select></label>'+
      '<p class="form-help">外观仅在本设备生效。提醒按当前成员保存在这台设备。需要手机通知时，可在双人日历导出时附带提醒，再导入系统日历。</p>'+installation();
    options.querySelector('#settings-logout').before(box);
    function update() {
      paint();
      $('#paper-color').hidden=appearance.ground!=='custom';
      persist(key,JSON.stringify(appearance));
    }
    $('#paper-color').hidden=appearance.ground!=='custom';
    for (const name of Object.keys(choices)) $('#look-'+name).onchange=e=>{
      appearance[name]=e.target.value;
      update();
    };
    $('#paper-color input').oninput=e=>{appearance.paint=e.target.value;update()};
    $('#reset-look').onclick=()=>{
      Object.assign(appearance,defaults);
      for(const name of Object.keys(choices)) $('#look-'+name).value=appearance[name];
      $('#paper-color input').value=appearance.paint;
      options.querySelector('[data-palette-choice="rose"]').click();
      update();
    };
    $('#remind-days').onchange=e=>{
      const id=leadKey();
      values.set(id,Number(e.target.value));
      persist(id,e.target.value);
      root.LittleDaysSeasons?.render();
    };
    const button=$('#install-house');
    if(button)button.onclick=async()=>{
      const event=installEvent;
      if(!event)return;
      installEvent=null;
      button.hidden=true;
      try { await event.prompt(); } catch { toast('请从浏览器菜单添加到桌面。'); }
    };
  }
  root.LittleDaysPreferences={settings,lead};
})(globalThis);
