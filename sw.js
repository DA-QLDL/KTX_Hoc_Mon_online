/* QLKTX P1/P2 - cache shell and static assets only; never cache API, user data or credentialed requests. */
const CACHE_NAME='ktx-p1p2-20261203-swfix1';
const SHELL=['/','/index.html','/pwa/manifest.webmanifest','/assets/img/brand/pwa-icon-192.png','/assets/img/brand/pwa-icon-512.png'];
const isShell=path=>path==='/'||path==='/index.html';
const isStatic=path=>path.startsWith('/assets/')||path==='/pwa/manifest.webmanifest';
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.addAll(SHELL)).catch(()=>{}));
 self.skipWaiting();
});
self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(key=>key.startsWith('ktx-')&&key!==CACHE_NAME).map(key=>caches.delete(key)));
  await self.clients.claim();
 })());
});
self.addEventListener('fetch',event=>{
 const req=event.request;
 if(req.method!=='GET'||req.headers.has('authorization'))return;
 const url=new URL(req.url);
 if(url.origin!==self.location.origin||url.pathname.startsWith('/api/')||url.pathname.startsWith('/auth/')||url.pathname.startsWith('/rest/'))return;
 const path=url.pathname;
 if(req.mode==='navigate'){
  event.respondWith(fetch(req,{cache:'no-store'}).then(async res=>{
   if(res.ok&&isShell(path)){
    const cache=await caches.open(CACHE_NAME);cache.put('/index.html',res.clone()).catch(()=>{});
   }
   return res;
  }).catch(async()=>await caches.match('/index.html')||Response.error()));
  return;
 }
 if(!isStatic(path))return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE_NAME);
  try{
   const res=await fetch(req,{cache:'no-cache'});
   if(res.ok&&res.type!=='opaque')cache.put(req,res.clone()).catch(()=>{});
   return res;
  }catch(_){return await cache.match(req)||Response.error();}
 })());
});
self.addEventListener('message',event=>{
 if(event.data&&event.data.type==='SKIP_WAITING')self.skipWaiting();
});
