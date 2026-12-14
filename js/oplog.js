"use strict";
// 操作の記録：この端末で行った操作（画面の移動・押したボタン・記録の追加/修正/削除・エラー）を、
// PCの農業AIサーバーへ送り、start-ai-server.ps1 の画面と ai-server/data/operations.log に出す。
// ・送り先と鍵は「農業AI」→「接続の設定」のものを使う
// ・AIを登録していない端末は、公開時に入れた送り先（OPLOG_PUBLIC_URL）へ、操作の種類だけを鍵なしで送る
//   （金額・取引先・選んだ口座などの中身は送らない。1件ごとに「中身なしの文」(p) も作っておく）
// ・PCが止まっている・圏外のときも端末にためて、つながったときにまとめて送る（ためるのは最大 OPLOG_MAX 件）
// ・文字を入力する欄の中身（鍵・パスワード・相談の文）は送らない。記録の中身は保存したときの差分で送る
const OPLOG_KEY="agri-oplog", OPLOG_OFF_KEY="agri-oplog-off";
const OPLOG_MAX=3000, OPLOG_BATCH=300, OPLOG_MSG_MAX=1500;
const oplog={q:[],seq:0,dropped:0,sending:false,nextTry:0,wait:5000,stat:"",saveT:null,base:null,screen:""};
try{
  const o=JSON.parse(localStorage.getItem(OPLOG_KEY)||"{}");
  if(Array.isArray(o.q))oplog.q=o.q.filter(e=>e&&Number.isSafeInteger(e.s)).slice(-OPLOG_MAX);
  oplog.seq=Number.isSafeInteger(o.seq)?o.seq:0;
  oplog.dropped=Number.isSafeInteger(o.dropped)?o.dropped:0;
}catch(e){/* 壊れていたら空から始める */}

function opEnabled(){try{return localStorage.getItem(OPLOG_OFF_KEY)!=="1";}catch(e){return true;}}
function opSetEnabled(on){
  try{
    if(on)localStorage.removeItem(OPLOG_OFF_KEY);
    else{opLog("設定","操作の記録をPCに送るのをやめた","操作の記録をPCに送るのをやめた");opFlush(true);localStorage.setItem(OPLOG_OFF_KEY,"1");}
  }catch(e){console.error(e);}
  if(on)opLog("設定","操作の記録をPCに送るようにした","操作の記録をPCに送るようにした");
  if(typeof render=="function")render();
}
const opPending=()=>oplog.q.length;

// 端末にためる（少し待ってからまとめて localStorage に書く）
function opPersist(now){
  clearTimeout(oplog.saveT);
  const w=()=>{try{localStorage.setItem(OPLOG_KEY,JSON.stringify({seq:oplog.seq,dropped:oplog.dropped,q:oplog.q}));}
    catch(e){ // 端末の保存場所がいっぱい：古い半分を捨てて、もう一度
      const n=Math.ceil(oplog.q.length/2);oplog.q.splice(0,n);oplog.dropped+=n;
      try{localStorage.setItem(OPLOG_KEY,JSON.stringify({seq:oplog.seq,dropped:oplog.dropped,q:oplog.q}));}catch(e2){}
    }};
  if(now)w();else oplog.saveT=setTimeout(w,400);
}

// 絵文字を消す（PCの記録は文字だけにする。「›」「→」などの記号は残す）
const opNoEmoji=s=>String(s==null?"":s).replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu,"").replace(/ {2,}/g," ");

