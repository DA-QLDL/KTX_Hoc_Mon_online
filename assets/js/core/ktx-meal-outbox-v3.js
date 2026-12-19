/* Meal counts device outbox v3. Stores numeric counts only, never worker/PII data.
 * Cloud remains authoritative. Conditional writes protect against intervening updates.
 */
(function(){
 'use strict';
 const KIND='meal-count',TABLE='ktx_meal_report_counts';
 const Q=()=>window.KTX_DEVICE_QUEUE;
 const actor=()=>{try{return String(window.KTX_DEVICE_QUEUE_ACTOR?.()||'')}catch(_){return ''}};
 const sb=()=>typeof syncClient==='function'?syncClient():null;
 const normalize=v=>v===''||v===null||v===undefined?null:Number(v);
 const signature=r=>JSON.stringify([r?.td8??null,r?.td111??null,r?.td113??null,r?.tdme??null].map(normalize));
 // TĐ 06.4 is the combined legacy td111 + td113 count. Equality for user-visible
 // meals is not equality of the legacy storage split. CAS still uses full signature.
 const mealEquivalent=(r,p)=>{
  const total=x=>x?.td111==null&&x?.td113==null?null:Number(x.td111||0)+Number(x.td113||0);
  return normalize(r?.td8)===normalize(p?.td8)&&total(r)===total(p)&&normalize(r?.tdme)===normalize(p?.tdme);
 };
 const id=p=>[p.date,p.period,p.vendor].join('|');
 let cloudBases=new Map(),loadedPeriods=new Set(),pumpTimer=null,stageChain=Promise.resolve();
 function valid(p){
  if(!/^\d{4}-\d\d-\d\d$/.test(String(p.date||''))||!['sang','trua','chieu'].includes(p.period)||!p.vendor||String(p.vendor).length>120)throw Error('Thiếu ngày, buổi hoặc NCC.');
  for(const k of ['td8','td111','td113','tdme']){const n=p[k];if(n!==null&&(!Number.isSafeInteger(n)||n<0))throw Error('Số suất phải là số nguyên không âm.');}
 }
 function same(r,p){return signature(r)===signature(p)}
 function keepBase(date,period,rows){
  loadedPeriods.add(date+'|'+period);
  const prefix=date+'|'+period+'|';
  for(const k of cloudBases.keys())if(k.startsWith(prefix))cloudBases.delete(k);
  for(const r of rows||[])if(r.vendor)cloudBases.set(prefix+r.vendor,signature(r));
 }
 async function drafts(date,period){
  const a=actor();if(!a||!Q())return new Map();
  const all=(await Q().list(KIND)).filter(j=>j.actor===a&&j.payload?.date===date&&j.payload?.period===period);
  const map=new Map();
  // Never hide an unresolved conflict behind a newer pending edit. A review
  // must remain visible until all device jobs for that vendor are reconciled.
  for(const j of all.sort((x,y)=>(x.updatedAt||x.createdAt||0)-(y.updatedAt||y.createdAt||0))){
   if(!['pending','sending','review','failed'].includes(j.status))continue;
   const old=map.get(j.payload.vendor);
   if(!old||(!['review','failed'].includes(old.status)&&['review','failed'].includes(j.status)))map.set(j.payload.vendor,j);
  }
  return map;
 }
 async function stageInner(p){
  valid(p);const a=actor(),q=Q();
  if(!a||!q)throw Error('Cần đăng nhập trước khi lưu số suất trên thiết bị.');
  const record=id(p),jobs=(await q.list(KIND)).filter(j=>j.actor===a&&j.payload?.date===p.date&&j.payload?.period===p.period&&j.payload?.vendor===p.vendor);
  // A pending conflict can represent a write already committed on Cloud.
  // Do not create another job which might overtake it or mask its warning.
  if(jobs.some(j=>['review','failed','sending'].includes(j.status)))throw Error('NCC này có tác vụ đang gửi hoặc cần đối soát. Vui lòng đối soát bản nháp trước khi tiếp tục sửa.');
  const existing=jobs.sort((x,y)=>(y.updatedAt||0)-(x.updatedAt||0))[0];
  const baseSignature=existing?.payload?.baseSignature??cloudBases.get(record)??(loadedPeriods.has(p.date+'|'+p.period)?'__ABSENT__':'__UNKNOWN__');
  const payload={...p,baseSignature};
  // Coalesce pending draft edits. Never rewrite an in-flight or uncertain Cloud job.
  if(existing?.status==='pending'){
   await q.put({...existing,payload,updatedAt:Date.now(),nextAt:0});
  }else if(existing){
   const revision=(typeof crypto!=='undefined'&&crypto.randomUUID)?crypto.randomUUID():Date.now()+'-'+Math.random().toString(36).slice(2);
   await q.enqueue(KIND,'upsert',record+'|revision:'+revision,a,payload);
  }else await q.enqueue(KIND,'upsert',record,a,payload);
  schedulePump();return true;
 }
 function stage(p){const snapshot={...p};const next=stageChain.catch(()=>{}).then(()=>stageInner(snapshot));stageChain=next;return next;}
 // Persist a *conflicting* direct-write attempt as review, never as pending.
 // In particular, a refreshed cloudBases baseline must not authorize an
 // automatic overwrite of the row which caused the conflict.
 async function stageReviewInner(p,reason){
  valid(p);const a=actor(),q=Q();
  if(!a||!q)throw Error('Không có phiên hoặc bộ nhớ tạm để giữ bản nháp.');
  const jobs=(await q.list(KIND)).filter(j=>j.actor===a&&j.payload?.date===p.date&&j.payload?.period===p.period&&j.payload?.vendor===p.vendor);
  if(jobs.some(j=>j.status==='sending'))throw Error('Đang có một tác vụ gửi Cloud. Cần đối soát trước khi tiếp tục.');
  if(jobs.some(j=>j.status==='review'||j.status==='failed'))throw Error('Đã có bản nháp cần đối soát, không ghi đè bản nháp cũ.');
  const pending=jobs.find(j=>j.status==='pending');
  const payload={...p,baseSignature:'__REVIEW_ONLY__'};
  if(pending){
   await q.put({...pending,payload,status:'review',error:String(reason||'Cloud thay đổi').slice(0,240),updatedAt:Date.now(),nextAt:0});
  }else{
   const record=id(p)+'|review:'+(typeof crypto!=='undefined'&&crypto.randomUUID?crypto.randomUUID():Date.now().toString(36));
   const job={key:[KIND,a,'upsert',record].join('|'),kind:KIND,action:'upsert',recordId:record,actor:a,payload,status:'review',createdAt:Date.now(),updatedAt:Date.now(),attempts:0,nextAt:0,error:String(reason||'Cloud thay đổi').slice(0,240)};
   // Store as REVIEW atomically: it must never briefly enter the sending queue.
   await q.put(job);
  }
  return true;
 }
 function stageReview(p,reason){const snapshot={...p};const next=stageChain.catch(()=>{}).then(()=>stageReviewInner(snapshot,reason));stageChain=next;return next;}
 // Reconcile device-only drafts against an actual successful Cloud read. Never
 // discard differing values: the user must decide how to resolve them.
 function equivalent(r,p){return mealEquivalent(r,p)}
 async function reconcile(date,period,rows){
  const a=actor(),q=Q();if(!a||!q)return 0;
  const cloud=new Map((rows||[]).map(r=>[r.vendor,r]));let removed=0;
  for(const j of await q.list(KIND)){
   if(j.actor!==a||j.payload?.date!==date||j.payload?.period!==period||j.status==='sending')continue;
   const row=cloud.get(j.payload.vendor);
   // Only clean up an actual Cloud match, not an empty/not-loaded value.
   if(row&&equivalent(row,j.payload)){await q.remove(j.key);removed++;}
  }
  return removed;
 }
 async function discard(date,period,vendor){
  const a=actor(),q=Q(),client=sb();
  if(!a||!q||!client||!navigator.onLine)throw Error('Cần đăng nhập và kết nối Cloud để đối soát.');
  const auth=await client.auth.getUser();if(auth.error||auth.data?.user?.id!==a)throw Error('Phiên Cloud không hợp lệ.');
  const jobs=(await q.list(KIND)).filter(j=>j.actor===a&&j.payload?.date===date&&j.payload?.period===period&&j.payload?.vendor===vendor);
  if(!jobs.length)return false;
  if(jobs.some(j=>j.status==='sending'))throw Error('Cloud đang xử lý yêu cầu. Hãy tải lại sau để kiểm tra kết quả trước khi đối soát.');
  const {data,error}=await client.from(TABLE).select('td8,td111,td113,tdme').eq('meal_date',date).eq('meal_period',period).eq('vendor',vendor).maybeSingle();
  if(error)throw error;
  const fmt=r=>[r?.td8??'—',(r?.td111==null&&r?.td113==null)?'—':Number(r.td111||0)+Number(r.td113||0),r?.tdme??'—'].join(' / ');
  const last=jobs.slice().sort((x,y)=>(y.updatedAt||0)-(x.updatedAt||0))[0];
  const message='ĐỐI SOÁT SỐ SUẤT – '+vendor+'\nNgày '+date+' · '+period+'\n\nSố Cloud (TĐ8 / TĐ06.4 / TĐ ME): '+fmt(data)+'\nSố bản nháp trên máy: '+fmt(last.payload)+'\n\nChọn OK: GIỮ số Cloud và XÓA '+jobs.length+' bản nháp trên thiết bị này.\nChọn HỦY: giữ nguyên tất cả bản nháp để kiểm tra tiếp.\n\nThao tác này KHÔNG sửa hoặc xóa số suất trên Supabase.';
  if(!window.confirm(message))return false;
  // Confirmation only affects device drafts for the current account and vendor.
  for(const job of jobs)await q.remove(job.key);
  return true;
 }
 function schedulePump(){clearTimeout(pumpTimer);pumpTimer=setTimeout(()=>{const a=actor();if(a&&Q())Q().pump(a).catch(console.warn)},1300)}
 async function process(job){
  const client=sb(),a=actor(),p=job.payload;
  if(!client||!a||job.actor!==a)throw Error('Không có phiên Cloud hợp lệ.');
  valid(p);
  // Guard the dispatcher as well: legacy revisions may already exist in
  // IndexedDB from earlier releases, so staging-only checks are insufficient.
  const siblings=(await Q().list(KIND)).filter(j=>j.key!==job.key&&j.actor===a&&j.payload?.date===p.date&&j.payload?.period===p.period&&j.payload?.vendor===p.vendor);
  if(siblings.some(j=>['review','failed','sending'].includes(j.status)))return {cloudVerified:false,safeToRetry:false};
  const auth=await client.auth.getUser();if(auth.error||auth.data?.user?.id!==a)throw Error('Phiên đăng nhập đã thay đổi.');
  const query=()=>client.from(TABLE).select('td8,td111,td113,tdme,updated_at,updated_by').eq('meal_date',p.date).eq('meal_period',p.period).eq('vendor',p.vendor).maybeSingle();
  let result=await query();if(result.error)throw result.error;
  if(result.data&&mealEquivalent(result.data,p)){cloudBases.set(id(p),signature(result.data));return {cloudVerified:true};}
  const remoteSig=result.data?signature(result.data):'__ABSENT__';
  // An offline draft created before any Cloud read may safely INSERT if absent;
  // the unique DB constraint prevents concurrent duplicate records. Never UPDATE
  // a pre-existing row without a known baseline.
  const unknownInsert=!result.data&&p.baseSignature==='__UNKNOWN__';
  if(remoteSig!==p.baseSignature&&!unknownInsert){return {cloudVerified:false,safeToRetry:false};}
  const row={meal_date:p.date,meal_period:p.period,vendor:p.vendor,td8:p.td8,td111:p.td111,td113:p.td113,tdme:p.tdme,updated_by:a,updated_at:new Date().toISOString()};
  // Never use unconditional UPSERT after preflight. Another PC/mobile can change
  // the row between the SELECT above and our write. Match the previous values
  // in the UPDATE predicate so PostgreSQL checks them atomically at write time.
  if(result.data){
   const old=result.data;
   let mutation=client.from(TABLE).update({td8:row.td8,td111:row.td111,td113:row.td113,tdme:row.tdme,updated_by:a,updated_at:row.updated_at})
    .eq('meal_date',p.date).eq('meal_period',p.period).eq('vendor',p.vendor);
   for(const column of ['td8','td111','td113','tdme','updated_at','updated_by']){
    const prior=old[column];
    mutation=prior===null||prior===undefined?mutation.is(column,null):mutation.eq(column,prior);
   }
   const written=await mutation.select('td8,td111,td113,tdme');
   if(written.error)throw written.error;
   // 0 updated rows: a concurrent change, RLS restriction or deleted record.
   // Do not auto-retry; the user must reconcile the Cloud version.
   if(!Array.isArray(written.data)||written.data.length!==1||!mealEquivalent(written.data[0],p))
    return {cloudVerified:false,safeToRetry:false};
  }else{
   // Insert only when absent. A simultaneous insert must fail on the unique
   // (meal_date,meal_period,vendor) constraint rather than overwrite it.
   const written=await client.from(TABLE).insert(row).select('td8,td111,td113,tdme');
   if(written.error){
    if(String(written.error.code||'')==='23505')return {cloudVerified:false,safeToRetry:false};
    throw written.error;
   }
   if(!Array.isArray(written.data)||written.data.length!==1||!mealEquivalent(written.data[0],p))
    return {cloudVerified:false,safeToRetry:false};
  }
  const verified=await query();if(verified.error)throw verified.error;
  if(!verified.data||!mealEquivalent(verified.data,p))return {cloudVerified:false,safeToRetry:false};
  cloudBases.set(id(p),signature(verified.data));
  window.KTX161_MEAL_COUNTS?.fetchDay?.().catch(()=>{});
  return {cloudVerified:true};
 }
 if(Q())Q().register(KIND,process);
 window.KTX_MEAL_OFFLINE=Object.freeze({stage,stageReview,drafts,keepBase,signature,schedulePump,reconcile,discard});
})();
