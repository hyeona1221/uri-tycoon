(()=>{
const $=id=>document.getElementById(id);
const pad=n=>String(n).padStart(2,'0');
const won=n=>(n<0?'-':'')+Math.abs(Math.round(n||0)).toLocaleString('ko-KR')+'원';
const now=new Date();const today=`${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}`;
/* 살림 기간: 월급날(25일)부터 다음 달 24일까지를 한 달로 봄. 기간 이름은 월급 받은 달 (예: 2026-11 = 11/25~12/24) */
const PAYDAY=25;
function periodOf(ds){const [y,m,d]=ds.split('-').map(Number);if(d>=PAYDAY)return `${y}-${pad(m)}`;const t=new Date(y,m-2,1);return `${t.getFullYear()}-${pad(t.getMonth()+1)}`}
function periodRange(p){const [y,m]=p.split('-').map(Number);return [new Date(y,m-1,PAYDAY),new Date(y,m,PAYDAY-1)]}
function periodLabel(p,short){const [a,b]=periodRange(p);return short?`${a.getMonth()+1}/${a.getDate()}~${b.getMonth()+1}/${b.getDate()}`:`${a.getMonth()+1}월 ${a.getDate()}일 ~ ${b.getMonth()+1}월 ${b.getDate()}일`}
const ym=periodOf(today);
const ymShift=(m,d)=>{const [y,mm]=m.split('-').map(Number);const t=new Date(y,mm-1+d,1);return `${t.getFullYear()}-${pad(t.getMonth()+1)}`};

const DEPTS=[
 {id:'food',n:'식품(장보기)',team:'식자재조달팀',c:'#5aa84f'},
 {id:'dine',n:'외식/배달',team:'외식·간식지원팀',c:'#e2733a'},
 {id:'baby',n:'육아관련',team:'신입사원케어팀',c:'#f29bb8'},
 {id:'choa',n:'초아비용',team:'인턴복지팀',c:'#d8913a'},
 {id:'home',n:'생필품',team:'총무·비품팀',c:'#55a9c9'},
 {id:'car',n:'교통',team:'차량운행팀',c:'#c94a3c'},
 {id:'med',n:'의료/약국',team:'보건관리팀',c:'#4f7fd0'},
 {id:'self',n:'의류/미용/운동',team:'자기계발팀',c:'#8d63c4'},
 {id:'gift',n:'경조사/선물',team:'대외협력팀',c:'#c9a23a'},
 {id:'etc',n:'기타비용',team:'긴급예산팀',c:'#7d8796'},
];
let FIXED=[];
const fxTotal=()=>FIXED.reduce((s,f)=>s+f.a,0);
const TARGET_MIN=1000000,TARGET_MAX=1200000;
/* 이번 기간에 쓸 수 있는 돈: 받은 돈 − 고정비 + 부수입 ± 금고 (받은 돈을 아직 안 넣었으면 처음 정한 목표 120만) */
const spendBudget=()=>{const r=M(ym).received||0;return r>0?r-fxOf(ym)+incMonth(ym)+monthAdj(ym):TARGET_MAX};

/* ---------- data (Supabase) ---------- */
const CFG=window.TYCOON_CONFIG||{};
const sb=window.supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:true,autoRefreshToken:true}});
let S={expenses:[],pocket:[],tripEx:[],mine:[],months:{},noSpend:[],sound:true};
try{S.sound=localStorage.getItem('uri-sound')!=='off'}catch(e){}
const M=m=>(S.months[m]||(S.months[m]={received:0,paid:{}}));
let loaded=false,offline=false;
const rowOf=r=>({id:r.id,date:r.date,cat:r.cat,place:r.place||'',amount:r.amount,method:r.method==='우리은행'?'우리(행복카드)':r.method,/* 예전 '우리은행' 기록은 새 이름으로 보여줌 */memo:r.memo||'',at:r.created_at||new Date().toISOString(),by:r.created_by});
/* cat 'mine' = 내 용돈에서 쓴 돈, 'mine.in' = 내 용돈 지갑에 넣은 돈 (공용 살림과 완전히 따로) */
function splitRows(rows){S.expenses=rows.filter(r=>r.cat!=='pocket'&&!/^trip\./.test(r.cat)&&!/^mine/.test(r.cat));S.pocket=rows.filter(r=>r.cat==='pocket');S.mine=rows.filter(r=>/^mine/.test(r.cat));S.tripEx=rows.filter(r=>/^trip\./.test(r.cat)).map(r=>{const [,tid,sub]=r.cat.split('.');return {...r,tid,sub}})}
/* ---------- 오프라인 보관함: 인터넷이 끊겼을 때 저장할 내용을 폰에 보관했다가 연결되면 순서대로 올림 ---------- */
const OUTBOX='uri-outbox';
const obGet=()=>{try{const v=JSON.parse(localStorage.getItem(OUTBOX));return Array.isArray(v)?v:[]}catch(e){return []}};
const obSet=v=>{try{localStorage.setItem(OUTBOX,JSON.stringify(v))}catch(e){}netBadge()};
const isNetErr=e=>!navigator.onLine||/fetch|network|load failed|timeout|offline|ECONN|502|503|504/i.test(String(e&&(e.message||e.details||e))+String(e&&e.status||''));
function runOp(op){const q=sb.from(op.t);
  if(op.k==='ins')return q.insert(op.rows);
  if(op.k==='upd')return q.update(op.noTs?op.data:{...op.data,updated_at:new Date().toISOString()}).eq(op.col,op.val);
  if(op.k==='del')return q.delete().eq(op.col,op.val);
  if(op.k==='month')return applyMonthPatch(op.m,op.patch);
  return Promise.resolve({error:null})}
function queueOp(op,quiet){const ob=obGet();ob.push({...op,qid:crypto.randomUUID(),qat:Date.now()});obSet(ob);if(!quiet){toast('인터넷이 끊겨서 폰에 보관했어요. 연결되면 자동으로 올라가요');offline=true;netBadge()}}
async function dbOp(op,okMsg){if(obGet().length){queueOp(op,navigator.onLine&&!offline);flushSoon();return}
  try{const {error}=await runOp(op);if(error)throw error;if(okMsg)toast(okMsg)}
  catch(e){console.error(e);if(isNetErr(e)){queueOp(op);return}toast('저장하지 못했어요. 다시 시도해주세요');scheduleReload()}}
let flushing=false,flushT=0;const flushSoon=()=>{clearTimeout(flushT);flushT=setTimeout(flushOutbox,1500)};
async function flushOutbox(){if(flushing)return;let ob=obGet();if(!ob.length){netBadge();return}flushing=true;let sent=0;
  try{while(ob.length){const op=ob[0];let r;try{r=await runOp(op)}catch(e){r={error:e}}
      if(r&&r.error){if(isNetErr(r.error)){offline=true;break}console.error('보관함 항목을 올리지 못해 건너뜀',op,r.error)}else sent++;
      ob=obGet().filter(x=>x.qid!==op.qid);obSet(ob)}
    if(!ob.length&&sent){offline=false;toast(`보관해둔 ${sent}건을 올렸어요`);scheduleReload()}}
  finally{flushing=false;netBadge()}}
function overlayOutbox(){for(const op of obGet()){
  if(op.t==='expenses'){const all=[...S.expenses,...S.pocket,...S.tripEx,...(S.mine||[])];let rows=all;
    if(op.k==='ins')for(const r of [].concat(op.rows))if(!rows.some(x=>x.id===r.id))rows=[...rows,rowOf(r)];
    if(op.k==='upd')rows=rows.map(x=>x[op.col]===op.val?rowOf({...x,created_at:x.at,...op.data}):x);
    if(op.k==='del')rows=rows.filter(x=>x[op.col]!==op.val);
    if(rows!==all)splitRows(rows.map(x=>({...x,tid:undefined,sub:undefined})))}
  else if(op.t==='fixed_items'){if(op.k==='ins')for(const r of [].concat(op.rows)){if(!FIXED.some(f=>f.id===r.id))FIXED.push({id:r.id,n:r.name,w:r.due,a:r.amount})}
    if(op.k==='upd'){if(op.data.active===false)FIXED=FIXED.filter(f=>f.id!==op.val);else FIXED=FIXED.map(f=>f.id===op.val?{...f,...('name' in op.data?{n:op.data.name}:{}),...('due' in op.data?{w:op.data.due}:{}),...('amount' in op.data?{a:op.data.amount}:{})}:f)}}
  else if(op.t==='no_spend'){if(op.k==='ins'){const d=[].concat(op.rows)[0].date;if(!S.noSpend.includes(d))S.noSpend.push(d)}if(op.k==='del')S.noSpend=S.noSpend.filter(d=>d!==op.val)}
  else if(op.k==='month'){const m=M(op.m),paid={...(m.paid||{})};for(const kv of op.patch.keys){if(kv.length<2)delete paid[kv[0]];else paid[kv[0]]=kv[1]}m.paid=paid;if(op.patch.recv!==null)m.received=op.patch.recv}}}
function loadCache(){let c=null;try{c=JSON.parse(localStorage.getItem('uri-cache'))}catch(e){}if(!c)return false;
  splitRows(c.e.map(rowOf));S.months={};S.base={};for(const r of c.mo){S.months[r.ym]={received:r.received,paid:r.paid||{}};S.base[r.ym]=JSON.parse(JSON.stringify(S.months[r.ym]))}
  S.noSpend=c.ns.map(r=>r.date);FIXED=c.fx.map(r=>({id:r.id,n:r.name,w:r.due,a:r.amount}));overlayOutbox();loaded=true;offline=true;return true}
function netBadge(){const n=obGet().length,b=document.getElementById('netBadge');if(!b)return;b.hidden=!n&&!offline;b.textContent=n?`📴 보관 중 ${n}건 · 연결되면 자동 저장`:'📴 오프라인 · 마지막으로 받은 내용이에요'}
window.addEventListener('online',()=>{offline=false;flushOutbox();scheduleReload()});window.addEventListener('offline',()=>{offline=true;netBadge()});
setInterval(()=>{if(obGet().length&&navigator.onLine)flushOutbox()},20000);
async function loadAll(){
  {const {data:{session},error}=await sb.auth.getSession();if(!session||error){const r=await sb.auth.refreshSession();if(r.error||!r.data.session)throw r.error||new Error('no session')}}
  const [e,mo,ns,fx]=await Promise.all([
    sb.from('expenses').select('*').order('date'),
    sb.from('months').select('*'),
    sb.from('no_spend').select('date'),
    sb.from('fixed_items').select('*').eq('active',true).order('sort')]);
  const err=e.error||mo.error||ns.error||fx.error;if(err)throw err;
  {const rows=e.data.map(rowOf);
   /* cat 'pocket' = 남편 용돈 지출. 생활비 계산에 절대 섞이지 않게 여기서 따로 떼어둠 */
   /* cat 'trip.<여행id>.<분류>' = 여행 지출. 생활비와 완전히 따로 */
   splitRows(rows)}
  S.months={};S.base={};for(const r of mo.data){S.months[r.ym]={received:r.received,paid:r.paid||{}};S.base[r.ym]=JSON.parse(JSON.stringify(S.months[r.ym]))}
  S.noSpend=ns.data.map(r=>r.date);
  S.raw={e:e.data,mo:mo.data,ns:ns.data,fx:fx.data};
  FIXED=fx.data.map(r=>({id:r.id,n:r.name,w:r.due,a:r.amount}));
  /* 한 번만: 11/25 기간부터 금고 0원으로 시작 (그 전은 살아보기). 잔액 맞추기 기록은 지움 */
  if(ym>='2026-11'&&!Object.values(S.months).some(m=>m.paid&&'vstart' in m.paid)){const m=M('2026-11');const paid={...(m.paid||{}),vstart:true,v:(m.paid?.v||[]).filter(x=>!x.fix)};
    const {error}=await sb.from('months').upsert({ym:'2026-11',received:m.received||0,paid,updated_at:new Date().toISOString()});if(!error)m.paid=paid}
  overlayOutbox();try{localStorage.setItem('uri-cache',JSON.stringify({at:Date.now(),...S.raw}))}catch(err){}
  loaded=true;offline=false;$('syncInfo').innerHTML='<span class="syncdot"></span>실시간 동기화 중 · 마지막 갱신 '+new Date().toLocaleTimeString('ko-KR');
}
let reloadT=0;
function scheduleReload(){clearTimeout(reloadT);reloadT=setTimeout(async()=>{try{await loadAll();render()}catch(e){}},250)}
async function write(fn,okMsg){try{const {error}=await fn();if(error)throw error;if(okMsg)toast(okMsg)}catch(e){console.error(e);toast('저장하지 못했어요. 인터넷 연결을 확인해주세요');scheduleReload()}}
/* 한 달 기록 저장: 이 기기에서 바꾼 항목만 골라, 저장 직전에 받은 서버 최신본 위에 합쳐서 저장.
   다른 폰에서 방금 저장한 도장·부수입 등을 예전 내용으로 덮어쓰지 않게 하기 위함 */
const jeq=(a,b)=>JSON.stringify(a)===JSON.stringify(b),clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
const saveQ={};
async function applyMonthPatch(m,patch,bp){const {data,error}=await sb.from('months').select('*').eq('ym',m);if(error)return {error};
  const fresh=(data&&data[0])||{received:0,paid:{}},paid={...(fresh.paid||{})};for(const kv of patch.keys){if(kv.length<2)delete paid[kv[0]];else paid[kv[0]]=kv[1]}
  const received=patch.recv!==null?patch.recv:fresh.received||0;
  const r=await sb.from('months').upsert({ym:m,received,paid,updated_at:new Date().toISOString()});
  if(!r.error){const cur=M(m);if(bp)for(const k of Object.keys(paid))if(!patch.keys.some(([pk])=>pk===k)&&jeq((cur.paid||{})[k],bp[k]))cur.paid={...(cur.paid||{}),[k]:paid[k]};S.base[m]={received,paid:clone(paid)}}
  return r}
function saveMonth(m){const loc=M(m),base=(S.base||(S.base={}))[m]||{received:0,paid:{}},lp=loc.paid||{},bp=base.paid||{};
  const keys=[...new Set([...Object.keys(lp),...Object.keys(bp)])].filter(k=>!jeq(lp[k],bp[k])),recvChanged=(loc.received||0)!==(base.received||0);
  if(!keys.length&&!recvChanged)return Promise.resolve();
  const patch={keys:keys.map(k=>k in lp?[k,clone(lp[k])]:[k]),recv:recvChanged?loc.received||0:null};
  S.base[m]={received:loc.received||0,paid:clone(lp)};
  const run=async()=>{if(obGet().length){queueOp({k:'month',m,patch},navigator.onLine&&!offline);flushSoon();return}
    try{const r=await applyMonthPatch(m,patch,bp);if(r.error)throw r.error}catch(e){console.error(e);if(isNetErr(e)){queueOp({k:'month',m,patch});return}toast('저장하지 못했어요. 다시 시도해주세요');scheduleReload()}};
  return saveQ[m]=(saveQ[m]||Promise.resolve()).then(run,run)}
let channel=null;
function subscribe(){if(channel)return;channel=sb.channel('uri-all');for(const t of['expenses','months','no_spend','fixed_items'])channel.on('postgres_changes',{event:'*',schema:'public',table:t},scheduleReload);channel.subscribe()}

/* ---------- sound (8-bit, generated) ---------- */
let AC=null;
function ac(){if(!AC){try{AC=new (window.AudioContext||window.webkitAudioContext)()}catch(e){}}return AC}
function tone(f,t0,dur,type='square',vol=.08){const a=ac();if(!a)return;const o=a.createOscillator(),g=a.createGain();o.type=type;o.frequency.setValueAtTime(f,a.currentTime+t0);g.gain.setValueAtTime(vol,a.currentTime+t0);g.gain.exponentialRampToValueAtTime(.0001,a.currentTime+t0+dur);o.connect(g).connect(a.destination);o.start(a.currentTime+t0);o.stop(a.currentTime+t0+dur+.02)}
function noise(t0,dur,vol=.15){const a=ac();if(!a)return;const b=a.createBuffer(1,a.sampleRate*dur,a.sampleRate),d=b.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=(Math.random()*2-1)*(1-i/d.length);const s=a.createBufferSource(),g=a.createGain();s.buffer=b;g.gain.value=vol;s.connect(g).connect(a.destination);s.start(a.currentTime+t0)}
const SFX={
 stamp(){noise(0,.09,.25);tone(90,0,.12,'triangle',.2)},
 coin(){tone(988,0,.07);tone(1319,.07,.18)},
 alert(){for(let i=0;i<3;i++){tone(880,i*.24,.12,'sawtooth',.05);tone(660,i*.24+.12,.12,'sawtooth',.05)}},
 income(){[784,988,1175,1568].forEach((f,i)=>tone(f,i*.07,.12));tone(2093,.3,.25,'triangle',.06)},
 fanfare(){[523,659,784,1047].forEach((f,i)=>tone(f,i*.11,.16));tone(1047,.48,.4,'square',.07);tone(784,.48,.4,'triangle',.06)},
};
function play(n){if(S.sound)try{SFX[n]()}catch(e){}}
$('soundBtn').onclick=()=>{S.sound=!S.sound;try{localStorage.setItem('uri-sound',S.sound?'on':'off')}catch(e){}renderHud();if(S.sound)play('coin')};

/* ---------- calculations ---------- */
const exOf=m=>S.expenses.filter(e=>periodOf(e.date)===m);
const spentOf=m=>exOf(m).reduce((s,e)=>s+e.amount,0);
const paidSum=m=>FIXED.filter(f=>M(m).paid?.[f.id]).reduce((s,f)=>s+f.a,0);
function monthsList(){const set=new Set([...Object.keys(S.months),...S.expenses.map(e=>periodOf(e.date)),ym]);return [...set].sort()}
/* 금고 입출금: months.paid.v 에 기록. month:true 면 그 기간 생활비에 보태거나(out) 생활비에서 옮긴(in) 돈 */
const movesOf=p=>(S.months[p]?.paid?.v)||[];
const allMoves=()=>Object.keys(S.months).flatMap(p=>movesOf(p).map(x=>({...x,p})));
const monthAdj=p=>movesOf(p).filter(x=>x.month).reduce((s,x)=>s+(x.type==='out'?x.amount:-x.amount),0);
/* 부수입(당근 판매 등): months.paid.i 에 기록. to:'month' 면 그 기간 생활비에 더하고, 'vault' 면 금고에 바로 넣음 */
const incOf=p=>(S.months[p]?.paid?.i)||[];
const allInc=()=>Object.keys(S.months).flatMap(p=>incOf(p).map(x=>({...x,p})));
const incMonth=p=>incOf(p).filter(x=>x.to!=='vault').reduce((s,x)=>s+x.amount,0);
const incAll=p=>incOf(p).reduce((s,x)=>s+x.amount,0);
/* 대신 결제(선결제 후 정산): months.paid.a 에 기록. 내 몫은 일반 지출(expenses)로 따로 저장하고,
   나머지(남의 몫)는 돌려받기 전까지 그 기간 남은 돈에서 빠짐. 돌려받은 돈은 받은 날이 속한 기간에 더해짐 */
const advOf=p=>(S.months[p]?.paid?.a)||[];
const allAdv=()=>Object.keys(S.months).flatMap(p=>advOf(p).map(x=>({...x,p})));
const advOthers=x=>Math.max(0,x.total-x.mine);
const advBackSum=x=>(x.back||[]).reduce((s,b)=>s+b.amount,0);
const advLeft=x=>Math.max(0,advOthers(x)-advBackSum(x));
const advNet=p=>advOf(p).reduce((s,x)=>s+advOthers(x),0)-allAdv().flatMap(x=>x.back||[]).filter(b=>periodOf(b.date)===p).reduce((s,b)=>s+b.amount,0);
/* 고정비 항목을 고치면 지난 기간은 그때 금액(paid.fxt)으로 계산해서 금고가 바뀌지 않게 함 */
const fxOf=m=>m<ym&&typeof S.months[m]?.paid?.fxt==='number'?S.months[m].paid.fxt:fxTotal();
function surplus(m){return (S.months[m]?.received||0)-fxOf(m)-spentOf(m)+monthAdj(m)+incMonth(m)-advNet(m)}
/* 금고 시작 기간: months.paid.vstart 가 true 인 가장 늦은 기간부터 금고를 0원으로 시작 (그 전 기간은 살아보기라 제외) */
const vStart=()=>Object.keys(S.months).filter(k=>S.months[k]?.paid?.vstart).sort().pop()||'';
function vaultNow(){const st=vStart();return vaultBefore(ym)+allMoves().filter(x=>x.p>=st).reduce((s,x)=>s+(x.type==='in'?x.amount:-x.amount),0)+allInc().filter(x=>x.to==='vault'&&x.p>=st).reduce((s,x)=>s+x.amount,0)}
function vaultBefore(m){const st=vStart();return monthsList().filter(k=>k<m&&k>=st).reduce((s,k)=>s+surplus(k),0)}
function nsStats(){const days=S.noSpend.filter(d=>periodOf(d)===ym);let combo=0;const set=new Set(S.noSpend);let t=new Date(now);for(;;){const k=`${t.getFullYear()}-${pad(t.getMonth()+1)}-${pad(t.getDate())}`;if(set.has(k)){combo++;t.setDate(t.getDate()-1)}else break}return {count:days.length,combo}}

/* 부서별 한도: months.paid.b 에 저장. 가장 최근에 정한 한도가 그 뒤 기간에도 계속 적용됨 */
function budgets(p){const k=Object.keys(S.months).filter(k=>k<=p&&S.months[k]?.paid?.b).sort().pop();return k?S.months[k].paid.b:{}}
const deptSpent=(p,id)=>exOf(p).filter(e=>e.cat===id).reduce((s,e)=>s+e.amount,0);
const man=v=>{const n=Math.round(Math.abs(v)/1000)/10;return (v<0?'-':'')+(n%1?n.toFixed(1):String(n))+'만'};
/* 하루 권장 예산: 대신 결제로 아직 못 받은 돈은 곧 돌아올 돈이라 포함해서 계산 */
const advPending=()=>allAdv().reduce((s,x)=>s+advLeft(x),0);
function dailyCalc(){const todaySpent=S.expenses.filter(e=>e.date===today).reduce((s,e)=>s+e.amount,0);const dl=daysLeftInPeriod(),pend=advPending(),pool=surplus(ym)+pend+todaySpent,per=Math.max(0,Math.floor(pool/dl/100)*100);return {todaySpent,dl,pool,per,pend,left:per-todaySpent}}
function bestCombo(){const d=[...new Set(S.noSpend)].sort();let best=0,run=0,prev=null;for(const x of d){const t=new Date(x+'T00:00:00');run=prev&&Math.round((t-prev)/864e5)===1?run+1:1;best=Math.max(best,run);prev=t}return best}

/* ---------- toast ---------- */
function toast(m){const t=$('toast');t.textContent=m;t.classList.add('show');clearTimeout(toast.h);toast.h=setTimeout(()=>t.classList.remove('show'),1800)}

/* ---------- scene effects (background art + overlay canvas) ---------- */
const fx=$('fx'),fc=fx.getContext('2d');let hearts=[],sparks=[];
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
function heart(x,y,a){fc.globalAlpha=a;fc.fillStyle='#ff4f7a';[[1,0],[2,0],[4,0],[5,0],[0,1],[1,1],[2,1],[3,1],[4,1],[5,1],[6,1],[0,2],[1,2],[2,2],[3,2],[4,2],[5,2],[6,2],[1,3],[2,3],[3,3],[4,3],[5,3],[2,4],[3,4],[4,4],[3,5]].forEach(([i,j])=>fc.fillRect(x+i*2,y+j*2,2,2));fc.globalAlpha=1}
function fxLoop(t){fc.clearRect(0,0,512,138);
  hearts=hearts.filter(h=>t-h.t0<1800);for(const h of hearts){if(t<h.t0)continue;const k=(t-h.t0)/1800;heart(h.x+Math.sin(k*6+h.x)*4,h.y-k*34,1-k)}
  sparks=sparks.filter(p=>t-p.t0<900);for(const p of sparks){const k=(t-p.t0)/900;fc.globalAlpha=1-k;fc.fillStyle=p.c;fc.fillRect(p.x+p.vx*k*30,p.y+p.vy*k*30+k*k*20,3,3);fc.globalAlpha=1}
  twinks=twinks.filter(p=>t-p.t0<1100);for(const p of twinks){const k=(t-p.t0)/1100,a=Math.sin(k*Math.PI);fc.globalAlpha=a;fc.fillStyle='#b07a12';fc.fillRect(p.x-2,p.y-1,5,3);fc.fillRect(p.x-1,p.y-2,3,5);fc.fillStyle='#f2b632';fc.fillRect(p.x-1,p.y-1,3,3);fc.fillStyle='#fff6c4';fc.fillRect(p.x-1,p.y-1,1,1);if(k>.3&&k<.7){fc.fillRect(p.x+3,p.y-3,1,1);fc.fillRect(p.x-4,p.y+2,1,1)}fc.globalAlpha=1}
  requestAnimationFrame(fxLoop)}
if(!reduce)requestAnimationFrame(fxLoop);
function floatText(txt,lp,tp){if(reduce)return;const d=document.createElement('div');d.className='float';d.textContent=txt;d.style.left=lp+'%';d.style.top=tp+'%';$('stage').appendChild(d);setTimeout(()=>d.remove(),1500)}
let twinks=[];
function burst(x,y,colors){if(reduce)return;const t=performance.now();for(let i=0;i<14;i++){const a=Math.random()*Math.PI*2;sparks.push({x,y,vx:Math.cos(a),vy:Math.sin(a)-.6,c:colors[i%colors.length],t0:t})}}
function react(cat,amount){const t=performance.now();
  if(cat==='choa'){wake(true)}
  else if(cat==='baby'){babyHappy('찬솔이 최애템 GET!');burst(242,100,['#f29bb8','#9fd0f0','#f2b632'])}
  else floatText(`-${amount.toLocaleString('ko-KR')}`,'28','50');
  burst(286,70,['#f2b632','#ffd96a'])}