// 1件記録する。k＝種類（画面・操作・追加・修正・削除・エラー など）、m＝内容、
// p＝AIを登録していない端末から送るときの文（中身を除いたもの）。省くと m と同じ（中身を含まない記録のとき）
function opLog(k,m,p){
  try{
    if(!opEnabled())return;
    const clean=(x,max)=>{
      x=opNoEmoji(String(x==null?"":x).replace(/[\x00-\x1f\x7f]+/g," ")).replace(/（\s+/g,"（").replace(/「\s+/g,"「").trim();
      return x.length>max?x.slice(0,max)+"…":x;
    };
    m=clean(m,OPLOG_MSG_MAX);
    const e={s:++oplog.seq,t:Date.now(),k:String(k).slice(0,12),m,v:2}; // v:2＝中身なしの文 p を持つ形
    if(p===undefined)e.p="";            // 中身なしの文が無いものは、未登録の端末からは種類だけ送る
    else{p=clean(p,200);if(p!==m)e.p=p;} // 同じなら省く（端末にためる量を減らす）
    oplog.q.push(e);
    if(oplog.q.length>OPLOG_MAX){const n=oplog.q.length-OPLOG_MAX;oplog.q.splice(0,n);oplog.dropped+=n;}
    opPersist();
  }catch(e){/* 記録の失敗で、アプリの操作を止めない */}
}

/* ---------- 今どこにいるか ---------- */
function opWhere(){
  try{
    const M={rice:"田んぼ",hat:"畑",all:"全体"};
    const t=(tabsFor().find(x=>x[0]==tab)||[tab,tab])[1];
    const d=document.getElementById("dlg");
    return `${M[mode]||mode} › ${t}${d&&d.open?" › 入力画面":""}`;
  }catch(e){return "";}
}

