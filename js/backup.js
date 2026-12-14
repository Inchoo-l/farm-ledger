"use strict";
// CSV出力・JSONバックアップ・復元
/* ========== CSV / バックアップ ========== */
function dl(name,text,type){
  const a=document.createElement("a");
  const url=URL.createObjectURL(new Blob([text],{type}));
  a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),10000); // すぐ消すと、ブラウザによっては保存が始まる前に無効になる
}
function csv(name){
  const E=ENT[name];
  const rows=db[name].filter(r=>inYear(r.date)&&inMode(r));
  // Excel で開いたときに「=」「+」「-」「@」で始まる文字が式として動かないよう、先頭に ' を付ける（数値はそのまま）
  const q=v=>{let s=String(v??"");if(typeof v=="string"&&/^[=+\-@\t\r]/.test(s))s="'"+s;return `"${s.replace(/"/g,'""')}"`;};
  const lines=[E.cols.map(c=>q(c.l)).join(",")];
  rows.forEach(r=>lines.push(E.cols.map(c=>{
    let v=r[c.k];
    if(c.t=="planting"){const p=db.plantings.find(x=>x.id==v);v=p?plantLabel(p):"";}
    if(c.t=="account"){const ac=db.accounts.find(x=>x.id==v);v=ac?ac.name:"";}
    if(c.t=="field"){const f=db.fields.find(x=>x.id==v);v=f?f.name:"";}
    if(c.calc=="wdur")v=waterDurText(r);
    if(c.calc=="wrate")v=waterRateText(r);
    if(c.t=="check")v=v?"有":"";
    return q(v);}).join(",")));
  dl(`${name}_${year}.csv`,"﻿"+lines.join("\r\n"),"text/csv");
}
// バックアップのファイル名に使う日付。西暦の下2桁＋月＋日（0なし）。例：2026年1月1日 → 26_1_1
function backupStamp(){const d=new Date();return `${String(d.getFullYear()).slice(-2)}_${d.getMonth()+1}_${d.getDate()}`;}
function backup(){
  const snapshot=JSON.parse(JSON.stringify(db));
  snapshot.lastBackup=new Date().toISOString();snapshot.backupDirty=false;
  dl(`agri-backup-${backupStamp()}.json`,JSON.stringify(snapshot,null,1),"application/json");
  recordBackup(snapshot);render();
}
function restore(inp){
  const f=inp.files[0];if(!f)return;
  const r=new FileReader();
  r.onerror=()=>alert("このファイルは読み込めません");
  r.onload=async()=>{
    inp.value=""; // 同じファイルをもう一度選べるように
    try{
      let o=JSON.parse(r.result);
      if(isEnv(o)){ // 暗号化バックアップ：パスワードで開く
        if(cryptoNeed())return;
        o=(await decryptWithPrompt(o,"暗号化バックアップを開く")).obj;
      }
      if(o&&o.format==="agri-ledger-incr"){alert("これは増分バックアップです。増分だけでは復元できません。\n「自動バックアップから復元（フル＋増分）」で、フォルダのファイルをすべて選んでください。");return;}
      if(!validData(o))throw new Error("帳簿データの形式が不正です");
      delete o._backup; // 自動バックアップのフルに付く管理用の項目は、データには入れない
      if(!confirm("現在のデータをすべて置き換えます。よろしいですか？"))return;
      const oldRev=db.rev||0;
      db=fixDb(o);
      db.rev=Math.max(oldRev,o.rev||0); // 共有ファイルより古い版数にならないようにする
      save(true);render();alert("復元しました");
    }catch(e){if(!e.cancel)alert("このファイルは読み込めません");}
  };r.readAsText(f);
}
/* ===== ファイルの記録を、今のデータに合わせる（置き換えない） =====
   退避したデータ（agri-conflict-local.json など）や、別の端末のバックアップを選ぶと、
   今のデータに無い記録・空の項目だけを足す。両方で違う値になっている項目は、今のデータの値を残す。 */