let dogT=[];
function pose(p){const b=$('dogBtn');b.className='dogbtn'+(p==='sleep'?'':' '+p);$('dog').src='assets/choa_'+p+'.png';$('zzz').hidden=p!=='sleep'}
function wake(withHearts){dogT.forEach(clearTimeout);dogT=[];pose('lie');
  dogT.push(setTimeout(()=>{pose('sit');if(withHearts){const t=performance.now();for(let i=0;i<6;i++)hearts.push({x:206+i*6,y:44,t0:t+i*140});floatText('초아: 멍! 고마워요','42','22')}else floatText('초아: 멍?','42','22')},300));
  dogT.push(setTimeout(()=>pose('lie'),3000));dogT.push(setTimeout(()=>pose('sleep'),3400))}
$('dogBtn').onclick=()=>{wake(false)};
let babyT=0;
function babyRest(){const h=new Date().getHours();return (h>=21||h<7)?'sleep':'crawl'}
function babyPose(p){$('babyBtn').className='babybtn '+p;$('baby').src='assets/chansol_'+p+'.png'}
function babyHappy(msg){clearTimeout(babyT);babyPose('sit');floatText(msg,'47','58');babyT=setTimeout(()=>babyPose(babyRest()),3000)}
$('babyBtn').onclick=()=>babyHappy(babyRest()==='sleep'?'찬솔: 응애… (졸려)':'찬솔: 까르르!');
babyPose(babyRest());
['assets/choa_lie.png','assets/choa_sit.png','assets/chansol_sit.png','assets/chansol_crawl.png','assets/chansol_sleep.png'].forEach(src=>{const i=new Image();i.src=src});
function wifeLines(){if(Date.now()<praiseUntil)return ['대표님 칭찬 도장!',praiseMsg];const left=surplus(ym),B=budgets(ym),d=dailyCalc();
  if(left<0)return ['생활비 초과!','금고 열어주세요'];
  const over=DEPTS.find(x=>B[x.id]&&deptSpent(ym,x.id)>B[x.id]);if(over)return [over.n.split('/')[0],'한도 초과!'];
  {const pend=allAdv().filter(x=>advLeft(x)>0).sort((a,b)=>a.date.localeCompare(b.date))[0];if(pend&&pend.date<today)return [`${(pend.place||'정산').slice(0,7)}에서`,`${man(advLeft(pend))} 받을 차례!`]}
  if(S.noSpend.includes(today))return ['오늘 무지출','달성 중! 💎'];
  if(FIXED.length&&FIXED.every(f=>M(ym).paid?.[f.id])&&!d.todaySpent)return ['고정비 결재','전부 완료!'];
  if(!d.todaySpent)return ['오늘은 아직','무지출이에요!'];
  if(d.left<0)return [`오늘 ${man(-d.left)} 더 씀`,'이번 달은 여유!'];
  if(d.dl===1){const lf=surplus(ym);return lf>=0?['내일 금고로',`${man(lf)} 이월!`]:['오늘 남은 예산',won(d.left)]}
  return ['오늘 남은 예산',won(d.left)]}
/* 말풍선 글자가 넘치면 글자 크기를 조금씩 줄여서 말풍선 안에 맞춤 */
function fitBub(el){el.style.fontSize='';const sp=el.firstElementChild;if(!el.clientWidth||!sp)return;const fits=()=>{const a=el.getBoundingClientRect(),b=sp.getBoundingClientRect();return b.height<=a.height-4&&b.width<=a.width-6};let f=1;while(f>.6&&!fits()){f-=.06;el.style.fontSize=`calc(1.55cqw * ${f.toFixed(2)})`}}
function drawScene(){const left=surplus(ym);{const wb=$('wifeBub');wb.textContent='';const sp=document.createElement('span');wifeLines().forEach((t,i)=>{if(i)sp.appendChild(document.createElement('br'));sp.appendChild(document.createTextNode(t))});wb.appendChild(sp);fitBub(wb)}const bo=$('bossBub');bo.textContent='';bo.classList.toggle('grow',role==='boss');const bb=document.createElement('div');bo.appendChild(bb);const lines=role==='boss'?bossLines():left>=0?['이번 달 남은 돈',won(left)+'!','아껴 쓰자!']:['이번 달',won(-left)+' 초과!','금고에서 채우자!'];lines.forEach((t,i)=>{if(i)bb.appendChild(document.createElement('br'));const sp=document.createElement('span');sp.textContent=t;if(i===1){sp.style.color=role==='boss'?'#284f91':left>=0?'#2f7d2b':'#d2402f';sp.style.fontSize='1.15em'}bb.appendChild(sp)});$('vaultTag').textContent=Math.round(vaultNow()/10000).toLocaleString('ko-KR')+'만원'}
/* ---------- dept icons ---------- */
function deptIcon(c,d){const x=c.getContext('2d');c.width=14;c.height=14;x.fillStyle='#000';x.fillRect(2,2,10,10);x.fillStyle=d.c;x.fillRect(3,3,8,8);x.fillStyle='rgba(255,255,255,.55)';x.fillRect(3,3,8,2);x.fillStyle='#fff';x.font='bold 7px monospace';x.fillText(String(DEPTS.indexOf(d)+1%10),DEPTS.indexOf(d)>=9?2:5,10)}
function deptGrid(el,onPick,selected){el.textContent='';for(const d of DEPTS){const b=document.createElement('button');b.type='button';b.className='dept';b.setAttribute('aria-pressed',String(selected===d.id));const c=document.createElement('canvas');deptIcon(c,d);const t=document.createElement('b');t.textContent=d.n;b.title=`${d.n} [${d.team}]`;b.append(c,t);b.onclick=()=>onPick(d.id);el.appendChild(b)}}

/* ---------- receipt scan (Claude via Supabase Edge Function) ---------- */
function scanMsg(t,cls=''){const m=$('scanMsg');m.hidden=!t;m.textContent=t||'';m.className='scanmsg '+cls}
function shrink(file){return new Promise((res,rej)=>{const img=new Image();const url=URL.createObjectURL(file);img.onload=()=>{const max=1568,s=Math.min(1,max/Math.max(img.width,img.height));const c=document.createElement('canvas');c.width=Math.round(img.width*s);c.height=Math.round(img.height*s);c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);res(c.toDataURL('image/jpeg',.85).split(',')[1])};img.onerror=()=>{URL.revokeObjectURL(url);rej(new Error('image'))};img.src=url})}
const SCAN_ERR={not_receipt:'영수증으로 보이지 않아요. 영수증이 화면에 꽉 차게 다시 찍어주세요.',not_member:'로그인이 풀렸어요. 다시 로그인해주세요.',api_key:'영수증 읽기 설정(API 키)이 아직 안 됐어요.',rate_limited:'잠시 후 다시 시도해주세요.',refused:'이 사진은 읽을 수 없어요. 다른 사진으로 해주세요.',bad_image:'사진이 너무 커요. 다시 찍어주세요.'};
async function scanFile(file){if(!file)return;scanMsg('영수증을 읽는 중이에요… (5초 정도)','busy');
  try{const image=await shrink(file);
    const {data,error}=await sb.functions.invoke('receipt',{body:{image,media_type:'image/jpeg',today}});
    if(error){let code='';try{code=(await error.context.json()).error}catch(_){}
      if(!code&&/not found|404/i.test(String(error.message)+String(error.context?.status)))throw new Error('영수증 읽기 기능이 아직 서버에 올라가지 않았어요.');
      throw new Error(SCAN_ERR[code]||'영수증을 읽지 못했어요. 다시 시도해주세요.')}
    if(data.date&&/^\d{4}-\d{2}-\d{2}$/.test(data.date))$('fDate').value=data.date;
    if(data.place)$('fPlace').value=data.place;
    if(data.amount>0)$('fAmt').value=Number(data.amount).toLocaleString('ko-KR');
    if(DEPTS.some(d=>d.id===data.category))selDept=data.category;
    if(data.method){if(METHODS.includes(data.method)){method=data.method;$('fMethodCustom').value=''}else{$('fMethodCustom').value=data.method;method=data.method}}
    if(data.memo)$('fMemo').value=data.memo;
    render();for(const id of['fDate','fPlace','fAmt','fMemo']){const el=$(id);el.classList.remove('filled');void el.offsetWidth;el.classList.add('filled')}
    play('coin');scanMsg('영수증을 읽었어요. 내용을 확인하고 [결재 올리기]를 눌러주세요.')}
  catch(e){console.error(e);scanMsg(e.message&&!/image/.test(e.message)?e.message:'사진을 열지 못했어요. 다시 시도해주세요.','err')}}
$('scanBox').hidden=!CFG.receipt;
for(const id of['scanCam','scanPick'])$(id).addEventListener('change',e=>{const f=e.target.files&&e.target.files[0];e.target.value='';scanFile(f)});

/* ---------- frequent places ---------- */
const PLACES_EXP=['당근','쿠팡','마트','편의점','네이버쇼핑'],PLACES_INC=['당근','환급','용돈','체험단'],PLACES_ADV=['애기엄마 모임','친구 모임'];
/* 자주 쓰는 사용처 칩: 3번 이상 쓴 곳이 자동으로 뜨고, ✏️ 편집에서 ✕ 를 눌러 숨길 수 있음 (이 기기에 저장) */
let placeEdit=false;
const hiddenPlaces=()=>{try{const v=JSON.parse(localStorage.getItem('uri-hide-places'));return Array.isArray(v)?v:[]}catch(e){return []}};
const setHiddenPlaces=v=>{try{localStorage.setItem('uri-hide-places',JSON.stringify(v))}catch(e){}};
function renderPlaces(){const box=$('fPlaces');box.textContent='';const cur=$('fPlace').value.trim();const PLACES=kind==='inc'?PLACES_INC:kind==='adv'?PLACES_ADV:PLACES_EXP;const hid=hiddenPlaces();
  const freq={};for(const e of (kind==='inc'?allInc():kind==='adv'?allAdv():S.expenses)){const p=(e.place||'').trim();if(p&&!PLACES.includes(p))freq[p]=(freq[p]||0)+1}
  const recent=Object.entries(freq).filter(([p,n])=>n>=3&&!hid.includes(p)).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([p])=>p);
  for(const p of [...PLACES.filter(x=>!hid.includes(x)),...recent]){const b=document.createElement('button');b.type='button';b.className=(PLACES.includes(p)?'':'recent')+(placeEdit?' editing':'');b.setAttribute('aria-pressed',String(!placeEdit&&cur===p));
    if(placeEdit){b.textContent=p+' ✕';b.setAttribute('aria-label',`${p} 버튼 숨기기`);b.onclick=()=>{setHiddenPlaces([...new Set([...hiddenPlaces(),p])]);toast(`'${p}' 버튼을 숨겼어요`);renderPlaces()}}
    else{b.textContent=p;b.onclick=()=>{$('fPlace').value=cur===p?'':p;renderPlaces();if(!$('fAmt').value)$('fAmt').focus()}}
    box.appendChild(b)}
  const ed=document.createElement('button');ed.type='button';ed.className='pedit';ed.textContent=placeEdit?'완료':'✏️';ed.setAttribute('aria-label',placeEdit?'편집 끝내기':'자주 쓰는 사용처 편집');ed.onclick=()=>{placeEdit=!placeEdit;renderPlaces()};box.appendChild(ed);
  if(placeEdit&&hid.length){const rs=document.createElement('button');rs.type='button';rs.className='pedit';rs.textContent=`숨긴 것 되돌리기 (${hid.length})`;rs.onclick=()=>{setHiddenPlaces([]);toast('숨긴 버튼을 다시 보이게 했어요');renderPlaces()};box.appendChild(rs)}}
$('fPlace').addEventListener('input',renderPlaces);

/* ---------- state for form ---------- */
const METHODS=['국민카드','하나카드','토스카드','토스뱅크','네이버페이','남편결제','우리(행복카드)','카카오페이'];
let selDept='food',method=METHODS[0],editId=null,kind='exp',dest='month',editInc=null;
const DEST_HINT={month:'이번 달 남은 돈과 하루 권장 예산이 바로 늘어나요. 안 쓰고 남으면 마감 때 금고로 이월돼요.',vault:'이번 달 생활비는 그대로고, 금고 잔액만 늘어나요.'};
function setKind(k){kind=k;const inc=k==='inc',adv=k==='adv';$('fAdvBox').hidden=!adv;$('form').classList.toggle('advmode',adv);
  $('fKind').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.k===k)));
  $('form').classList.toggle('incmode',inc);
  for(const id of['fDepts','fMethod','fMethodCustom'])$(id).hidden=inc;$('scanBox').hidden=inc||!CFG.receipt;$('fDestBox').hidden=!inc;$('fInstBox').hidden=inc||adv||!!editId;
  $('fPlace').placeholder=inc?'어디서 들어온 돈? (예: 당근)':adv?'어떤 모임? (예: 애기엄마 모임)':'사용처 (예: 하나로마트)';$('fPlace').setAttribute('aria-label',inc?'들어온 곳':adv?'모임':'사용처');$('fAmt').placeholder=adv?'내가 결제한 전체 금액':'금액';
  $('fMemo').placeholder=inc?'메모 (예: 아기 바운서 판매)':adv?'메모 (예: 키즈카페 + 점심)':'메모 (선택)';
  if(!editId&&!editInc)$('formTitle').textContent=inc?'부수입 입금 등록':adv?'대신 결제 등록':'품의서 작성';
  if(!editId&&!editInc)$('fSubmit').textContent=inc?'입금 등록':adv?'대신 결제 등록':'결재 올리기';
  if(adv)advHint();
  setDest(dest);renderPlaces()}
function setDest(d){dest=d;$('fDest').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.d===d)));$('fDestHint').textContent=DEST_HINT[d]}
$('fKind').onclick=e=>{const k=e.target.closest('button')?.dataset.k;if(k&&!editId&&!editInc)setKind(k)};
$('fDest').onclick=e=>{const d=e.target.closest('button')?.dataset.d;if(d)setDest(d)};
function incRow(x){const r=document.createElement('div');r.className='lrow plus';
  const dd=document.createElement('span');dd.className='d';dd.textContent=shortDate(x.date);
  const dot=document.createElement('span');dot.className='dot';dot.style.background='var(--green)';
  const t=document.createElement('div');t.className='t';const b=document.createElement('b');b.textContent=x.place||'부수입';const s=document.createElement('span');s.textContent=`부수입 → ${x.to==='vault'?'금고':'생활비'}${x.memo?' · '+x.memo:''}`;t.append(b,s);
  const a=document.createElement('span');a.className='a pos';a.textContent='+'+x.amount.toLocaleString('ko-KR');
  const acts=document.createElement('div');acts.className='acts';const ed=document.createElement('button');ed.textContent='수정';ed.onclick=()=>startEditInc(x);const del=document.createElement('button');del.textContent='삭제';
  del.onclick=()=>{const orig=incOf(x.p).find(y=>y.id===x.id);removeInc(x.p,x.id);saveMonth(x.p);render();snack(`'${x.place||'부수입'}' 삭제했어요`,()=>{if(orig){addInc(x.p,orig);saveMonth(x.p)}})};
  acts.append(ed,del);r.append(dd,dot,t,a,acts);rowToggle(r);return r}
function removeInc(p,id){const m=M(p);m.paid={...(m.paid||{}),i:(m.paid?.i||[]).filter(y=>y.id!==id)}}
function addInc(p,rec){const m=M(p);m.paid={...(m.paid||{})};m.paid.i=[...(m.paid.i||[]),rec]}
function incCheer(rec){play('income');burst(286,70,['#4fa64a','#9be38f','#f2b632']);
  const carrot=/당근/.test(rec.place);floatText(carrot?'당근 거래 성사! 🥕':`부수입 +${rec.amount.toLocaleString('ko-KR')}`,'28','50');
  if(carrot){const n=allInc().filter(x=>/당근/.test(x.place)).length;const badge=n>=30?'당근 마스터':n>=10?'중고왕':n>=3?'당근 새싹':'';
    toast(`당근 거래 성사! ${won(rec.amount)} ${rec.to==='vault'?'금고에 넣었어요':'생활비에 더했어요'}${badge?` · 누적 ${n}건 「${badge}」`:''}`)}
  else toast(`${won(rec.amount)} ${rec.to==='vault'?'금고에 넣었어요':'생활비에 더했어요'}`)}

/* ---------- viewed period (장부·그래프·달력) ---------- */
let vm=ym;
document.querySelectorAll('[data-pprev]').forEach(b=>b.onclick=()=>{const ms=monthsList().filter(k=>k<vm);if(ms.length){vm=ymShift(vm,-1);if(vm<ms[0])vm=ms[0];render()}});
document.querySelectorAll('[data-pnext]').forEach(b=>b.onclick=()=>{const ms=monthsList();if(vm<(ms[ms.length-1]>ym?ms[ms.length-1]:ym)){vm=ymShift(vm,1);render()}});
function rowToggle(r){r.tabIndex=0;r.setAttribute('role','button');const tg=()=>{const on=!r.classList.contains('open');r.parentElement.querySelectorAll(':scope>.open').forEach(x=>x.classList.remove('open'));r.classList.toggle('open',on)};
  r.addEventListener('click',e=>{if(e.target.closest('button'))return;tg()});r.addEventListener('keydown',e=>{if(e.target===r&&(e.key==='Enter'||e.key===' ')){e.preventDefault();tg()}})}

/* ---------- calendar ---------- */
function renderCal(ex){const C=$('cal');C.textContent='';const [a,b]=periodRange(vm);const ns=new Set(S.noSpend),q=$('lSearch').value.trim();
  for(const w of '일월화수목금토'){const h=document.createElement('div');h.className='ch';h.textContent=w;C.appendChild(h)}
  for(let i=0;i<a.getDay();i++)C.appendChild(document.createElement('div'));
  const byDay={},incDay={};for(const e of ex)byDay[e.date]=(byDay[e.date]||0)+e.amount;for(const x of incOf(vm))incDay[x.date]=(incDay[x.date]||0)+x.amount;
  let nsN=0,dayN=0;
  for(let t=new Date(a);t<=b;t.setDate(t.getDate()+1)){const k=`${t.getFullYear()}-${pad(t.getMonth()+1)}-${pad(t.getDate())}`;const c=document.createElement('button');c.type='button';c.className='cd'+(k===today?' today':'')+(k>today?' future':'')+(q===k?' sel':'');
    const n=document.createElement('b');n.textContent=(t.getDate()===1||+t===+a)?`${t.getMonth()+1}/${t.getDate()}`:t.getDate();c.appendChild(n);
    if(byDay[k]){dayN++;const v=document.createElement('span');v.className='sp';v.textContent=Math.round(byDay[k]/1000)+'K';c.appendChild(v)}
    else if(ns.has(k)){nsN++;const g=document.createElement('span');g.className='gm';g.textContent='💎';c.appendChild(g)}
    if(incDay[k]){const v=document.createElement('span');v.className='in';v.textContent='+'+Math.round(incDay[k]/1000)+'K';c.appendChild(v)}
    c.setAttribute('aria-label',`${t.getMonth()+1}월 ${t.getDate()}일`+(byDay[k]?` 지출 ${won(byDay[k])}`:ns.has(k)?' 무지출':'')+(incDay[k]?` 부수입 ${won(incDay[k])}`:''));
    c.onclick=()=>{$('lSearch').value=k;go('var');render();$('ledgerCard').scrollIntoView({behavior:'auto',block:'start'})};C.appendChild(c)}
  $('calInfo').textContent=`지출한 날 ${dayN}일 · 무지출 ${nsN}일`}

/* ---------- dept budgets ---------- */
function bOpen(){const box=$('bRows');box.textContent='';const B=budgets(ym);for(const d of DEPTS){const l=document.createElement('label');l.className='brow';const n=document.createElement('span');n.textContent=d.n;const i=document.createElement('input');i.className='field';i.inputMode='numeric';i.placeholder='한도 없음';i.dataset.id=d.id;i.value=B[d.id]?B[d.id].toLocaleString('ko-KR'):'';i.setAttribute('aria-label',d.n+' 한도');
    i.addEventListener('input',e=>{const v=parseInt(e.target.value.replace(/[^0-9]/g,''),10)||0;e.target.value=v?v.toLocaleString('ko-KR'):'';bSum()});l.append(n,i);box.appendChild(l)}
  $('bBox').hidden=false;bSum()}
function bRead(){const o={};$('bRows').querySelectorAll('input').forEach(i=>{const v=parseInt(i.value.replace(/[^0-9]/g,''),10)||0;if(v)o[i.dataset.id]=v});return o}
function bSum(){const t=Object.values(bRead()).reduce((s,v)=>s+v,0);$('bSum').textContent=t?`한도 합계 ${won(t)} (목표 생활비 100~120만원)`:'금액을 비워두면 그 부서는 한도 없이 써요.'}
$('bEdit').onclick=()=>{if($('bBox').hidden)bOpen();else $('bBox').hidden=true};
$('bCancel').onclick=()=>{$('bBox').hidden=true};
$('bSave').onclick=()=>{const m=M(ym);m.paid={...(m.paid||{}),b:bRead()};saveMonth(ym);$('bBox').hidden=true;play('stamp');toast('부서별 한도를 저장했어요');render()};

/* ---------- achievements ---------- */
function achievements(){const closed=monthsList().filter(k=>k<ym),black=closed.filter(k=>(S.months[k]?.received||0)>0&&surplus(k)>0).length;
  const fxBest=FIXED.length?Math.max(0,...Object.keys(S.months).map(k=>FIXED.filter(f=>S.months[k].paid?.[f.id]).length)):0;
  const carrot=allInc().filter(x=>/당근/.test(x.place||'')).length,sent=Object.values(S.months).filter(m=>m.paid?.h?.sent).length;
  const kept=closed.filter(k=>{const B=budgets(k),ids=Object.keys(B);return ids.length&&exOf(k).length&&ids.every(id=>deptSpent(k,id)<=B[id])}).length;
  const n=S.expenses.length,ns=new Set(S.noSpend).size,combo=bestCombo(),v=vaultNow();
  return [
   ['first','📝','첫 결재','품의서를 처음 올리기',n,1],['e50','📚','결재의 달인','품의서 50건',n,50],['e200','🗂','장부 마스터','품의서 200건',n,200],
   ['ns1','💎','첫 무지출','무지출 데이 1일',ns,1],['ns10','💠','절약 습관','무지출 데이 누적 10일',ns,10],['c3','🔥','3일 콤보','무지출 3일 연속',combo,3],['c7','🌋','일주일 콤보','무지출 7일 연속',combo,7],
   ['fx','🖋','도장 올클리어','한 기간 고정비 전부 결재',fxBest,FIXED.length||1],['send','🤝','첫 이월','대표이사가 생활비 보내기',sent,1],
   ['k3','🥕','당근 새싹','당근 거래 3건',carrot,3],['k10','👑','중고왕','당근 거래 10건',carrot,10],
   ['b1','📈','흑자 마감','남은 돈이 있는 채로 기간 마감',black,1],['b3','🏆','흑자 3회','흑자 마감 3번',black,3],
   ['keep','🎯','한도 지킴이','모든 부서 한도를 지키고 마감',kept,1],
   ['abroad','🛫','첫 해외여행','해외여행 도장 1개',allTrips().filter(t=>t.abroad&&t.end<today).length,1],['dom5','🗺','국내 5곳','국내 여행지 도장 5곳',new Set(allTrips().filter(t=>!t.abroad&&t.end<today).map(t=>stampOf(t).key)).size,5],['cty3','🌏','해외 3개국','해외 3개국 도장',new Set(allTrips().filter(t=>t.abroad&&t.end<today).map(t=>stampOf(t).key)).size,3],['trip','🧳','알뜰 여행러','예산 안에서 여행 마치기',allTrips().filter(t=>t.end<today&&t.budget>0&&tripSpent(t.id)>0&&tripSpent(t.id)<=t.budget).length,1],['v100','🏦','금고 100만','이월 금고 100만원',v,1000000],['v500','💰','금고 500만','이월 금고 500만원',v,5000000],
  ].map(([id,icon,n,desc,cur,goal])=>({id,icon,n,desc,cur:Math.max(0,cur),goal,done:cur>=goal}))}
let achT=0;
function checkAch(){if(!loaded)return;const a=achievements(),got=a.filter(x=>x.done).map(x=>x.id);$('achCnt2').textContent=`(${got.length}/${a.length})`;checkRank(Math.max(1,got.length));let seen=null;try{seen=JSON.parse(localStorage.getItem('uri-ach'))}catch(e){}
  if(!Array.isArray(seen)){try{localStorage.setItem('uri-ach',JSON.stringify(got))}catch(e){}return}
  const fresh=got.filter(id=>!seen.includes(id));if(!fresh.length)return;try{localStorage.setItem('uri-ach',JSON.stringify([...new Set([...seen,...got])]))}catch(e){}
  const x=a.find(y=>y.id===fresh[0]);clearTimeout(achT);achT=setTimeout(()=>{play('fanfare');burst(256,60,['#f2b632','#ffd96a','#7fe3ff']);toast(`업적 달성! ${x.icon} ${x.n}`+(fresh.length>1?` 외 ${fresh.length-1}개`:''))},1100)}
