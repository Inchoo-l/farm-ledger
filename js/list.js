"use strict";
// 一覧画面（経費・売上・作付などの表）
/* 一覧や表の「入力がない場所」はハイフンで表示する */
const hy=v=>(v===""||v==null||v===false)?"-":v;
const expenseHelp=()=>"";
// 一覧の見出しに出す項目名（入力画面用の長い説明「（…）」「 ※…」は取り除く。畑では米向けの言葉を外す）
function colLabel(c){
  let l=c.l.split("（")[0].split(" ※")[0];
  if(mode=="hat"&&c.k=="yield")l="収量(kg)";
  return l;
}
// 一覧の表の見出し行と、記録1件ぶんの行（経費の検索表示 expfilter.js でも同じものを使う）
const listHead=cols=>`<tr class="hd">${cols.map(c=>`<th class="${c.t=="number"?"n":""}">${esc(colLabel(c))}${c.g?q(c.g):""}</th>`).join("")}<th></th></tr>`;
let fullTransactions=false;
function transactionList(name,cols,rows){
  const toggle=`<div class="bar"><button class="g" onclick="fullTransactions=!fullTransactions;render()">${fullTransactions?"簡易表示に戻す":"全項目を一覧表示"}</button></div>`;
  if(fullTransactions)return toggle+`<div class="scroll"><table class="lt">${listHead(cols)}${rows.map(r=>listRow(name,cols,r)).join("")}</table></div>`;
  return toggle+rows.map(r=>{
    const label=name==="sales"?r.buyer||r.kind:r.vendor||r.desc||r.category;
    return `<details class="transaction"><summary><time>${esc(String(r.date||"").slice(5).replace("-","/"))}</time><span>${esc(label||"未設定")}</span><b>${yen(r.amount)} 円</b></summary>
      <table class="lt">${listRow(name,cols,r)}</table></details>`;
  }).join("");
}
function listRow(name,cols,r){
  const dup=name=="expenses"||name=="sales"||name=="waterlogs"; // 経費・売上・入水記録は「複製」できる
  return `<tr>${cols.map(c=>`<td class="${c.t=="number"?"n":""}" data-label="${esc(colLabel(c))}">${cell(name,c,r)}</td>`).join("")}
      <td class="act">${dup?`<button class="g" onclick="edit('${name}',null,${+r.id})">複製</button> `:""}<button class="g" onclick="edit('${name}',${+r.id})">編集</button> <button class="g d" onclick="del('${name}',${+r.id})">削除</button>${byLine(r)}</td></tr>`;
}
// 入力した人・最後に直した人（名前が無い古い記録では何も出さない）
function byLine(r){
  if(!r||(!r.by&&!r.upBy))return "";
  const a=[];
  if(r.by)a.push(`入力：${esc(r.by)}`);
  if(r.upBy&&r.upBy!==r.by)a.push(`修正：${esc(r.upBy)}`);
  else if(r.upBy&&!r.by)a.push(`修正：${esc(r.upBy)}`);
  return `<div class="byline">${a.join("・")}</div>`;
}
function cell(ent,c,r){
  const v=r[c.k];
  try{
    let out;
    // 経費の検索中は、ヒットした部分に <mark> を付けて表示する（expfilter.js）
    if(ent=="expenses"&&typeof expCellMark=="function"){const m=expCellMark(c,r);if(m!==null)return m;}
    if(c.calc=="bal")out=yen(acctBal(r)); // 口座の現在残高（計算値）
    else if(c.calc=="cover")out=esc(coverText(r)); // 被覆資材（マルチ・藁）
    else if(c.calc=="wdur")out=esc(waterDurText(r)); // 入水した時間
    else if(c.calc=="wrate")out=esc(waterRateText(r)); // 1時間に上がった水深
    else if(c.t=="field"){const f=db.fields.find(x=>x.id==v);out=esc(f?f.name:"");}
    else if(c.t=="plot"){const pl=(db.plots||[]).find(x=>x.id==v);out=esc(pl?pl.name:"");}
    else if(c.t=="planting"){const p=db.plantings.find(x=>x.id==v);out=p?esc(plantLabel(p)):"共通";}
    else if(c.t=="account"){const a=db.accounts.find(x=>x.id==v);out=a?esc(a.name):"";}
    else if(c.t=="area")out=v===""||v==null?"":`${esc(v)}a（${tanbaStr(v)}）`;
    else if(c.t=="check")out=v?"○":"";
    else if(c.t=="dates")out=esc(workDates(r,c.k).map((d,i)=>`${i+1}回目 ${d}`).join("、")); // 追肥・間引きなど、何回もある日付
    else if(c.raw)out=esc(v); // 年産など、カンマを付けない数字
    else if(c.t=="number"&&v!==""&&v!=null)out=numberText(c,v);
    else out=esc(v);
    return hy(out);
  }catch(e){return "-";}
}

