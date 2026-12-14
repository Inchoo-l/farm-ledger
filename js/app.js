"use strict";
// 画面全体の描画・タブ・青色申告の条件チェック
/* ========== 描画 ========== */
const tabsFor=()=>mode=="all"
  ?[["dash","全体の集計（申告用）"],["accounts","貯金・口座"],["etax","e-Tax入力ガイド"],["glossary","用語集"],["data","バックアップ"]]
  :mode=="hat"
  ?[["map","区画マップ"],["plantings","作付"],["expenses","経費"],["sales","売上・収入"],["accounts","貯金・口座"],["dash","畑の集計"],["fields","畑の一覧"],["ai","農業AI"],["glossary","用語集"]] // 畑にも経費・売上・口座（田んぼ・畑・全体で共通）・集計を出す。減価償却は田んぼ側だけ
  :[["dash","集計"],["expenses","経費"],["sales","売上・収入"],["accounts","貯金・口座"],["plantings","作付・苗"],["waterlogs","入水記録"],["ai","農業AI"],["fields","田んぼの一覧"],["assets","減価償却（高い機械）"],["glossary","用語集"]];
let statusOpen=false;
try{statusOpen=localStorage.getItem("agri-status-open")==="1";}catch(e){}
function toggleStatus(){
  statusOpen=!statusOpen;
  try{localStorage.setItem("agri-status-open",statusOpen?"1":"0");}catch(e){}
  render();
}
function openExtraAI(){
  $("extras").open=false;
  tab="ai";render();$("aiHeading").focus();
}
/* ===== 使い方ガイドへのリンク =====
   細かい説明は画面に書かず、guide.html の章に飛ぶ（新しいタブで開く）。章が無いタブ（農業AI・入水記録）には出さない */
const GUIDE_IDS={expenses:"expenses",sales:"sales",accounts:"accounts",plantings:"plantings",fields:"fields",assets:"assets",
  map:"map",etax:"etax",glossary:"glossary",data:"backup"};
