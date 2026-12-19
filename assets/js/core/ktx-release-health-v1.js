/* QLKTX Release Health 1.0: in-memory, anonymous counters only. No worker records, tokens, URLs, error messages or network upload. */
(function(){
 'use strict';
 if(window.QLKTXReleaseHealth)return;
 const started=Date.now();
 const stat={jsErrors:0,promiseErrors:0,assetErrors:0,offlineEvents:0,onlineEvents:0,slowResources:0};
 const resources={supabase:{count:0,slow:0,totalMs:0,maxMs:0},appApi:{count:0,slow:0,totalMs:0,maxMs:0},cdn:{count:0,slow:0,totalMs:0,maxMs:0}};
 const round=n=>Math.round(n);
 const classify=url=>{
  try{const u=new URL(url,location.href);
   if(u.hostname === 'ljhfxjncqoqmqblwvdxm.supabase.co')return 'supabase';
   if(u.origin===location.origin&&u.pathname.startsWith('/api/'))return 'appApi';
   if(['cdnjs.cloudflare.com','cdn.jsdelivr.net'].includes(u.hostname))return 'cdn';
  }catch(_){}return null;
 };
 const sample=entry=>{
  const group=classify(entry.name);if(!group)return;
  const ms=Number(entry.duration);if(!Number.isFinite(ms)||ms<0)return;
  const x=resources[group];x.count++;x.totalMs+=ms;x.maxMs=Math.max(ms,x.maxMs);
  if(ms>=2000){x.slow++;stat.slowResources++;}
 };
 window.addEventListener('error',event=>{
  // Capture asset loading failures separately; do not copy URLs, errors, stacks or messages.
  if(event.target&&event.target!==window){stat.assetErrors++;return;}
  stat.jsErrors++;
 },true);
 window.addEventListener('unhandledrejection',()=>{stat.promiseErrors++;});
 window.addEventListener('offline',()=>{stat.offlineEvents++;});
 window.addEventListener('online',()=>{stat.onlineEvents++;});
 try{
  if(typeof PerformanceObserver==='function'){
   const obs=new PerformanceObserver(list=>{for(const item of list.getEntries())sample(item);});
   obs.observe({type:'resource',buffered:true});
  }
 }catch(_){}
 const snapshot=()=>({
  release:'P1P2-20261203',
  uptimeSeconds:round((Date.now()-started)/1000),
  online:navigator.onLine!==false,
  metrics:{...stat},
  resources:Object.fromEntries(Object.entries(resources).map(([k,v])=>[k,{
   count:v.count,slow:v.slow,avgMs:v.count?round(v.totalMs/v.count):0,maxMs:round(v.maxMs)
  }]))
 });
 const download=()=>{
  const blob=new Blob([JSON.stringify(snapshot(),null,2)],{type:'application/json'});
  const u=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=u;a.download='QLKTX_CHAN_DOAN_KHONG_DU_LIEU_CA_NHAN.json';
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);
 };
 Object.defineProperty(window,'QLKTXReleaseHealth',{value:Object.freeze({snapshot,download}),writable:false,configurable:false});
})();