/* ---------- 記録の中身を読める文にする ---------- */
const opShort=l=>String(l||"").split(/[（(]/)[0].replace(/[※?？]/g,"").trim()||String(l||""); // 「金額(円・税込)（…）」→「金額」、「取引先※?」→「取引先」
function opColLabel(table,k){
  const c=((ENT[table]||{}).cols||[]).find(c=>c.k==k);
  return c?opShort(c.l):k;
}
function opName(k,v,old){
  if(v===""||v==null)return "";
  const find=(list,id)=>(db[list]||[]).find(r=>r.id==id)||((old&&old[list])||new Map()).get(id);
  if(k=="fieldId"){const f=find("fields",v);return f?f.name:`#${v}`;}
  if(k=="plotId"){const p=find("plots",v);return p?p.name:`#${v}`;}
  if(k=="accountId"){const a=find("accounts",v);return a?a.name:`#${v}`;}
  if(k=="plantingId"){const p=find("plantings",v);return p?`${p.year||""}年 ${p.variety||""}`:`#${v}`;}
  if(v===true)return "あり";
  if(v===false)return "なし";
  if(typeof v=="object")return JSON.stringify(v).slice(0,80);
  return String(v);
}
function opDescribe(table,r,old){
  const parts=[];
  for(const [k,v] of Object.entries(r||{})){
    if(k=="id"||k=="div"||v===""||v==null||v===false)continue;
    parts.push(`${opColLabel(table,k)}=${opName(k,v,old)}`);
  }
  return parts.join("、");
}
const opTitle=t=>(ENT[t]||{}).title||t;

// 保存した時点の帳簿（記録ごとに文字列にしたもの）。前回との差で「追加・修正・削除」を出す
function opIndex(){
  const ix={};
  for(const k of DB_LISTS){
    const m=new Map();
    for(const r of db[k]||[])m.set(r.id,JSON.stringify(r));
    ix[k]=m;
  }
  ix._other={settings:JSON.stringify(db.settings||{}),cropColors:JSON.stringify(db.cropColors||{}),yearly:JSON.stringify(db.yearly||{})};
  return ix;
}
function opDiff(how){
  const prev=oplog.base, cur=opIndex();
  oplog.base=cur;
  if(!prev)return;
  const out=[], parsed={}; // 削除された名前を引くため、前の記録を必要な分だけ戻す
  const oldList=k=>parsed[k]||(parsed[k]=new Map([...prev[k]].map(([id,s])=>[id,JSON.parse(s)])));
  const oldRef={get fields(){return oldList("fields")},get plots(){return oldList("plots")},get accounts(){return oldList("accounts")},get plantings(){return oldList("plantings")}};
  for(const k of DB_LISTS){
    const a=prev[k], b=cur[k];
    for(const [id,s] of b){
      if(!a.has(id)){out.push(["追加",`${opTitle(k)} #${id}：${opDescribe(k,JSON.parse(s),oldRef)}`,`${opTitle(k)} #${id} を追加`]);continue;}
      const o=a.get(id); if(o===s)continue;
      const x=JSON.parse(o), y=JSON.parse(s), ch=[], keys=[];
      for(const key of new Set([...Object.keys(x),...Object.keys(y)])){
        if(JSON.stringify(x[key])===JSON.stringify(y[key]))continue;
        ch.push(`${opColLabel(k,key)} ${opName(key,x[key],oldRef)||"（空）"}→${opName(key,y[key],oldRef)||"（空）"}`);
        keys.push(opColLabel(k,key));
      }
      const nm=y.name||y.variety||y.desc||y.buyer||y.date||"";
      out.push(["修正",`${opTitle(k)} #${id}${nm?"「"+nm+"」":""}：${ch.join("、")}`,`${opTitle(k)} #${id} を修正（${keys.join("・")}）`]);
    }
    for(const [id,s] of a)if(!b.has(id))out.push(["削除",`${opTitle(k)} #${id}：${opDescribe(k,JSON.parse(s),oldRef)}`,`${opTitle(k)} #${id} を削除`]);
  }
  for(const key of ["settings","cropColors","yearly"]){
    const nm=key=="settings"?"設定":key=="cropColors"?"作物の色":"年ごとの設定";
    if(prev._other[key]!==cur._other[key])out.push(["設定",`${nm}：${prev._other[key].slice(0,300)} → ${cur._other[key].slice(0,300)}`,`${nm}を変更`]);
  }
  if(!out.length)return;
  const LIM=40; // 復元・取り込みなどで大量に変わったときは、件数と先頭の分だけ
  if(how||out.length>LIM){
    const cnt={};out.forEach(([k])=>cnt[k]=(cnt[k]||0)+1);
    const sum=`${how||"まとめて変更"}：${Object.entries(cnt).map(([k,n])=>`${k}${n}件`).join("・")}`;
    opLog("まとめて",sum+(out.length>LIM?`（先頭${LIM}件を下に出します）`:""),sum);
  }
  out.slice(0,LIM).forEach(([k,m,p])=>opLog(k,m,p));
}

/* ---------- アプリの関数に記録を足す（関数の名前・動きは変えない） ---------- */
(function(){
  if(typeof save=="function"){
    const _save=save;
    save=function(clean,remote,noHist){
      const r=_save.apply(this,arguments);
      try{opDiff(remote?"共有ファイルから読み込み":clean?"バックアップから復元":"");}catch(e){}
      return r;
    };
  }
  if(typeof render=="function"){
    const _render=render;
    render=function(){
      const r=_render.apply(this,arguments);
      try{const w=opWhere().replace(/ › 入力画面$/,"");if(w&&w!=oplog.screen){oplog.screen=w;opLog("画面",w,w);}}catch(e){}
      return r;
    };
  }
  if(typeof edit=="function"){
    const _edit=edit;
    edit=function(name,id){
      try{const t=`${opTitle(name)}を${id!=null?`修正（#${id}）`:"新しく入力"}`;opLog("入力画面",t,t);}catch(e){}
      return _edit.apply(this,arguments);
    };
  }
  if(typeof toast=="function"){
    const _toast=toast;
    toast=function(msg){try{opLog("お知らせ",msg,"（お知らせを表示）");}catch(e){}return _toast.apply(this,arguments);}; // お知らせには名前などが入ることがあるので、未登録の端末からは出したことだけ
  }
  // エラー：画面で起きたエラー・処理し忘れた失敗・console.error に出したもの
  const _ce=console.error.bind(console);
  console.error=function(...a){
    try{
      const err=a.find(x=>x instanceof Error);
      opLog("エラー",a.map(x=>x instanceof Error?`${x.name}: ${x.message}`:typeof x=="object"?JSON.stringify(x):String(x)).join(" ").slice(0,600),
        err?`${err.name}: ${err.message}`:"（console.error）");
    }catch(e){}
    _ce(...a);
  };
  window.addEventListener("error",e=>{const t=`${e.message||"不明なエラー"}（${String(e.filename||"").split("/").pop()}:${e.lineno||"?"}）`;opLog("エラー",t,t);});
  window.addEventListener("unhandledrejection",e=>{const r=e.reason,t=`処理の失敗：${r&&r.message?r.message:String(r)}`;opLog("エラー",t,t);});
})();

/* ---------- 押したボタン・選んだもの ---------- */
function opLabelOf(el){
  let t=(el.getAttribute("aria-label")||el.getAttribute("title")||"").trim();
  const txt=(el.innerText||el.textContent||el.value||"").replace(/\s+/g," ").trim();
  if(txt&&txt.length<=60)t=txt;else if(!t)t=txt.slice(0,60);
  const fn=(/^\s*([A-Za-z_$][\w$]*)\s*\(/.exec(el.getAttribute("onclick")||"")||[])[1];
  return (t||el.tagName.toLowerCase())+(fn&&fn!="render"?`［${fn}］`:"");
}
// 未登録の端末に送るボタン名：一覧の行（金額や名前が入る）を出さないよう、短くて数字の無い文字だけ
function opPublicLabelOf(el){
  const txt=(el.innerText||el.textContent||"").replace(/\s+/g," ").trim();
  const fn=(/^\s*([A-Za-z_$][\w$]*)\s*\(/.exec(el.getAttribute("onclick")||"")||[])[1];
  const ok=el.tagName=="BUTTON"&&txt&&txt.length<=20&&!/[0-9０-９]/.test(txt);
  return (ok?txt:"ボタン")+(fn&&fn!="render"?`［${fn}］`:"");
}
function opFieldName(el){
  const l=el.closest("label");
  let t=l?(l.innerText||"").split("\n")[0]:"";
  if(!t&&el.id){const x=document.querySelector(`label[for="${CSS.escape(el.id)}"]`);if(x)t=x.innerText;}
  return opShort((t||el.getAttribute("aria-label")||el.name||el.id||"欄").replace(/\s+/g," ").trim()).slice(0,40);
}
document.addEventListener("click",e=>{
  try{
    const el=e.target&&e.target.closest&&e.target.closest("button,a,summary,[onclick],[role=button]");
    if(!el||el.matches("input,select,textarea,option"))return;
    const w=opWhere();
    opLog("操作",`押した「${opLabelOf(el)}」（${w}）`,`押した「${opPublicLabelOf(el)}」（${w}）`);
  }catch(x){}
},true);
document.addEventListener("change",e=>{
  try{
    const el=e.target;if(!el||!el.matches)return;
    const nm=opFieldName(el), w=opWhere();
    if(el.matches("select")){const o=el.options[el.selectedIndex];opLog("操作",`選んだ「${nm}」＝${o?o.text.trim():el.value}（${w}）`,`選んだ「${nm}」（${w}）`);}
    else if(el.matches("input[type=checkbox],input[type=radio]")){const t=`「${nm}」を${el.checked?"オン":"オフ"}（${w}）`;opLog("操作",t,t);}
    else if(el.matches("input[type=file]"))opLog("操作",`ファイルを選んだ「${nm}」：${[...(el.files||[])].map(f=>f.name).join("、")}（${w}）`,`ファイルを選んだ「${nm}」（${w}）`);
    else if(el.matches("input[type=password]"))return; // 鍵・パスワードは送らない（入れたことも書かない）
    else{const t=`「${nm}」に入力した（${w}）`;opLog("操作",t,t);} // 中身は送らない（保存したときに記録の中身として出る）
  }catch(x){}
},true);
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState=="hidden"){opLog("アプリ","画面を閉じた／裏に回した","画面を閉じた／裏に回した");opFlush(true);}
  else opLog("アプリ","画面に戻った","画面に戻った");
});
window.addEventListener("pagehide",()=>{opPersist(true);});

/* ---------- PCへ送る ---------- */
// 送り方を決める。AIを登録した端末＝鍵つきで中身も／未登録＝公開時に入れた送り先へ、中身なしで
function opRoute(){
  if(typeof aiReady=="function"&&aiReady())return {full:true,url:aiBase()+"/api/oplog",
    headers:{"Authorization":"Bearer "+aiConf.key,"X-Device-Id":aiDevice(),"X-Device-Name":encodeURIComponent(aiCleanName(aiConf.name)),"Content-Type":"application/json"}};
  const u=typeof OPLOG_PUBLIC_URL=="string"?OPLOG_PUBLIC_URL:"";
  if(u&&aiUrlOk(u))return {full:false,url:u.replace(/\/+$/,"")+"/api/oplog/public",
    headers:{"X-Device-Id":aiDevice(),"Content-Type":"application/json"}};
  return null;
}
function opBody(list,full){
  // 前の版（v が無い）でためた分は中身が入っているので、未登録の端末からは種類だけ送る
  if(!full)list=list.map(e=>({s:e.s,t:e.t,k:e.k,m:e.v!==2?"":(e.p!==undefined?e.p:e.m).slice(0,300)}));
  else list=list.map(e=>({s:e.s,t:e.t,k:e.k,m:e.m}));
  const b={events:list};
  if(oplog.dropped)b.dropped=oplog.dropped;
  const who=typeof userName=="function"?userName():"";
  if(who)b.name=who; // 入力する人の名前（自分で名乗った名前。PCの記録に出す）
  return JSON.stringify(b);
}
// 送れたら、送った分を消す
function opSent(list){
  const last=list[list.length-1].s;
  oplog.q=oplog.q.filter(e=>e.s>last);
  oplog.dropped=0;opPersist(true);
}
// close＝画面を閉じるとき（keepalive で少しだけ送る。届かなくても端末に残る）
async function opFlush(close){
  if(oplog.sending||!oplog.q.length||!opEnabled())return;
  const rt=opRoute();
  if(!rt){oplog.stat="送り先が無いため、端末にためています";return;}
  if(!close&&Date.now()<oplog.nextTry)return;
  const list=oplog.q.slice(0,close?60:rt.full?OPLOG_BATCH:100); // 未登録の端末は、1回に100件まで（受け口の上限）
  oplog.sending=true;
  const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),15000);
  try{
    const r=await fetch(rt.url,{method:"POST",headers:rt.headers,body:opBody(list,rt.full),keepalive:!!close,signal:close?undefined:ac.signal});
    if(r.ok){opSent(list);oplog.wait=5000;oplog.nextTry=0;oplog.stat=rt.full?"送れています":"送れています（AI未登録のため、操作の種類だけ）";}
    else if(r.status==429){oplog.wait=Math.min(oplog.wait*2,300000);oplog.nextTry=Date.now()+Math.max(oplog.wait,30000);oplog.stat="PCが受け付けを制限中のため、端末にためています";}
    else if(r.status==401||r.status==428){oplog.nextTry=Date.now()+60000;oplog.stat="鍵か端末名が違うため送れません";}
    else if(r.status==404){oplog.nextTry=Date.now()+300000;oplog.stat="PCのサーバーが古いため送れません（git pull して起動し直してください）";}
    else{oplog.wait=Math.min(oplog.wait*2,300000);oplog.nextTry=Date.now()+oplog.wait;oplog.stat=`送れませんでした（${r.status}）`;}
  }catch(e){
    // PCが止まっている・圏外：だんだん間をあけて、また試す（最大5分）
    oplog.wait=Math.min(oplog.wait*2,300000);oplog.nextTry=Date.now()+oplog.wait;oplog.stat="PCにつながらないため、端末にためています";
  }finally{clearTimeout(tm);oplog.sending=false;}
}
setInterval(()=>{opFlush(false);},4000);
window.addEventListener("online",()=>{oplog.nextTry=0;opFlush(false);});

// 起動したとき
oplog.base=opIndex();
{const t=`開いた（${typeof appVersionText=="function"?appVersionText():""}・画面 ${innerWidth}×${innerHeight}）`;opLog("アプリ",t,t);}
