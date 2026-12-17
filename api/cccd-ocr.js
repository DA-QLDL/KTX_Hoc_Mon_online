/**
 * QLKTX P20 – FPT AI eKYC document-only OCR gateway.
 * FPT eKYC flow: POST init_session (only-engine:true) -> POST ocr (only-engine:true).
 * No NFC, liveness, facial recognition, image persistence or provider-secret in browser.
 */
'use strict';
const { randomUUID } = require('node:crypto');
const FPT_BASE = 'https://api.fpt.ai/vision/ekyc-be/';
const MAX_IMAGE_BYTES = 1_500_000;
const MAX_TOTAL_BYTES = 2_800_000;
const WINDOW_MS = 60_000;
const localLimits = new Map();

function json(res, status, obj) {
  res.setHeader('Cache-Control', 'no-store, private, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  return res.status(status).json(obj);
}
function clean(v) { const s=String(v??'').trim(); return /^(?:n\/a|none|null|unknown|—|-)$/i.test(s)?'':s; }
function norm(s) { return String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/Đ/g,'D').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(); }
function dobVN(v) {
  const s=clean(v); let m=s.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})$/);
  if(!m){const iso=s.match(/^(\d{4})-(\d{2})-(\d{2})$/);if(iso)m=[iso[0],iso[3],iso[2],iso[1]];}
  if(!m)return '';
  const d=+m[1],mo=+m[2],y=+m[3],x=new Date(Date.UTC(y,mo-1,d));
  return y>=1900&&y<=new Date().getUTCFullYear()&&x.getUTCFullYear()===y&&x.getUTCMonth()+1===mo&&x.getUTCDate()===d?`${String(d).padStart(2,'0')}/${String(mo).padStart(2,'0')}/${y}`:'';
}
function scoreOf(v) {
  const s=clean(v);if(!s)return null;
  const n=Number(s);if(!Number.isFinite(n))return null;
  return n>1?Math.min(n/100,1):Math.max(0,n);
}
function validName(s) {
  const v=clean(s).replace(/\s+/g,' ');
  if(v.length<5||v.length>90||/\d/.test(v)||!/^\p{L}[\p{L}\s.'’-]*$/u.test(v))return '';
  if(v.split(/\s+/).length<2)return '';
  // Reject short two-token OCR garbage (e.g. FARE Aes); other valid Vietnamese names
  // including ethnic names may still be accepted, but every result requires review.
  const surnames=/^(nguyễn|nguyen|trần|tran|lê|le|phạm|pham|huỳnh|huynh|hoàng|hoang|phan|võ|vo|vũ|vu|đặng|dang|bùi|bui|đỗ|do|ngô|ngo|dương|duong|đinh|dinh|trương|truong|trịnh|trinh|thạch|thach|lưu|luu|lương|luong|cao|hồ|ho|mai|tô|to|tạ|ta|quách|quach|lý|ly|lã|la|lâm|lam|chu|châu|chau|điểu|dieu|danh|kim|nông|nong|hà|ha|hứa|hua|rmah|k|h|a|sơn|son)$/iu;
  if(v.split(/\s+/).length===2&&!surnames.test(v.split(/\s+/)[0]))return '';
  return v;
}
function parseFpt(raw) {
  if(!raw||String(raw.errorCode)!=='0')return {error:'OCR_PROVIDER_ERROR',detail:clean(raw?.errorMessage)||'FPT.AI chưa nhận dạng được giấy tờ.'};
  const entries=[...(Array.isArray(raw.data)?raw.data:[]),...(Array.isArray(raw.total_data)?raw.total_data:[])].filter(o=>o&&typeof o==='object');
  if(!entries.length)return {error:'OCR_NO_RESULT',detail:'Dịch vụ OCR không trả về dữ liệu giấy tờ.'};
  const fields={};
  const mapping={
    cccd:new Set(['id','so no','so cccd','cccd','so dinh danh ca nhan','personal identification number','id number','identity number']),
    name:new Set(['name','ho va ten','ho chu dem va ten khai sinh','full name','fullname']),
    dob:new Set(['date of birth','ngay sinh','ngay thang nam sinh','dob','birthday']),
    gender:new Set(['sex','gender','gioi tinh']),
    address:new Set(['address','permanent address','place of residence','noi thuong tru','dia chi thuong tru','thuong tru','residence']),
    home:new Set(['home','place of origin','que quan','noi sinh','origin']),
  };
  for(const e of entries){
    const k=norm(e.key),label=norm(e.name),field=Object.keys(mapping).find(f=>mapping[f].has(k)||(!k&&mapping[f].has(label)));
    if(!field)continue;
    const value=clean(e.value);if(!value)continue;
    const quality=scoreOf(e.score);
    if(!fields[field] || (quality??0)>(fields[field].score??0))fields[field]={value,score:quality};
  }
  const rawID=String(fields.cccd?.value||'').replace(/[\s-]/g,'');
  const name=validName(fields.name?.value||'');
  const dob=dobVN(fields.dob?.value||'');
  const gender=norm(fields.gender?.value||'');
  const minimum=Math.max(0,Math.min(1,Number(process.env.OCR_MIN_CONFIDENCE??0.65)||0.65));
  const confident=(f,value)=>!!value&&(fields[f]?.score===null||fields[f]?.score===undefined||fields[f]?.score>=minimum);
  return {
    source:'FPT.AI eKYC',
    cccd:/^\d{12}$/.test(rawID)&&confident('cccd',rawID)?rawID:'',
    name:confident('name',name)?name:'',
    dob:confident('dob',dob)?dob:'',
    gender:gender==='nam'||gender==='male'?'Nam':gender==='nu'||gender==='female'?'Nữ':'',
    address:confident('address',fields.address?.value)?fields.address.value:'',
    home:clean(fields.home?.value),
    confidence:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.score])),
    needsReview:true,
  };
}
function sameOrigin(req) {
  const origin=req.headers.origin;
  if(!origin||!/^https:\/\/[^\s/]+$/i.test(origin))return false;
  const host=String(req.headers['x-forwarded-host']||req.headers.host||'').split(',')[0].trim();
  return !!host&&new URL(origin).host===host;
}
function ipOf(req){return String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim().slice(0,96);}
function limitLocal(key) {
  const now=Date.now();let entry=localLimits.get(key);
  if(!entry||now-entry.start>WINDOW_MS)entry={start:now,n:0};
  entry.n++;localLimits.set(key,entry);
  if(localLimits.size>4000)for(const [k,v] of localLimits){if(now-v.start>WINDOW_MS)localLimits.delete(k);}
  return entry.n<=8;
}
async function verifyTurnstile(token,ip,hostname) {
  const secret=process.env.TURNSTILE_SECRET_KEY;
  if(!secret||!token||token.length>2048)return false;
  const form=new URLSearchParams({secret,response:token,remoteip:ip});
  const r=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:form,signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/x-www-form-urlencoded'}});
  if(!r.ok)return false;
  const j=await r.json();return j.success===true&&j.hostname===hostname;
}
async function verifyAuth(token){
  const url=process.env.SUPABASE_URL,anon=process.env.SUPABASE_ANON_KEY||process.env.SUPABASE_PUBLISHABLE_KEY;
  if(!url||!anon||!token||token.length>8192||!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url))return false;
  const r=await fetch(url.replace(/\/$/,'')+'/auth/v1/user',{headers:{apikey:anon,Authorization:'Bearer '+token},signal:AbortSignal.timeout(8000)});
  if(!r.ok)return false;const u=await r.json();return !!u?.id;
}
async function consumePersistentQuota(key){
  const base=process.env.UPSTASH_REDIS_REST_URL,token=process.env.UPSTASH_REDIS_REST_TOKEN;
  if(!base||!token)return true; // Single-function limit only until persistent quota configured.
  const bucket=Math.floor(Date.now()/60_000),cacheKey='ktx:ocr:'+bucket+':'+key;
  const req=await fetch(base.replace(/\/$/,'')+'/pipeline',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify([['INCR',cacheKey],['EXPIRE',cacheKey,'90']]),signal:AbortSignal.timeout(3000)});
  if(!req.ok)throw Error('RATE_LIMIT_UNAVAILABLE');const data=await req.json();const count=Number(data?.[0]?.result);
  if(!Number.isFinite(count))throw Error('RATE_LIMIT_UNAVAILABLE');return count<=8;
}
function decodeImages(req){
  const b=req.body;
  const arr=Array.isArray(b?.images)?b.images:(typeof b?.image==='string'?[b.image]:null);
  if(!arr||arr.length<1||arr.length>2)return null;
  let total=0;const files=[];
  for(const v of arr){
    if(typeof v!=='string'||v.length>2_000_000||!(/^[A-Za-z0-9+/]+={0,2}$/.test(v)))return null;
    const buf=Buffer.from(v,'base64');total+=buf.length;
    if(buf.length<12_000||buf.length>MAX_IMAGE_BYTES||buf[0]!==0xff||buf[1]!==0xd8)return null;
    files.push(buf);
  }
  return total<=MAX_TOTAL_BYTES?files:null;
}
async function fptJSON(response) {
  const text=await response.text();if(text.length>350_000)throw Error('RESPONSE_TOO_LARGE');
  try{return JSON.parse(text)}catch(_){throw Error('RESPONSE_BAD_JSON');}
}
async function runFptOCR(images) {
  const key=process.env.FPT_OCR_API_KEY;
  const shared={'api-key':key,'device-type':'api','only-engine':'true','x-sdk-trace-values':'-8'};
  const sessionResponse=await fetch(FPT_BASE+'init_session',{
    method:'POST',headers:{...shared,'client_uuid':randomUUID(),'Content-Type':'application/json; charset=utf-8'},
    body:JSON.stringify({nfc_support:false}),signal:AbortSignal.timeout(25_000),
  });
  if(!sessionResponse.ok)return {error:sessionResponse.status===401?'FPT_KEY_REJECTED':'FPT_SESSION_HTTP',detail:sessionResponse.status===401?'FPT từ chối khóa eKYC. Hãy kiểm tra quyền sử dụng dịch vụ.':'Không khởi tạo được phiên OCR trên FPT.AI.'};
  const session=await fptJSON(sessionResponse);
  if(session.action==='exit'||String(session.code)!=='200'||!clean(session['session-id']))return {error:'FPT_SESSION',detail:clean(session.message)||'Không khởi tạo được phiên OCR eKYC.'};
  const body=new FormData();for(let i=0;i<images.length;i++)body.append('files',new Blob([images[i]],{type:'image/jpeg'}),i?'back.jpg':'front.jpg');
  const headers={...shared,'session-id':session['session-id'],'document-type':'idr','country':'vi','lang':'vi','x-sdk-trace-id':randomUUID()};
  if(images.length===1)headers['side-type']='front';
  const ocrResponse=await fetch(FPT_BASE+'ocr',{method:'POST',headers,body,signal:AbortSignal.timeout(35_000)});
  if(!ocrResponse.ok)return {error:ocrResponse.status===401?'FPT_KEY_REJECTED':'FPT_OCR_HTTP',detail:ocrResponse.status===401?'FPT từ chối API key eKYC.':'FPT không xử lý được ảnh lúc này.'};
  const result=await fptJSON(ocrResponse);
  if(result.action==='exit')return {error:'FPT_OCR_EXIT',detail:clean(result.errorMessage)||'FPT đã kết thúc phiên OCR.'};
  return parseFpt(result);
}
module.exports=async function handler(req,res){
  if(req.method!=='POST')return json(res,405,{error:'METHOD_NOT_ALLOWED'});
  if(!sameOrigin(req))return json(res,403,{error:'BAD_ORIGIN'});
  if(!process.env.FPT_OCR_API_KEY)return json(res,503,{error:'NOT_CONFIGURED',message:'Chưa cấu hình API key FPT AI eKYC trong Vercel.'});
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return json(res,415,{error:'UNSUPPORTED_MEDIA_TYPE'});
  if(Number(req.headers['content-length']||0)>4_200_000)return json(res,413,{error:'IMAGE_TOO_LARGE'});
  const ip=ipOf(req);if(!limitLocal(ip))return json(res,429,{error:'RATE_LIMIT',message:'Quá nhiều lượt quét. Vui lòng thử lại.'});
  try{
    const bearer=String(req.headers.authorization||'').replace(/^Bearer\s+/i,'');
    const authenticated=bearer?await verifyAuth(bearer):false;
    if(!authenticated&&!await verifyTurnstile(String(req.body?.turnstileToken||''),ip,new URL(req.headers.origin).hostname))
      return json(res,403,{error:'VERIFICATION_REQUIRED',message:'Cần xác minh bảo mật trước khi gửi ảnh CCCD.'});
    if(!await consumePersistentQuota((authenticated?'auth:':'public:')+ip))return json(res,429,{error:'RATE_LIMIT'});
    const files=decodeImages(req);
    if(!files)return json(res,400,{error:'INVALID_IMAGE',message:'Ảnh CCCD không hợp lệ. Hãy chọn ảnh JPG mặt trước, có thể thêm mặt sau.'});
    const result=await runFptOCR(files);
    if(result.error)return json(res,result.error==='FPT_KEY_REJECTED'?502:422,{error:result.error,message:result.detail});
    return json(res,200,result);
  }catch(e){
    if(e?.name==='TimeoutError')return json(res,504,{error:'OCR_TIMEOUT',message:'FPT OCR phản hồi chậm hoặc hết thời gian.'});
    if(e?.message==='RATE_LIMIT_UNAVAILABLE')return json(res,503,{error:'RATE_LIMIT_UNAVAILABLE'});
    // Never log OCR results, CCCD, image bytes, FPT API key or auth credentials.
    return json(res,502,{error:'OCR_FAILED',message:'Lỗi kết nối đến FPT AI eKYC.'});
  }
};
module.exports._test={parseFpt,dobVN,validName,norm,decodeImages,runFptOCR};
