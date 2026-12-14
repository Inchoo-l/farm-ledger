"use strict";
// データの保存・読み込み（localStorage）
/* ========== データ ========== */
const KEY="agri-ledger-v1";
const localSave={at:null,error:""};
// 読み込んだデータの型をそろえる項目（sanitizeDb で使う。load() より前に決めておく）
const SAFE_NUM_KEYS=["rent","year","seedQty","yield","qty","unitPrice","amount","balance","cur","depthBefore","depthAfter","cost","life","ratio","area",
  "mx","my","mw","mh","sx","sy","sw","sh","sz"];
const SAFE_REF_KEYS=["fieldId","plotId","plantingId","accountId"];
const SAFE_DATE_KEYS=["plantDate","harvestPlan","harvestDate","baseFert","hill1","hill2","date","asOf","acquireDate"];
const SAFE_TIME_KEYS=["start","end"];
const SAFE_BOOL_KEYS=["mulch","straw","invoice","spread"];
const isId=v=>Number.isSafeInteger(+v)&&+v>0&&String(v).trim()!=="";
const WORK_MULTI=["topdress","thinning"]; // 何回でも入れられる作業（追肥・間引き）。日付の配列で持つ
const DB_LISTS=["fields","plantings","expenses","sales","assets","accounts","plots","waterlogs"]; // id を持つ記録の一覧
let db=load();
if(db.backupDirty===undefined)db.backupDirty=!!db.dirty;
function load(){
  try{const s=localStorage.getItem(KEY);if(s)return fixDb(JSON.parse(s));}catch(e){console.error(e);}
  return empty();
}
// 読み込んだデータ（ブラウザの保存分・バックアップ・共有ファイル）を、アプリが扱える形に整える。
// 一覧が配列でない・設定が無いなど、壊れた部分は空の値に直す（画面全体が動かなくなるのを防ぐ）。
// 帳簿の中身そのものは変えない（次に使う番号の重複は uid() が防ぐ）
function fixDb(o){
  const d=Object.assign(empty(),o&&typeof o=="object"?o:{});
  DB_LISTS.forEach(k=>{d[k]=Array.isArray(d[k])?d[k].filter(r=>r&&typeof r=="object"):[];});
  if(!d.settings||typeof d.settings!="object")d.settings=empty().settings;
  if(!d.cropColors||typeof d.cropColors!="object")d.cropColors={};
  // 追肥・間引きは何回でも入れられる（日付の配列）。前の版の「日付1つ」の記録も配列に直す
  d.plantings.forEach(p=>WORK_MULTI.forEach(k=>{if(k in p)p[k]=workDates(p,k);}));
  sanitizeDb(d);
  return d;
}
/* ===== 読み込んだデータの型をそろえる（安全のため） =====
   共有ファイル・バックアップ・「ファイルの記録を合わせる」で読み込むデータは、ほかの人が作ったものかもしれない。
   番号・数値・日付・色は、画面を作るときに HTML の属性や onclick の中にそのまま入る所があるため、
   決まった形でない値（例：番号の所に文字やスクリプト）は、ここで数値に直すか消す。文字の項目（名前・メモ）は表示のときに esc() する。 */
