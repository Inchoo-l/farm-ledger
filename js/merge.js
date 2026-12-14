"use strict";
/* ========== 2つの帳簿データを合わせる（共有ファイル と この端末） ==========
   mergeLedgers(remote, local, base, prefer)
     remote：共有ファイルの内容 / local：この端末の内容
     base  ：前回そろっていたときの内容（無ければ null。そのときは「片方だけにある値は残す」で合わせる）
     prefer：両方で違う値に直した項目をどちらに合わせるか（"local" / "remote"）。省くと "remote"
   戻り値：{data, conflicts, stats}
     data      ：合わせた内容（remote・local は書き換えない）
     conflicts ：両方で違う値に直した項目（[{list, id, key, local, remote}]）。0件なら自動で合わせてよい
     stats     ：{added, updated, removed, renumbered}（この端末から足した・直した・消した件数、番号を付け直した件数）
   記録の番号（id）は端末ごとに連番で付けるため、別々の端末で同じ番号の別の記録ができることがある。
   その場合は、この端末の記録に新しい番号を付け、その記録を指している番号（圃場・区画・作付・口座）も付け直す。 */

const MERGE_REFS={fieldId:"fields",plotId:"plots",plantingId:"plantings",accountId:"accounts"};
// 地図上の位置・大きさ。両方で違っても、どちらかに合わせるだけで困らないので、競合にしない
const MERGE_SOFT=new Set(["sx","sy","sw","sh","sz","mx","my","mw","mh","by","upBy"]); // 位置・大きさと、入力した人の名前
// 同じ番号でも、ここが違えば別の記録とみなす（前回の内容が無いときだけ使う）
const MERGE_ID_KEYS={fields:["name"],plots:["name"],plantings:["variety"],accounts:["name"],assets:["name"],
  expenses:["date"],sales:["date"],waterlogs:["date","fieldId"]};

const mgJson=v=>JSON.stringify(v===undefined?null:v);
const mgEmpty=v=>v==null||v===""||(Array.isArray(v)&&!v.length);
const mgSame=(a,b)=>mgJson(a)===mgJson(b)||(mgEmpty(a)&&mgEmpty(b));
const mgDateList=v=>Array.isArray(v)&&v.every(x=>typeof x=="string");
// 前回の内容が無いとき、片方ずつにしか無い記録どうしで、ここが同じなら同じ記録を入れ直したものとみなす
const MERGE_SAME_KEYS={expenses:["date","amount"],sales:["date","amount"],plantings:["variety","plantDate","plotId"],
  waterlogs:["date","fieldId","time"],fields:["name"],plots:["name","fieldId"],accounts:["name"],assets:["name"]};
const mgKey=(k,r)=>MERGE_SAME_KEYS[k]?mgJson(MERGE_SAME_KEYS[k].map(f=>mgEmpty(r[f])?"":String(r[f]))):null;
// 番号を除いた中身（同じ記録を別の番号で2回入れたものを見つける）
const mgBody=r=>{const o=Object.assign({},r);delete o.id;return JSON.stringify(Object.keys(o).sort().map(k=>[k,o[k]]));};

// 項目1つを合わせる。b＝前回の値（無ければ undefined）。戻り値 {v, conflict}
function mergeValue(key,l,r,b,hasBase,prefer){
  if(mgSame(l,r))return{v:r};
  // 日付の一覧（追肥・間引き）は、両方の日付を残す（前回から消した日付は消す）
  if(mgDateList(l)&&mgDateList(r)||(mgDateList(l)&&mgEmpty(r))||(mgDateList(r)&&mgEmpty(l))){
    const L=new Set(l||[]),R=new Set(r||[]),B=new Set(hasBase&&Array.isArray(b)?b:[]);
    const out=[...new Set([...L,...R])].filter(d=>!B.has(d)||(L.has(d)&&R.has(d)));
    return{v:out.sort()};
  }
  if(hasBase){
    if(mgSame(l,b))return{v:r};   // この端末は変えていない → 共有ファイルの値
    if(mgSame(r,b))return{v:l};   // 共有ファイルは変えていない → この端末の値
  }else{
    if(mgEmpty(r))return{v:l};    // 片方だけに値がある → 値がある方
    if(mgEmpty(l))return{v:r};
  }
  if(MERGE_SOFT.has(key))return{v:r};
  return{v:prefer=="local"?l:r,conflict:true};
}

// 設定・作物の色・年ごとの設定など、番号を持たない値（キーごとに合わせる）
function mergeObject(name,l,r,b,hasBase,prefer,conflicts){
  l=l&&typeof l=="object"?l:{};r=r&&typeof r=="object"?r:{};b=b&&typeof b=="object"?b:{};
  const out={};
  for(const k of new Set([...Object.keys(r),...Object.keys(l)])){
    const inL=k in l,inR=k in r,inB=hasBase&&k in b;
    if(inL&&!inR){if(!(inB&&mgSame(l[k],b[k])))out[k]=l[k];continue;}       // 共有ファイルで消した（この端末で変えていなければ消す）
    if(inR&&!inL){if(!(inB&&mgSame(r[k],b[k])))out[k]=r[k];continue;}
    const m=mergeValue(k,l[k],r[k],b[k],inB,prefer);
    if(m.conflict)conflicts.push({list:name,id:"",key:k,local:l[k],remote:r[k]});
    out[k]=m.v;
  }
  return out;
}