function achOpen(){const a=achievements(),L=$('achList');L.textContent='';$('achTitle').textContent=`업적 ${a.filter(x=>x.done).length}/${a.length}`;
  for(const x of a){const r=document.createElement('div');r.className='ach'+(x.done?' done':'');const ic=document.createElement('span');ic.className='ic';ic.textContent=x.done?x.icon:'🔒';ic.setAttribute('aria-hidden','true');
    const t=document.createElement('div');t.className='t';const b=document.createElement('b');b.textContent=x.n;const d=document.createElement('span');const fmt=v=>x.goal>=10000?man(v):v;d.textContent=x.desc+(x.done?' · 달성!':` · ${fmt(Math.min(x.cur,x.goal))}/${fmt(x.goal)}`);
    const pb=document.createElement('div');pb.className='pb';const pi=document.createElement('i');pi.style.width=Math.min(100,x.cur/x.goal*100)+'%';pb.appendChild(pi);t.append(b,d,pb);r.append(ic,t);L.appendChild(r)}
  {const lv=Math.max(1,a.filter(x=>x.done).length),rk=rankOf(lv),nx=RANKS[RANKS.indexOf(rk)+1];$('rankInfo').textContent=`현재 LV ${lv} · 직급 「${rk[1]}」`+(nx?` · LV ${nx[0]}이 되면 「${nx[1]}」로 승진해요`:' · 최고 직급이에요!')+' (LV = 달성한 업적 수)';
   const got=new Set(a.filter(x=>x.done).map(x=>x.id)),hd=document.createElement('h2');hd.className='achsub';const un=ITEMS.filter(it=>it.ok(lv,got)).length;hd.textContent=`책상 아이템 ${un}/${ITEMS.length}`;L.appendChild(hd);
   for(const it of ITEMS){const on=it.ok(lv,got),r=document.createElement('div');r.className='ach'+(on?' done':'');const ic=document.createElement('canvas');ic.className='ic itemic';ic.width=20;ic.height=20;if(on)drawSprite(ic.getContext('2d'),it.sp,Math.floor((20-it.sp[0].length*2)/2),20-it.sp.length*2,2);else{const c=ic.getContext('2d');c.font='14px sans-serif';c.fillText('🔒',2,15)}
     const t=document.createElement('div');t.className='t';const b=document.createElement('b');b.textContent=it.n;const d=document.createElement('span');d.textContent=it.need+(on?' · 사무실에 놓였어요!':'');t.append(b,d);r.append(ic,t);L.appendChild(r)}}
  $('achModal').hidden=false;$('achClose').focus()}
$('lvBtn').onclick=achOpen;$('achBtn2').onclick=achOpen;$('achClose').onclick=()=>{$('achModal').hidden=true;$('lvBtn').focus()};
$('achModal').addEventListener('click',e=>{if(e.target===$('achModal'))$('achModal').hidden=true});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('achModal').hidden)$('achModal').hidden=true});

/* ---------- 여행 (생활비와 따로): 여행 목록은 months.paid.tr, 지출은 expenses(cat trip.<id>.<분류>) ---------- */
const TSUB=[['stay','🏨 숙소'],['move','🚗 교통'],['food','🍽 식비'],['play','🎡 체험'],['shop','🛍 쇼핑'],['etc','기타']];
const allTrips=()=>Object.keys(S.months).flatMap(p=>((S.months[p]?.paid?.tr)||[]).map(x=>({...x,p})));
const tripById=id=>allTrips().find(t=>t.id===id);
const tripSpent=id=>S.tripEx.filter(e=>e.tid===id).reduce((s,e)=>s+e.amount,0);
const dDiff=(a,b)=>Math.round((new Date(a+'T00:00:00')-new Date(b+'T00:00:00'))/864e5);
const tripState=t=>today<t.start?'soon':today>t.end?'done':'now';
const ongoing=()=>allTrips().filter(t=>tripState(t)==='now').sort((a,b)=>a.start.localeCompare(b.start))[0];
let appMode='office',tripSel=null,tTheme='summer',tEdit=null,tSub='food',tMethod=null,tOpenEx=null,tAbroad=false,tEditEx=null;
try{appMode=localStorage.getItem('uri-mode')==='trip'?'trip':'office'}catch(e){}
function setMode(m){appMode=m;try{localStorage.setItem('uri-mode',m)}catch(e){}
  document.querySelectorAll('.mode').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.m===m)));
  const t=m==='trip';$('tripScene').hidden=!t;$('scene').hidden=t;$('tripView').hidden=!t;document.querySelector('.roles').hidden=t;
  applyViews();if(loaded)render()}
document.querySelectorAll('.mode').forEach(b=>b.onclick=()=>setMode(b.dataset.m));
$('tripTag').onclick=()=>{setMode('trip');window.scrollTo({top:0})};
function pickTrip(){const L=allTrips();if(tripSel&&L.some(t=>t.id===tripSel))return tripById(tripSel);
  return ongoing()||L.filter(t=>tripState(t)==='soon').sort((a,b)=>a.start.localeCompare(b.start))[0]||L.sort((a,b)=>b.end.localeCompare(a.end))[0]||null}
function tOpen(t,past){tEdit=t?{id:t.id,p:t.p}:null;$('tForm').hidden=false;$('tNewBtn').parentElement.hidden=true;$('tFormTitle').textContent=t?'여행 수정':past?'지난 여행 추가':'새 여행';$('tSave').textContent=t?'수정 저장':past?'도장 찍기':'여행 만들기';
  $('tName').value=t?t.name:'';$('tDest').value=t?t.dest||'':'';setAbroad(t?!!t.abroad:false);$('tStart').value=t?t.start:past?'':today;$('tEnd').value=t?t.end:past?'':today;$('tBudget').value=t&&t.budget?t.budget.toLocaleString('ko-KR'):'';$('tHint').hidden=!(past||t&&t.end<today);
  const mo=+today.slice(5,7);setTheme(t?t.theme:(mo>=5&&mo<=9?'summer':'winter'));$('tName').focus()}
function setAbroad(v){tAbroad=v;$('tAbroad').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String((b.dataset.a==='1')===v)))}
$('tAbroad').onclick=e=>{const a=e.target.closest('button')?.dataset.a;if(a)setAbroad(a==='1')};
$('tPastBtn').onclick=()=>tOpen(null,true);
$('tStart').addEventListener('change',()=>{if(tEdit||!$('tStart').value)return;const mo=+$('tStart').value.slice(5,7);setTheme(mo>=5&&mo<=9?'summer':'winter');if(!$('tEnd').value||$('tEnd').value<$('tStart').value)$('tEnd').value=$('tStart').value});
function setTheme(x){tTheme=x;$('tTheme').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.t===x)))}
$('tTheme').onclick=e=>{const x=e.target.closest('button')?.dataset.t;if(x)setTheme(x)};
$('tNewBtn').onclick=()=>tOpen(null);$('tCancel').onclick=()=>{$('tForm').hidden=true;$('tNewBtn').parentElement.hidden=false;tEdit=null};
$('tBudget').addEventListener('input',e=>{const n=parseInt(e.target.value.replace(/[^0-9]/g,''),10)||0;e.target.value=n?n.toLocaleString('ko-KR'):''});
$('tForm').onsubmit=e=>{e.preventDefault();const dest=$('tDest').value.trim(),name=$('tName').value.trim()||(dest?dest+' 여행':'여행'),start=$('tStart').value,end=$('tEnd').value||start,budget=parseInt($('tBudget').value.replace(/[^0-9]/g,''),10)||0;
  if(!start){toast('가는 날을 넣어주세요');$('tStart').focus();return}if(end<start){toast('오는 날이 가는 날보다 빨라요');return}if(!budget&&end>=today){toast('여행 예산을 넣어주세요');$('tBudget').focus();return}
  const rec={id:tEdit?.id||crypto.randomUUID(),name,dest:dest||name,abroad:tAbroad,start,end,budget,theme:tTheme,at:new Date().toISOString()};
  if(tEdit){const m=M(tEdit.p);m.paid={...(m.paid||{}),tr:(m.paid?.tr||[]).map(x=>x.id===tEdit.id?{...x,...rec,at:x.at}:x)};saveMonth(tEdit.p);toast('여행을 수정했어요')}
  else{const m=M(ym);m.paid={...(m.paid||{})};m.paid.tr=[...(m.paid.tr||[]),rec];saveMonth(ym);play('fanfare');toast(`${name} 여행을 만들었어요! 예산 ${won(budget)}`)}
  tripSel=rec.id;tEdit=null;$('tForm').hidden=true;$('tNewBtn').parentElement.hidden=false;render()};
/* ---------- 여권 도장 ---------- */
const DOM_ICON=[[/제주/,'🍊'],[/부산|해운대|광안리/,'🌊'],[/강릉|속초|양양|동해|삼척/,'🏖'],[/평창|정선|용평|하이원|스키/,'⛷'],[/경주/,'🏯'],[/서울|남산/,'🗼'],[/여수/,'🌉'],[/전주/,'🍲'],[/통영|거제|남해/,'⛵'],[/가평|양평|춘천|홍천/,'🌲'],[/인천|을왕리/,'✈️'],[/대구/,'🍎'],[/대전/,'🚄'],[/광주/,'🎨'],[/포항/,'🦀'],[/안동/,'🎭'],[/단양|충주|제천/,'⛰'],[/태안|안면도|보령|대천/,'🐚'],[/에버랜드|용인/,'🎢']];
const FLAG=[[/일본|오사카|도쿄|후쿠오카|삿포로|오키나와|교토|나고야|홋카이도/,'🇯🇵'],[/베트남|다낭|나트랑|나짱|하노이|호치민|푸꾸옥|하롱/,'🇻🇳'],[/태국|방콕|푸켓|치앙마이|파타야/,'🇹🇭'],[/대만|타이베이|타이완|가오슝/,'🇹🇼'],[/괌/,'🇬🇺'],[/사이판/,'🇲🇵'],[/필리핀|세부|보라카이|보홀|마닐라/,'🇵🇭'],[/하와이|미국|뉴욕|엘에이|LA|라스베이거스|샌프란/i,'🇺🇸'],[/싱가포르|싱가폴/,'🇸🇬'],[/홍콩/,'🇭🇰'],[/마카오/,'🇲🇴'],[/중국|상하이|베이징|칭다오|장가계/,'🇨🇳'],[/발리|인도네시아/,'🇮🇩'],[/말레이시아|코타키나발루|쿠알라/,'🇲🇾'],[/프랑스|파리/,'🇫🇷'],[/이탈리아|로마|베니스|피렌체/,'🇮🇹'],[/스페인|바르셀로나/,'🇪🇸'],[/영국|런던/,'🇬🇧'],[/스위스/,'🇨🇭'],[/독일/,'🇩🇪'],[/호주|시드니|멜버른/,'🇦🇺'],[/몽골/,'🇲🇳'],[/캐나다|밴쿠버/,'🇨🇦']];
/* 해외 도장 그림: 국기 이모지는 윈도우 PC에서 'JP' 글자로 보여서 도시·나라를 나타내는 그림을 씀 (국기는 나라 개수 세기에만 사용) */
const ABROAD_ICON=[[/오사카|교토/,'🏯'],[/도쿄/,'🗼'],[/오키나와/,'🌺'],[/후쿠오카/,'🍜'],[/삿포로|홋카이도/,'⛄'],[/일본|나고야/,'🗾'],[/다낭|하롱/,'🌉'],[/나트랑|나짱|푸꾸옥/,'🏝'],[/하노이|호치민|베트남/,'🍜'],[/방콕|치앙마이|태국/,'🛕'],[/푸켓|파타야/,'🏝'],[/발리/,'🌴'],[/인도네시아/,'🛕'],[/괌/,'🐢'],[/사이판/,'🏝'],[/세부|보라카이|보홀|필리핀|마닐라/,'🐠'],[/하와이/,'🌺'],[/뉴욕|미국/,'🗽'],[/LA|엘에이|샌프란|라스베이거스/i,'🌉'],[/대만|타이베이|타이완|가오슝/,'🏮'],[/싱가포르|싱가폴/,'🦁'],[/홍콩/,'🌃'],[/마카오/,'🎰'],[/중국|상하이|베이징|칭다오|장가계/,'🏮'],[/말레이시아|코타키나발루|쿠알라/,'🌅'],[/파리|프랑스/,'🥐'],[/로마|이탈리아|베니스|피렌체/,'🍕'],[/스페인|바르셀로나/,'💃'],[/런던|영국/,'💂'],[/스위스/,'🏔'],[/독일/,'🥨'],[/호주|시드니|멜버른/,'🦘'],[/몽골/,'🐎'],[/캐나다|밴쿠버/,'🍁']];
const CTRY={'🇯🇵':'JAPAN','🇻🇳':'VIETNAM','🇹🇭':'THAILAND','🇹🇼':'TAIWAN','🇬🇺':'GUAM','🇲🇵':'SAIPAN','🇵🇭':'PHILIPPINES','🇺🇸':'USA','🇸🇬':'SINGAPORE','🇭🇰':'HONG KONG','🇲🇴':'MACAU','🇨🇳':'CHINA','🇮🇩':'INDONESIA','🇲🇾':'MALAYSIA','🇫🇷':'FRANCE','🇮🇹':'ITALY','🇪🇸':'SPAIN','🇬🇧':'UK','🇨🇭':'SWISS','🇩🇪':'GERMANY','🇦🇺':'AUSTRALIA','🇲🇳':'MONGOLIA','🇨🇦':'CANADA'};
function stampOf(t){const d=(t.dest||t.name||'')+' '+(t.name||'');if(t.abroad){const f=FLAG.find(([r])=>r.test(d)),ic=ABROAD_ICON.find(([r])=>r.test(d));return {icon:ic?ic[1]:'✈️',key:f?f[1]:(t.dest||t.name),ctry:f?CTRY[f[1]]:''}}const f=DOM_ICON.find(([r])=>r.test(d));return {icon:f?f[1]:'🏞',key:(t.dest||t.name).split(' ')[0]}}
const hashN=s=>[...String(s)].reduce((h,c)=>(h*31+c.charCodeAt(0))|0,7);
const seenStamps=()=>{try{const v=JSON.parse(localStorage.getItem('uri-stamped'));return Array.isArray(v)?v:null}catch(e){return null}};
function renderStamps(sel){const B=$('stamps');B.textContent='';const L=allTrips().sort((a,b)=>a.start.localeCompare(b.start)),done=L.filter(t=>tripState(t)==='done');
  const dom=new Set(done.filter(t=>!t.abroad).map(t=>stampOf(t).key)),ctry=new Set(done.filter(t=>t.abroad).map(t=>stampOf(t).key));
  $('ppCount').textContent=done.length?`국내 ${dom.size}곳 · 해외 ${ctry.size}개국 · 도장 ${done.length}개`:'';
  let seen=seenStamps();const first=seen===null;if(first)seen=done.map(t=>t.id);const fresh=[];
  if(!L.length){const e=document.createElement('p');e.className='empty';e.textContent='아직 도장이 없어요. 지난 여행을 추가하면 바로 찍혀요.';B.appendChild(e)}
  for(const t of L){const st=tripState(t),sp=stampOf(t),b=document.createElement('button');b.type='button';
    const isNew=st==='done'&&!seen.includes(t.id);if(isNew)fresh.push(t.id);
    b.className='stamp2 '+(st!=='done'?'empty':t.abroad?'ab':'dom')+' '+(t.theme==='winter'?'winter':'summer')+(sel&&sel.id===t.id?' sel':'')+(isNew&&!reduce?' thunk':'');
    if(st==='done')b.style.setProperty('--rot',((hashN(t.id)%13)-6)+'deg');
    const ic=document.createElement('span');ic.className='si';ic.textContent=sp.icon;const nm=document.createElement('b');nm.textContent=(t.dest||t.name).slice(0,8);const dt=document.createElement('small');dt.textContent=st==='done'?t.start.slice(0,7).replace('-','.'):st==='now'?'여행 중':`D-${dDiff(t.start,today)}`;
    if(st==='done'&&t.abroad){const tp=document.createElement('i');tp.className='sk';tp.textContent=sp.ctry||'ARRIVED';b.append(tp)}
    b.append(ic,nm,dt);b.setAttribute('aria-label',`${t.name} ${st==='done'?'도장':'예정'} ${t.start}`);b.onclick=()=>{tripSel=t.id;tEditEx=null;tOpenEx=null;render();window.scrollTo({top:0,behavior:reduce?'auto':'smooth'})};B.appendChild(b)}
  if(fresh.length||first){try{localStorage.setItem('uri-stamped',JSON.stringify([...new Set([...seen,...fresh])]))}catch(e){}}
  if(fresh.length&&!first){play('stamp');setTimeout(()=>play('stamp'),180);const t=tripById(fresh[fresh.length-1]);toast(`쾅! 여권에 ${stampOf(t).icon} ${t.dest||t.name} 도장이 찍혔어요`)}}
function tripLines(t){if(!t)return ['다음 여행','어디로 갈까? ✈️'];const sp=tripSpent(t.id),left=t.budget-sp,st=tripState(t);
  if(st==='soon'){const n=dDiff(t.start,today);return [`${t.name.slice(0,9)}`,n?`D-${n}! 짐 싸는 중`:'내일 출발!']}
  if(st==='now'){const dl=dDiff(t.end,today)+1,todaySp=S.tripEx.filter(e=>e.tid===t.id&&e.date===today).reduce((s,e)=>s+e.amount,0);const per=Math.max(0,Math.floor((left+todaySp)/dl/100)*100);return left<0?['여행 예산',`${man(-left)} 초과!`]:['오늘 쓸 수 있는 돈',won(per)]}
  if(!t.budget)return ['즐거웠다!',`${stampOf(t).icon} ${(t.dest||t.name).slice(0,8)} 도장 쾅!`];
  return left>=0?['즐거웠다!',`${man(left)} 아꼈어요 🧳`]:['즐거웠다!',`예산보다 ${man(-left)} 더 씀`]}
function renderTrip(){const t=ongoing();$('tripTag').hidden=!t;if(t)$('tripTag').textContent=`출장 중 ✈️`;
  if(appMode!=='trip')return;const sel=pickTrip();
  {const k=!sel||tripState(sel)==='soon'?'pack':sel.theme==='winter'?'winter':'summer';if($('tripStage').dataset.img!==k){$('tripStage').dataset.img=k;$('tripImg').src=`assets/trip_${k}.webp`;$('tripBg').style.backgroundImage=`url(assets/trip_${k}.webp)`;const sc=$('tripScene');requestAnimationFrame(()=>{if(sc.scrollWidth>sc.clientWidth)sc.scrollLeft=(sc.scrollWidth-sc.clientWidth)*(k==='pack'?.15:.3)})}}
  $('tripImg').alt=!sel||tripState(sel)==='soon'?'도트 그림: 가족이 여행 짐을 싸는 모습':sel.theme==='winter'?'도트 그림: 눈썰매장에서 겨울 휴가를 보내는 가족':'도트 그림: 바닷가에서 여름 휴가를 보내는 가족';
  {const b=$('tripBub');b.textContent='';tripLines(sel).forEach((x,i)=>{if(i)b.appendChild(document.createElement('br'));const sp=document.createElement('span');sp.textContent=x;if(i===1)sp.className='hl';b.appendChild(sp)})}
  const C=$('tripChips');C.textContent='';const L=allTrips().filter(x=>tripState(x)!=='done'||(sel&&x.id===sel.id)).sort((a,b)=>b.start.localeCompare(a.start));renderStamps(sel);
  for(const x of L){const bt=document.createElement('button');bt.type='button';bt.setAttribute('role','tab');bt.setAttribute('aria-selected',String(sel&&x.id===sel.id));const st=tripState(x);bt.textContent=`${st==='now'?'🟢 ':st==='soon'?'🧳 ':''}${x.name}`;bt.onclick=()=>{tripSel=x.id;tOpenEx=null;tEditEx=null;render()};C.appendChild(bt)}
  C.hidden=!L.length;const D=$('tripDetail');if(!sel){}D.textContent='';if(!sel){const e=document.createElement('section');e.className='paper card';e.innerHTML='<p class="empty">아직 여행이 없어요. [+ 새 여행]으로 이름, 날짜, 예산을 넣고 시작해요. 여행 지출은 생활비와 따로 계산돼요.</p>';D.appendChild(e);return}
  const ex=S.tripEx.filter(e=>e.tid===sel.id).sort((a,b)=>(b.date+(b.at||'')).localeCompare(a.date+(a.at||''))),sp=ex.reduce((s,e)=>s+e.amount,0),left=sel.budget-sp,st=tripState(sel);
  const card=document.createElement('section');card.className='paper card';
  const h=document.createElement('h2');h.textContent=`${stampOf(sel).icon} ${sel.name} `;const sm=document.createElement('small');sm.textContent=`${+sel.start.slice(5,7)}/${+sel.start.slice(8)}~${+sel.end.slice(5,7)}/${+sel.end.slice(8)} · `+(st==='soon'?`D-${dDiff(sel.start,today)}`:st==='now'?`여행 중 ${dDiff(today,sel.start)+1}일차`:'다녀옴');h.appendChild(sm);card.appendChild(h);
  const big=document.createElement('div');big.className='tbig';const bl=document.createElement('span');bl.textContent=!sel.budget?'쓴 돈':left>=0?'남은 예산':'예산 초과';const bv=document.createElement('b');bv.className='px'+(sel.budget&&left<0?' neg':'');bv.textContent=won(sel.budget?Math.abs(left):sp);big.append(bl,bv);card.appendChild(big);
  if(sel.budget){const bar=document.createElement('div');bar.className='pbar';bar.innerHTML='<i></i><span></span>';card.appendChild(bar);setBar(bar,sp/sel.budget,`${won(sp)} / ${won(sel.budget)}`)}
  if(st==='now'&&left>0){const dl=dDiff(sel.end,today)+1,todaySp=ex.filter(e=>e.date===today).reduce((s,e)=>s+e.amount,0),per=Math.floor((left+todaySp)/dl/100)*100;const p=document.createElement('p');p.className='hint tperday';p.textContent=`남은 일정 ${dl}일 · 하루 ${won(per)}씩 쓸 수 있어요 · 오늘 ${won(todaySp)} 씀`;card.appendChild(p)}
  const sums=document.createElement('div');sums.className='tsums';for(const [k,lab] of TSUB){const v=ex.filter(e=>e.sub===k).reduce((s,e)=>s+e.amount,0);if(!v)continue;const c=document.createElement('span');c.textContent=`${lab} ${man(v)}`;sums.appendChild(c)}if(sums.children.length)card.appendChild(sums);
  // add form
  const ed=tEditEx?ex.find(e=>e.id===tEditEx):null;if(tEditEx&&!ed)tEditEx=null;if(ed){tSub=ed.sub;tMethod=ed.method}
  const f=document.createElement('form');f.className='tadd'+(ed?' editing':'');f.autocomplete='off';const ft=document.createElement('b');ft.textContent=ed?'여행 지출 수정':'여행 지출 적기';
  const date=document.createElement('input');date.type='date';date.className='field';date.setAttribute('aria-label','날짜');date.value=ed?ed.date:today>sel.end?sel.end:today;
  const place=document.createElement('input');place.className='field';place.placeholder='어디서? (예: 흑돼지집)';place.setAttribute('aria-label','사용처');place.maxLength=40;if(ed)place.value=ed.place||'';
  const r1=document.createElement('div');r1.className='row';r1.append(date,place);
  const subs=document.createElement('div');subs.className='seg tsub';for(const [k,lab] of TSUB){const b=document.createElement('button');b.type='button';b.textContent=lab;b.setAttribute('aria-pressed',String(tSub===k));b.onclick=()=>{tSub=k;subs.querySelectorAll('button').forEach((x,i)=>x.setAttribute('aria-pressed',String(TSUB[i][0]===k)))};subs.appendChild(b)}
  const amt=document.createElement('input');amt.className='field amt';amt.inputMode='numeric';amt.placeholder='금액';amt.setAttribute('aria-label','금액');if(ed)amt.value=ed.amount.toLocaleString('ko-KR');amt.addEventListener('input',()=>{const n=parseInt(amt.value.replace(/[^0-9]/g,''),10)||0;amt.value=n?n.toLocaleString('ko-KR'):''});
  if(!tMethod)tMethod=METHODS[0];const ms=document.createElement('div');ms.className='seg tmeth';for(const m of METHODS){const b=document.createElement('button');b.type='button';b.dataset.m=m;const mm=/^(.+)(\(.+\))$/.exec(m);if(mm){b.append(mm[1]);const sm=document.createElement('small');sm.textContent=mm[2];b.appendChild(sm)}else b.textContent=m;b.setAttribute('aria-pressed',String(tMethod===m));b.onclick=()=>{tMethod=m;ms.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.m===m)))};ms.appendChild(b)}
  const memo=document.createElement('input');memo.className='field';memo.placeholder='메모 (선택)';memo.setAttribute('aria-label','메모');memo.maxLength=60;if(ed)memo.value=ed.memo||'';
  const sb2=document.createElement('button');sb2.className='btn';sb2.type='submit';sb2.textContent=ed?'수정 저장':'여행 지출 기록';
  const brow=document.createElement('div');brow.className='row';brow.appendChild(sb2);if(ed){const cx=document.createElement('button');cx.type='button';cx.className='btn gray';cx.style.flex='0 0 auto';cx.textContent='취소';cx.onclick=()=>{tEditEx=null;renderTrip()};brow.appendChild(cx)}
  f.append(ft,r1,subs,amt,ms,memo,brow);
  f.onsubmit=e=>{e.preventDefault();const a=parseInt(amt.value.replace(/[^0-9]/g,''),10)||0;if(!a){toast('금액을 넣어주세요');amt.focus();return}
    if(ed){const up={cat:`trip.${sel.id}.${tSub}`,place:place.value.trim(),amount:a,method:tMethod,memo:memo.value.trim(),date:date.value||ed.date};Object.assign(ed,up,{sub:tSub});const orig=S.tripEx.find(y=>y.id===ed.id);if(orig)Object.assign(orig,up,{sub:tSub});
      dbOp({k:'upd',t:'expenses',data:{...up},col:'id',val:ed.id},'수정했어요');tEditEx=null;tOpenEx=null;render();return}
    const rec={id:crypto.randomUUID(),cat:`trip.${sel.id}.${tSub}`,place:place.value.trim(),amount:a,method:tMethod,memo:memo.value.trim(),date:date.value||today};
    S.tripEx.push({...rec,tid:sel.id,sub:tSub,at:new Date().toISOString()});dbOp({k:'ins',t:'expenses',rows:rec});play('coin');
    const nl=sel.budget-tripSpent(sel.id);toast(nl>=0?`여행 예산 ${won(nl)} 남았어요`:`여행 예산 ${won(-nl)} 초과!`);if(nl<0&&nl+a>=0)setTimeout(()=>play('alert'),300);render()};
  card.appendChild(f);
  // list
  const lh=document.createElement('h2');lh.className='tlh';lh.textContent='여행 장부 ';const lc=document.createElement('small');lc.textContent=`${ex.length}건`;lh.appendChild(lc);card.appendChild(lh);
  const list=document.createElement('div');list.className='ledger';
  if(!ex.length){const e=document.createElement('div');e.className='empty';e.textContent='아직 적은 여행 지출이 없어요.';list.appendChild(e)}
  for(const x of ex){const r=document.createElement('div');r.className='lrow'+(tOpenEx===x.id?' open':'');const dd=document.createElement('span');dd.className='d';dd.textContent=shortDate(x.date);const dot=document.createElement('span');dot.className='dot';dot.style.background='var(--sky)';
    const tt=document.createElement('div');tt.className='t';const b=document.createElement('b');b.textContent=x.place||(TSUB.find(s=>s[0]===x.sub)||TSUB[5])[1];const s2=document.createElement('span');s2.textContent=`${(TSUB.find(s=>s[0]===x.sub)||TSUB[5])[1]} · ${x.method}${x.memo?' · '+x.memo:''}`;tt.append(b,s2);
    const a=document.createElement('span');a.className='a';a.textContent=x.amount.toLocaleString('ko-KR');
    const acts=document.createElement('div');acts.className='acts';const eb2=document.createElement('button');eb2.textContent='수정';eb2.onclick=()=>{tEditEx=x.id;tOpenEx=null;renderTrip();const fm=document.querySelector('.tadd');if(fm)fm.scrollIntoView({block:'center'})};const del=document.createElement('button');del.textContent='삭제';del.onclick=()=>{S.tripEx=S.tripEx.filter(y=>y.id!==x.id);tOpenEx=null;if(tEditEx===x.id)tEditEx=null;dbOp({k:'del',t:'expenses',col:'id',val:x.id});render();snack(`'${x.place||'여행 지출'}' 삭제했어요`,()=>{S.tripEx.push(x);dbOp({k:'ins',t:'expenses',rows:rowRec(x)})})};acts.append(eb2,del);
    r.append(dd,dot,tt,a,acts);r.tabIndex=0;r.setAttribute('role','button');const tg=()=>{tOpenEx=tOpenEx===x.id?null:x.id;renderTrip()};r.addEventListener('click',e=>{if(e.target.closest('button'))return;tg()});r.addEventListener('keydown',e=>{if(e.target===r&&(e.key==='Enter'||e.key===' ')){e.preventDefault();tg()}});list.appendChild(r)}
  card.appendChild(list);
  const tools=document.createElement('div');tools.className='row tools';const eb=document.createElement('button');eb.className='btn gray mini';eb.type='button';eb.textContent='✏️ 여행 수정';eb.onclick=()=>tOpen(sel);
  const db=document.createElement('button');db.className='btn gray mini';db.type='button';db.textContent='🗑 여행 삭제';db.onclick=()=>{if(!db.dataset.c){db.dataset.c='1';db.textContent=ex.length?`지출 ${ex.length}건도 지워져요. 정말?`:'정말 삭제?';setTimeout(()=>{if(db.isConnected){delete db.dataset.c;db.textContent='🗑 여행 삭제'}},3500);return}
    const ids=ex.map(e=>e.id);S.tripEx=S.tripEx.filter(e=>e.tid!==sel.id);const m=M(sel.p);m.paid={...(m.paid||{}),tr:(m.paid?.tr||[]).filter(x=>x.id!==sel.id)};saveMonth(sel.p);
    if(ids.length)(ids.forEach(id=>dbOp({k:'del',t:'expenses',col:'id',val:id})),toast(''));tripSel=null;toast('여행을 삭제했어요');render()};
  tools.append(eb,db);card.appendChild(tools);D.appendChild(card)}

