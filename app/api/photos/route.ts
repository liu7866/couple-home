import { context, json, fail, requireSameOrigin } from '../../../lib/home-server';
import { HomeError } from '../../../lib/home-domain.mjs';
export const dynamic='force-dynamic';
export async function POST(req:Request){try{
  requireSameOrigin(req);const c=await context();
  if(Number(req.headers.get('content-length')||0)>5*1024*1024)throw new HomeError('请选择小于 5MB 的照片。',413);
  const body=await req.formData(),file=body.get('photo'),caption=String(body.get('caption')||'').trim().slice(0,80);
  if(!(file instanceof File)||file.size>4*1024*1024||file.size<3||file.type!=='image/jpeg')throw new HomeError('请选择可读取的照片。',400);
  const originalDate=body.get('created_at'),createdAt=originalDate===null?c.now:Number(originalDate);
  if(!Number.isSafeInteger(createdAt)||createdAt<=0||createdAt>c.now)throw new HomeError('照片日期无效，请检查备份。');
  const bytes=await file.arrayBuffer(),head=new Uint8Array(bytes,0,3);if(head[0]!==255||head[1]!==216||head[2]!==255)throw new HomeError('照片格式无效。');
  // The logical id is stable for retries. Give each upload its own object so a
  // late delete or a losing insert can never remove another upload's bytes.
  const uploadId=crypto.randomUUID(),objectKey='photos/'+uploadId,merge=body.get('merge')==='1';
  let id:string=uploadId;
  if(merge){
    const digest=await crypto.subtle.digest('SHA-256',await new Blob([bytes,new TextEncoder().encode(caption)]).arrayBuffer());
    id='import-'+Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  }
  const photo={id,caption,url:'/api/photos/'+id};
  const alreadySaved=async()=>{
    if(!merge)return false;
    if(originalDate===null)return !!await c.db.prepare('SELECT id FROM photos WHERE id=?').bind(id).first();
    const updated=await c.db.prepare('UPDATE photos SET created_at=MIN(created_at,?) WHERE id=?').bind(createdAt,id).run();
    return updated.meta.changes>0;
  };
  const count=await c.db.prepare('SELECT COUNT(*) AS n FROM photos').first<{n:number}>();
  if(await alreadySaved())return json({...photo,existed:true});
  if((count?.n||0)>=2000)throw new HomeError('相册暂时最多支持 2,000 张照片。');
  await c.bucket.put(objectKey,bytes,{httpMetadata:{contentType:'image/jpeg'}});
  // Check capacity inside the write so simultaneous uploads cannot claim the same last slot.
  let inserted;
  try{
    inserted=await c.db.prepare('INSERT OR IGNORE INTO photos (id,object_key,caption,created_at,user_id) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM photos)<2000').bind(id,objectKey,caption,createdAt,c.member.userId).run();
  }catch(e){
    // A lost database response can follow a successful commit.
    const saved=await c.db.prepare('SELECT object_key FROM photos WHERE id=?').bind(id).first<{object_key:string}>();
    if(saved?.object_key!==objectKey)await c.bucket.delete(objectKey);
    throw e;
  }
  if(!inserted.meta.changes){
    await c.bucket.delete(objectKey);
    if(await alreadySaved())return json({...photo,existed:true});
    throw new HomeError('相册暂时最多支持 2,000 张照片。');
  }
  return json(photo);
}catch(e){return fail(e)}}
