// Isolate drafts and display preferences even when the demo is hosted on
// the same origin as a live installation. Nothing persists after a reload.
const reviewValues = new Map();
window.reviewStorage = {
  getItem(key) { return reviewValues.get(key) ?? null; },
  setItem(key, value) { reviewValues.set(key, String(value)); },
  removeItem(key) { reviewValues.delete(key); },
};
window.LITTLE_DAYS_STANDALONE = true;
if (!crypto.randomUUID) crypto.randomUUID = () => '10000000-1000-4000-8000-100000000000'
  .replace(/[018]/g, c => (Number(c) ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> Number(c) / 4).toString(16));

let reviewSlot = 1, reviewRevision = 1, reviewState = ReviewDomain.initialState();
const demoDay = ReviewDomain.sharedToday(), futureDay = ReviewDomain.sharedToday(Date.now() + 3 * 86400000);
const reviewPhotos = new Map();
reviewState.names = ['小月', '小林'];
reviewState.start = demoDay.slice(0, 4) + '-01-01';
reviewState.intro = '等你一起，把平凡的日子收藏成喜欢的样子。';
reviewState.pet.xp = 350;

function reviewMember(slot = reviewSlot) {
  return { userId: 'demo-' + slot, slot, displayName: reviewState.names[slot - 1], photoIds: [...reviewPhotos.keys()] };
}
function demoOperation(kind, payload, slot = 1) {
  reviewState = ReviewDomain.applyOperation(reviewState, { id: crypto.randomUUID(), kind, payload }, reviewMember(slot));
}
const oldDay = String(Number(demoDay.slice(0,4)) - 4) + demoDay.slice(4);
if (new Date(oldDay).toISOString().startsWith(oldDay))
  demoOperation('story.add',{id:crypto.randomUUID(),date:oldDay,title:'第一次交换明信片',text:'那天我们在小邮局各写了一句话，约好每年都来这里。'});
demoOperation('calendar.add',{id:crypto.randomUUID(),date:futureDay,title:'团团的生日',type:'birthday',note:'一起准备一份小惊喜。'});
demoOperation('story.add',{id:crypto.randomUUID(),date:demoDay,title:'一起走过的小街',text:'晚风很轻，你说下次还想一起再走一遍。'});
demoOperation('idea.add',{id:crypto.randomUUID(),text:'找一家安静的小书店，交换一本想让对方读的书'});
demoOperation('idea.add',{id:crypto.randomUUID(),text:'一起做一顿不看菜谱的早餐'},2);
demoOperation('idea.add',{id:crypto.randomUUID(),text:'带着相机，拍一组只属于我们的日常照片'});
demoOperation('idea.draw',{},2);
demoOperation('calendar.add',{id:crypto.randomUUID(),date:futureDay,title:'一起去看落日',type:'meet',note:'记得带上喜欢的小零食。'});
demoOperation('coupon.add',{id:crypto.randomUUID(),title:'一顿认真做的晚餐券',note:'今天换我来做饭，你负责开心。'},2);
demoOperation('coupon.add',{id:crypto.randomUUID(),title:'不赶时间的散步券',note:'把手机放进口袋，我们慢慢走。'});
demoOperation('corner.save',{nickname:'小月亮',food:'热汤面、草莓、清淡一点的家常菜',avoid:'不太能吃辣，晚上少喝咖啡',surprise:'想收到一张你亲手写的小卡片'});
demoOperation('corner.save',{nickname:'小太阳',food:'番茄炒蛋、冰西瓜',avoid:'不喜欢香菜',surprise:'一起看一场不提前知道名字的电影'},2);
demoOperation('room.decorate',{theme:'cream',items:['cushion','plant','rug','lamp','photo']});
demoOperation('wish.add', { id: crypto.randomUUID(), text: '去海边看一次日出' }, 2);
demoOperation('anniversary.add', { id: crypto.randomUUID(), date: demoDay, title: '第一次牵手' });
demoOperation('letter.add', { id: crypto.randomUUID(), author: '小林', text: '下次散步记得和我说说，你最近最期待的事。' }, 2);