/* ---------- 대신 결제 (선결제 후 정산) ---------- */
let advMode='n',advN=4;
function advCalc(total){const v=parseInt(($('fAdvIn').value||'').replace(/[^0-9]/g,''),10)||0;
  if(advMode==='none')return {mine:0,n:0};if(advMode==='mine')return {mine:v,n:0};
  const n=Math.max(2,advN);return {mine:Math.round(total/n/10)*10,n}}
function advHint(){const total=parseInt(($('fAmt').value||'').replace(/[^0-9]/g,''),10)||0;
  $('fAdvMode').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.a===advMode)));
  $('fAdvNBox').hidden=advMode!=='n';$('fAdvIn').hidden=advMode!=='mine';$('fAdvNum').textContent=advN+'명';
  $('fDepts').hidden=advMode==='none';
  if(!total){$('fAdvHint').textContent=advMode==='n'?`전체 금액을 넣으면 ${advN}명으로 나눠 내 몫과 받을 돈을 계산해요.`:'전체 금액을 넣어주세요.';return}
  const c=advCalc(total);$('fAdvHint').textContent=c.mine>total?'내 몫이 전체 금액보다 커요.':`내 몫 ${won(c.mine)} (지출로 기록) · 받을 돈 ${won(total-c.mine)}`}
$('fAdvMode').onclick=e=>{const a=e.target.closest('button')?.dataset.a;if(a){advMode=a;advHint();if(a==='mine')$('fAdvIn').focus()}};
$('fAdvMinus').onclick=()=>{advN=Math.max(2,advN-1);advHint()};$('fAdvPlus').onclick=()=>{advN=Math.min(20,advN+1);advHint()};
$('fAdvIn').addEventListener('input',e=>{const n=parseInt(e.target.value.replace(/[^0-9]/g,''),10)||0;e.target.value=n?n.toLocaleString('ko-KR'):'';advHint()});
$('fAmt').addEventListener('input',()=>{if(kind==='adv')advHint()});
function saveAdv(x,fn){const key=x.own?'ma':'a',m=M(x.p);m.paid={...(m.paid||{})};m.paid[key]=(m.paid[key]||[]).map(y=>y.id===x.id?fn({...y}):y);saveMonth(x.p)}
/* 내 용돈 더치페이: months.paid.ma (공용 살림 계산에는 안 들어감) */
const allMineAdv=()=>Object.keys(S.months).flatMap(p=>((S.months[p]?.paid?.ma)||[]).map(x=>({...x,p,own:true})));
let advOpenId=null;
/* N분의 1 이면 나를 뺀 (N-1)명 몫으로 나눠 사람별로 받기. 이름은 people 에 저장, 받음은 back 에 pid 로 기록 */
function advPeople(x){if(x.people)return x.people;if(!(x.n>1)||(x.back||[]).some(b=>!b.pid))return null;
  const k=x.n-1,tot=advOthers(x),per=Math.round(tot/k/10)*10;return Array.from({length:k},(_,i)=>({id:'p'+(i+1),name:'',amount:i===k-1?tot-per*(k-1):per}))}
function renderAdv(){renderAdvList(false);renderAdvList(true)}
function renderAdvList(own){const card=$(own?'mdCard':'advCard'),list=(own?allMineAdv():allAdv()).sort((a,b)=>(b.date+(b.at||'')).localeCompare(a.date+(a.at||''))),pend=list.filter(x=>advLeft(x)>0),done=list.filter(x=>!advLeft(x)).slice(0,5);
  card.hidden=!list.length;if(!list.length)return;const L=$(own?'mdList':'advList');L.textContent='';const tot=pend.reduce((s,x)=>s+advLeft(x),0);
  $(own?'mdSum':'advSum').textContent=tot?`받을 돈 ${won(tot)} · ${pend.length}건`:'모두 정산 완료!';
  for(const x of [...pend,...done]){const left=advLeft(x),r=document.createElement('div');r.className='lrow adv'+(left?'':' done')+(advOpenId===x.id?' open':'');
    const dd=document.createElement('span');dd.className='d';dd.textContent=shortDate(x.date);const dot=document.createElement('span');dot.className='dot';dot.style.background=left?'var(--blue)':'var(--green)';
    const t=document.createElement('div');t.className='t';const b=document.createElement('b');b.textContent=x.place||'대신 결제';const sp=document.createElement('span');
    const days=Math.round((new Date(today)-new Date(x.date))/864e5);const ppl=advPeople(x),got=pp=>(x.back||[]).some(b=>b.pid===pp.id);sp.textContent=`전체 ${x.total.toLocaleString('ko-KR')} · 내 몫 ${x.mine.toLocaleString('ko-KR')}`+(x.n?` (${x.n}명)`:'')+(ppl?` · 받음 ${ppl.filter(got).length}/${ppl.length}`+(ppl.some(pp=>pp.name)?' ('+ppl.map((pp,i)=>(pp.name||(i+1)+'번')+(got(pp)?'✓':'')).join(', ')+')':''):'')+(left?(!ppl&&advBackSum(x)?` · ${advBackSum(x).toLocaleString('ko-KR')} 받음`:'')+(days>0?` · ${days}일째 대기`:''):' · 정산 완료')+(x.memo?' · '+x.memo:'');t.append(b,sp);
    const a=document.createElement('span');a.className='a '+(left?'':'pos');a.textContent=left?left.toLocaleString('ko-KR'):'✓';
    const acts=document.createElement('div');acts.className='acts';
    if(ppl){acts.classList.add('ppl');ppl.forEach((pp,i)=>{const row=document.createElement('div');row.className='prow'+(got(pp)?' got':'');
        const nm=document.createElement('input');nm.className='field';nm.placeholder=`${i+1}번 (누구?)`;nm.value=pp.name||'';nm.maxLength=12;nm.setAttribute('aria-label',`${i+1}번 이름`);
        nm.addEventListener('change',()=>{const v=nm.value.trim();saveAdv(x,y=>({...y,people:(advPeople(y)||[]).map(q=>q.id===pp.id?{...q,name:v}:q)}))});
        const am=document.createElement('span');am.className='pa';am.textContent=pp.amount.toLocaleString('ko-KR');
        const ok=document.createElement('button');ok.className=got(pp)?'':'ok';ok.textContent=got(pp)?'받음 ✓':'받았어요';
        ok.onclick=()=>{const was=got(pp);const nmv=nm.value.trim();saveAdv(x,y=>({...y,people:(advPeople(y)||[]).map(q=>q.id===pp.id?{...q,name:nmv}:q),back:was?(y.back||[]).filter(b=>b.pid!==pp.id):[...(y.back||[]),{id:crypto.randomUUID(),pid:pp.id,date:today,amount:pp.amount}]}));
          if(!was){play('coin');burst(286,70,['#4fa64a','#9be38f','#f2b632']);const rest=advLeft(x)-pp.amount;if(rest<=0){advOpenId=null;floatText('정산 완료! 💰','28','50');toast(`${x.place||'대신 결제'} 정산 완료!`)}else toast(`${nmv||(i+1)+'번'} ${won(pp.amount)} 받았어요 · 남은 ${won(rest)}`)}else toast('받음을 취소했어요');render()};
        row.append(nm,am,ok);acts.appendChild(row)})}
    else if(left){const inp=document.createElement('input');inp.className='field';inp.inputMode='numeric';inp.value=left.toLocaleString('ko-KR');inp.setAttribute('aria-label','받은 금액');inp.addEventListener('input',e=>{const n=parseInt(e.target.value.replace(/[^0-9]/g,''),10)||0;e.target.value=n?n.toLocaleString('ko-KR'):''});
      const ok=document.createElement('button');ok.className='ok';ok.textContent='받았어요';ok.onclick=()=>{const amt=Math.min(left,parseInt(inp.value.replace(/[^0-9]/g,''),10)||0);if(!amt){toast('받은 금액을 넣어주세요');return}
        saveAdv(x,y=>({...y,back:[...(y.back||[]),{id:crypto.randomUUID(),date:today,amount:amt}]}));advOpenId=null;play('coin');burst(286,70,['#4fa64a','#9be38f','#f2b632']);
        if(amt>=left){floatText('정산 완료! 💰','28','50');toast(`${x.place||'대신 결제'} 정산 완료! ${won(amt)} 받았어요`)}else toast(`${won(amt)} 받았어요 · 남은 ${won(left-amt)}`);render()};
      acts.append(inp,ok)}
    else if(!ppl&&(x.back||[]).length){const un=document.createElement('button');un.textContent='받음 취소';un.onclick=()=>{saveAdv(x,y=>({...y,back:[]}));advOpenId=null;toast('받음을 취소했어요');render()};acts.append(un)}
    const del=document.createElement('button');del.textContent='삭제';del.onclick=()=>{if(!del.dataset.c){del.dataset.c='1';del.textContent='정말?';del.className='danger';setTimeout(()=>{if(del.isConnected){delete del.dataset.c;del.textContent='삭제';del.className=''}},3000);return}
      const key=x.own?'ma':'a',m=M(x.p);m.paid={...(m.paid||{}),[key]:(m.paid?.[key]||[]).filter(y=>y.id!==x.id)};saveMonth(x.p);if(x.expId&&[...S.expenses,...S.mine].some(e=>e.id===x.expId)){S.expenses=S.expenses.filter(e=>e.id!==x.expId);S.mine=S.mine.filter(e=>e.id!==x.expId);dbOp({k:'del',t:'expenses',col:'id',val:x.expId})}advOpenId=null;toast('삭제했어요 (내 몫 지출도 함께)');render()};
    acts.append(del);r.append(dd,dot,t,a,acts);
    r.tabIndex=0;r.setAttribute('role','button');const tg=()=>{advOpenId=advOpenId===x.id?null:x.id;renderAdvList(own)};r.addEventListener('click',e=>{if(e.target.closest('button,input'))return;tg()});r.addEventListener('keydown',e=>{if(e.target===r&&(e.key==='Enter'||e.key===' ')){e.preventDefault();tg()}});
    L.appendChild(r)}}

/* ---------- installments (할부) ---------- */
const INST_RE=/^\[할부 (\d+)\/(\d+)\]\s*/;
function instOf(e){const m=INST_RE.exec(e.memo||'');return m?{k:+m[1],n:+m[2],g:String(e.id).slice(0,-2)}:null}
function addMonths(ds,k){const [y,m,d]=ds.split('-').map(Number);const t=new Date(y,m-1+k,1);const last=new Date(t.getFullYear(),t.getMonth()+1,0).getDate();return `${t.getFullYear()}-${pad(t.getMonth()+1)}-${pad(Math.min(d,last))}`}
let instN=1;
function setInst(n){instN=n;$('fInst').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.n===n)));instHint()}
function instHint(){const h=$('fInstHint'),amt=parseInt($('fAmt').value.replace(/[^0-9]/g,''),10)||0;h.hidden=instN<2;if(instN<2)return;
  if(!amt){h.textContent=`${instN}개월로 나눠서 이번 달부터 매달 장부에 자동으로 들어가요.`;return}
  const per=Math.round(amt/instN),first=amt-per*(instN-1);h.textContent=first===per?`매달 ${won(per)} × ${instN}개월로 나눠 등록해요.`:`이번 달 ${won(first)}, 다음 달부터 ${won(per)} × ${instN-1}개월로 나눠 등록해요.`}

/* ---------- husband pocket money (남편 용돈) ---------- */
const POCKET=300000; /* 남편용돈 월 예산 (사전 공제의 남편용돈과 같은 금액) */
const pocketOf=p=>S.pocket.filter(e=>periodOf(e.date)===p);
let bsub='main';try{bsub=localStorage.getItem('uri-bsub')==='pocket'?'pocket':'main'}catch(e){}
function setBsub(b){bsub=b;try{localStorage.setItem('uri-bsub',b)}catch(e){}document.querySelectorAll('.bsubtab').forEach(x=>x.setAttribute('aria-selected',String(x.dataset.b===b)));$('bMain').hidden=b!=='main';$('bPocket').hidden=b!=='pocket';if(loaded)render()}
document.querySelectorAll('.bsubtab').forEach(x=>x.onclick=()=>setBsub(x.dataset.b));
setBsub(bsub);
$('hpDate').value=today;
$('hpAmt').addEventListener('input',e=>{const n=parseInt(e.target.value.replace(/[^0-9]/g,''),10)||0;e.target.value=n?n.toLocaleString('ko-KR'):''});
$('hpForm').onsubmit=e=>{e.preventDefault();const amount=parseInt($('hpAmt').value.replace(/[^0-9]/g,''),10)||0;if(!amount){toast('금액을 입력해주세요');$('hpAmt').focus();return}
  const rec={id:crypto.randomUUID(),cat:'pocket',place:$('hpPlace').value.trim().slice(0,40),amount,method:'남편용돈',memo:$('hpMemo').value.trim().slice(0,60),date:$('hpDate').value||today};
  S.pocket.push({...rec,at:new Date().toISOString()});dbOp({k:'ins',t:'expenses',rows:rec});play('coin');
  const left=POCKET-pocketOf(ym).reduce((s,x)=>s+x.amount,0);toast(left>=0?`용돈에서 ${won(amount)} 썼어요 · 남은 용돈 ${won(left)}`:`용돈 ${won(-left)} 초과!`);if(left<0)setTimeout(()=>play('alert'),300);
  $('hpForm').reset();$('hpDate').value=today;render()};
function renderPocket(){if(role!=='boss')return;const list=pocketOf(ym).sort((a,b)=>(b.date+(b.at||'')).localeCompare(a.date+(a.at||''))),spent=list.reduce((s,x)=>s+x.amount,0),left=POCKET-spent;
  $('hpPeriod').textContent=periodLabel(ym,true)+' · 월 '+won(POCKET);const big=$('hpLeft');big.textContent=won(left);big.style.color=left<0?'var(--red)':'';
  setBar($('hpBar'),spent/POCKET,`${won(spent)} / ${won(POCKET)}`);
  const dl=daysLeftInPeriod();$('hpHint').textContent=left>0?`남은 ${dl}일 동안 하루 ${won(Math.floor(left/dl/100)*100)}씩 쓸 수 있어요. 용돈은 매 기간(25일) 새로 30만원으로 시작해요.`:left===0?'이번 기간 용돈을 다 썼어요.':`이번 기간 용돈을 ${won(-left)} 넘게 썼어요.`;
  const L=$('hpList');L.textContent='';$('hpCount').textContent=`${list.length}건 · ${won(spent)}`;
  if(!list.length){const e=document.createElement('div');e.className='empty';e.textContent='이번 기간에 쓴 용돈이 아직 없어요.';L.appendChild(e)}
  for(const x of list){const r=document.createElement('div');r.className='lrow';const dd=document.createElement('span');dd.className='d';dd.textContent=shortDate(x.date);const dot=document.createElement('span');dot.className='dot';dot.style.background='var(--blue)';
    const t=document.createElement('div');t.className='t';const b=document.createElement('b');b.textContent=x.place||'용돈 지출';const sp=document.createElement('span');sp.textContent='남편용돈'+(x.memo?' · '+x.memo:'');t.append(b,sp);
    const a=document.createElement('span');a.className='a';a.textContent=x.amount.toLocaleString('ko-KR');
    const acts=document.createElement('div');acts.className='acts';const del=document.createElement('button');del.textContent='삭제';
    del.onclick=()=>{S.pocket=S.pocket.filter(y=>y.id!==x.id);render();dbOp({k:'del',t:'expenses',col:'id',val:x.id});snack(`'${x.place||'용돈 지출'}' 삭제했어요`,()=>{S.pocket.push(x);dbOp({k:'ins',t:'expenses',rows:rowRec(x)})})};
    acts.append(del);r.append(dd,dot,t,a,acts);rowToggle(r);L.appendChild(r)}}

/* ---------- 살림탭: 공용 살림 / 내 용돈 ---------- */
let wsub='home';try{wsub=localStorage.getItem('uri-wsub')==='mine'?'mine':'home'}catch(e){}
function applyViews(){const t=appMode==='trip',boss=role==='boss';$('fab').hidden=t||boss||wsub==='mine';$('bossView').hidden=t||!boss;$('wsub').hidden=t||boss;$('wifeMain').hidden=t||boss||wsub==='mine';$('myPocket').hidden=t||boss||wsub!=='mine';
  document.querySelectorAll('#wsub .bsubtab').forEach(x=>x.setAttribute('aria-selected',String(x.dataset.w===wsub)))}
document.querySelectorAll('#wsub .bsubtab').forEach(x=>x.onclick=()=>{wsub=x.dataset.w;try{localStorage.setItem('uri-wsub',wsub)}catch(e){}applyViews();if(loaded)render()});
let mpKind='out',mpMethod=null,mpEdit=null,mpAll=false,mpOpen=null;
const MP_PLACES={out:['친구 모임','카페','선물','쇼핑'],dutch:['친구 모임','카페','맛집'],in:['용돈 받음','모아둔 돈','선물 받음']};
let mdN=4;
const mineBal=()=>S.mine.reduce((s,e)=>s+(e.cat==='mine.in'?e.amount:-e.amount),0);
function mpSetKind(k){mpKind=k;$('mpKind').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.k===k)));$('mpMethod').hidden=k==='in';$('mdBox').hidden=k!=='dutch';$('mpAmt').placeholder=k==='dutch'?'내가 결제한 전체 금액':'금액';if(!mpEdit)$('mpSave').textContent=k==='dutch'?'더치페이 기록':'기록하기';mdHint();
  $('mpPlace').placeholder=k==='in'?'어디서 생긴 돈? (예: 용돈 받음)':'어디서? (예: 친구 모임)';mpPlaces()}
let mpPlaceEdit=false;
const mpHidden=()=>{try{const v=JSON.parse(localStorage.getItem('uri-hide-mp'));return Array.isArray(v)?v:[]}catch(e){return []}};
const setMpHidden=v=>{try{localStorage.setItem('uri-hide-mp',JSON.stringify(v))}catch(e){}};
function mpPlaces(){const box=$('mpPlaces');box.textContent='';const cur=$('mpPlace').value.trim(),base=MP_PLACES[mpKind]||MP_PLACES.out,hid=mpHidden();
  const freq={};for(const e of S.mine.filter(e=>e.cat==='mine')){const p=(e.place||'').trim();if(p&&!base.includes(p))freq[p]=(freq[p]||0)+1}
  const recent=Object.entries(freq).filter(([p,n])=>n>=3&&!hid.includes(p)).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([p])=>p);
  for(const p of [...base.filter(x=>!hid.includes(x)),...recent]){const b=document.createElement('button');b.type='button';b.className=(base.includes(p)?'':'recent')+(mpPlaceEdit?' editing':'');b.setAttribute('aria-pressed',String(!mpPlaceEdit&&cur===p));
    if(mpPlaceEdit){b.textContent=p+' ✕';b.setAttribute('aria-label',`${p} 버튼 숨기기`);b.onclick=()=>{setMpHidden([...new Set([...mpHidden(),p])]);toast(`'${p}' 버튼을 숨겼어요`);mpPlaces()}}
    else{b.textContent=p;b.onclick=()=>{$('mpPlace').value=cur===p?'':p;mpPlaces();if(!$('mpAmt').value)$('mpAmt').focus()}}box.appendChild(b)}
  const ed=document.createElement('button');ed.type='button';ed.className='pedit';ed.textContent=mpPlaceEdit?'완료':'✏️';ed.setAttribute('aria-label',mpPlaceEdit?'편집 끝내기':'자주 쓰는 곳 편집');ed.onclick=()=>{mpPlaceEdit=!mpPlaceEdit;mpPlaces()};box.appendChild(ed);
  if(mpPlaceEdit&&hid.length){const rs=document.createElement('button');rs.type='button';rs.className='pedit';rs.textContent=`숨긴 것 되돌리기 (${hid.length})`;rs.onclick=()=>{setMpHidden([]);toast('숨긴 버튼을 다시 보이게 했어요');mpPlaces()};box.appendChild(rs)}}