function guideId(t){return t=="dash"?(mode=="all"?"total":"summary"):GUIDE_IDS[t]||"";}
// a＝章の id。label＝リンクの文字
function guideLink(a,label){return a?`<a class="guidelink" href="guide.html#${a}" target="_blank" rel="noopener">${esc(label||"使い方")}</a>`:"";}
function navigateTo(next,section=mode){
  mode=section;tab=next;render();window.scrollTo(0,0);
}
function navigation(tabs){
  const available=tabs.filter(([k])=>k!="ai"||aiReady()&&aiConf.pin!==false);
  const primary=mode==="rice"?["dash","expenses","sales","accounts"]:
    mode==="hat"?["map","expenses","sales","dash"]:["dash","accounts","etax","data"];
  const short={dash:"集計",expenses:"経費",sales:"売上",accounts:"口座",map:"マップ",etax:"e-Tax",data:"保存"};
  const other=available.filter(([k])=>!primary.includes(k));
  const button=([key,label])=>`<button ${key===tab?'class="on" aria-current="page"':''} onclick="navigateTo('${key}')">${label}</button>`;
  return primary.map(k=>button([k,short[k]])).join("")+`
    <button popovertarget="otherTabs" class="${primary.includes(tab)?'':'on'}">その他⌄</button>
    <div class="panel" popover id="otherTabs">${other.map(button).join("")}</div>`;
}
function render(){
  const tabs=tabsFor();
  if(!tabs.some(t=>t[0]==tab))tab=tabs[0][0];
  document.body.className=mode;
  $("modes").innerHTML=[["rice","田んぼ"],["hat","畑"],["all","全体"]].map(([k,l])=>`<button class="${k==mode?"on":""}" aria-pressed="${k===mode}" onclick="navigateTo('${k==='hat'?'map':'dash'}','${k}')">${l}</button>`).join("");
  $("year").innerHTML=yearList().map(y=>`<option ${y==year?"selected":""}>${y}</option>`).join("");
  $("nav").innerHTML=navigation(tabs);
  updateSyncUI();updateUndoUI();
  renderTaxStatus();
  const v=$("view");
  let html;
  if(tab=="dash")html=dash();
  else if(tab=="data")html=dataView();
  else if(tab=="glossary")html=glossView();
  else if(tab=="etax")html=etaxView();
  else if(tab=="map")html=mapView();
  else if(tab=="ai")html=typeof aiView=="function"?aiView():"";
  else html=(tab=="waterlogs"&&typeof aiWaterCard=="function"?aiWaterCard():"")+listView(tab); // 入水記録の上に、入水時間の予測
  // 口座が未設定の経費・売上があれば、画面の上に知らせる
  // （畑モードでは、経費・売上のタブにだけ出す）
  const gid=guideId(tab);
  $("helpLink").innerHTML=guideLink(gid,"この画面の使い方")||'<a href="guide.html" target="_blank" rel="noopener">使い方ガイド</a>';
  v.innerHTML=(tab=="glossary"||tab=="data"||tab=="map"||tab=="waterlogs"||tab=="ai"||(mode=="hat"&&tab!="expenses"&&tab!="sales")?"":acctBanner())+html;
  thScope(v);
}
// 表の見出しが「列の見出し」か「行の見出し」かを付ける（読み上げソフトで、表の数字が何の値か分かるように）
// thead の中・見出しだけの行＝列（col）、行の先頭など＝行（row）
function thScope(root){
  try{
    root.querySelectorAll("th:not([scope])").forEach(th=>{
      const tr=th.parentElement;
      th.scope=th.closest("thead")||(tr&&[...tr.children].every(c=>c.tagName=="TH"))?"col":"row";
    });
  }catch(e){console.error(e);} // 付けられなくても、画面はそのまま使える
}
function renderTaxStatus(){
  const st=$("status");
  st.hidden=mode!="all"||(tab!="dash"&&tab!="etax");
  if(st.hidden){st.innerHTML="";return;}
  const probs=checkBlue();
  st.className=probs.length?"checklist":"";
  st.innerHTML=probs.length
    ?`<button type="button" class="sthead" aria-expanded="${statusOpen}" onclick="toggleStatus()">
        <span>申告に向けた確認事項（${year}年分・${probs.length}件）</span><span>${statusOpen?"▲ たたむ":"▼ 内容を見る"}</span></button>
      ${statusOpen?`<ul>${probs.map(p=>`<li>${p}</li>`).join("")}</ul><button class="g" onclick="tab='dash';render();$('deduction').focus()">控除額・承認状況を設定する</button>`:""}`
    :`${year}年分：アプリ内の入力チェックが完了しました（税務上の適用要件は別途確認）`;
}
function yearList(){
  const s=new Set([new Date().getFullYear(),year]);
  [...db.expenses,...db.sales].forEach(r=>r.date&&s.add(+r.date.slice(0,4)));
  db.plantings.forEach(p=>p.year&&s.add(+p.year));
  return [...s].sort((a,b)=>b-a);
}
/* 青色申告の条件チェック（不足項目の一覧を返す） */
function checkBlue(){
  const p=[];
  const ex=db.expenses.filter(e=>inYear(e.date));
  const sl=db.sales.filter(s=>inYear(s.date));
  if(db.settings.deduction==null)p.push("控除額が未設定です（「全体の集計」で申告方法に合う金額を選んでください）");
  if(!db.settings.approved)p.push("「青色申告承認申請書」の提出・承認が未確認です（集計タブの設定でチェックしてください）");
  if(!db.fields.length)p.push("田んぼ・畑が未登録です");
  if(!db.plantings.some(x=>x.year==year))p.push(`${year}年産の作付（品種）が未登録です`);
  if(!sl.length)p.push("売上・収入が1件も入力されていません");
  if(!ex.length)p.push("経費が1件も入力されていません");
  const noVendor=ex.filter(e=>!String(e.vendor||"").trim()).length;
  if(noVendor)p.push(`取引先が空欄の経費が${noVendor}件あります（帳簿には取引の相手方が必要です）`);
  const noBuyer=sl.filter(s=>(s.kind=="出荷売上（JA等）"||s.kind=="直売・相対売上")&&!String(s.buyer||"").trim()).length;
  if(noBuyer)p.push(`出荷先が空欄の売上が${noBuyer}件あります`);
  if((+db.settings.deduction||0)>=550000)p.push("55万円・65万円の控除には、貸借対照表を含む複式簿記の帳簿が必要です。このアプリだけでは満たせないため、会計ソフトを使うか控除額を10万円にしてください");
  return p;
}
$("year").onchange=e=>{year=+e.target.value;render();};