// 田んぼモードの「作付・苗」タブ：一覧と履歴（時間軸）の切り替え
let plantSub="list"; // list | time
const plantSubTabs=()=>`<span class="subtab"><button class="${plantSub=="list"?"on":""}" onclick="plantSub='list';render()">一覧</button><button class="${plantSub=="time"?"on":""}" onclick="plantSub='time';mapTLScroll='today';render()">履歴（時間軸）</button></span>`;
function listView(name){
  // 田んぼの作付は、時間軸の表示にも切り替えられる（maptl.js）。失敗したら一覧に戻す
  if(name=="plantings"&&mode=="rice"&&plantSub=="time"&&typeof riceTimelineView=="function"){
    try{return riceTimelineView();}
    catch(e){plantSub="list";try{console.error(e);toast("時間軸の表示でエラーが出たため、一覧を表示しています："+(e.message||e));}catch(_){}}
  }
  // 経費は、検索・絞り込み付きの専用の表示（expfilter.js）を使う。失敗したら従来の表示に戻す
  if(name=="expenses"&&typeof expView=="function"){
    try{return expView();}
    catch(e){try{console.error(e);toast("経費の検索表示でエラーが出たため、通常の一覧を表示しています："+(e.message||e));}catch(_){}}
  }
  const E=ENT[name];let rows=name=="accounts"?[...db[name]]:db[name].filter(inMode); // 口座は田・畑・全体で共通
  const title=name=="fields"?MODE_NAME[mode]+"の一覧":E.title;
  if(name=="expenses"||name=="sales"||name=="waterlogs")rows=rows.filter(r=>inYear(r.date));
  if(name=="waterlogs")rows=[...rows].sort((a,b)=>String(b.date||"").localeCompare(String(a.date||""))||String(b.start||"").localeCompare(String(a.start||""))||(+b.id||0)-(+a.id||0));
  if(name=="plantings")rows=rows.filter(r=>r.year==year);
  if(name=="expenses"||name=="sales")rows=[...rows].sort(byDateDesc);
  const cols=TABLE_COLS[name].filter(k=>!(mode=="hat"&&k=="rent")&&!(mode!="hat"&&(k=="plotId"||k=="cover"))).map(k=>E.cols.find(c=>c.k==k));
  let total="";
  if(name=="expenses"||name=="sales")total=`<span><b>${year}年 合計：${yen(rows.reduce((s,r)=>s+(+r.amount||0),0))} 円</b>（${rows.length}件）</span>`;
  if(name=="accounts")total=`<span><b>現在の貯金額 合計：${yen(rows.reduce((s,r)=>s+acctBal(r),0))} 円</b>（${rows.length}口座）</span>`;
  let hint="";
  if(name=="expenses")hint=expenseHelp();
  if(name=="fields")hint=`<p class="hint">面積の換算：
    <select aria-label="面積の表示のしかた" onchange="db.settings.unit=this.value;save();render()">
     <option value="exact" ${db.settings.unit!="approx"?"selected":""}>尺貫法どおり（1反＝約991.7㎡＝約9.92a）</option>
     <option value="approx" ${db.settings.unit=="approx"?"selected":""}>概算（1反＝10a）</option></select>
    　1a＝100㎡</p>`;
  if(name=="waterlogs"){
    // 圃場ごとの減水深の目安（雨なし・実測の記録から）
    const loss=db.fields.filter(inMode).map(f=>[f,waterLossText(f.id)]).filter(x=>x[1]);
    hint=(loss.length?`<p><b>減水深の目安</b>（雨なし・実測の記録から）：${loss.map(([f,t])=>`${esc(f.name)} ${esc(t)}`).join("　")}</p>`:"");
  }
  if(name=="plantings"&&!db.fields.some(inMode))hint=`<p class="hint">先に「${mode=="hat"?"畑":"田んぼ"}」を登録してください。</p>`;
  return `<div class="card"><div class="bar"><h2 style="margin:0">${title}</h2>${name=="plantings"&&mode=="rice"?plantSubTabs():""}
    <button class="b" onclick="edit('${name}')">＋ 追加</button>${total}
    ${(name=="expenses"||name=="sales"||name=="waterlogs")?`<button class="g" onclick="csv('${name}')">CSV出力（${year}年）</button>`:""}</div>${hint}
    ${name==="sales"&&rows.length?transactionList(name,cols,rows):`<div class="scroll"><table class="lt">${listHead(cols)}
    ${rows.map(r=>listRow(name,cols,r)).join("")
      ||`<tr><td colspan="${cols.length+1}" class="hint">データがありません</td></tr>`}
    </table></div>`}</div>`;
}