function mpMethods(){const box=$('mpMethod');box.textContent='';if(!mpMethod)mpMethod=METHODS[0];for(const m of METHODS){const b=document.createElement('button');b.type='button';b.dataset.m=m;const mm=/^(.+)(\(.+\))$/.exec(m);if(mm){b.append(mm[1]);const sm=document.createElement('small');sm.textContent=mm[2];b.appendChild(sm)}else b.textContent=m;b.setAttribute('aria-pressed',String(mpMethod===m));b.onclick=()=>{mpMethod=m;mpMethods()};box.appendChild(b)}}
function mdHint(){$('mdNum').textContent=mdN+'명';const t=parseInt(($('mpAmt').value||'').replace(/[^0-9]/g,''),10)||0;if(!t){$('mdHintT').textContent=`전체 금액을 넣으면 ${mdN}명으로 나눠요.`;return}const mine=Math.round(t/mdN/10)*10;$('mdHintT').textContent=`내 몫 ${won(mine)} (내 용돈으로 기록) · 받을 돈 ${won(t-mine)}`}
$('mdMinus').onclick=()=>{mdN=Math.max(2,mdN-1);mdHint()};$('mdPlus').onclick=()=>{mdN=Math.min(20,mdN+1);mdHint()};$('mpAmt').addEventListener('input',()=>{if(mpKind==='dutch')mdHint()});
$('mpKind').onclick=e=>{const k=e.target.closest('button')?.dataset.k;if(k&&!mpEdit)mpSetKind(k)};
$('mpPlace').addEventListener('input',mpPlaces);$('mpDate').value=today;
$('mpAmt').addEventListener('input',e=>{const n=parseInt(e.target.value.replace(/[^0-9]/g,''),10)||0;e.target.value=n?n.toLocaleString('ko-KR'):''});
function mpReset(){mpEdit=null;$('mpForm').reset();$('mpDate').value=today;$('mpFormTitle').textContent='용돈 기록';$('mpSave').textContent='기록하기';$('mpCancel').hidden=true;mpSetKind(mpKind);mpMethods()}
$('mpCancel').onclick=()=>{mpReset();render()};
$('mpMore').onclick=()=>{mpAll=!mpAll;renderMine()};
$('mpForm').onsubmit=e=>{e.preventDefault();const amount=parseInt($('mpAmt').value.replace(/[^0-9]/g,''),10)||0;if(!amount){toast('금액을 넣어주세요');$('mpAmt').focus();return}
  if(mpKind==='dutch'&&!mpEdit){const mine=Math.round(amount/mdN/10)*10,date=$('mpDate').value||today,p=periodOf(date),place=$('mpPlace').value.trim().slice(0,40),memo=$('mpMemo').value.trim().slice(0,60),expId=crypto.randomUUID();
    const er={id:expId,cat:'mine',place,amount:mine,method:mpMethod,memo:`[더치페이] ${mdN}명 중 1${memo?' '+memo:''}`.slice(0,60),date};S.mine.push({...er,at:new Date().toISOString()});dbOp({k:'ins',t:'expenses',rows:er});
    const rec={id:crypto.randomUUID(),date,place,total:amount,mine,n:mdN,method:mpMethod,memo,expId,back:[],at:new Date().toISOString()};rec.people=advPeople(rec);
    const m=M(p);m.paid={...(m.paid||{})};m.paid.ma=[...(m.paid.ma||[]),rec];saveMonth(p);play('coin');toast(`더치페이 기록! 내 몫 ${won(mine)} · 받을 돈 ${won(amount-mine)}`);mpReset();render();return}
  const rec={cat:mpKind==='in'?'mine.in':'mine',place:$('mpPlace').value.trim().slice(0,40),amount,method:mpKind==='in'?'내 지갑':mpMethod,memo:$('mpMemo').value.trim().slice(0,60),date:$('mpDate').value||today};
  if(mpEdit){const x=S.mine.find(y=>y.id===mpEdit);if(x)Object.assign(x,rec);dbOp({k:'upd',t:'expenses',data:rec,col:'id',val:mpEdit},'수정했어요')}
  else{const id=crypto.randomUUID();S.mine.push({id,...rec,at:new Date().toISOString()});dbOp({k:'ins',t:'expenses',rows:{id,...rec}});play('coin');
    const mo=S.mine.filter(e=>e.cat==='mine'&&periodOf(e.date)===ym).reduce((s,e)=>s+e.amount,0);toast(`내 용돈으로 ${won(amount)} 썼어요 · 이번 달 ${won(mo)}`)}
  mpReset();render()};
function renderMine(){if(role==='boss'||wsub!=='mine'||appMode==='trip')return;if(!$('mpMethod').children.length){mpSetKind(mpKind);mpMethods()}
  const outs=S.mine.filter(e=>e.cat==='mine'),cur=outs.filter(e=>periodOf(e.date)===ym),sum=a=>a.reduce((s,e)=>s+e.amount,0),out=sum(cur),pv=ymShift(ym,-1),pout=sum(outs.filter(e=>periodOf(e.date)===pv));
  $('mpLeft').textContent=won(out);$('mpLeft').style.color='#b2457a';$('mpInfo').textContent=periodLabel(ym,true);
  {const top={};for(const e of cur){const k=e.place||'기타';top[k]=(top[k]||0)+e.amount}const t3=Object.entries(top).sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k,v])=>`${k} ${man(v)}`).join(', ');
   $('mpHint').textContent=outs.length?`${cur.length}건${t3?' · '+t3:''}${pout||outs.some(e=>periodOf(e.date)===pv)?` · 지난달 ${won(pout)}`:''}`:'친구 만나거나 내 돈으로 쓴 걸 적어두면 한 달에 얼마나 쓰는지 볼 수 있어요.'}
  const list=(mpAll?outs:cur).slice().sort((a,b)=>(b.date+(b.at||'')).localeCompare(a.date+(a.at||'')));$('mpCount').textContent=`${mpAll?'전체':'이번 달'} ${list.length}건`;$('mpMore').textContent=mpAll?'이번 달만 보기':'지난 기록도 보기';$('mpMore').hidden=!mpAll&&outs.length===cur.length;
  const L=$('mpList');L.textContent='';if(!list.length){const e=document.createElement('div');e.className='empty';e.textContent='아직 기록이 없어요.';L.appendChild(e)}
  for(const x of list){const isIn=x.cat==='mine.in',r=document.createElement('div');r.className='lrow'+(isIn?' plus':'')+(mpOpen===x.id?' open':'');const dd=document.createElement('span');dd.className='d';dd.textContent=shortDate(x.date);const dot=document.createElement('span');dot.className='dot';dot.style.background=isIn?'var(--green)':'#e07aa8';
    const t=document.createElement('div');t.className='t';const b=document.createElement('b');b.textContent=x.place||(isIn?'넣은 돈':'쓴 돈');const sp=document.createElement('span');sp.textContent=(isIn?'내 지갑에 넣음':x.method)+(x.memo?' · '+x.memo.replace(/^\[더치페이\] (\d+)명 중 1/,'🤝 더치페이 내 몫 ($1명)'):'');t.append(b,sp);
    const a=document.createElement('span');a.className='a'+(isIn?' pos':'');a.textContent=(isIn?'+':'')+x.amount.toLocaleString('ko-KR');
    const acts=document.createElement('div');acts.className='acts';const ed=document.createElement('button');ed.textContent='수정';ed.onclick=()=>{mpEdit=x.id;mpOpen=null;mpSetKind(isIn?'in':'out');mpMethod=isIn?mpMethod:x.method;mpMethods();$('mpDate').value=x.date;$('mpPlace').value=x.place||'';$('mpAmt').value=x.amount.toLocaleString('ko-KR');$('mpMemo').value=x.memo||'';mpPlaces();$('mpFormTitle').textContent='용돈 기록 수정';$('mpSave').textContent='수정 저장';$('mpCancel').hidden=false;$('mpForm').scrollIntoView({block:'center'});$('mpAmt').focus()};
    const del=document.createElement('button');del.textContent='삭제';del.onclick=()=>{S.mine=S.mine.filter(y=>y.id!==x.id);mpOpen=null;if(mpEdit===x.id)mpReset();dbOp({k:'del',t:'expenses',col:'id',val:x.id});render();snack(`'${x.place||'용돈 기록'}' 삭제했어요`,()=>{S.mine.push(x);dbOp({k:'ins',t:'expenses',rows:rowRec(x)})})};
    acts.append(ed,del);r.append(dd,dot,t,a,acts);r.tabIndex=0;r.setAttribute('role','button');const tg=()=>{mpOpen=mpOpen===x.id?null:x.id;renderMine()};r.addEventListener('click',e=>{if(e.target.closest('button'))return;tg()});r.addEventListener('keydown',e=>{if(e.target===r&&(e.key==='Enter'||e.key===' ')){e.preventDefault();tg()}});L.appendChild(r)}}

/* ---------- praise stamps (대표이사 칭찬 도장): months.paid.pr ---------- */
let praiseUntil=0,praiseMsg='';
const praises=()=>Object.keys(S.months).flatMap(p=>(S.months[p]?.paid?.pr)||[]);
function praisable(){const done=new Set(praises().map(x=>x.key)),out=[];
  for(const d of S.noSpend.filter(d=>periodOf(d)===ym).sort().reverse())if(!done.has('ns:'+d))out.push({key:'ns:'+d,label:`${+d.slice(5,7)}/${+d.slice(8)} 무지출 데이`});
  const pv=ymShift(ym,-1);if((S.months[pv]?.received||0)>0&&surplus(pv)>0&&!done.has('bk:'+pv))out.push({key:'bk:'+pv,label:`${periodLabel(pv,true)} 흑자 마감`});
  return out}
const seenPraise=()=>{try{const v=JSON.parse(localStorage.getItem('uri-praise-seen'));return Array.isArray(v)?v:[]}catch(e){return []}};
const markPraise=ids=>{try{localStorage.setItem('uri-praise-seen',JSON.stringify([...new Set([...seenPraise(),...ids])].slice(-500)))}catch(e){}};
function renderPraise(){const n=praises().length;$('praiseInfo').textContent=n?`🎖️ 대표이사 칭찬 도장 ${n}개 받았어요`:'';$('praiseInfo').hidden=!n;
  if(role!=='boss')return;const p=praisable();$('prCount').textContent=`누적 ${n}개`;$('prBtn').disabled=!p.length;
  $('prHint').textContent=p.length?`칭찬할 일: ${p[0].label}`+(p.length>1?` (외 ${p.length-1}건)`:'')+' · 누르면 아내 사무실에 폭죽이 터져요.':'아내가 무지출 데이를 달성하거나 지난 기간을 흑자로 마감하면 보낼 수 있어요.'}
$('prBtn').onclick=()=>{const p=praisable()[0];if(!p)return;const rec={id:crypto.randomUUID(),key:p.key,label:p.label,at:new Date().toISOString()};const m=M(ym);m.paid={...(m.paid||{})};m.paid.pr=[...(m.paid.pr||[]),rec];
  markPraise([rec.id]);saveMonth(ym);play('stamp');burst(330,60,['#d2402f','#f2b632']);toast(`칭찬 도장을 보냈어요! (${p.label})`);render()};
function fireworks(){play('fanfare');const sets=[['#ff4f7a','#ffd96a','#fff'],['#7fe3ff','#3f74c9','#fff'],['#4fa64a','#9be38f','#f2b632'],['#f2b632','#ffd96a','#e2733a']];
  for(let i=0;i<9;i++)setTimeout(()=>{const x=40+Math.random()*430,y=18+Math.random()*60;burst(x,y,sets[i%4]);burst(x+3,y+2,sets[(i+1)%4])},i*260);setTimeout(()=>play('fanfare'),1300)}
function checkPraise(){if(!loaded||role!=='wife'||curTab!=='office'||$('app').hidden||document.hidden)return;const seen=new Set(seenPraise()),fresh=praises().filter(x=>!seen.has(x.id));if(!fresh.length)return;
  markPraise(fresh.map(x=>x.id));const x=fresh[fresh.length-1];praiseMsg=/^bk:/.test(x.key)?'흑자 마감 최고!':'무지출 최고! 🎖️';praiseUntil=Date.now()+9000;fireworks();
  setTimeout(()=>toast(`대표이사 칭찬 도장 도착! (${x.label}) · 누적 ${praises().length}개`),400);setTimeout(()=>{if(loaded)render()},9200);drawScene();{const sc=$('scene');if(sc.scrollWidth>sc.clientWidth)sc.scrollTo({left:(sc.scrollWidth-sc.clientWidth)*.35,behavior:'smooth'})}}

/* ---------- rank (직급) & desk items ---------- */
const RANKS=[[1,'인턴'],[3,'사원'],[6,'대리'],[10,'과장'],[14,'본부장']];
const rankOf=lv=>[...RANKS].reverse().find(r=>lv>=r[0])||RANKS[0];
function checkRank(lv){const idx=RANKS.indexOf(rankOf(lv));let old=null;try{old=localStorage.getItem('uri-rank')}catch(e){}
  if(old===null||+old>idx){try{localStorage.setItem('uri-rank',String(idx))}catch(e){}return}
  if(idx>+old){try{localStorage.setItem('uri-rank',String(idx))}catch(e){}setTimeout(()=>{play('fanfare');burst(120,70,['#f2b632','#ffd96a','#fff']);toast(`승진! 「${RANKS[+old][1]}」 → 「${RANKS[idx][1]}」 (LV ${lv})`)},3400)}}
const PAL={k:'#1c1c1c',w:'#ffffff',r:'#d2402f',g:'#4fa64a',G:'#2f7d2b',b:'#8a5a2b',n:'#5d3b1a',y:'#f2b632',Y:'#ffe58a',s:'#9aa3b2',S:'#5b6373',p:'#f6b3c8',P:'#e0859f',o:'#e2733a',c:'#7fe3ff',B:'#3f74c9'};
function drawSprite(c,sp,x,y,u){sp.forEach((row,j)=>[...row].forEach((ch,i)=>{if(PAL[ch]){c.fillStyle=PAL[ch];c.fillRect(x+i*u,y+j*u,u,u)}}))}
const SP={
 mug:['.kkkk..','kwwwwkk','kwrrwk.k','kwrrwkk','kwwwwk.','.kkkk..'],
 plant:['..gGg..','.gGgGg.','gGgGgGg','.gGgGg.','..kGk..','.kooook','.kooook','..kkkk.'],
 coffee:['kkkkkkk','kSSSSSk','kSrSySk','kkkkkkk','kS.w.Sk','kSkwkSk','kSSSSSk','kkkkkkk'],
 frame:['kkkkkkkk','kbbbbbbk','kbccccbk','kbcppcbk','kbgppgbk','kbbbbbbk','kkkkkkkk'],
 plate:['kkkkkkkkk','kyYyYyYyk','kyyyyyyyk','kkkkkkkkk'],
 gem:['..kkk..','.kcwck.','kcwccck','kccccck','.kccck.','..kck..','...k...'],
 carrot:['..g.g..','...G...','..kok..','.koook.','.koook.','..kok..','..kok..','...k...'],
 pig:['.k...k.','kpppppk','kpkpkpk','kpPPPpk','kpppppk','.k.k.k.'],
 trophy:['kYyyyYk','kYyyyyk','.kyyyk.','..kyk..','..kyk..','.kkkkk.','.knnnk.'],
 lamp:['..kkkk.','.kYYYYk','kYYYYYk','kkkkkkk','...k...','...k...','..kkk..'],
};
const ITEMS=[
 {id:'mug',n:'머그컵',need:'LV 2 달성',sp:SP.mug,ok:lv=>lv>=2,desk:true},
 {id:'plant',n:'미니 화분',need:'LV 3 달성 (사원 승진)',sp:SP.plant,ok:lv=>lv>=3},
 {id:'coffee',n:'커피머신',need:'LV 5 달성',sp:SP.coffee,ok:lv=>lv>=5},
 {id:'frame',n:'가족 액자',need:'LV 7 달성',sp:SP.frame,ok:lv=>lv>=7},
 {id:'gem',n:'무지출 보석',need:'업적 「일주일 콤보」',sp:SP.gem,ok:(lv,g)=>g.has('c7')},
 {id:'carrot',n:'당근 인형',need:'업적 「중고왕」',sp:SP.carrot,ok:(lv,g)=>g.has('k10')},
 {id:'pig',n:'돼지저금통',need:'업적 「금고 100만」',sp:SP.pig,ok:(lv,g)=>g.has('v100')},
 {id:'plate',n:'과장 명패',need:'LV 10 달성 (과장 승진)',sp:SP.plate,ok:lv=>lv>=10},
 {id:'trophy',n:'황금 트로피',need:'LV 14 달성 (본부장 승진)',sp:SP.trophy,ok:lv=>lv>=14},
];
/* 사무실 그림(1024x275) 위에 그리는 장식: 책상 머그컵, 벽 진열 선반 아이템, 밤에는 책상 스탠드 */
function drawDeco(){const cv=$('deco'),c=cv.getContext('2d');c.clearRect(0,0,1024,275);if(!loaded)return;
  const a=achievements(),got=new Set(a.filter(x=>x.done).map(x=>x.id)),lv=Math.max(1,got.size),on=ITEMS.filter(it=>it.ok(lv,got));
  const shelf=on.filter(it=>!it.desk);
  if(shelf.length){const x0=378,y0=58,w=shelf.length*14+6;c.fillStyle='#1c1c1c';c.fillRect(x0-2,y0,w+4,6);c.fillStyle='#b9824a';c.fillRect(x0,y0,w,4);c.fillStyle='#8a5a2b';c.fillRect(x0,y0+3,w,1);c.fillStyle='#1c1c1c';c.fillRect(x0+4,y0+6,2,4);c.fillRect(x0+w-6,y0+6,2,4);
    shelf.forEach((it,i)=>{const u=it.sp[0].length>8?1:2;const sw=Math.max(...it.sp.map(r=>r.length))*u;drawSprite(c,it.sp,x0+4+i*14+Math.floor((12-Math.min(sw,12))/2),y0-it.sp.length*u,u)})}
  if(on.some(it=>it.desk))drawSprite(c,SP.mug,165,203,2);
  if($('stage').dataset.tod==='night')drawSprite(c,SP.lamp,284,214,2)}

/* ---------- time of day & payday ---------- */
const QS=new URLSearchParams(location.search);
function todNow(){const q=QS.get('tod');if(q==='day'||q==='eve'||q==='night')return q;const h=new Date().getHours();return h>=6&&h<19?'day':h<22&&h>=19?'eve':'night'}
const isPayday=()=>QS.get('payday')==='1'||[20,25].includes(new Date().getDate());
function applyTod(){const t=todNow(),st=$('stage');if(st.dataset.tod!==t){st.dataset.tod=t;drawDeco()}$('payTag').hidden=!isPayday()}
applyTod();setInterval(applyTod,60000);
setInterval(()=>{if(reduce||document.hidden||$('app').hidden||!isPayday())return;const t=performance.now();for(let i=0;i<2;i++)twinks.push({x:8+Math.random()*496,y:8+Math.random()*120,t0:t+i*180})},420);

/* ---------- 기간 마감 결산 ---------- */
function openClose(m){const C=$('closeBody');C.textContent='';const live=m===ym,st=vStart();
  const recv=S.months[m]?.received||0,inc=incMonth(m),fx=fxOf(m),sp=spentOf(m),adj=monthAdj(m),an=advNet(m),sur=surplus(m),pv=ymShift(m,-1),psp=spentOf(pv),hasPv=monthsList().includes(pv)&&exOf(pv).length;
  $('closeTitle').textContent=`${periodLabel(m,true)} ${live?'중간 점검':'결산'}`;
  const big=document.createElement('div');big.className='cbig';const bl=document.createElement('span');bl.textContent=live?'지금까지 남은 돈':'남은 돈';const bv=document.createElement('b');bv.className='px '+(sur<0?'neg':'pos');bv.textContent=(sur>0?'+':'')+won(sur);big.append(bl,bv);C.appendChild(big);
  const note=document.createElement('p');note.className='cnote';note.textContent=live?'기간이 끝나면 남은 돈이 금고로 들어가요.':m<st?'살아보기 기간이라 금고에는 안 들어갔어요.':sur>=0?`🪙 금고로 ${won(sur)} 이월! 지금 금고 ${won(vaultNow())}`:`금고에서 ${won(-sur)} 채웠어요. 지금 금고 ${won(vaultNow())}`;C.appendChild(note);
  const kv=document.createElement('div');kv.className='kv';const rows=[['받은 돈',recv],...(inc?[['부수입',inc]]:[]),['고정비',-fx],['변동비',-sp],...(adj?[[adj>0?'금고에서 보탬':'금고로 옮김',adj]]:[]),...(an?[['대신 결제 (받을 돈)',-an]]:[])];
  for(const [k,v] of rows){const a=document.createElement('div');a.textContent=k;const b=document.createElement('div');b.className='v';b.textContent=won(v);kv.append(a,b)}C.appendChild(kv);
  const facts=document.createElement('ul');facts.className='cfacts';const add=t=>{const li=document.createElement('li');li.textContent=t;facts.appendChild(li)};
  if(hasPv){const df=sp-psp;add(df===0?'변동비가 지난달과 같아요':`변동비가 지난달보다 ${man(Math.abs(df))} ${df<0?'줄었어요 👍':'늘었어요'}`)}
  const top=DEPTS.map(d=>({d,v:exOf(m).filter(e=>e.cat===d.id).reduce((s,e)=>s+e.amount,0)})).filter(x=>x.v).sort((a,b)=>b.v-a.v).slice(0,3);if(top.length)add('많이 쓴 부서: '+top.map(x=>`${x.d.n} ${man(x.v)}`).join(', '));
  const nsd=S.noSpend.filter(d=>periodOf(d)===m).length;add(`무지출 데이 ${nsd}일 💎`);
  const B=budgets(m),ids=Object.keys(B);if(ids.length){const ok=ids.filter(id=>deptSpent(m,id)<=B[id]).length;add(`부서 한도 ${ids.length}개 중 ${ok}개 지킴`)}
  C.appendChild(facts);$('closeOk').textContent=live?'닫기':'결산 도장 쾅!';$('closeOk').dataset.m=m;$('closeStamp').hidden=true;$('closeModal').hidden=false;$('closeOk').focus()}
$('closeOk').onclick=()=>{const m=$('closeOk').dataset.m;if(m===ym){$('closeModal').hidden=true;return}
  const st=$('closeStamp');st.hidden=false;st.classList.remove('thunk');void st.offsetWidth;st.classList.add('thunk');play('stamp');setTimeout(()=>{play('coin');burst(286,70,['#f2b632','#ffd96a'])},250);
  try{const c=localStorage.getItem('uri-closed');if(!c||c<m)localStorage.setItem('uri-closed',m)}catch(e){}setTimeout(()=>{$('closeModal').hidden=true},reduce?300:1100)};
$('closeModal').addEventListener('click',e=>{if(e.target===$('closeModal'))$('closeModal').hidden=true});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('closeModal').hidden)$('closeModal').hidden=true});
function checkClose(){const pv=ymShift(ym,-1);let c=null;try{c=localStorage.getItem('uri-closed')}catch(e){}
  if(c===null){try{localStorage.setItem('uri-closed',pv)}catch(e){}return}
  if(c<pv&&pv>=vStart()&&monthsList().includes(pv))setTimeout(()=>{openClose(pv);play('fanfare')},600)}

/* ---------- 월별 추이 그래프 ---------- */
let trendSel=null;
function renderTrend(){const box=$('trend');if(!box)return;box.textContent='';const ms=monthsList().filter(k=>k<=ym).slice(-6);
  if(ms.length<2){const e=document.createElement('p');e.className='empty';e.textContent='두 달 이상 쌓이면 월별 변화가 그래프로 보여요.';box.appendChild(e);$('trendInfo').textContent='';return}
  if(!trendSel||!ms.includes(trendSel))trendSel=ym;
  const data=ms.map(m=>({m,sp:spentOf(m),sur:surplus(m)})),mxS=Math.max(1,...data.map(d=>d.sp)),mxA=Math.max(1,...data.map(d=>Math.abs(d.sur)));
  const mk=(title,cls,fn)=>{const w=document.createElement('div');w.className='tchart '+cls;const h=document.createElement('b');h.className='tct';h.textContent=title;const plot=document.createElement('div');plot.className='tplot';
    for(const d of data){const col=document.createElement('button');col.type='button';col.className='tcol'+(d.m===trendSel?' sel':'')+(d.m===ym?' live':'');fn(col,d);
      const lb=document.createElement('span');lb.className='tlab';lb.textContent=`${+d.m.slice(5)}/25~`;col.appendChild(lb);
      col.setAttribute('aria-label',`${periodLabel(d.m,true)} 변동비 ${won(d.sp)}, 남은 돈 ${won(d.sur)}`);col.dataset.m=d.m;col.onclick=()=>trendPick(d.m);col.onmouseenter=()=>trendPick(d.m);col.onfocus=()=>trendPick(d.m);plot.appendChild(col)}
    w.append(h,plot);box.appendChild(w)};
  mk('월별 변동비','spend',(col,d)=>{const bar=document.createElement('i');bar.className='tbar';bar.style.height=Math.max(2,d.sp/mxS*100)+'%';col.appendChild(bar);if(d.sp===mxS||d.m===ym){const v=document.createElement('em');v.textContent=man(d.sp);v.style.bottom=`calc(${d.sp/mxS*100}% + 18px)`;col.appendChild(v)}});
  mk('월별 남은 돈 (+ 흑자 / − 적자)','sur',(col,d)=>{const bar=document.createElement('i');bar.className='tbar '+(d.sur<0?'neg':'pos');const hgt=Math.max(2,Math.abs(d.sur)/mxA*50);bar.style.height=hgt+'%';if(d.sur<0){bar.style.top='calc(50% - 9px)'}else{bar.style.bottom='calc(50% + 9px)'}col.appendChild(bar)});
  trendPick(trendSel)}
function trendPick(m){trendSel=m;document.querySelectorAll('#trend .tcol').forEach(c=>c.classList.toggle('sel',c.dataset.m===m));const sp=spentOf(m),sur=surplus(m);$('trendInfo').textContent=`${periodLabel(m,true)}${m===ym?' (진행 중)':''} · 변동비 ${won(sp)} · 남은 돈 ${sur>0?'+':''}${won(sur)}`}

/* ---------- 바텀 시트 (품의서 빠른 입력) ---------- */
/* 품의서는 변동비 탭에 그대로 있고, 다른 탭에서 ＋ 를 누르면 같은 입력칸을 바텀 시트로 옮겨 보여줌 */
function openSheet(){if(curTab==='var'&&appMode==='office'){$('formBox').scrollIntoView({behavior:reduce?'auto':'smooth',block:'start'});setTimeout(()=>$('fAmt').focus({preventScroll:true}),reduce?0:350);return}
  $('sheetBody').appendChild($('formBox'));$('sheet').hidden=false;document.body.classList.add('sheet-open');requestAnimationFrame(()=>$('sheet').classList.add('on'));setTimeout(()=>{if(!$('sheet').hidden)$('fAmt').focus({preventScroll:true})},180)}
function closeSheet(){if($('sheet').hidden)return;$('sheet').classList.remove('on');document.body.classList.remove('sheet-open');setTimeout(()=>{if(!$('sheet').classList.contains('on')){$('sheet').hidden=true;$('formAnchor').appendChild($('formBox'))}},reduce?0:200)}
$('fab').onclick=()=>openSheet();
$('sheetX').onclick=()=>{if(editId||editInc){endEdit();render()}else closeSheet()};
$('sheet').addEventListener('click',e=>{if(e.target===$('sheet'))$('sheetX').click()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('sheet').hidden)$('sheetX').click()});

