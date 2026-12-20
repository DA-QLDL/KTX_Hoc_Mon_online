/* QLKTX P87 — archive pager refactor, preserve offline behavior */
/* KTX EGRESS P3 - cache static app assets; never cache Cloud/API/auth/user data. */
const CACHE_NAME='ktx-static-safe-leave-dialog-v6-20261215';
const SHELL=['/index.html','/pwa/manifest.webmanifest','/assets/img/brand/pwa-icon-192.png','/assets/img/brand/pwa-icon-512.png'];
const staticAsset=path=>path.startsWith('/assets/')||path==='/pwa/manifest.webmanifest';
const navigable=req=>req.mode==='navigate';
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE_NAME).then(c=>Promise.allSettled(SHELL.map(p=>c.add(p)))));
 self.skipWaiting();
});
self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(k=>k.startsWith('ktx-')&&k!==CACHE_NAME).map(k=>caches.delete(k)));
  await self.clients.claim();
 })());
});
self.addEventListener('fetch',event=>{
 const req=event.request;
 if(req.method!=='GET'||req.headers.has('authorization')||req.headers.has('apikey')||req.cache==='no-store')return;
 const url=new URL(req.url);
 if(url.origin!==self.location.origin||/^(\/api\/|\/auth\/|\/rest\/|\/storage\/|\/functions\/)/.test(url.pathname))return;
 if(navigable(req)){
  event.respondWith(fetch(req,{cache:'no-store'}).then(async res=>{
   if(res.ok&&(url.pathname==='/'||url.pathname==='/index.html')){
    const c=await caches.open(CACHE_NAME);void c.put('/index.html',res.clone()).catch(()=>{});
   }
   return res;
  }).catch(async()=>await caches.match('/index.html')||Response.error()));
  return;
 }
 if(!staticAsset(url.pathname))return;
 // The asset filenames / ?v= version and SW version provide invalidation on deploy.
 // Cache-first avoids repeated GET/304 for wallpapers, logos, CSS, JS, poster images.
 event.respondWith((async()=>{
  const c=await caches.open(CACHE_NAME);
  const cached=await c.match(req);
  if(cached)return cached;
  try{
   const res=await fetch(req);
   if(res.ok&&res.type!=='opaque'&&res.status===200){
    await c.put(req,res.clone()).catch(()=>{});
   }
   return res;
  }catch(_){return await c.match(req)||Response.error()}
 })());
});
self.addEventListener('message',event=>{if(event.data?.type==='SKIP_WAITING')self.skipWaiting()});