function mergeLedgers(remote,local,base,prefer){
  if(!remote||!local)throw new Error("合わせるデータがありません");
  prefer=prefer=="local"?"local":"remote";
  const hasBase=!!(base&&typeof base=="object");
  const R=JSON.parse(JSON.stringify(remote)),L=JSON.parse(JSON.stringify(local)),B=hasBase?JSON.parse(JSON.stringify(base)):{};
  const lists=typeof DB_LISTS!="undefined"?DB_LISTS:Object.keys(MERGE_ID_KEYS);
  const conflicts=[],stats={added:0,updated:0,removed:0,renumbered:0};
  // 新しく付ける番号は、両方・前回のどの番号よりも大きくする
  let next=Math.max(+R.seq||1,+L.seq||1,1);
  for(const o of [R,L,B])for(const k of lists)for(const r of o[k]||[])if(Number.isSafeInteger(+r.id)&&+r.id>=next)next=+r.id+1;
  const out=Object.assign({},R);

  // 1) この端末の記録のうち、共有ファイルの別の記録と番号がぶつかったものを見つけて、新しい番号を決める
  const remap={};
  for(const k of lists){
    remap[k]=new Map();
    const rIx=new Map((R[k]||[]).map(r=>[r.id,r])),bIx=new Map((B[k]||[]).map(r=>[r.id,r]));
    for(const l of L[k]||[]){
      const r=rIx.get(l.id);
      if(!r||mgSame(l,r))continue;
      const inBase=bIx.has(l.id);
      // 前回の内容に無い番号が両方にある＝別々の端末で同じ番号を付けた別の記録
      // 前回の内容が無いときは、名前・日付などが違えば別の記録とみなす
      const other=hasBase?!inBase:(MERGE_ID_KEYS[k]||[]).some(f=>!mgEmpty(l[f])&&!mgEmpty(r[f])&&!mgSame(l[f],r[f]));
      if(other){remap[k].set(l.id,next++);stats.renumbered++;}
    }
  }
  // この端末の記録の中の番号（id と、ほかの記録を指す番号）を付け直す
  const fixRefs=(rec,list)=>{
    const o=Object.assign({},rec);
    if(remap[list]&&remap[list].has(o.id))o.id=remap[list].get(o.id);
    for(const [f,t] of Object.entries(MERGE_REFS))if(remap[t]&&remap[t].has(o[f]))o[f]=remap[t].get(o[f]);
    return o;
  };

  // 2) 一覧ごとに合わせる
  for(const k of lists){
    const rList=R[k]||[],bIx=new Map((B[k]||[]).map(r=>[r.id,r]));
    const lList=(L[k]||[]).map(r=>fixRefs(r,k));
    const lIx=new Map(lList.map(r=>[r.id,r]));
    const rBodies=new Set(rList.map(mgBody));
    const res=[];
    for(const r of rList){
      const l=lIx.get(r.id),b=bIx.get(r.id);
      if(!l){
        // この端末に無い：前回はあって、共有ファイルで変えていない → この端末で消した
        if(b&&mgSame(r,b)){stats.removed++;continue;}
        res.push(r);continue;
      }
      if(mgSame(l,r)){res.push(r);continue;}
      const o={};
      for(const f of new Set([...Object.keys(r),...Object.keys(l)])){
        const m=mergeValue(f,l[f],r[f],b?b[f]:undefined,!!b,prefer);
        if(m.conflict)conflicts.push({list:k,id:r.id,key:f,local:l[f],remote:r[f]});
        if(m.v!==undefined)o[f]=m.v;
      }
      if(!mgSame(o,r))stats.updated++;
      res.push(o);
    }
    const rIds=new Set(rList.map(r=>r.id));
    // 共有ファイルにだけある記録の「日付・金額」など（前回の内容が無いときに、入れ直した記録を見分ける）
    const rOnly=new Set(hasBase?[]:rList.filter(r=>!lIx.has(r.id)).map(r=>mgKey(k,r)).filter(Boolean));
    for(const l of lList){
      if(rIds.has(l.id))continue;
      if(rOnly.has(mgKey(k,l))){stats.same=(stats.same||0)+1;continue;} // 同じ記録が別の番号で入っている
      const b=bIx.get(l.id);
      if(b&&mgSame(l,b))continue;          // 共有ファイルで消した（この端末で変えていない）
      if(rBodies.has(mgBody(l)))continue;   // 同じ中身の記録がもうある
      res.push(l);stats.added++;
    }
    out[k]=res;
  }
  for(const k of ["settings","cropColors","yearly"])
    out[k]=mergeObject(k,L[k],R[k],B[k],hasBase&&B[k]!==undefined,prefer,conflicts);
  out.seq=next;
  return{data:out,conflicts,stats};
}
// 合わせた結果を、人が読める短い文にする
function mergeSummary(st){
  const a=[];
  if(st.added)a.push(`追加${st.added}件`);
  if(st.updated)a.push(`修正${st.updated}件`);
  if(st.removed)a.push(`削除${st.removed}件`);
  if(st.renumbered)a.push(`番号の付け直し${st.renumbered}件`);
  if(st.same)a.push(`入れ直し済みとみなした記録${st.same}件`);
  return a.join("・")||"変更なし";
}