/* ---------- 스낵바 (삭제 되돌리기) ---------- */
let snackT=0,snackUndo=null;
const rowRec=x=>({id:x.id,cat:x.cat,place:x.place||'',amount:x.amount,method:x.method,memo:x.memo||'',date:x.date});
function snack(msg,undo){$('snackMsg').textContent=msg;snackUndo=undo||null;$('snackUndo').hidden=!undo;$('snack').hidden=false;clearTimeout(snackT);snackT=setTimeout(()=>{$('snack').hidden=true;snackUndo=null},6000)}
$('snackUndo').onclick=()=>{const u=snackUndo;snackUndo=null;clearTimeout(snackT);$('snack').hidden=true;if(u){u();play('coin');toast('되돌렸어요');render()}};

/* ---------- 탭 배지 ---------- */
function dueDate(w){const m=/(\d{1,2})\s*일/.exec(w||'');if(!m)return null;const d=+m[1],[a]=periodRange(ym);const y=a.getFullYear(),mo=a.getMonth()+(d>=PAYDAY?0:1);const t=new Date(y,mo,d);return `${t.getFullYear()}-${pad(t.getMonth()+1)}-${pad(t.getDate())}`}
function renderBadges(){const set=(v,n,dot)=>{const t=document.querySelector(`.tab[data-v="${v}"]`);if(!t)return;let b=t.querySelector('.tbadge');if(!b){b=document.createElement('i');b.className='tbadge';b.setAttribute('aria-hidden','true');t.appendChild(b)}b.hidden=!n&&!dot;b.textContent=dot?'':String(n);b.classList.toggle('dot',!!dot)};
  const paid=M(ym).paid||{};set('office',FIXED.filter(f=>!paid[f.id]&&(dueDate(f.w)||'9999')<=today).length);
  set('var',allAdv().filter(x=>advLeft(x)>0).length);
  let c=null;try{c=localStorage.getItem('uri-closed')}catch(e){}const pv=ymShift(ym,-1);set('vault',0,c!==null&&c<pv&&pv>=vStart()&&monthsList().includes(pv))}

/* ---------- 날짜 칩 (오늘 / 어제) ---------- */
const yday=()=>{const t=new Date();t.setDate(t.getDate()-1);return `${t.getFullYear()}-${pad(t.getMonth()+1)}-${pad(t.getDate())}`};
function syncDchips(){document.querySelectorAll('.dchips').forEach(g=>{const v=$(g.dataset.for).value;g.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(v===(b.dataset.d==='0'?today:yday()))))})}
document.querySelectorAll('.dchips').forEach(g=>{g.onclick=e=>{const b=e.target.closest('button');if(!b)return;$(g.dataset.for).value=b.dataset.d==='0'?today:yday();syncDchips()};$(g.dataset.for).addEventListener('input',syncDchips);$(g.dataset.for).addEventListener('change',syncDchips)});
setInterval(syncDchips,3000);

/* ---------- 아코디언 (접고 펼치기, 이 기기에 기억) ---------- */
document.querySelectorAll('.accbtn').forEach(b=>{const k='uri-acc-'+b.dataset.acc,body=$(b.getAttribute('aria-controls'));let open=b.dataset.def!=='0';try{const v=localStorage.getItem(k);if(v!==null)open=v!=='0'}catch(e){}
  const apply=()=>{b.setAttribute('aria-expanded',String(open));body.hidden=!open;b.closest('.card').classList.toggle('accclosed',!open)};apply();
  b.onclick=()=>{open=!open;try{localStorage.setItem(k,open?'1':'0')}catch(e){}apply()}});

/* ---------- ledger search ---------- */
const shortDate=d=>(d.slice(0,4)!==today.slice(0,4)?d.slice(2,4)+'.':'')+`${+d.slice(5,7)}/${+d.slice(8)}`;
function searchHit(e,q){const d=DEPTS.find(x=>x.id===e.cat);
  const hay=[e.place,e.memo,e.method,e.inc?'부수입 '+(e.to==='vault'?'금고':'생활비'):d?.n,e.inc?'':d?.team,e.amount,e.date,`${+e.date.slice(5,7)}월`].join(' ').toLowerCase();
  return q.split(/\s+/).every(w=>{const n=w.replace(/[,원]/g,'');return hay.includes(w)||(n&&/^\d+$/.test(n)&&String(e.amount).includes(n))})}
$('lSearch').addEventListener('input',()=>render());
$('lSearchX').onclick=()=>{$('lSearch').value='';render();$('lSearch').focus()};

/* ---------- render ---------- */
function setBar(el,ratio,label,warnAt=.8){el.classList.toggle('over',ratio>1);el.classList.toggle('warn',ratio>=warnAt&&ratio<=1);el.querySelector('i').style.width=Math.min(100,ratio*100)+'%';el.querySelector('span').textContent=label}
/* ---------- 고정비 항목 수정 ---------- */
let fxDraft=null;
function fxEditOpen(){fxDraft=FIXED.map(f=>({...f}));$('fxEdit').hidden=false;$('fxEditBtn').hidden=true;$('oFx').hidden=true;fxEditRender()}
function fxEditRender(){const box=$('fxRowsEd');box.textContent='';
  fxDraft.forEach((f,i)=>{const r=document.createElement('div');r.className='fxed';
    const nm=document.createElement('input');nm.className='field';nm.value=f.n;nm.placeholder='항목 이름';nm.maxLength=20;nm.setAttribute('aria-label',`${i+1}번 항목 이름`);nm.oninput=()=>{f.n=nm.value};
    const du=document.createElement('input');du.className='field';du.value=f.w||'';du.placeholder='날짜';du.maxLength=12;du.setAttribute('aria-label',`${i+1}번 날짜`);du.oninput=()=>{f.w=du.value};
    const am=document.createElement('input');am.className='field';am.inputMode='numeric';am.value=f.a?f.a.toLocaleString('ko-KR'):'';am.placeholder='금액';am.setAttribute('aria-label',`${i+1}번 금액`);am.oninput=()=>{const n=parseInt(am.value.replace(/[^0-9]/g,''),10)||0;am.value=n?n.toLocaleString('ko-KR'):'';f.a=n;fxSum()};
    const up=document.createElement('button');up.type='button';up.textContent='▲';up.disabled=!i;up.setAttribute('aria-label','위로');up.onclick=()=>{[fxDraft[i-1],fxDraft[i]]=[fxDraft[i],fxDraft[i-1]];fxEditRender()};
    const del=document.createElement('button');del.type='button';del.textContent='🗑';del.setAttribute('aria-label',`${f.n||'항목'} 빼기`);del.onclick=()=>{fxDraft.splice(i,1);fxEditRender()};
    r.append(nm,du,am,up,del);box.appendChild(r)});fxSum()}
function fxSum(){const t=fxDraft.reduce((s,f)=>s+(f.a||0),0),d=t-fxTotal();$('fxEdSum').textContent=`합계 ${won(t)}`+(d?` (지금보다 ${d>0?'+':''}${won(d)})`:'')}
$('fxEditBtn').onclick=fxEditOpen;
$('fxAdd').onclick=()=>{fxDraft.push({id:null,n:'',w:'',a:0});fxEditRender();const ins=$('fxRowsEd').querySelectorAll('.fxed');ins[ins.length-1].querySelector('input').focus()};
$('fxCancel').onclick=()=>{fxDraft=null;$('fxEdit').hidden=true;$('fxEditBtn').hidden=false;$('oFx').hidden=false};
$('fxSave').onclick=()=>{const rows=fxDraft.filter(f=>f.n.trim()||f.a);if(rows.some(f=>!f.n.trim())){toast('항목 이름을 넣어주세요');return}if(rows.some(f=>!f.a)){toast('금액을 넣어주세요');return}
  const old=FIXED,oldTotal=fxTotal();
  /* 지난 기간은 지금까지의 고정비 합계를 기록해둬서 금고·월별 정산이 바뀌지 않게 */
  for(const p of monthsList().filter(k=>k<ym))if(typeof S.months[p]?.paid?.fxt!=='number'){const m=M(p);m.paid={...(m.paid||{}),fxt:oldTotal};saveMonth(p)}
  rows.forEach((f,i)=>{f.n=f.n.trim().slice(0,20);f.w=(f.w||'').trim().slice(0,12);const sort=i+1;
    if(!f.id){f.id='f'+crypto.randomUUID().slice(0,8);dbOp({k:'ins',t:'fixed_items',rows:{id:f.id,name:f.n,due:f.w,amount:f.a,sort,active:true}})}
    else{const o=old.find(x=>x.id===f.id),oi=old.indexOf(o);if(!o||o.n!==f.n||o.w!==f.w||o.a!==f.a||oi!==i)dbOp({k:'upd',t:'fixed_items',noTs:true,data:{name:f.n,due:f.w,amount:f.a,sort,active:true},col:'id',val:f.id})}});
  for(const o of old)if(!rows.some(f=>f.id===o.id))dbOp({k:'upd',t:'fixed_items',noTs:true,data:{active:false},col:'id',val:o.id});
  FIXED=rows.map(f=>({id:f.id,n:f.n,w:f.w,a:f.a}));fxDraft=null;$('fxEdit').hidden=true;$('fxEditBtn').hidden=false;$('oFx').hidden=false;play('stamp');toast('고정비 항목을 저장했어요');render()};
function fxRows(el){
  el.textContent='';const paid=M(ym).paid||{};
  for(const f of FIXED){const b=document.createElement('button');b.type='button';b.className='fxrow'+(paid[f.id]?' done':'');
    const box=document.createElement('span');box.className='box';box.textContent=paid[f.id]?'✓':'';
    const nm=document.createElement('span');nm.className='nm';nm.textContent=f.n;if(f.w){const s=document.createElement('small');s.textContent=f.w;nm.appendChild(s)}
    const am=document.createElement('span');am.className='am';am.textContent=f.a.toLocaleString('ko-KR');
    const st=document.createElement('span');st.className='stamp';st.textContent=paid[f.id]?'결재 완료':'결재 대기';
    b.append(box,nm,am,st);b.setAttribute('aria-pressed',String(!!paid[f.id]));b.setAttribute('aria-label',`${f.n} ${f.a}원 ${paid[f.id]?'결재 완료':'결재 대기'}`);
    b.onclick=()=>{const m=M(ym);m.paid={...(m.paid||{}),[f.id]:!m.paid?.[f.id]};saveMonth(ym);if(m.paid[f.id]){play('stamp');if(FIXED.length&&FIXED.every(x=>m.paid[x.id])){setTimeout(()=>play('fanfare'),250);toast('고정비 올 클리어!')}}render()};
    el.appendChild(b)}
}
function renderHud(){
  {const A=achievements(),got=A.filter(x=>x.done).length,lv=Math.max(1,got);$('lv').textContent=lv;$('rank').textContent=rankOf(lv)[1];const xb=$('xp');xb.textContent='';for(let i=0;i<A.length;i++){const k=document.createElement('i');if(i<got)k.className='on';xb.appendChild(k)}}
  const spent=spentOf(ym),[pa,pb]=periodRange(ym),total=Math.round((pb-pa)/864e5)+1,elapsed=Math.max(1,Math.floor((new Date(now.getFullYear(),now.getMonth(),now.getDate())-pa)/864e5)+1);/* 재무 상태: 이번 기간 쓸 수 있는 돈(받은 돈−고정비+부수입±금고) 대비 지금까지 쓴 돈. 하루치 여유를 둬서 기간 초반에 한 번 쓴 걸로 '주의'가 뜨지 않게 함. 대신 결제의 남의 몫은 쓴 돈이 아님 */
  const B=spendBudget(),pace=B>0?spent/(B*(elapsed+1)/total):spent>0?9:0;
  const st=pace<=.9?['good','양호 (잘 아끼고 있어요)']:pace<=1.1?['mid','보통 (페이스 유지!)']:['bad','주의 (예산 관리가 시급합니다!)'];
  $('status').innerHTML='재무 상태: <em></em>';const em=$('status').querySelector('em');em.className=st[0];em.textContent=st[1];
  $('hudVault').textContent=Math.round(vaultNow()/1000).toLocaleString('ko-KR')+'K';$('hudGem').textContent=nsStats().count;
  $('soundBtn').textContent=S.sound?'소리 ON':'소리 OFF';$('soundBtn').setAttribute('aria-pressed',String(S.sound));
}
function render(){
  renderHud();
  const paid=M(ym).paid||{};const done=FIXED.filter(f=>paid[f.id]).length;
  {fxRows($('oFx'));$('oFxCount').textContent=`${done}/${FIXED.length} 완료`;setBar($('oFxBar'),FIXED.length?done/FIXED.length:0,`${done}/${FIXED.length} 완료`,2)}
  // money
  const recv=M(ym).received||0,spent=spentOf(ym),reserved=fxTotal()-paidSum(ym),carry=vaultNow(),adj=monthAdj(ym),inc=incMonth(ym);
  const avail=surplus(ym);
  $('oMonth').textContent=periodLabel(ym);$('recvPeriod').textContent=periodLabel(ym)+' 살림';
  const kv=(el,rows)=>{el.textContent='';for(const [k,v,cls] of rows){const a=document.createElement('div');a.textContent=k;const b=document.createElement('div');b.className='v '+(cls||'');b.textContent=won(v);if(cls&&cls.includes('t'))a.className='t';el.append(a,b)}};
  const an=advNet(ym);kv($('oKv'),[['받은 돈',recv],...(inc?[['부수입 (생활비에 더함)',inc,'pos']]:[]),['고정비 (예약금 포함)',-fxTotal()],['쓴 돈',-spent],...(an?[[an>0?'대신 결제 (받을 돈)':'대신 결제 정산 받음',-an,an>0?'':'pos']]:[]),...(adj?[[adj>0?'금고에서 보탬':'금고로 옮김',adj]]:[]),['이번 달 남은 돈',avail,'t '+(avail<0?'neg':'pos')]]);
  {const B=spendBudget();setBar($('oVarBar'),B>0?spent/B:1,(M(ym).received||0)>0?`${man(spent)} / ${man(B)} (${B>0?Math.round(spent/B*100):0}%)`:`${won(spent)} / 목표 100~120만`)}
  kv($('fKv'),[['받은 돈',recv],['결재 완료 고정비',-paidSum(ym)],['예약금 (결재 대기)',-reserved],['변동비로 쓸 수 있는 돈',recv-fxTotal(),'t '+(recv-fxTotal()<0?'neg':'pos')]]);
  if(document.activeElement!==$('recvIn'))$('recvIn').value=recv?recv.toLocaleString('ko-KR'):'';
  deptGrid($('oDepts'),id=>{selDept=id;if(kind!=='exp')setKind('exp');render();openSheet()},null);
  deptGrid($('fDepts'),id=>{selDept=id;render()},selDept);
  const ns=nsStats();$('nsCount').textContent=ns.count;$('nsCombo').textContent=ns.combo;
  const spentToday=S.expenses.some(e=>e.date===today);$('noSpendBtn').disabled=spentToday||S.noSpend.includes(today);$('noSpendBtn').textContent=S.noSpend.includes(today)?'오늘 무지출 달성 중':spentToday?'오늘은 지출이 있어요':'오늘 무지출 데이 선언';
  // chart
  const ex=exOf(vm);const tot=ex.reduce((s,e)=>s+e.amount,0);$('chartTotal').textContent=`합계 ${won(tot)}`;
  {const ms=monthsList(),lab=periodLabel(vm,true)+(vm===ym?' (이번 달)':vm>ym?' (할부 예정)':' (지난 기록)'),last=ms[ms.length-1]>ym?ms[ms.length-1]:ym;document.querySelectorAll('[data-plabel]').forEach(e=>e.textContent=lab);document.querySelectorAll('[data-pprev]').forEach(e=>e.disabled=vm<=ms[0]);document.querySelectorAll('[data-pnext]').forEach(e=>e.disabled=vm>=last)}
  const B=budgets(vm),pv=ymShift(vm,-1),pex=exOf(pv),K=v=>Math.round(v/1000)+'K';
  const ch=$('chart');ch.textContent='';const sums=DEPTS.map(d=>({d,v:ex.filter(e=>e.cat===d.id).reduce((s,e)=>s+e.amount,0),pv:pex.filter(e=>e.cat===d.id).reduce((s,e)=>s+e.amount,0),lim:B[d.id]||0})).sort((a,b)=>b.v-a.v);const mx=Math.max(1,...sums.map(s=>s.v));
  for(const {d,v,pv:pvv,lim} of sums){const r=document.createElement('div');r.className='crow';const n=document.createElement('span');n.textContent=d.n;const bar=document.createElement('div');bar.className='bar';const i=document.createElement('i');
    const ratio=lim?v/lim:0;i.style.width=(lim?Math.min(100,ratio*100):v/mx*100)+'%';i.style.background=lim&&ratio>1?'var(--red)':d.c;if(lim)bar.classList.add('lim');bar.appendChild(i);
    const val=document.createElement('span');val.className='v'+(lim&&ratio>1?' neg':'');val.textContent=lim?`${K(v)}/${K(lim)}`:v?`${K(v)} · ${tot?Math.round(v/tot*100):0}%`:'-';r.append(n,bar,val);
    const notes=[];if(lim)notes.push(ratio>1?`한도 ${man(v-lim)} 초과`:`한도의 ${Math.round(ratio*100)}% · ${man(lim-v)} 남음`);
    if(pex.length&&(v||pvv)){const df=v-pvv;notes.push(df===0?'지난달과 같음':`지난달보다 ${df>0?'▲':'▼'}${man(Math.abs(df))}`)}
    if(notes.length){const m=document.createElement('small');m.className='cmeta'+(lim&&ratio>1?' neg':lim&&ratio>=.8?' warn':'');m.textContent=notes.join(' · ');r.appendChild(m)}
    ch.appendChild(r)}
  renderCal(ex);
  // ledger
  const L=$('ledger');L.textContent='';const q=$('lSearch').value.trim().toLowerCase();$('lSearchX').hidden=!q;
  const pool=q?[...S.expenses,...allInc().map(x=>({...x,inc:true}))]:[...ex,...incOf(vm).map(x=>({...x,inc:true,p:vm}))];
  const sorted=pool.filter(e=>!q||searchHit(e,q)).sort((a,b)=>(b.date+(b.at||'')).localeCompare(a.date+(a.at||'')));
  if(q){const sp=sorted.filter(e=>!e.inc).reduce((s,e)=>s+e.amount,0),it=sorted.filter(e=>e.inc).reduce((s,e)=>s+e.amount,0);
    $('ledgerCount').textContent=`검색 ${sorted.length}건`;$('lSearchSum').hidden=!sorted.length;$('lSearchSum').textContent='전체 기간에서 찾았어요'+(sp||!it?` · 지출 합계 ${won(sp)}`:'')+(it?` · 부수입 합계 +${won(it)}`:'')}
  else{$('lSearchSum').hidden=true;const it=incAll(vm);$('ledgerCount').textContent=`${sorted.length}건`+(it?` · 부수입 +${it.toLocaleString('ko-KR')}`:'')}
  if(!sorted.length){const e=document.createElement('div');e.className='empty';e.textContent=q?'검색 결과가 없어요. 다른 단어로 찾아보세요.':vm===ym?'이번 달 결재 내역이 없어요. 위에서 품의서를 올려보세요.':'이 기간에는 결재 내역이 없어요.';L.appendChild(e)}
  for(const e of sorted){if(e.inc){L.appendChild(incRow(e));continue}const d=DEPTS.find(x=>x.id===e.cat)||DEPTS[9];const r=document.createElement('div');r.className='lrow';
    const dd=document.createElement('span');dd.className='d';dd.textContent=shortDate(e.date);
    const dot=document.createElement('span');dot.className='dot';dot.style.background=d.c;
    const it=instOf(e),memo=(it?e.memo.replace(INST_RE,'').trim():e.memo||'').replace(/^\[대신결제\]\s*/,'');const t=document.createElement('div');t.className='t';const b=document.createElement('b');b.textContent=e.place||d.n;if(it){const tg=document.createElement('i');tg.className='itag';tg.textContent=`할부 ${it.k}/${it.n}`;b.append(' ',tg)}if(/^\[대신결제\]/.test(e.memo||'')){const tg=document.createElement('i');tg.className='itag adv';tg.textContent='🤝 대신결제';b.append(' ',tg)}const s=document.createElement('span');s.textContent=`${d.n} · ${e.method}${memo?' · '+memo:''}`;t.append(b,s);
    const a=document.createElement('span');a.className='a';a.textContent=e.amount.toLocaleString('ko-KR');
    const acts=document.createElement('div');acts.className='acts';const ed=document.createElement('button');ed.textContent='수정';ed.onclick=()=>startEdit(e);const del=document.createElement('button');del.textContent='삭제';
    del.onclick=()=>{S.expenses=S.expenses.filter(x=>x.id!==e.id);render();dbOp({k:'del',t:'expenses',col:'id',val:e.id});snack(`'${e.place||'지출'}' 삭제했어요`,()=>{S.expenses.push(e);dbOp({k:'ins',t:'expenses',rows:rowRec(e)})})};
    acts.append(ed,del);
    if(it){const all=document.createElement('button');all.textContent='할부 전체 삭제';all.onclick=()=>{if(!all.dataset.c){all.dataset.c='1';all.textContent=`${it.n}건 모두 삭제?`;all.className='danger';setTimeout(()=>{if(all.isConnected){delete all.dataset.c;all.textContent='할부 전체 삭제';all.className=''}},3000);return}
      const ids=S.expenses.filter(x=>{const y=instOf(x);return y&&y.g===it.g&&y.n===it.n}).map(x=>x.id);S.expenses=S.expenses.filter(x=>!ids.includes(x.id));render();(ids.forEach(id=>dbOp({k:'del',t:'expenses',col:'id',val:id})),toast(`할부 ${ids.length}건을 삭제했어요`))};acts.append(all)}
    r.append(dd,dot,t,a,acts);rowToggle(r);L.appendChild(r)}
  // vault
  $('vaultBig').textContent=won(carry);
  const H=$('hist');H.textContent='';
  for(const m of monthsList().filter(k=>k<=ym).reverse()){const sp=surplus(m),im=incMonth(m);const r=document.createElement('div');r.className='hrow';const t=document.createElement('div');t.className='t';
    const b=document.createElement('b');b.textContent=periodLabel(m,true)+(m===ym?' (진행 중)':'')+(m<vStart()?' · 살아보기 (금고 제외)':'');const sub=document.createElement('span');sub.textContent=`받은 돈 ${man(S.months[m]?.received||0)}${im?` · 부수입 +${man(im)}`:''} · 고정비 ${man(-fxOf(m))} · 변동비 ${man(-spentOf(m))}${monthAdj(m)?` · 금고 ${monthAdj(m)>0?'+':''}${man(monthAdj(m))}`:''}`;t.append(b,sub);
    const a=document.createElement('span');a.className='a '+(sp<0?'neg':'pos');a.textContent=won(sp);r.append(t,a);r.tabIndex=0;r.setAttribute('role','button');r.onclick=()=>openClose(m);r.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openClose(m)}};H.appendChild(r)}
  drawSafe();
  $('fMethod').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(!$('fMethodCustom').value.trim()&&b.dataset.m===method)));
  if(role==='boss')renderBoss();
  renderPlaces();renderPay();renderVault();renderDaily(avail);checkAch();renderPocket();renderPraise();renderAdv();renderTrip();renderTrend();fillPdfPick();renderMine();renderBadges();checkPraise();drawDeco();
  drawScene();
}
function drawSafe(){const c=$('safeCv').getContext('2d');c.clearRect(0,0,40,40);c.fillStyle='#4b5262';c.fillRect(4,4,32,32);c.fillStyle='#6b7385';c.fillRect(6,6,28,28);c.fillStyle='#c9c9c9';c.fillRect(16,14,8,8);c.fillStyle='#888';c.fillRect(19,12,2,12);const n=Math.max(0,Math.min(12,Math.floor(vaultNow()/80000)));for(let i=0;i<n;i++){c.fillStyle='#f2b632';c.fillRect(8+(i%4)*6,32-Math.floor(i/4)*3,5,3)}}

/* ---------- daily recommended budget ---------- */
function daysLeftInPeriod(){const [,end]=periodRange(ym);const t=new Date(now.getFullYear(),now.getMonth(),now.getDate());return Math.max(1,Math.round((end-t)/864e5)+1)}
function renderDaily(){const {todaySpent,dl,pool,per,left,pend}=dailyCalc();
  const [,end]=periodRange(ym);
  for(const el of document.querySelectorAll('[data-daily]')){el.textContent='';
    if(dl===1){const l=document.createElement('span');l.className='l';l.textContent='오늘이 이번 기간 마지막 날';const lf=surplus(ym);const b=document.createElement('b');b.textContent=won(Math.max(0,lf));if(lf<=0)b.className='zero';
      const sm=document.createElement('small');sm.textContent=(lf>0?`남은 돈 ${won(lf)}은 내일 금고로 이월돼요`:lf<0?`이번 달 ${won(-lf)} 초과 · 내일 금고에서 채워져요`:'남은 돈이 딱 0원이에요')+` · 오늘 쓴 돈 ${won(todaySpent)}`+(pend?` · 받을 돈 ${won(pend)} 따로 있음`:'');el.append(l,b,sm);continue}
    const l=document.createElement('span');l.className='l';l.textContent='오늘 하루 권장 예산';
    const b=document.createElement('b');b.textContent=won(per);if(per<=0)b.className='zero';
    const s=document.createElement('small');s.textContent=pool<=0?`남은 생활비가 없어요 · ${end.getMonth()+1}/${end.getDate()}까지 ${dl}일`:`${end.getMonth()+1}/${end.getDate()}까지 ${dl}일 남음 · 오늘 쓴 돈 ${won(todaySpent)} · ${left>=0?'오늘 남은 권장액 '+won(left):'오늘 권장보다 '+won(-left)+' 더 씀 (내일 권장액이 조금 줄어요)'}`+(pend?` · 받을 돈 ${won(pend)} 포함`:'');
    el.append(l,b,s)}}