function sanitizeDb(d){
  try{
    let next=Math.max(Number.isSafeInteger(+d.seq)?+d.seq:1,1);
    DB_LISTS.forEach(k=>d[k].forEach(r=>{if(isId(r.id)&&+r.id>=next)next=+r.id+1;}));
    DB_LISTS.forEach(k=>{
      const seen=new Set();
      d[k].forEach(r=>{
        // 番号：正の整数でない・同じ一覧で重なるときは、新しい番号にする
        if(!isId(r.id)||seen.has(+r.id))r.id=next++;else r.id=+r.id;
        seen.add(r.id);
        for(const f of SAFE_REF_KEYS)if(f in r){if(r[f]===""||r[f]==null)continue;if(isId(r[f]))r[f]=+r[f];else delete r[f];}
        for(const f of SAFE_NUM_KEYS)if(f in r){
          const v=r[f];if(v===""||v==null)continue;
          const n=typeof v=="number"?v:(typeof v=="string"&&/^\s*-?[0-9.]+\s*$/.test(v)?Number(v):NaN);
          if(Number.isFinite(n))r[f]=n;else delete r[f];
        }
        for(const f of SAFE_DATE_KEYS)if(f in r&&r[f]!==""&&r[f]!=null&&!(typeof r[f]=="string"&&/^\d{4}-\d{2}-\d{2}$/.test(r[f])))delete r[f];
        for(const f of SAFE_TIME_KEYS)if(f in r&&r[f]!==""&&r[f]!=null&&!(typeof r[f]=="string"&&/^\d{1,2}:\d{2}$/.test(r[f])))delete r[f];
        for(const f of SAFE_BOOL_KEYS)if(f in r&&typeof r[f]!="boolean")r[f]=r[f]===true||r[f]==="true"||r[f]===1;
        if("mcolor" in r&&!/^#[0-9a-f]{6}$/i.test(String(r.mcolor||"")))delete r.mcolor;
      });
    });
    d.seq=next;
    d.fields.forEach(f=>{if("mapUp" in f){const n=+f.mapUp;if([0,1,2,3].includes(n))f.mapUp=n;else delete f.mapUp;}}); // 地図の上の方角（0〜3）
    // 年ごとの設定（棚卸高・専従者給与）：数値だけ残す（入力欄の value に入るため）
    if(!d.yearly||typeof d.yearly!="object"||Array.isArray(d.yearly))d.yearly={};
    for(const y of Object.keys(d.yearly)){
      const o=d.yearly[y];
      if(!/^\d{4}$/.test(y)||!o||typeof o!="object"){delete d.yearly[y];continue;}
      for(const k of Object.keys(o)){const n=+o[k];if(Number.isFinite(n))o[k]=n;else delete o[k];}
    }
    // 控除額：決まった値か未設定だけ
    if(d.settings.deduction!=null&&![0,100000,550000,650000].includes(+d.settings.deduction))d.settings.deduction=null;
    else if(d.settings.deduction!=null)d.settings.deduction=+d.settings.deduction;
    if("approved" in d.settings)d.settings.approved=d.settings.approved===true;
    // 作物の色：#rrggbb の形だけ残す（SVG の fill にそのまま入るため）
    for(const c of Object.keys(d.cropColors))if(!/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(String(d.cropColors[c])))delete d.cropColors[c];
  }catch(e){console.error("データの型をそろえられませんでした",e);}
}
// 作業日の一覧を、古い順・重複なしで返す（文字1つ・配列のどちらでも読める。日付でないものは捨てる）
function workDates(p,k){
  const v=p?p[k]:null;
  const a=Array.isArray(v)?v:(v?[v]:[]);
  return [...new Set(a.map(x=>String(x||"").trim()).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)))].sort();
}
function empty(){return{fields:[],plantings:[],expenses:[],sales:[],assets:[],accounts:[],settings:{deduction:null},plots:[],waterlogs:[],cropColors:{},yearly:{},lastBackup:null,seq:1};}
function persistLocal(){
  try{
    localStorage.setItem(KEY,JSON.stringify(db));
    localSave.at=new Date();localSave.error="";
    return true;
  }catch(e){
    localSave.error="この端末への保存に失敗しました。画面を閉じずにバックアップを保存してください。";
    return false;
  }
}
// 管理用の項目とキーの並び順を除き、帳簿の内容を比較する（同じ版数の競合も検出）。
function ledgerSignature(data){
  const o=Object.assign(empty(),data);
  for(const k of ["rev","dirty","backupDirty","lastBackup","_backup"])delete o[k];
  return JSON.stringify(o,(k,v)=>v&&typeof v=="object"&&!Array.isArray(v)
    ?Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])):v);
}
// clean=true: 復元直後。共有ファイルへ反映されるまでは dirty を残す。
// remote=true: 共有ファイルから読み込んだ内容の保存（版数を進めず、ファイルへの書き戻しもしない）
/* ===== 入力する人の名前（この端末だけに保存。共有ファイルには入れない） =====
   共有ファイルにつなぐときに聞く。PCの操作ログと、記録の「入力した人（by）」「最後に直した人（upBy）」に使う。 */
const USER_KEY=()=>KEY+"-user";
// 改行などの制御文字を消して、最大30文字にする
const cleanUserName=v=>String(v==null?"":v).replace(/[\u0000-\u001f\u007f]/g,"").trim().slice(0,30);
function userName(){try{return cleanUserName(localStorage.getItem(USER_KEY())||"");}catch(e){return "";}}
function setUserName(v){
  const n=cleanUserName(v);
  if(!n)throw new Error("名前を入れてください");
  try{localStorage.setItem(USER_KEY(),n);}catch(e){throw new Error("この端末に名前を保存できませんでした："+e.message);}
  return n;
}
// 保存する前に、足した記録には「入力した人」、直した記録には「最後に直した人」を書く
const BY_KEYS=["by","upBy"];
const recBody=r=>JSON.stringify(r,(k,v)=>BY_KEYS.includes(k)?undefined:v);
function stampUser(){
  try{
    const who=userName();
    const prev=hist.last?JSON.parse(hist.last):null;if(!prev)return;
    for(const k of DB_LISTS){
      const old=new Map((prev[k]||[]).map(r=>[r.id,r]));
      for(const r of db[k]||[]){
        const o=old.get(r.id);
        if(!o){ // 足した記録（複製でコピーされた名前は使わない）
          delete r.upBy;
          if(who)r.by=who;else delete r.by;
        }else if(who&&recBody(o)!==recBody(r))r.upBy=who;
      }
    }
  }catch(e){console.error("入力した人を書き込めませんでした（記録の保存は続けます）",e);}
}
function save(clean,remote,noHist){
  sanitizeDb(db); // 農業AIの下書きなど、画面以外から入った値も、保存の前に型をそろえる
  if(!remote&&!noHist)stampUser(); // 取り消し・やり直し・他の端末からの取り込みでは書かない
  if(!remote&&!noHist)pushHist(); // 変更前の状態を「元に戻す」用に残す
  if(!remote)db.rev=(db.rev||0)+1; // 他のパソコンとの更新の前後を判断するための版数
  db.dirty=!remote;
  db.backupDirty=!clean;
  persistLocal();
  if(!remote)queueWrite();
}
// ダウンロード要求が成功した時点を記録する。OS側での保存完了はブラウザから確認できない。
function recordBackup(snapshot){
  db.lastBackup=snapshot.lastBackup;
  db.backupDirty=ledgerSignature(db)!==ledgerSignature(snapshot);
  persistLocal();updateSyncUI();
}
function uid(){
  // 古いバックアップの連番が欠けていても、登録済みの番号を再利用しない。
  let next=Number.isSafeInteger(+db.seq)&&+db.seq>0?+db.seq:1;
  for(const k of ["fields","plots","plantings","accounts","expenses","sales","assets","waterlogs"]){
    for(const r of db[k]||[]){if(Number.isSafeInteger(+r.id)&&+r.id>=next)next=+r.id+1;}
  }
  if(!Number.isSafeInteger(next)||!Number.isSafeInteger(next+1))throw new Error("登録番号の上限に達しました");
  db.seq=next+1;return next;
}