// The production photo store is separate from the room revision. Keep blobs
// out of JSON and only include their metadata in room snapshots and backups.
window.reviewPhotoSource = id => reviewPhotos.get(id)?.url || '';
window.reviewUploadPhoto = async function(blob, caption, merge = true, onProgress = () => {}, createdAt = Date.now()) {
  if (blob.type !== 'image/jpeg' || !blob.size || blob.size > 4 * 1024 * 1024) throw new Error('请选择可读取的照片。');
  caption = String(caption || '').trim().slice(0, 80);
  let id = crypto.randomUUID();
  if (merge && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', await new Blob([blob, caption]).arrayBuffer());
    id = 'import-' + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  }
  const previous = reviewPhotos.get(id);
  if (previous) previous.row.created_at = Math.min(previous.row.created_at, createdAt);
  else {
    if (reviewPhotos.size >= 2000) throw new Error('相册暂时最多支持 2,000 张照片。');
    reviewPhotos.set(id, { row: { id, caption, created_at: createdAt }, blob, url: URL.createObjectURL(blob) });
  }
  onProgress(100);
  return { id, existed: !!previous };
};

function reviewSnapshot(state) {
  const photos = Array.from(reviewPhotos.values(), item => item.row).sort((a, b) => b.created_at - a.created_at);
  return { state: { ...state, photoNotes:ReviewDomain.visibleNotes(state,photos), photos }, revision: reviewRevision, updatedAt: Date.now() };
}
function reviewResponse() {
  const button = document.querySelector('#review-person');
  button.textContent = '当前演示：' + reviewState.names[reviewSlot - 1] + ' · 切换身份';
  return {
    ...reviewSnapshot(ReviewDomain.publicState(reviewState, Date.now(), reviewSlot)),
    me: { slot: reviewSlot, canManagePasswords: reviewSlot === 1, loginMethod: 'review' },
    members: [{ slot: 1, online: true, joined: true }, { slot: 2, online: true, joined: true }],
  };
}
window.reviewFetch = async function(path, options = {}) {
  try {
    if (path === '/api/home') {
      if (options.method === 'POST') {
        reviewState = ReviewDomain.applyOperation(reviewState, JSON.parse(options.body), reviewMember());
        reviewRevision++;
      }
      return Response.json(reviewResponse());
    }
    if (path.startsWith('/api/photos/')) {
      const id = path.slice('/api/photos/'.length);
      const photo = reviewPhotos.get(id);
      if (!photo) return Response.json({ error: '照片已移除。' }, { status: 404 });
      if (options.method === 'DELETE') {
        URL.revokeObjectURL(photo.url);
        reviewPhotos.delete(id);
        reviewState.photoNotes=reviewState.photoNotes?.filter(note=>note.id!==id);
        reviewRevision++;
        return Response.json({ ok: true });
      }
      return new Response(photo.blob);
    }
    if (path === '/api/album-ai') return Response.json({ enabled: false, canAnalyze: false, pendingIds: [], indexed: 0 });
    if (path === '/api/backup' && reviewSlot === 1) {
      return Response.json({ ...reviewSnapshot(reviewState), exportedAt: new Date().toISOString() });
    }
    if (path === '/api/restore' && reviewSlot === 1) {
      const payload = JSON.parse(options.body);
      if (payload.expectedRevision !== reviewRevision) throw new Error('预览后内容发生变化，请重新预览。');
      reviewState = ReviewDomain.restoreState(payload.data, reviewMember());
      reviewRevision++;
      return Response.json(reviewResponse());
    }
    return Response.json({ error: '离线演示不连接账号和恢复码服务。' }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error.message }, { status: error.status || 400 });
  }
};
window.switchReviewPerson = function() {
  reviewSlot = reviewSlot === 1 ? 2 : 1;
  return refreshNow();
};