function mergeFromFile(inp){
  const f=inp.files[0];if(!f)return;
  const r=new FileReader();
  r.onerror=()=>alert("このファイルは読み込めません");
  r.onload=async()=>{
    inp.value=""; // 同じファイルをもう一度選べるように
    try{
      let o=JSON.parse(r.result);
      if(isEnv(o)){if(cryptoNeed())return;o=(await decryptWithPrompt(o,"暗号化バックアップを開く")).obj;}
      if(o&&o.format==="agri-ledger-incr")throw new Error("増分バックアップは合わせられません");
      if(!validData(o))throw new Error("帳簿データの形式が不正です");
      delete o._backup;
      const res=mergeLedgers(db,fixDb(o),null,"remote"); // 今のデータ（remote 側）を優先する
      if(ledgerSignature(res.data)===ledgerSignature(db)){alert("このファイルには、今のデータに無い記録はありませんでした");return;}
      const keep=res.conflicts.length?`\n両方で違う値になっている項目 ${res.conflicts.length}か所は、今のデータの値を残します。`:"";
      if(!confirm(`「${f.name}」の記録を、今のデータに合わせます（${mergeSummary(res.stats)}）。${keep}\n今のデータは置き換えません。元に戻す操作で、合わせる前に戻せます。よろしいですか？`))return;
      const rev=db.rev||0,lastBackup=db.lastBackup;
      db=fixDb(res.data);db.rev=rev;db.lastBackup=lastBackup;
      save();render();alert("合わせました（"+mergeSummary(res.stats)+"）");
    }catch(e){if(!e.cancel)alert("合わせられませんでした："+(e.message||e));}
  };r.readAsText(f);
}
/* ===== 自動バックアップ（フル＋増分）から復元 =====
   Googleドライブの「バックアップ」フォルダのファイル（フル1個＋増分いくつか）を、すべて選んでもらい、
   フル → 増分を日付の順に当てはめて、元の状態に戻す。暗号化されていれば、パスワードを聞く。
   増分が抜けていれば、どこが足りないかを伝えて、何も変えずに止める。 */
async function restoreChainFiles(inp){
  try{
    const files=[...(inp.files||[])];
    if(!files.length)return;
    const texts=await Promise.all(files.map(f=>f.text()));
    inp.value=""; // 同じファイルをもう一度選べるように
    const objs=[],keys={}; // keys: salt → 復号の鍵（同じパスワードなら、1回の入力ですべて開く）
    for(let i=0;i<texts.length;i++){
      let o;
      try{o=JSON.parse(texts[i]);}catch(e){throw new Error(`「${files[i].name}」は読めないファイルです（バックアップのファイルではありません）`);}
      if(isEnv(o)){
        if(cryptoNeed())return;
        if(keys[o.salt])o=await decryptEnv(o,keys[o.salt]);
        else{const r=await decryptWithPrompt(o,"バックアップを開く（"+files[i].name+"）");keys[o.salt]=r.c;o=r.obj;}
      }
      objs.push(o);
    }
    const {full,incrs}=BackupChain.buildChain(objs);
    const res=BackupChain.restoreChain(full,incrs);
    if(!validData(res.state))throw new Error("復元する帳簿データの形式が不正です");
    const msg=`フルバックアップ（${full._backup.date}）＋増分${res.count}件 を当てはめて、${res.last.date} の状態に戻します。\n\n現在のデータはすべて置き換えます（元に戻す操作で、復元前に戻せます）。よろしいですか？`;
    if(!confirm(msg))return;
    const oldRev=db.rev||0;
    db=fixDb(res.state);
    db.rev=Math.max(oldRev,res.state.rev||0); // 共有ファイルより古い版数にならないようにする
    save(true);render();
    alert(`復元しました（${res.last.date} の状態）`);
  }catch(e){if(!e||!e.cancel)alert("復元できませんでした：\n"+((e&&e.message)||e));}
}
function dataView(){
  return syncCard()+`<div class="card"><h2>自動バックアップから復元（フル＋増分）</h2>
   <p>「バックアップ」フォルダのファイルを<b>すべて</b>選びます。${guideLink("backup","くわしく")}</p>
   <div class="bar"><label class="g" style="display:inline-block;margin:0;padding:5px 10px;border:1px solid var(--main);border-radius:6px;cursor:pointer;color:var(--main)">自動バックアップから復元（ファイルを複数選ぶ）
     <input type="file" accept=".json" multiple style="display:none" onchange="restoreChainFiles(this)"></label></div></div>
   <div class="card"><h2>バックアップと復元</h2>
   <p><b>データはこのブラウザの中だけにあります。</b>定期的に保存して、別の場所にも置いてください。</p>
    <p>最終バックアップ出力：${esc(backupTime())}${db.backupDirty?"（以降に変更あり）":""}</p>
   <div class="bar"><button class="b" onclick="backup()">バックアップを保存（JSON）</button>
   <button class="g" onclick="backupEnc()">暗号化してバックアップ</button>
   <label class="g" style="display:inline-block;margin:0;padding:5px 10px;border:1px solid var(--main);border-radius:6px;cursor:pointer;color:var(--main)">復元する
     <input type="file" accept=".json" style="display:none" onchange="restore(this)"></label>
   <label class="g" style="display:inline-block;margin:0;padding:5px 10px;border:1px solid var(--main);border-radius:6px;cursor:pointer;color:var(--main)">ファイルの記録を合わせる
     <input type="file" accept=".json" style="display:none" onchange="mergeFromFile(this)"></label></div>
   <p class="warn">「復元する」は今のデータをすべて置き換えます。置き換えずに足すときは「ファイルの記録を合わせる」を使います。</p></div>`;
}