/* ---------- PDF report ---------- */
function loadScript(src){return new Promise((res,rej)=>{if(window.html2pdf)return res();const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=rej;document.head.appendChild(s)})}
const esc=t=>String(t??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
/* 전체 내역 백업 PDF: 모든 기간 요약 + 기간별 장부 + 금고·대신 결제·여행·남편 용돈 */
function fullReportHTML(from,to){const W=v=>esc(won(v)),row=(cells,cls='')=>`<tr class="${cls}">${cells.map(([v,n])=>`<td class="${n?'n':''}">${v}</td>`).join('')}</tr>`;
  const all=monthsList().filter(k=>k<=ym);from=from||all[0];to=to||ym;const ms=all.filter(k=>k>=from&&k<=to),st=vStart(),inR=p=>p>=from&&p<=to,whole=from===all[0]&&to===ym;
  const [ra]=periodRange(from),[,rb]=periodRange(to),rl=`${ra.getFullYear()}.${ra.getMonth()+1}.${ra.getDate()} ~ ${rb.getFullYear()}.${rb.getMonth()+1}.${rb.getDate()}`;
  const nEx=S.expenses.filter(e=>inR(periodOf(e.date))).length;
  let o=`<div class="report"><h1>우리집 자산관리(주) ${whole?'전체 내역':'기간 내역'}</h1><div class="sub">${esc(rl)} · 작성 ${esc(new Date().toLocaleString('ko-KR'))} · 기간 ${ms.length}개 · 지출 ${nEx}건</div>`;
  {const sp=ms.reduce((t,m)=>t+spentOf(m),0),rc=ms.reduce((t,m)=>t+(S.months[m]?.received||0),0),sv=ms.reduce((t,m)=>t+surplus(m),0);o+=`<div class="grid"><div class="kpi"><span>받은 돈 합계</span><b>${W(rc)}</b></div><div class="kpi"><span>변동비 합계</span><b>${W(sp)}</b></div><div class="kpi"><span>남은 돈 합계</span><b>${W(sv)}</b></div><div class="kpi"><span>무지출 데이</span><b>${new Set(S.noSpend.filter(d=>inR(periodOf(d)))).size}일</b></div></div>`}
  o+=`<p class="sub">지금 이월 금고: ${W(vaultNow())}</p>`;
  o+=`<h3>기간별 요약</h3><table><tr><th>기간</th><th class="n">받은 돈</th><th class="n">부수입</th><th class="n">고정비</th><th class="n">변동비</th><th class="n">남은 돈</th></tr>`;
  for(const m of [...ms].reverse())o+=row([[esc(periodLabel(m,true))+(m===ym?' (진행 중)':'')+(m<st?' · 살아보기':'')],[W(S.months[m]?.received||0),1],[W(incMonth(m)),1],[W(-fxOf(m)),1],[W(-spentOf(m)),1],[W(surplus(m)),1]]);
  o+='</table>';
  for(const m of [...ms].reverse()){const ex=exOf(m).sort((a,b)=>a.date.localeCompare(b.date)),inc=incOf(m),adv=advOf(m);if(!ex.length&&!inc.length&&!adv.length)continue;
    o+=`<h3>${esc(periodLabel(m))} 장부 · ${ex.length}건 · ${W(spentOf(m))}</h3><table><tr><th>날짜</th><th>사용처</th><th>부서</th><th>결제수단</th><th>메모</th><th class="n">금액</th></tr>`;
    for(const e of ex){const d=DEPTS.find(x=>x.id===e.cat)||DEPTS[9];o+=row([[esc(e.date.slice(5))],[esc(e.place)],[esc(d.n)],[esc(e.method)],[esc(e.memo)],[esc(e.amount.toLocaleString('ko-KR')),1]])}
    for(const x of inc)o+=row([[esc(x.date.slice(5))],[esc(x.place)],['부수입'],[x.to==='vault'?'금고로':'생활비로'],[esc(x.memo)],['+'+esc(x.amount.toLocaleString('ko-KR')),1]]);
    for(const x of adv)o+=row([[esc(x.date.slice(5))],[esc(x.place)],['대신 결제'],[esc(x.method)],[`전체 ${esc(x.total.toLocaleString('ko-KR'))} · 내 몫 ${esc(x.mine.toLocaleString('ko-KR'))}${advLeft(x)?` · 받을 돈 ${esc(advLeft(x).toLocaleString('ko-KR'))}`:' · 정산 완료'}`],[esc(advOthers(x).toLocaleString('ko-KR')),1]]);
    o+='</table>'}
  const mv=allMoves().filter(x=>x.p>=st&&inR(x.p)).sort((a,b)=>a.date.localeCompare(b.date));
  if(mv.length){o+=`<h3>금고 입출금</h3><table><tr><th>날짜</th><th>구분</th><th>메모</th><th class="n">금액</th></tr>`+mv.map(x=>row([[esc(x.date)],[x.fix?'잔액 맞추기':x.type==='out'?'꺼냄':'채움'],[esc(x.memo)],[(x.type==='out'?'-':'+')+esc(x.amount.toLocaleString('ko-KR')),1]])).join('')+'</table>'}
  const trips=allTrips().filter(t=>inR(periodOf(t.start))||inR(periodOf(t.end))).sort((a,b)=>a.start.localeCompare(b.start));
  if(trips.length){o+=`<h3>여행</h3><table><tr><th>여행</th><th>날짜</th><th>여행지</th><th class="n">예산</th><th class="n">쓴 돈</th></tr>`+trips.map(t=>row([[esc(t.name)],[esc(t.start+' ~ '+t.end.slice(5))],[esc((t.abroad?'해외 · ':'국내 · ')+(t.dest||''))],[t.budget?W(t.budget):'-',1],[W(tripSpent(t.id)),1]])).join('')+'</table>';
    for(const t of trips){const ex=S.tripEx.filter(e=>e.tid===t.id).sort((a,b)=>a.date.localeCompare(b.date));if(!ex.length)continue;o+=`<h3>✈ ${esc(t.name)} 지출</h3><table><tr><th>날짜</th><th>사용처</th><th>분류</th><th>결제수단</th><th>메모</th><th class="n">금액</th></tr>`+ex.map(e=>row([[esc(e.date.slice(5))],[esc(e.place)],[esc(((TSUB.find(x=>x[0]===e.sub)||TSUB[5])[1]).replace(/^\S+\s/,''))],[esc(e.method)],[esc(e.memo)],[esc(e.amount.toLocaleString('ko-KR')),1]])).join('')+'</table>'}}
  {const mn=S.mine.filter(e=>inR(periodOf(e.date))).sort((a,b)=>a.date.localeCompare(b.date));if(mn.length)o+=`<h3>내 용돈 지갑</h3><table><tr><th>날짜</th><th>어디서</th><th>구분</th><th>메모</th><th class="n">금액</th></tr>`+mn.map(e=>row([[esc(e.date)],[esc(e.place)],[e.cat==='mine.in'?'넣음':esc(e.method)],[esc(e.memo)],[(e.cat==='mine.in'?'+':'-')+esc(e.amount.toLocaleString('ko-KR')),1]])).join('')+'</table>'}
  {const pk=S.pocket.filter(e=>inR(periodOf(e.date)));if(pk.length)o+=`<h3>남편 용돈 지출</h3><table><tr><th>날짜</th><th>사용처</th><th>메모</th><th class="n">금액</th></tr>`+[...pk].sort((a,b)=>a.date.localeCompare(b.date)).map(e=>row([[esc(e.date)],[esc(e.place)],[esc(e.memo)],[esc(e.amount.toLocaleString('ko-KR')),1]])).join('')+'</table>'}
  return o+'</div>'}
function reportHTML(){
  const recv=M(ym).received||0,ex=exOf(ym),spent=spentOf(ym),adj=monthAdj(ym),left=surplus(ym),paid=M(ym).paid||{},h=paid.h||{},inc=incMonth(ym),incs=incOf(ym);
  const row=(cells,cls='')=>`<tr class="${cls}">${cells.map(([v,n])=>`<td class="${n?'n':''}">${v}</td>`).join('')}</tr>`;
  const W=v=>esc(won(v));
  let o=`<div class="report"><h1>우리집 자산관리(주) 월간 리포트</h1><div class="sub">${esc(periodLabel(ym))} · 작성 ${esc(new Date().toLocaleString('ko-KR'))}</div>`;
  o+=`<div class="grid">${[['받은 돈',recv],...(inc?[['부수입 (생활비)',inc]]:[]),['고정비',-fxTotal()],['변동비',-spent],...(adj?[[adj>0?'금고에서 보탬':'금고로 옮김',adj]]:[]),['이번 기간 남은 돈',left],['이월 금고 잔액',vaultNow()]].map(([k,v])=>`<div class="kpi"><span>${esc(k)}</span><b class="${v<0?'neg':''}">${W(v)}</b></div>`).join('')}<div class="kpi"><span>무지출 데이</span><b>${nsStats().count}일</b></div><div class="kpi"><span>결재 건수</span><b>${ex.length}건</b></div></div>`;
  if(h.salary||h.bonus||h.extra){o+=`<h3>남편탭 (대표이사)</h3><table><tr><th>항목</th><th class="n">금액</th></tr>`;
    for(const [k,lab] of H_INC)if(h[k])o+=row([[esc(lab)+(h[k+'Ok']?' (입금 확인)':'')],[W(h[k]),1]]);
    o+=row([['사전 공제 합계'],[W(-H_DED_TOTAL),1]]);o+=row([['아내에게 보낸 생활비'+(h.sent?' (이월 완료)':' (미이체)')],[W(h.sent?h.sentAmount:hSend()),1]],'tot');o+='</table>'}
  o+=`<h3>고정비 결재 현황</h3><table><tr><th>항목</th><th>일정</th><th>상태</th><th class="n">금액</th></tr>`;
  for(const f of FIXED)o+=row([[esc(f.n)],[esc(f.w)],[paid[f.id]?'결재 완료':'<span class="neg">결재 대기</span>'],[W(f.a),1]]);
  o+=row([['합계'],[''],[`${FIXED.filter(f=>paid[f.id]).length}/${FIXED.length}`],[W(fxTotal()),1]],'tot')+'</table>';
  o+=`<h3>부서별 지출</h3><table><tr><th>부서</th><th class="n">건수</th><th class="n">비율</th><th class="n">금액</th></tr>`;
  for(const d of DEPTS){const it=ex.filter(e=>e.cat===d.id);if(!it.length)continue;const v=it.reduce((s,e)=>s+e.amount,0);o+=row([[esc(d.n+' ['+d.team+']')],[it.length,1],[(spent?Math.round(v/spent*100):0)+'%',1],[W(v),1]])}
  o+=row([['합계'],[ex.length,1],['100%',1],[W(spent),1]],'tot')+'</table>';
  const g={};for(const e of ex){const k=(e.method||'기타').trim()||'기타';g[k]=(g[k]||0)+e.amount}
  o+=`<h3>결제수단별</h3><table><tr><th>결제수단</th><th class="n">금액</th></tr>`+Object.entries(g).sort((a,b)=>b[1]-a[1]).map(([k,v])=>row([[esc(k)],[W(v),1]])).join('')+'</table>';
  if(incs.length){o+=`<h3>부수입</h3><table><tr><th>날짜</th><th>어디서</th><th>넣은 곳</th><th>메모</th><th class="n">금액</th></tr>`+[...incs].sort((a,b)=>a.date.localeCompare(b.date)).map(x=>row([[esc(x.date.slice(5))],[esc(x.place)],[x.to==='vault'?'금고':'생활비'],[esc(x.memo)],['+'+esc(x.amount.toLocaleString('ko-KR')),1]])).join('')+row([['합계'],[''],[''],[''],['+'+esc(incAll(ym).toLocaleString('ko-KR')),1]],'tot')+'</table>'}
  const mv=allMoves().filter(x=>x.p===ym);
  if(mv.length){o+=`<h3>금고 입출금</h3><table><tr><th>날짜</th><th>구분</th><th>메모</th><th class="n">금액</th></tr>`+mv.map(x=>row([[esc(x.date)],[x.type==='out'?'꺼냄':'채움'],[esc(x.memo)],[(x.type==='out'?'-':'+')+esc(x.amount.toLocaleString('ko-KR')),1]])).join('')+'</table>'}
  o+=`<h3>결재 장부</h3><table><tr><th>날짜</th><th>사용처</th><th>부서</th><th>결제수단</th><th>메모</th><th class="n">금액</th></tr>`;
  for(const e of [...ex].sort((a,b)=>a.date.localeCompare(b.date))){const d=DEPTS.find(x=>x.id===e.cat)||DEPTS[9];o+=row([[esc(e.date.slice(5))],[esc(e.place)],[esc(d.n)],[esc(e.method)],[esc(e.memo)],[esc(e.amount.toLocaleString('ko-KR')),1]])}
  return o+'</table></div>'}
async function savePdf(btn,html,name,okMsg){btn.disabled=true;toast('PDF를 만들고 있어요…');
  try{await loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js');
    const wrap=document.createElement('div');wrap.style.cssText='position:fixed;left:-10000px;top:0';wrap.innerHTML=html;document.body.appendChild(wrap);
    await window.html2pdf().set({margin:[8,8,8,8],filename:name,image:{type:'jpeg',quality:.92},html2canvas:{scale:2,useCORS:true,backgroundColor:'#ffffff'},jsPDF:{unit:'mm',format:'a4',orientation:'portrait'},pagebreak:{mode:['css','legacy'],avoid:['tr','.kpi','h3']}}).from(wrap.firstElementChild).save();
    wrap.remove();play('stamp');toast(okMsg)}
  catch(e){console.error(e);toast('PDF를 만들지 못했어요. 인터넷 연결을 확인해주세요')}
  finally{btn.disabled=false}}
function fillPdfPick(){const ms=monthsList().filter(k=>k<=ym);for(const [id,def] of [['pdfFrom',ms[0]],['pdfTo',ym]]){const el=$(id),cur=el.value;if(el.dataset.n===String(ms.length)&&cur)continue;el.textContent='';
    for(const m of ms){const o=document.createElement('option');o.value=m;o.textContent=periodLabel(m,true)+(m===ym?' 지금':'');el.appendChild(o)}el.value=ms.includes(cur)?cur:def;el.dataset.n=String(ms.length)}}
$('fullPdfBtn').onclick=()=>{let a=$('pdfFrom').value,b=$('pdfTo').value;if(a>b)[a,b]=[b,a];const all=monthsList().filter(k=>k<=ym),whole=a===all[0]&&b===ym;
  const nm=p=>{const [x]=periodRange(p);return `${x.getFullYear()}-${pad(x.getMonth()+1)}`};
  savePdf($('fullPdfBtn'),fullReportHTML(a,b),whole?`우리집가계부_전체내역_${today}.pdf`:a===b?`우리집가계부_${nm(a)}-25_기간.pdf`:`우리집가계부_${nm(a)}~${nm(b)}.pdf`,whole?'전체 내역 PDF를 저장했어요':'고른 기간 PDF를 저장했어요')};
$('pdfAll').onclick=()=>{const ms=monthsList().filter(k=>k<=ym);$('pdfFrom').value=ms[0];$('pdfTo').value=ym};
$('pdfThis').onclick=()=>{$('pdfFrom').value=ym;$('pdfTo').value=ym};
$('pdfBtn').onclick=async()=>{const b=$('pdfBtn');b.disabled=true;toast('리포트를 만들고 있어요…');
  try{await loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js');
    const wrap=document.createElement('div');wrap.style.cssText='position:fixed;left:-10000px;top:0';wrap.innerHTML=reportHTML();document.body.appendChild(wrap);
    const [a]=periodRange(ym);const name=`우리집가계부_${a.getFullYear()}-${pad(a.getMonth()+1)}-25_기간.pdf`;
    await window.html2pdf().set({margin:[8,8,8,8],filename:name,image:{type:'jpeg',quality:.95},html2canvas:{scale:2,useCORS:true,backgroundColor:'#ffffff'},jsPDF:{unit:'mm',format:'a4',orientation:'portrait'},pagebreak:{mode:['css','legacy'],avoid:['tr','.kpi']}}).from(wrap.firstElementChild).save();
    wrap.remove();play('stamp');toast('PDF 리포트를 저장했어요')}
  catch(e){console.error(e);toast('PDF를 만들지 못했어요. 인터넷 연결을 확인해주세요')}
  finally{b.disabled=false}};

/* ---------- vault in/out ---------- */
let vType='out',vMonth=true;
const V_KINDS={out:[[true,'이번 달 생활비에 보태기','생활비가 모자라서 금고 돈을 이번 달에 씀. 이번 달 남은 돈이 늘어나요.'],[false,'따로 쓰기 (큰 지출)','가전, 여행처럼 생활비와 별도로 금고 돈을 씀. 이번 달 생활비는 그대로예요.']],
  in:[[true,'이번 달 생활비에서 옮기기','이번 달 쓸 돈 일부를 미리 금고에 넣어둠. 이번 달 남은 돈이 줄어요.'],[false,'다른 돈 넣기','보너스, 축의금, 원래 있던 비상금처럼 생활비 밖의 돈을 넣음.']]};
function vKindRender(){const box=$('vKind');box.textContent='';for(const [m,label] of V_KINDS[vType]){const b=document.createElement('button');b.type='button';b.textContent=label;b.setAttribute('aria-pressed',String(vMonth===m));b.onclick=()=>{vMonth=m;vKindRender()};box.appendChild(b)}
  $('vKindHint').textContent=V_KINDS[vType].find(k=>k[0]===vMonth)[2]}
let vEdit=null;
/* t: 'out' 꺼내기, 'in' 채우기, 'fix' 잔액 맞추기. x 가 있으면 그 기록을 수정 */
function vOpen(t,x){vType=t;vEdit=x?{id:x.id,p:x.p,fix:!!x.fix}:null;vMonth=x?!!x.month:true;const fix=t==='fix';$('vForm').hidden=false;
  $('vFormTitle').textContent=x?'금고 기록 수정':fix?'금고 잔액 직접 맞추기':t==='out'?'금고에서 꺼내 쓰기':'금고 채우기';
  $('vSave').textContent=x?'수정 저장':fix?'잔액 맞추기':t==='out'?'꺼내기 기록':'채우기 기록';
  $('vAmt').placeholder=fix?'실제 금고 잔액':'금액';$('vAmt').value=x?x.amount.toLocaleString('ko-KR'):'';$('vMemo').value=x?x.memo||'':'';$('vDate').value=x?x.date:today;
  $('vKind').hidden=fix;$('vTypeSeg').hidden=!x;if(x)$('vTypeSeg').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.t===vType)));
  if(fix){$('vMemo').value='잔액 맞추기';vFixHint()}else vKindRender();$('vForm').scrollIntoView({block:'nearest'});$('vAmt').focus()}
function vFixHint(){const cur=vaultNow(),n=num($('vAmt').value),df=n-cur;$('vKindHint').textContent=`지금 앱의 금고 잔액은 ${won(cur)}이에요.`+($('vAmt').value?(df===0?' 이미 같아요.':` 차액 ${df>0?'+':''}${won(df)}을 ${df>0?'채움':'꺼냄'} 기록으로 남겨요. 생활비는 그대로예요.`):' 실제 잔액을 넣으면 차액만큼 맞춰줘요.')}
$('vTypeSeg').onclick=e=>{const t=e.target.closest('button')?.dataset.t;if(!t||!vEdit)return;vType=t;$('vTypeSeg').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.t===t)));vKindRender()};
$('vFixBtn').onclick=()=>vOpen('fix');
$('vOutBtn').onclick=()=>vOpen('out');$('vInBtn').onclick=()=>vOpen('in');$('vCancel').onclick=()=>{$('vForm').hidden=true;vEdit=null};
$('vAmt').addEventListener('input',e=>{const n=num(e.target.value);e.target.value=n?n.toLocaleString('ko-KR'):(vType==='fix'&&/0/.test(e.target.value)?'0':'');if(vType==='fix')vFixHint()});
$('vForm').onsubmit=e=>{e.preventDefault();let amount=num($('vAmt').value),type=vType,month=vMonth;
  if(type==='fix'){if(!$('vAmt').value.trim()){toast('실제 금고 잔액을 입력해주세요');return}const df=amount-vaultNow();if(!df){toast('이미 잔액이 같아요');$('vForm').hidden=true;return}type=df>0?'in':'out';amount=Math.abs(df);month=false}
  if(!amount){toast('금액을 입력해주세요');return}
  const date=$('vDate').value||today,p=periodOf(date),rec={id:vEdit?.id||crypto.randomUUID(),type,month,amount,date,memo:$('vMemo').value.trim().slice(0,40),...(vType==='fix'||vEdit?.fix?{fix:true}:{})};
  if(vEdit){const om=M(vEdit.p);om.paid={...(om.paid||{}),v:(om.paid?.v||[]).filter(y=>y.id!==vEdit.id)};if(vEdit.p!==p)saveMonth(vEdit.p)}
  const m=M(p);m.paid={...(m.paid||{})};m.paid.v=[...(m.paid.v||[]),rec];saveMonth(p);play('coin');burst(286,70,['#f2b632','#ffd96a']);
  toast(vEdit?'금고 기록을 수정했어요':vType==='fix'?`금고 잔액을 ${won(vaultNow())}으로 맞췄어요`:type==='out'?`금고에서 ${won(amount)} 꺼냈어요`:`금고에 ${won(amount)} 채웠어요`);vEdit=null;$('vForm').hidden=true;render()};
function renderVault(){const L=$('vList');L.textContent='';const st=vStart(),mv=[...allMoves(),...allInc().filter(x=>x.to==='vault').map(x=>({...x,type:'in',inc:true}))].filter(x=>x.p>=st).sort((a,b)=>(b.date+b.id).localeCompare(a.date+a.id));$('vCount').textContent=mv.length?`${mv.length}건`:'';
  if(!mv.length){const e=document.createElement('div');e.className='empty';e.textContent='아직 금고에서 꺼내거나 채운 기록이 없어요.';L.appendChild(e);return}
  for(const x of mv){const r=document.createElement('div');r.className='vrow';
    const d=document.createElement('span');d.className='d';d.textContent=`${+x.date.slice(5,7)}/${+x.date.slice(8)}`;
    const tg=document.createElement('span');tg.className='tag2 '+x.type;tg.textContent=x.inc?'부수입':x.type==='out'?'꺼냄':'채움';
    const t=document.createElement('div');t.className='t';const b=document.createElement('b');b.textContent=x.inc?[x.place,x.memo].filter(Boolean).join(' · ')||'부수입':x.memo||(x.type==='out'?'금고에서 꺼냄':'금고 채움');const s=document.createElement('span');s.textContent=x.inc?'부수입 → 금고 (수정·삭제는 결재 장부에서)':x.fix?'잔액 맞추기 (생활비와 상관없음)':V_KINDS[x.type].find(k=>k[0]===!!x.month)[1];t.append(b,s);
    const a=document.createElement('span');a.className='a '+(x.type==='out'?'neg':'pos');a.textContent=(x.type==='out'?'-':'+')+x.amount.toLocaleString('ko-KR');
    if(x.inc){r.append(d,tg,t,a);L.appendChild(r);continue}
    const acts=document.createElement('div');acts.className='acts';const ed=document.createElement('button');ed.textContent='수정';ed.onclick=()=>vOpen(x.type,x);
    const del=document.createElement('button');del.textContent='삭제';
    del.onclick=()=>{const m=M(x.p),orig=(m.paid?.v||[]).find(y=>y.id===x.id);m.paid={...(m.paid||{}),v:(m.paid?.v||[]).filter(y=>y.id!==x.id)};saveMonth(x.p);render();snack('금고 기록을 삭제했어요',()=>{if(!orig)return;const mm=M(x.p);mm.paid={...(mm.paid||{}),v:[...(mm.paid?.v||[]),orig]};saveMonth(x.p)})};
    acts.append(ed,del);r.append(d,tg,t,a,acts);rowToggle(r);L.appendChild(r)}}

