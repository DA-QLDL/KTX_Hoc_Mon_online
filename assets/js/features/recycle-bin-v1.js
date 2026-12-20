/* KTX Recycle Bin v1 — Cloud-backed archive view; no new database table or polling. */
(function(){
 'use strict';
 if(window.KTX_RECYCLE_BIN)return;
 const PREFIX='[KTX_RECYCLE_V1]';
 const perPage=40;
 let dialog=null, records=[], pageNo=1, query='', loading=false, busy=false, status='';
 const h=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const text=v=>String(v==null?'':v).trim();
 const current=()=>typeof ARC!=='undefined'&&Array.isArray(ARC)?ARC:[];
 const visible=a=>a&&a.w&&text(a.note).startsWith(PREFIX)&&(typeof inScope!=='function'||inScope(a.w));
 const active=id=>typeof W!=='undefined'&&Array.isArray(W)&&W.some(w=>String(w.id)===String(id));
 const date=a=>{const s=text(a.date);return /^\d{4}-\d{2}-\d{2}$/.test(s)?s.slice(8)+'/'+s.slice(5,7)+'/'+s.slice(0,4):s};
 const stripNote=a=>text(a.note).replace(/^\[KTX_RECYCLE_V1\]\s*/,'');
 const canDo=p=>typeof can==='function'&&can(p);
 const notify=(message,error=false)=>{status=message;const el=dialog?.querySelector('#rbStatus');if(el){el.textContent=message;el.classList.toggle('error',error)}};
 function localRecords(){return current().filter(visible).sort((a,b)=>text(b.date).localeCompare(text(a.date)));}
 function render(){
   if(!dialog||!dialog.open)return;
   const holder=dialog.querySelector('#rbRows');
   const term=query.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/đ/g,'d');
   const filtered=records.filter(a=>{const w=a.w||{};return !term||[w.name,w.mnv,w.cccd,w.sdt,w.ktx,w.day,w.room,a.reason,stripNote(a)].join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/đ/g,'d').includes(term)});
   const pages=Math.max(1,Math.ceil(filtered.length/perPage));pageNo=Math.min(pageNo,pages);
   const list=filtered.slice((pageNo-1)*perPage,pageNo*perPage);
   dialog.querySelector('#rbCount').textContent=filtered.length.toLocaleString('vi-VN')+' hồ sơ';
   dialog.querySelector('#rbPageInfo').textContent='Trang '+pageNo+'/'+pages;
   dialog.querySelector('#rbPrev').disabled=pageNo<=1;
   dialog.querySelector('#rbNext').disabled=pageNo>=pages;
   holder.innerHTML=list.map(a=>{const w=a.w||{},dup=active(a.id),location=[w.ktx,w.day,'P.'+(w.room||'—')].filter(Boolean).join(' · ');
     return `<article class="rb-card"><div class="rb-person"><strong>${h(w.name||'Chưa có tên')}</strong><span>${h(w.mnv||'Chưa có mã NV')} · ${h(w.cccd||'')}</span><span>${h(location)}</span><small>${h(a.reason||'Xóa')} · ${h(date(a))}${stripNote(a)?' · '+h(stripNote(a)):''}</small>${dup?'<em>Hồ sơ đang tồn tại trong danh sách chính: cần đối soát, không khôi phục/xóa hẳn.</em>':''}</div><div class="rb-actions">${!dup&&canDo('restore')?`<button type="button" data-rb-restore="${h(a.id)}" class="rb-restore">Sửa & khôi phục</button>`:''}${!dup&&canDo('purge')?`<button type="button" data-rb-purge="${h(a.id)}" class="rb-purge">Xóa hẳn</button>`:''}${!canDo('restore')&&!canDo('purge')?'<span>Chỉ xem</span>':''}</div></article>`;
   }).join('')||'<p class="rb-empty">Không có hồ sơ đã xóa phù hợp. Hồ sơ Điều chuyển/Nghỉ việc thông thường không nằm trong Thùng rác.</p>';
 }
 async function cloudRefresh(){
  if(loading||busy)return;
  loading=true;notify('Đang kiểm tra Thùng rác trên Supabase…');
  dialog.querySelector('#rbRefresh').disabled=true;
  try{
   const sb=typeof syncClient==='function'?syncClient():null;
   if(!sb||typeof SUPA_SYNC==='undefined'||!SUPA_SYNC.session)throw Error('Chưa có phiên Supabase.');
   const out=[];
   for(let offset=0;offset<5000;offset+=200){
    // Filter on JSON payload server-side, not downloading the complete archive table.
    const {data,error}=await sb.from('ktx_archived_workers').select('record_id,payload')
      .like('payload->>note',PREFIX+'%').order('record_id',{ascending:true}).range(offset,offset+199);
    if(error)throw error;
    const batch=data||[];out.push(...batch.map(r=>r.payload).filter(visible));
    if(batch.length<200)break;
    if(offset>=4800)throw Error('Thùng rác có quá 5.000 hồ sơ. Cần lọc thêm trên Cloud.');
   }
   records=out.filter(a=>!active(a.id)).concat(out.filter(a=>active(a.id)));
   pageNo=1;render();notify('Đã đối chiếu '+records.length+' hồ sơ với Supabase.');
  }catch(e){notify('Không tải được Thùng rác từ Cloud: '+String(e.message||e)+'. Đang hiển thị bản đồng bộ trên thiết bị.',true);render()}
  finally{loading=false;dialog.querySelector('#rbRefresh').disabled=false}
 }
 function selectionOptions(values,currentValue){return [...new Set([...values.map(text).filter(Boolean),text(currentValue)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'vi',{numeric:true})).map(v=>`<option value="${h(v)}">${h(v)}</option>`).join('')}
 async function restore(id){
  if(busy||!canDo('restore'))return;
  const a=records.find(x=>String(x.id)===String(id));if(!a||active(id))return notify('Hồ sơ đang có trong danh sách công nhân. Phải đối soát trước.',true);
  const w=a.w||{};
  const placement=document.createElement('dialog');placement.className='rb-editor';
  const allWorkers=typeof W!=='undefined'&&Array.isArray(W)?W:[];
  const ktxs=allWorkers.map(x=>x.ktx),days=allWorkers.map(x=>x.day),rooms=allWorkers.map(x=>x.room);
  placement.innerHTML=`<form method="dialog"><h3>Sửa vị trí trước khi khôi phục</h3><p><b>${h(w.name)}</b> · ${h(w.mnv||'')}</p><label>KTX<input id="rbKtx" required list="rbKtxOptions" value="${h(w.ktx||'')}"><datalist id="rbKtxOptions">${selectionOptions(ktxs,w.ktx)}</datalist></label><label>Dãy<input id="rbDay" required list="rbDayOptions" value="${h(w.day||'')}"><datalist id="rbDayOptions">${selectionOptions(days,w.day)}</datalist></label><label>Phòng<input id="rbRoom" required list="rbRoomOptions" value="${h(w.room||'')}"><datalist id="rbRoomOptions">${selectionOptions(rooms,w.room)}</datalist></label><p class="rb-hint">Vị trí mới phải phù hợp quyền KTX/Dãy, công năng và tình trạng phòng. Supabase sẽ xác nhận giao dịch trước khi hồ sơ xuất hiện lại.</p><div class="rb-editor-actions"><button type="button" data-rb-cancel>Hủy</button><button type="submit">Xác nhận khôi phục</button></div></form>`;
  document.body.append(placement);
  const cancel=()=>{placement.close();placement.remove()};
  placement.querySelector('[data-rb-cancel]').onclick=cancel;
  placement.addEventListener('cancel',()=>setTimeout(()=>placement.remove(),0),{once:true});
  placement.querySelector('form').addEventListener('submit',async ev=>{
   ev.preventDefault();const k=text(placement.querySelector('#rbKtx').value),d=text(placement.querySelector('#rbDay').value),r=text(placement.querySelector('#rbRoom').value);
   if(!k||!d||!r)return alert('Nhập đủ KTX, Dãy và Phòng.');
   if(typeof inScope==='function'&&!inScope({...w,ktx:k,day:d,room:r}))return alert('KTX/Dãy đích không thuộc quyền tài khoản.');
   if(typeof roomLocked==='function'&&roomLocked(k,d,r))return alert('Phòng đích đang được gán công năng không cho phép bố trí công nhân.');
   if(!confirm('Khôi phục '+w.name+' vào '+k+' · '+d+' · Phòng '+r+'?'))return;
   if(busy)return;busy=true;
   placement.querySelector('button[type="submit"]').disabled=true;
   const updated=JSON.parse(JSON.stringify(w));updated.ktx=k;updated.day=d;updated.room=r;
   updated.residenceMoves=Array.isArray(updated.residenceMoves)?updated.residenceMoves:[];
   updated.residenceMoves.push({at:new Date().toISOString(),action:'RETURN_NEW_ROOM',old:{ktx:w.ktx,day:w.day,room:w.room},newLocation:{ktx:k,day:d,room:r}});
   try{
    if(typeof ktx111RestoreCloud!=='function')throw Error('Chưa tải được giao dịch khôi phục Cloud.');
    const result=await ktx111RestoreCloud([a],{[String(id)]:updated});
    records=records.filter(x=>String(x.id)!==String(id));render();notify(result.ktxSyncWarning||'Supabase đã xác nhận khôi phục '+w.name+'.');cancel();
   }catch(e){notify('Khôi phục không thành công: '+String(e.message||e),true);alert('Không thể khôi phục: '+String(e.message||e))}
   finally{busy=false;placement.querySelector('button[type="submit"]')&&(placement.querySelector('button[type="submit"]').disabled=false)}
  });
  placement.showModal();
 }
 async function purge(id){
  if(busy||!canDo('purge'))return;
  const a=records.find(x=>String(x.id)===String(id));if(!a||active(id))return notify('Có bản ghi công nhân đang hoạt động. Dừng xóa hẳn để đối soát.',true);
  if(!confirm('XÓA VĨNH VIỄN hồ sơ '+text(a.w?.name)+' khỏi Supabase?\nThao tác này không thể hoàn tác.'))return;
  busy=true;
  try{
   const ops=window.KTX_WORKER_OPERATIONS_V6;
   if(!ops?.purgeArchive)throw Error('Chưa có mô-đun xóa hẳn an toàn.');
   const outcome=await ops.purgeArchive([a]);
   if(outcome.needsReview?.length)throw Error('Cloud yêu cầu đối soát. Không thao tác xóa lại: '+outcome.needsReview.map(x=>x.message).join('; '));
   if(!outcome.deleted?.some(x=>String(x.id??x.record_id??x)===String(id)))throw Error('Chưa xác nhận ID đã xóa. Cần đối chiếu Cloud.');
   records=records.filter(x=>String(x.id)!==String(id));
   if(typeof syncPullAll==='function')await syncPullAll(true);
   render();notify('Supabase đã xác nhận xóa hẳn '+text(a.w?.name)+'.');
  }catch(e){notify('Chưa xác nhận xóa hẳn: '+String(e.message||e),true)}finally{busy=false}
 }
 function open(){
  if(dialog?.open){dialog.focus();return}
  if(!dialog){
   dialog=document.createElement('dialog');dialog.id='ktxRecycleBinDialog';dialog.innerHTML=`<div class="rb-shell"><header><div><h2>♻ Thùng rác công nhân</h2><p>Hồ sơ xóa từ Quản lý công nhân · Có thể sửa vị trí trước khi khôi phục</p></div><button type="button" id="rbClose" aria-label="Đóng Thùng rác">×</button></header><div class="rb-toolbar"><input type="search" id="rbSearch" placeholder="Tìm tên, mã NV, CCCD, KTX, phòng…" aria-label="Tìm trong Thùng rác"><button type="button" id="rbRefresh">Lấy mới từ Supabase</button><strong id="rbCount"></strong></div><div id="rbStatus" role="status" aria-live="polite"></div><div id="rbRows" class="rb-list"></div><footer><button type="button" id="rbPrev">‹ Trước</button><span id="rbPageInfo"></span><button type="button" id="rbNext">Sau ›</button></footer></div>`;
   document.body.append(dialog);
   dialog.querySelector('#rbClose').onclick=()=>dialog.close();
   dialog.querySelector('#rbSearch').oninput=e=>{query=e.target.value;pageNo=1;render()};
   dialog.querySelector('#rbPrev').onclick=()=>{pageNo--;render()};
   dialog.querySelector('#rbNext').onclick=()=>{pageNo++;render()};
   dialog.querySelector('#rbRefresh').onclick=cloudRefresh;
   dialog.querySelector('#rbRows').addEventListener('click',e=>{
    const restoreBtn=e.target.closest('[data-rb-restore]'),purgeBtn=e.target.closest('[data-rb-purge]');
    if(restoreBtn)restore(restoreBtn.dataset.rbRestore);
    if(purgeBtn)purge(purgeBtn.dataset.rbPurge);
   });
  }
  records=localRecords();pageNo=1;query='';dialog.querySelector('#rbSearch').value='';dialog.showModal();render();
  notify('Đang dùng dữ liệu đã đồng bộ, kiểm tra thêm Cloud…');cloudRefresh();
 }
 document.addEventListener('click',e=>{
  if(e.target.closest('[data-mobile="recycle"]')){e.preventDefault();open()}
 });
 window.KTX_RECYCLE_BIN={open,refresh:cloudRefresh};
})();