/* ---------- payment method totals ---------- */
let payOpen=null;
function renderPay(){
  $('payPeriod').textContent=periodLabel(ym);
  const ex=[...exOf(ym),...advOf(ym).filter(x=>advOthers(x)>0).map(x=>({id:x.id,date:x.date,at:x.at,cat:'etc',place:x.place,amount:advOthers(x),method:x.method,memo:'🤝 대신 결제한 남의 몫'})),...S.tripEx.filter(e=>periodOf(e.date)===ym).map(e=>({...e,cat:'etc',memo:'✈️ 여행'+((tripById(e.tid)||{}).name?' · '+tripById(e.tid).name:'')})),...S.mine.filter(e=>e.cat==='mine'&&periodOf(e.date)===ym).map(e=>({...e,cat:'etc',memo:'👛 내 용돈'+(e.memo?' · '+e.memo:'')})),...allMineAdv().filter(x=>periodOf(x.date)===ym&&advOthers(x)>0).map(x=>({id:x.id,date:x.date,at:x.at,cat:'etc',place:x.place,amount:advOthers(x),method:x.method,memo:'👛 더치페이 남의 몫'}))];const tot=ex.reduce((s,e)=>s+e.amount,0);$('payTotal').textContent=won(tot);
  const g={};for(const e of ex){const k=(e.method||'기타').trim()||'기타';(g[k]=g[k]||{sum:0,n:0,items:[]});g[k].sum+=e.amount;g[k].n++;g[k].items.push(e)}
  const rows=Object.entries(g).sort((a,b)=>b[1].sum-a[1].sum);const box=$('payList');box.textContent='';
  if(!rows.length){const d=document.createElement('div');d.className='empty';d.textContent='이번 기간 결재 내역이 없어요.';box.appendChild(d);return}
  for(const [k,v] of rows){
    const b=document.createElement('button');b.type='button';b.className='payrow';b.setAttribute('aria-expanded',String(payOpen===k));
    const nm=document.createElement('span');nm.className='nm';nm.textContent=k;const sm=document.createElement('small');sm.textContent=`${v.n}건 · ${tot?Math.round(v.sum/tot*100):0}%`;nm.appendChild(sm);
    const val=document.createElement('span');val.className='v';val.textContent=won(v.sum);
    const bar=document.createElement('div');bar.className='bar';const i=document.createElement('i');i.style.width=(tot?v.sum/tot*100:0)+'%';bar.appendChild(i);
    b.append(nm,val,bar);b.onclick=()=>{payOpen=payOpen===k?null:k;renderPay()};box.appendChild(b);
    if(payOpen===k){const det=document.createElement('div');det.className='paydetail';
      for(const e of [...v.items].sort((a,b)=>(b.date+b.at).localeCompare(a.date+a.at))){const d=DEPTS.find(x=>x.id===e.cat)||DEPTS[9];const r=document.createElement('div');r.className='lrow';
        const dd=document.createElement('span');dd.className='d';dd.textContent=`${+e.date.slice(5,7)}/${+e.date.slice(8)}`;
        const dot=document.createElement('span');dot.className='dot';dot.style.background=d.c;
        const t=document.createElement('div');t.className='t';const bb=document.createElement('b');bb.textContent=e.place||d.n;const s2=document.createElement('span');s2.textContent=d.n+(e.memo?' · '+e.memo:'');t.append(bb,s2);
        const a=document.createElement('span');a.className='a';a.textContent=e.amount.toLocaleString('ko-KR');r.append(dd,dot,t,a);det.appendChild(r)}
      box.appendChild(det)}
  }
}

/* ---------- husband tab (대표이사) ---------- */
const H_DED=[{id:'loan',n:'대출금',a:489101},{id:'mgmt',n:'관리비예산',a:300000},{id:'pocket',n:'남편용돈',a:300000},{id:'auto',n:'자동이체',a:1205793}];
const H_DED_TOTAL=H_DED.reduce((s,d)=>s+d.a,0);
let role='wife';try{role=localStorage.getItem('uri-role')||'wife'}catch(e){}
const H=()=>{const p=M(ym).paid||(M(ym).paid={});return p.h||(p.h={salary:0,bonus:0,salaryOk:false,bonusOk:false,ded:{},sent:false})};
const H_INC=[['salary','20일 급여'],['bonus','25일 상여금'],['extra','보너스']];
const hIncome=()=>{const h=H();return H_INC.reduce((s,[k])=>s+(h[k]||0),0)};
const hSend=()=>hIncome()-H_DED_TOTAL;
function bossLines(){const h=H();if(bsub==='pocket'){const left=POCKET-pocketOf(ym).reduce((t,x)=>t+x.amount,0);return left>=0?['이번 달 남은 용돈',won(left),'아껴 쓰자!']:['용돈 초과…',won(-left),'다음 달엔 아끼자!']}
  if(h.sent)return ['생활비 보냈다!',won(h.sentAmount||0),'이번 달도 화이팅!'];
  if(h.salaryOk&&h.bonusOk)return ['이번 달 급여랑 상여금','입력 완료!','공제하고 보낸다!'];
  return ['이번 달 급여랑','상여금 확인 중…','조금만 기다려!']}
function setRole(r){role=r;try{localStorage.setItem('uri-role',r)}catch(e){}
  document.querySelectorAll('.role').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.r===r)));
  applyViews();render();{const sc=$('scene');if(sc.scrollWidth>sc.clientWidth)sc.scrollTo({left:(sc.scrollWidth-sc.clientWidth)*(r==='boss'?1:0.35),behavior:'smooth'})}}
document.querySelectorAll('.role').forEach(b=>b.onclick=()=>setRole(b.dataset.r));
let hSaveT=0;const hSaveSoon=()=>{clearTimeout(hSaveT);hSaveT=setTimeout(()=>saveMonth(ym),600)};
function renderBoss(){
  const h=H();$('bPeriod').textContent=periodLabel(ym);
  // income rows
  const inc=$('bIncome');
  if(!inc.children.length){
    for(const [key,label] of H_INC){const ok=key+'Ok';
      const row=document.createElement('div');row.className='incrow';row.dataset.k=key;
      const box=document.createElement('button');box.type='button';box.className='box';box.setAttribute('aria-label',label+' 입금 확인');
      const nm=document.createElement('span');nm.className='nm';nm.textContent=label;
      const inp=document.createElement('input');inp.className='field';inp.inputMode='numeric';inp.placeholder='금액';inp.id='hin-'+key;inp.setAttribute('aria-label',label+' 금액');
      const st=document.createElement('span');st.className='stamp';
      inp.addEventListener('input',()=>{const n=num(inp.value);inp.value=n?n.toLocaleString('ko-KR'):'';H()[key]=n;hSaveSoon();renderBossNumbers()});
      box.onclick=()=>{const hh=H();hh[ok]=!hh[ok];saveMonth(ym);if(hh[ok])play('stamp');render()};
      row.append(box,nm,inp,st);inc.appendChild(row)}}
  for(const row of inc.children){const key=row.dataset.k,ok=key+'Ok',on=!!h[ok];row.classList.toggle('done',on);row.querySelector('.box').textContent=on?'✓':'';row.querySelector('.stamp').textContent=on?'입금 확인':'입금 대기';
    const inp=row.querySelector('input');if(document.activeElement!==inp)inp.value=h[key]?h[key].toLocaleString('ko-KR'):''}
  // deductions
  const ded=$('bDed');ded.textContent='';const done=H_DED.filter(d=>h.ded?.[d.id]).length;
  for(const d of H_DED){const on=!!h.ded?.[d.id];const b=document.createElement('button');b.type='button';b.className='fxrow'+(on?' done':'');
    const box=document.createElement('span');box.className='box';box.textContent=on?'✓':'';
    const nm=document.createElement('span');nm.className='nm';nm.textContent=d.n;
    const am=document.createElement('span');am.className='am';am.textContent=d.a.toLocaleString('ko-KR');
    const st=document.createElement('span');st.className='stamp';st.textContent=on?'결재 완료':'결재 대기';
    b.append(box,nm,am,st);b.setAttribute('aria-pressed',String(on));
    b.onclick=()=>{const hh=H();hh.ded={...(hh.ded||{}),[d.id]:!hh.ded?.[d.id]};saveMonth(ym);if(hh.ded[d.id]){play('stamp');if(H_DED.every(x=>hh.ded[x.id])){setTimeout(()=>play('fanfare'),250);toast('사전 공제 올 클리어!')}}render()};
    ded.appendChild(b)}
  $('bDedCount').textContent=`${done}/${H_DED.length} 완료 · ${won(H_DED_TOTAL)}`;setBar($('bDedBar'),done/H_DED.length,`${done}/${H_DED.length} 완료`,2);
  renderBossNumbers();
}
function renderBossNumbers(){
  const h=H(),inc=hIncome(),send=hSend();
  $('bIncTotal').textContent=won(inc);
  $('bCalc').textContent=`${won(inc)} − 공제 ${won(H_DED_TOTAL)} =`;
  const big=$('bSend');big.textContent=won(send);big.classList.toggle('neg',send<0);
  const b=$('bSendBtn');b.className='fxrow sendrow'+(h.sent?' done':'');b.textContent='';
  const box=document.createElement('span');box.className='box';box.textContent=h.sent?'✓':'';
  const nm=document.createElement('span');nm.className='nm';nm.textContent=h.sent?`아내에게 보낸 생활비 ${won(h.sentAmount||0)}`:'아내에게 보낼 생활비 이체';
  const am=document.createElement('span');am.className='am';am.textContent='';
  const st=document.createElement('span');st.className='stamp';st.textContent=h.sent?'이월 완료':'이체 대기';
  b.append(box,nm,am,st);b.disabled=!h.sent&&send<=0;
  $('bSendHint').classList.toggle('warn',!!(h.sent&&send!==h.sentAmount));$('bSendHint').textContent=h.sent&&send!==h.sentAmount?`보낸 뒤에 금액이 바뀌었어요 (지금 계산 ${won(send)}, 차이 ${won(send-(h.sentAmount||0))}). 이체를 한 번 취소했다가 다시 누르면 새 금액으로 반영돼요.`:h.sent?'아내탭의 "이번 달 받은 돈"에 반영됐어요. 다시 누르면 이체를 취소해요.':send<=0?'급여와 상여금을 입력하면 보낼 금액이 계산돼요.':'이체한 뒤 누르면 아내탭의 이번 달 받은 돈으로 자동 반영돼요.';
}
$('bSendBtn').onclick=()=>{const h=H(),m=M(ym);
  if(!h.sent){const amt=hSend();if(amt<=0)return;h.prevReceived=m.received||0;h.sent=true;h.sentAmount=amt;h.sentAt=new Date().toISOString();m.received=amt;play('coin');setTimeout(()=>play('fanfare'),250);toast(`생활비 ${won(amt)} 이월 완료!`)}
  else{m.received=(m.received===h.sentAmount)?(h.prevReceived||0):m.received;h.sent=false;h.sentAmount=0;toast('이체를 취소했어요')}
  saveMonth(ym);render()};

/* ---------- tabs ---------- */
let curTab='office';
function go(v){if(!document.querySelector(`.view[data-view="${v}"]`))v='office';curTab=v;document.querySelectorAll('.tab').forEach(t=>t.setAttribute('aria-selected',String(t.dataset.v===v)));document.querySelectorAll('.view').forEach(x=>x.hidden=x.dataset.view!==v);try{localStorage.setItem('uri-tab',v)}catch(e){}if(loaded)checkPraise()}
document.querySelectorAll('.tab').forEach(t=>t.onclick=()=>go(t.dataset.v));
try{const t=localStorage.getItem('uri-tab');if(t)go(t)}catch(e){}

/* ---------- form ---------- */
const num=v=>parseInt(String(v).replace(/[^0-9]/g,''),10)||0;
for(const id of['fAmt','recvIn'])$(id).addEventListener('input',e=>{const n=num(e.target.value);e.target.value=n?n.toLocaleString('ko-KR'):''});
$('fDate').value=today;
$('fAmt').addEventListener('input',()=>instHint());
$('fInst').onclick=e=>{const n=+e.target.closest('button')?.dataset.n;if(n)setInst(n)};
$('fMethod').onclick=e=>{const m=e.target.dataset?.m;if(m){method=m;$('fMethodCustom').value='';render()}};
$('fMethodCustom').addEventListener('input',e=>{const v=e.target.value.trim();method=v||METHODS[0];$('fMethod').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(!v&&b.dataset.m===method)))});
function startEdit(e){editInc=null;if(kind!=='exp')setKind('exp');editId=e.id;setInst(1);$('fInstBox').hidden=true;selDept=e.cat;method=e.method;$('fMethodCustom').value=METHODS.includes(e.method)?'':e.method;$('fDate').value=e.date;$('fPlace').value=e.place;$('fAmt').value=e.amount.toLocaleString('ko-KR');$('fMemo').value=e.memo||'';$('formTitle').textContent='품의서 수정';$('fSubmit').textContent='수정 결재';$('fCancel').hidden=false;render();openSheet()}
function startEditInc(x){editInc={id:x.id,p:x.p,at:x.at,by:x.by};setKind('inc');setDest(x.to==='vault'?'vault':'month');$('fDate').value=x.date;$('fPlace').value=x.place||'';$('fAmt').value=x.amount.toLocaleString('ko-KR');$('fMemo').value=x.memo||'';$('formTitle').textContent='부수입 수정';$('fSubmit').textContent='수정 저장';$('fCancel').hidden=false;render();openSheet()}
function endEdit(){closeSheet();scanMsg('');editId=null;editInc=null;$('form').reset();advMode='n';advN=4;setInst(1);$('fInstBox').hidden=kind!=='exp';method=METHODS[0];$('fDate').value=today;$('formTitle').textContent=kind==='inc'?'부수입 입금 등록':kind==='adv'?'대신 결제 등록':'품의서 작성';$('fSubmit').textContent=kind==='inc'?'입금 등록':kind==='adv'?'대신 결제 등록':'결재 올리기';if(kind==='adv')advHint();$('fCancel').hidden=true}
$('fCancel').onclick=()=>{endEdit();render()};
$('form').onsubmit=e=>{e.preventDefault();const amount=num($('fAmt').value);if(!amount){toast('금액을 입력해주세요');$('fAmt').focus();return}
  const inst=(kind==='exp'&&!editId)?instN:1;
  if(kind==='adv'){const c=advCalc(amount);if(c.mine>amount){toast('내 몫이 전체 금액보다 커요');return}if(c.mine===amount){toast('받을 돈이 없어요. 그냥 지출로 올려주세요');return}
    const date=$('fDate').value||today,p=periodOf(date),place=$('fPlace').value.trim().slice(0,40),memo=$('fMemo').value.trim().slice(0,60),id=crypto.randomUUID();
    let expId=null;if(c.mine>0){expId=crypto.randomUUID();const rec={id:expId,cat:selDept,place,amount:c.mine,method,memo:`[대신결제] 내 몫${c.n?` (${c.n}명 중 1)`:''}${memo?' '+memo:''}`.slice(0,60),date};S.expenses.push({...rec,at:new Date().toISOString()});dbOp({k:'ins',t:'expenses',rows:rec})}
    const m=M(p);m.paid={...(m.paid||{})};{const rec={id,date,place,total:amount,mine:c.mine,n:c.n||0,cat:selDept,method,memo,expId,back:[],at:new Date().toISOString()};const pp=advPeople(rec);if(pp)rec.people=pp;m.paid.a=[...(m.paid.a||[]),rec]}saveMonth(p);
    play('coin');burst(286,70,['#7fe3ff','#3f74c9','#fff']);floatText(`받을 돈 +${man(amount-c.mine)}`,'28','50');toast(`대신 결제 등록! 받을 돈 ${won(amount-c.mine)}${c.mine?` · 내 몫 ${won(c.mine)}`:''}`);
    {vm=p<=ym?p:ym}endEdit();render();return}
  if(kind==='inc'){const date=$('fDate').value||today,p=periodOf(date);
    const rec={id:editInc?.id||crypto.randomUUID(),date,place:$('fPlace').value.trim().slice(0,40),amount,memo:$('fMemo').value.trim().slice(0,60),to:dest,at:editInc?.at||new Date().toISOString(),by:editInc?.by||userEmail};
    if(editInc){removeInc(editInc.p,editInc.id);if(editInc.p!==p)saveMonth(editInc.p)}
    addInc(p,rec);saveMonth(p);if(editInc)toast('수정했어요');else incCheer(rec);
    vm=p<=ym?p:ym;
    endEdit();render();return}
  const rec={cat:selDept,place:$('fPlace').value.trim().slice(0,40),amount,method,memo:$('fMemo').value.trim().slice(0,60),date:$('fDate').value||today};
  const before=spentOf(ym),lim=budgets(ym)[selDept]||0,dBefore=deptSpent(ym,selDept),dCat=selDept;
  if(editId){const id=editId;const x=S.expenses.find(x=>x.id===id);Object.assign(x,rec);dbOp({k:'upd',t:'expenses',data:{...rec},col:'id',val:id},'수정했어요')}
  else if(inst>1){const per=Math.round(amount/inst),first=amount-per*(inst-1);if(per<1||first<1){toast('할부로 나누기엔 금액이 너무 작아요');return}
    /* 할부: 한 건을 N개의 행으로 나눠 저장. id 앞부분이 같고 메모가 [할부 k/N] 으로 시작하면 같은 할부 묶음 */
    const base=crypto.randomUUID().slice(0,-2),at=new Date().toISOString();
    const rows=Array.from({length:inst},(_,k)=>({id:base+pad(k+1),...rec,amount:k?per:first,date:addMonths(rec.date,k),memo:`[할부 ${k+1}/${inst}] ${rec.memo}`.trim()}));
    S.expenses.push(...rows.map(r=>({...r,at})));dbOp({k:'ins',t:'expenses',rows:rows});toast(`${inst}개월 할부 등록! 이번 달 ${won(first)}`+(first!==per?`, 다음 달부터 ${won(per)}`:` × ${inst}개월`))}
  else{const id=crypto.randomUUID();S.expenses.push({id,...rec,at:new Date().toISOString()});dbOp({k:'ins',t:'expenses',rows:{id,...rec}});toast(`${DEPTS.find(d=>d.id===selDept).team} 결재 완료!`)}
  if(S.noSpend.includes(rec.date)){S.noSpend=S.noSpend.filter(d=>d!==rec.date);dbOp({k:'del',t:'no_spend',col:'date',val:rec.date})}
  play('coin');react(selDept,amount);
  const after=spentOf(ym),SB=spendBudget();if(before<SB*.8&&after>=SB*.8){setTimeout(()=>play('alert'),300);toast('경고! 이번 달 쓸 수 있는 돈의 80%를 넘었어요')}
  if(lim){const dAfter=deptSpent(ym,dCat),nm=DEPTS.find(d=>d.id===dCat).n;if(dBefore<=lim&&dAfter>lim){setTimeout(()=>play('alert'),300);toast(`${nm} 한도 초과! (${man(dAfter-lim)} 넘음)`)}else if(dBefore<lim*.8&&dAfter>=lim*.8)toast(`${nm} 한도의 80%를 썼어요 (${man(lim-dAfter)} 남음)`)}
  {const rp=periodOf(rec.date);vm=rp<=ym?rp:ym}
  endEdit();render()};
$('recvSave').onclick=()=>{M(ym).received=num($('recvIn').value);saveMonth(ym).then(()=>toast('받은 돈을 저장했어요'));play('coin');render()};
$('noSpendBtn').onclick=()=>{if(!S.noSpend.includes(today)){S.noSpend.push(today);dbOp({k:'ins',t:'no_spend',rows:{date:today}});play('fanfare');toast('무지출 데이 달성!')}render()};

/* ---------- lock: login once, then PIN ---------- */
const PIN_KEY='uri-pin',SEEN_KEY='uri-last';let pinBuf='',pinMode='enter',pinFirst='',pinFails=0,userEmail='';
async function sha(t){const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')}
const getPin=()=>{try{return localStorage.getItem(PIN_KEY)}catch(e){return null}};
const setPin=v=>{try{v?localStorage.setItem(PIN_KEY,v):localStorage.removeItem(PIN_KEY)}catch(e){}};
function showLock(view,msg=''){$('lock').hidden=false;$('app').hidden=true;$('lkLogin').hidden=view!=='login';$('lkPin').hidden=view!=='pin';$('lkErr').textContent=msg;if(view==='login')setTimeout(()=>$('lkEmail').focus(),50)}
function pinView(mode){pinMode=mode;pinBuf='';pinFails=0;$('pinMsg').textContent=mode==='set'?'새 PIN 4자리를 정해주세요':mode==='confirm'?'한 번 더 눌러주세요':'PIN 4자리를 눌러주세요';$('forgot').hidden=mode!=='enter';drawDots();showLock('pin')}
function drawDots(){[...$('dots').children].forEach((d,i)=>d.classList.toggle('on',i<pinBuf.length))}
function shake(){const d=$('dots');d.classList.remove('shake');void d.offsetWidth;d.classList.add('shake')}
{const pad=$('pad');for(const k of['1','2','3','4','5','6','7','8','9','','0','⌫']){const b=document.createElement('button');b.type='button';b.textContent=k;if(!k){b.disabled=true;b.style.visibility='hidden'}b.setAttribute('aria-label',k==='⌫'?'지우기':k);b.onclick=()=>pinKey(k);pad.appendChild(b)}
 document.addEventListener('keydown',e=>{if($('lock').hidden||$('lkPin').hidden)return;const t=e.target;if(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.isContentEditable))return;if(/^[0-9]$/.test(e.key))pinKey(e.key);else if(e.key==='Backspace')pinKey('⌫')})}
async function pinKey(k){if($('lock').hidden)return;if(k==='⌫'){pinBuf=pinBuf.slice(0,-1);drawDots();return}if(pinBuf.length>=4)return;pinBuf+=k;drawDots();if(pinBuf.length<4)return;
  const v=pinBuf;await new Promise(r=>setTimeout(r,120));
  if(pinMode==='set'){pinFirst=v;pinView('confirm');return}
  if(pinMode==='confirm'){if(v===pinFirst){setPin(await sha(userEmail+':'+v));play('stamp');enterApp()}else{shake();$('lkErr').textContent='두 번 입력한 PIN이 달라요. 다시 정해주세요';pinView('set')}return}
  if(await sha(userEmail+':'+v)===getPin()){pinFails=0;play('coin');enterApp()}
  else{pinFails++;shake();pinBuf='';drawDots();if(pinFails>=5){setPin(null);await sb.auth.signOut({scope:'local'});showLock('login','PIN을 5번 틀려서 다시 로그인해야 해요')}else $('lkErr').textContent=`PIN이 맞지 않아요 (${pinFails}/5)`}}
$('forgot').onclick=async()=>{setPin(null);await sb.auth.signOut({scope:'local'});showLock('login')};
$('loginForm').onsubmit=async e=>{e.preventDefault();$('lkGo').disabled=true;$('lkErr').textContent='';
  const {data,error}=await sb.auth.signInWithPassword({email:$('lkEmail').value.trim(),password:$('lkPw').value});
  $('lkGo').disabled=false;
  if(error){const m=(error.message||'')+'';console.error(error);
    $('lkErr').textContent=/invalid login/i.test(m)?'이메일이나 비밀번호가 맞지 않아요':/not confirmed/i.test(m)?'이메일 인증이 안 된 계정이에요. Supabase Users에서 계정을 확인(Confirm)해주세요':/api key|apikey|jwt/i.test(m)?'앱 설정 키가 맞지 않아요 ('+m+')':'로그인 오류: '+m;return}
  userEmail=data.user.email;$('lkPw').value='';
  const {data:mem,error:memErr}=await sb.from('members').select('email');
  if(memErr){console.error(memErr);await sb.auth.signOut({scope:'local'});showLock('login','데이터 통로에 연결하지 못했어요. Supabase에서 Data API가 켜져 있는지 확인해주세요 ('+(memErr.message||memErr.code||'')+')');return}
  if(!mem||!mem.length){await sb.auth.signOut({scope:'local'});showLock('login','이 계정은 사원 명부에 없어요. Supabase의 members 표에 이메일을 넣어주세요');return}
  if(getPin()){enterApp()}else pinView('set')};
async function enterApp(){$('lkErr').textContent='';if(!loaded){$('lock').hidden=true;$('app').hidden=false;document.body.classList.add('skel')}try{localStorage.setItem(SEEN_KEY,String(Date.now()))}catch(e){}
  try{await loadAll();document.body.classList.remove('skel')}catch(e){document.body.classList.remove('skel');console.error(e);const m=String(e&&(e.message||e.code)||'');if(isNetErr(e)&&loadCache()){toast('인터넷이 안 돼서 마지막으로 받은 내용을 보여줘요');}else{if(/session|jwt|refresh|token/i.test(m)){showLock('login','로그인이 풀렸어요. 다시 로그인해주세요 (PIN은 그대로예요)');}else showLock('pin','데이터를 불러오지 못했어요. 인터넷 연결을 확인하고 PIN을 다시 눌러주세요');return}}
  $('lock').hidden=true;$('app').hidden=false;$('who').textContent=userEmail;subscribe();setRole(role);setMode(appMode);netBadge();checkClose();if(obGet().length)flushOutbox();
  {const sc=$('scene');if(sc.scrollWidth>sc.clientWidth)sc.scrollLeft=(sc.scrollWidth-sc.clientWidth)*0.35}}
function lockNow(){if(!$('app').hidden){pinView('enter')}}
$('lockNow').onclick=lockNow;
$('changePin').onclick=()=>pinView('set');
$('logout').onclick=async()=>{setPin(null);await sb.auth.signOut({scope:'local'});showLock('login')};
/* ---------- PWA: offline shell + install ---------- */
if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}))}
let installEvt=null;
const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installEvt=e;$('installBtn').hidden=false});
$('installBtn').onclick=async()=>{if(!installEvt)return;installEvt.prompt();const r=await installEvt.userChoice;if(r.outcome==='accepted'){toast('홈 화면에 설치했어요');$('installBtn').hidden=true}installEvt=null};
window.addEventListener('appinstalled',()=>{$('installBtn').hidden=true});
$('installHint').textContent=standalone?'앱으로 실행 중이에요.':/iphone|ipad|ipod/i.test(navigator.userAgent)?'아이폰: Safari 아래 공유 버튼 → "홈 화면에 추가"를 누르면 앱처럼 쓸 수 있어요.':'안드로이드: 크롬 메뉴(⋮) → "홈 화면에 추가" 또는 "앱 설치"를 누르면 앱처럼 쓸 수 있어요.';
sb.auth.onAuthStateChange((ev)=>{if(ev==='SIGNED_OUT'&&!$('app').hidden){showLock('login','로그인이 풀렸어요. 다시 로그인해주세요 (PIN은 그대로예요)')}});
let hiddenAt=0;
document.addEventListener('visibilitychange',()=>{if(document.hidden){hiddenAt=Date.now()}else{if(hiddenAt&&Date.now()-hiddenAt>5*60*1000)lockNow();else if(loaded){scheduleReload();if(obGet().length)flushOutbox()}}});
(async()=>{
  if(!CFG.url||CFG.url.includes('YOUR')){showLock('login','설정이 아직 안 됐어요: config.js에 Supabase 주소와 키를 넣어주세요');$('lkGo').disabled=true;return}
  const {data:{session}}=await sb.auth.getSession();
  if(!session){showLock('login');return}
  userEmail=session.user.email;
  if(!getPin())pinView('set');else pinView('enter');
})();
})();
