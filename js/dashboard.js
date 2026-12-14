"use strict";
// 集計画面（収支・原価計算）
/* ========== 集計 ========== */
function dash(){
  const totals=ledgerTotals(inMode,mode=="all");
  const {ex,sl,cat:byCat,dep:depTotal,fam,expTotal:exTotal,incomeTotal:income,diff:before,shotoku:incomeAfter}=totals;
  const depRows=totals.assets.filter(r=>/^\d{4}-/.test(r.a.acquireDate)&&+r.a.acquireDate.slice(0,4)<=year);
  // 小作料は圃場マスタの年額も参考表示（二重計上を避けるため経費合計には含めない）
  // 棚卸高・専従者給与は農場全体の数字なので「全体」タブでのみ反映する
  const inv=totals.invClose-totals.invOpen;
  const ded=+db.settings.deduction||0;
  const byKind=incomeBreakdown(sl);
  const usedCats=Object.keys(byCat).filter(c=>byCat[c]);
  const seeds=ex.filter(e=>e.category=="種苗費").sort((a,b)=>-byDateDesc(a,b));
  const hasEntries=ex.length||sl.length||depTotal||fam||totals.invOpen||totals.invClose;
  const balanceText=before>0?"収入のほうが多いので、もうけが出ています。":before<0?"経費のほうが多く、赤字になっています。":hasEntries?"収支は差し引き0円です。":"まだ取引がありません。";

  // 作付別原価
  const pl=db.plantings.filter(p=>p.year==year&&inMode(p));
  const common=ex.filter(noPlanting).reduce((s,e)=>s+expAmt(e),0)+depTotal;
  const totalArea=pl.reduce((s,p)=>s+(+(db.fields.find(f=>f.id==p.fieldId)||{}).area||0),0);
  const prow=pl.map(p=>{
    const f=db.fields.find(x=>x.id==p.fieldId)||{};
    const area=+f.area||0;
    const direct=ex.filter(e=>e.plantingId==p.id).reduce((s,e)=>s+expAmt(e),0);
    const share=totalArea?common*area/totalArea:0; // 共通費は面積比で按分
    const cost=direct+share;
    const rev=sl.filter(s=>s.plantingId==p.id).reduce((s,r)=>s+(+r.amount||0),0);
    const y=+p.yield||0;
    return{p,f,area,direct,share,cost,rev,y};
  });
  const warnNoLink=ex.filter(e=>e.category=="種苗費"&&noPlanting(e)).length;
  const catMax=Math.max(1,...Object.values(byCat));
  const barMax=Math.max(income,exTotal,1);
  const steps=[["1","口座を登録","お金の出し入れをする口座",db.accounts.length>0,"accounts"],
    ["2","圃場を登録","田んぼ・畑の名前と広さ",db.fields.some(inMode),"fields"],
    ["3","作付を登録","いつ・何の品種を植えたか",pl.length>0,"plantings"]];
  const stepsCard=mode=="all"?"":`<details class="card setup" ${steps.every(s=>s[3])?"":"open"}><summary>はじめかた <small>${steps.filter(s=>s[3]).length} / 3 完了</small></summary>
    <div class="steps">
    ${steps.map(([n,t,s,done,tb])=>`<button type="button" title="${s}" class="step ${done?"done":""}" onclick="navigateTo('${tb}');${done?"":`edit('${tb}')`}"><span>${done?"✓":n}</span>${t}</button>`).join("")}</div></details>`;

  return `
  <div class="card overview">
    <div class="balance">
      <svg aria-hidden="true" viewBox="0 0 320 140" fill="none" stroke="currentColor" stroke-width="1.6">
        <circle cx="240" cy="41" r="23" fill="#ffe6a0" stroke="none"/>
        <path d="M38 98Q88 87 143 53T224 64Q267 36 326 52M84 102Q135 66 215 81T330 73M0 140Q138 61 326 115M69 142Q144 94 316 119M139 142Q192 111 328 126M203 144Q251 124 330 132M170 78l17-14 18 14m-31-3v6m27-6v6M264 81V54m-7 15 7-20 8 20z"/>
      </svg>
      <h2>${mode==="all"?"申告用の合計":MODE_NAME[mode]} ・ ${year}年の収支概算</h2>
      <strong>${yen(before)} <small>円</small></strong> 差引金額${q("差引金額")}
      <p>${balanceText}</p>
    </div>
    <div class="metrics">
      <div>収入金額${q("収入金額")}<b>${yen(income)} 円</b><div class="meter"><i style="width:${Math.max(0,income)/barMax*100}%"></i></div></div>
      <div>必要経費${q("必要経費")}<b>${yen(exTotal)} 円</b><div class="meter"><i style="width:${Math.max(0,exTotal)/barMax*100}%"></i></div></div>
    </div>
    ${mode=="all"?`<div class="kpi">
      <div><small>青色申告特別控除${q("青色申告特別控除")}</small><b>${yen(totals.ded)} 円</b></div>
      <div><small>農業所得${q("農業所得")}<br>税金の計算のもと（概算）</small><b>${yen(incomeAfter)} 円</b></div>
      <div><small>現在の貯金額${q("貯金額")}<br>${db.accounts.length}口座の合計</small><b>${yen(totalBal())} 円</b></div>
    </div>`:`<div class="quick"><button class="b" onclick="edit('expenses')">＋ 経費を入力</button><button class="b" onclick="edit('sales')">＋ 売上を入力</button></div>`}
    ${mode!="all"?"":`<p class="hint"><label for="deduction">控除額の設定</label><select id="deduction" onchange="db.settings.deduction=this.value===''?null:+this.value;save();render()">
      <option value="" ${db.settings.deduction==null?"selected":""}>未設定（選んでください）</option>
      ${[[100000,"10万円（簡易簿記・適用要件を確認）"],[550000,"55万円（別途、複式簿記の帳簿が必要）"],[650000,"65万円（別途、複式簿記・e-Tax等の要件を確認）"],[0,"なし"]].map(([v,l])=>`<option value="${v}" ${db.settings.deduction!=null&&v==ded?"selected":""}>${l}</option>`).join("")}</select>
       ${db.settings.deduction==null?"控除額が未設定のため、現在は控除なしで概算しています。":""}
      　<label style="display:inline;margin:0"><input type="checkbox" ${db.settings.approved?"checked":""} onchange="db.settings.approved=this.checked;save();render()" style="width:auto"> 青色申告承認申請書を提出し承認済み</label>${q("青色申告承認申請書")}${q("複式簿記")}
      　※概算です。実際の申告は税務署・税理士・会計ソフトで確認してください。</p>`}
    ${warnNoLink?`<p class="warn">作付に紐づいていない「種苗費」が${warnNoLink}件あります（品種別の原価に反映されません）。</p>`:""}
  </div>

  ${stepsCard}
  ${mode=="all"?dashDivSection():""}
  ${byKind.length||inv?`<details class="card"><summary>収入の内訳${q("収入金額")}</summary><div class="scroll"><table>
    ${byKind.map(([k,v])=>`<tr><td>${k}</td><td class="n">${yen(v)}</td></tr>`).join("")}
    ${inv?`<tr><td>農産物の棚卸高の増減（期末－期首）${q("棚卸高")}</td><td class="n">${yen(inv)}</td></tr>`:""}
    <tr><th>合計</th><th class="n">${yen(income)}</th></tr></table></div>
    </details>`:""}

  ${usedCats.length||fam||depTotal?`<details class="card"><summary>経費の内訳${q("勘定科目")}</summary><div class="scroll"><table>
    ${usedCats.map(c=>`<tr><td>${CATS.includes(c)?c+q(c):c&&c!=="undefined"?esc(c):"その他（科目なし）"}</td><td class="n">${yen(byCat[c])}</td><td style="width:45%">${byCat[c]>0?`<span class="hb cost" style="width:${byCat[c]/catMax*100}%"></span>`:""}</td></tr>`).join("")}
    ${fam?`<tr><td>専従者給与${q("専従者給与")}</td><td class="n">${yen(fam)}</td><td></td></tr>`:""}
    ${depTotal?`<tr><td>減価償却費（事業分）${q("減価償却")}</td><td class="n">${yen(depTotal)}</td><td></td></tr>`:""}
    <tr><th>合計</th><th class="n">${yen(exTotal)}</th><th></th></tr></table></div></details>`:""}

  ${prow.length?`<details class="card"><summary>作付別 原価計算（${year}年産）${q("原価")}</summary><div class="scroll"><table>
    <tr><th>作付</th><th class="n">面積(a)</th><th class="n">直接費${q("直接費")}</th><th class="n">共通費配賦${q("按分")}</th><th class="n">原価計</th><th class="n">10aあたり原価</th><th class="n">収量(kg)</th><th class="n">反収(kg/10a)${q("反収")}</th><th class="n">60kgあたり原価${q("60kgあたり原価")}</th><th class="n">売上紐づけ</th></tr>
    ${prow.map(r=>`<tr><td>${esc(plantLabel(r.p))}</td><td class="n">${r.area?esc(r.area):"-"}</td><td class="n">${yen(r.direct)}</td><td class="n">${yen(r.share)}</td><td class="n"><b>${yen(r.cost)}</b></td>
      <td class="n">${r.area?yen(r.cost/r.area*10):"-"}</td><td class="n">${r.y?yen(r.y):"-"}</td><td class="n">${r.area&&r.y?yen(r.y/r.area*10):"-"}</td>
      <td class="n">${r.y?yen(r.cost/r.y*60):"-"}</td><td class="n">${yen(r.rev)}</td></tr>`).join("")}
    </table></div>
    ${varietySummary(prow)}</details>`:""}

  ${seeds.length?`<details class="card"><summary>苗・種苗の購入一覧（${year}年）</summary><div class="scroll"><table>
    <tr><th>日付</th><th>品種</th><th>摘要</th><th>取引先</th><th class="n">数量</th><th class="n">単価</th><th class="n">金額</th></tr>
    ${seeds.map(e=>`<tr><td>${hy(esc(e.date))}</td><td>${hy(esc(e.variety))}</td><td>${hy(esc(e.desc))}</td><td>${hy(esc(e.vendor))}</td><td class="n">${hy(esc(e.qty))}</td><td class="n">${e.unitPrice?yen(e.unitPrice):"-"}</td><td class="n">${yen(e.amount)}</td></tr>`).join("")}
    </table></div></details>`:""}

  ${mode=="hat"||!depRows.length?"":`<details class="card"><summary>減価償却費（${year}年）${q("減価償却")}</summary><div class="scroll"><table>
    <tr><th>資産</th><th>取得日</th><th class="n">取得価額</th><th class="n">耐用年数</th><th class="n">本年償却費</th><th class="n">事業分</th><th class="n">期末残高</th></tr>
    ${depRows.map(r=>`<tr><td>${esc(r.a.name)}</td><td>${hy(esc(r.a.acquireDate))}</td><td class="n">${yen(r.a.cost)}</td><td class="n">${esc(r.a.life)}</td><td class="n">${yen(r.dep)}</td><td class="n">${yen(r.biz)}</td><td class="n">${yen(r.rest)}</td></tr>`).join("")}
    </table></div></details>`}`;
}

function incomeBreakdown(sales){
  const byKind=new Map(SALE_KINDS.map(k=>[k,0]));
  for(const row of sales){
    const kind=SALE_KINDS.includes(row.kind)?row.kind:"その他（区分なし）";
    byKind.set(kind,(byKind.get(kind)||0)+(+row.amount||0));
  }
  return [...byKind].filter(([,amount])=>amount!==0);
}

/* ===== 全体モード：田んぼと畑を別々に集計して並べる =====
   それぞれ、区分(div)が合う記録だけで計算する。田んぼの数字に畑は混ざらず、畑の数字に田んぼは混ざらない。
   棚卸高の増減・専従者給与は農場全体の数字なので、ここには含めず、下の「申告用の合計との照合」で足し合わせる。 */
function dashCalc(d){
  const inD=r=>divOf(r)==d;
  const ex=db.expenses.filter(e=>inYear(e.date)&&inD(e));
  const sl=db.sales.filter(s=>inYear(s.date)&&inD(s));
  const sum=(a,f)=>a.reduce((s,r)=>s+f(r),0);
  const byCat=Object.create(null);CATS.forEach(c=>byCat[c]=0);
  ex.forEach(e=>byCat[e.category]=(byCat[e.category]||0)+expAmt(e));
  const dep=sum(db.assets.filter(inD),a=>depreciation(a,year).biz);
  const exTotal=sum(ex,expAmt)+dep;
  const income=sum(sl,r=>+r.amount||0);
  const byKind=incomeBreakdown(sl);
  const otherCat=sum(ex,expAmt)-sum(CATS,c=>byCat[c]); // 科目が一覧にない経費（あれば別行で出す）
  // 作付別の原価：dash() と同じ考え方（共通費＝紐づけなし経費＋減価償却費を、面積比で按分）
  const pl=db.plantings.filter(p=>p.year==year&&inD(p));
  const common=sum(ex.filter(noPlanting),expAmt)+dep;
  const areaOf=p=>+(db.fields.find(f=>f.id==p.fieldId)||{}).area||0;
  const totalArea=sum(pl,areaOf);
  const prow=pl.map(p=>{
    const direct=sum(ex.filter(e=>e.plantingId==p.id),expAmt);
    const share=totalArea?common*areaOf(p)/totalArea:0;
    return{p,direct,share,cost:direct+share,rev:sum(sl.filter(s=>s.plantingId==p.id),r=>+r.amount||0)};
  });
  return{ex,sl,byCat,dep,exTotal,income,diff:income-exTotal,byKind,otherCat,prow,common};
}
function dashDivCard(label,icon,c){
  const rows=CATS.filter(k=>c.byCat[k]).map(k=>`<tr><td>${k}</td><td class="n">${yen(c.byCat[k])}</td></tr>`).join("");
  return `<div class="card dcol"><h2>${icon?icon+" ":""}${label} ${year}年分</h2>
    <div class="kpi">
      <div><small>収入</small><b>${yen(c.income)} 円</b></div>
      <div><small>経費</small><b>${yen(c.exTotal)} 円</b></div>
      <div><small>差引</small><b class="${c.diff<0?"warn":""}">${yen(c.diff)} 円</b></div></div>
    ${c.byKind.length?`<h3 class="dh">収入の内訳</h3><div class="scroll"><table>
      ${c.byKind.map(([k,v])=>`<tr><td>${k}</td><td class="n">${yen(v)}</td></tr>`).join("")}
      <tr><th>合計</th><th class="n">${yen(c.income)}</th></tr></table></div>`:""}
    ${rows||c.dep||c.otherCat?`<h3 class="dh">経費の内訳（科目別）</h3><div class="scroll"><table>
      ${rows}
      ${c.otherCat?`<tr><td>その他（科目なし）</td><td class="n">${yen(c.otherCat)}</td></tr>`:""}
      ${c.dep?`<tr><td>減価償却費（事業分）</td><td class="n">${yen(c.dep)}</td></tr>`:""}
      <tr><th>合計</th><th class="n">${yen(c.exTotal)}</th></tr></table></div>`:""}
    ${c.prow.length?`<h3 class="dh">作付別 原価（${year}年産）</h3><div class="scroll"><table>
      <tr><th>作付</th><th class="n">直接費</th><th class="n">共通費配賦</th><th class="n">原価計</th><th class="n">売上紐づけ</th></tr>
      ${c.prow.map(r=>`<tr><td>${esc(plantLabel(r.p))}</td><td class="n">${yen(r.direct)}</td><td class="n">${yen(r.share)}</td><td class="n"><b>${yen(r.cost)}</b></td><td class="n">${yen(r.rev)}</td></tr>`).join("")}
    </table></div>`:""}</div>`;
}
function dashDivSection(){
  try{
    const a=dashCalc("田"),b=dashCalc("畑");
    const yv=yr(),inv=(+yv.invClose||0)-(+yv.invOpen||0),fam=+yv.fam||0;
    // 全体の合計は、区分に関係なく全記録から別に数える（区分の抜けや食い違いがあれば気づけるように）
    const allInc=db.sales.filter(s=>inYear(s.date)).reduce((s,r)=>s+(+r.amount||0),0)+inv;
    const allExp=db.expenses.filter(e=>inYear(e.date)).reduce((s,e)=>s+expAmt(e),0)+db.assets.reduce((s,x)=>s+depreciation(x,year).biz,0)+fam;
    const sumInc=a.income+b.income+inv,sumExp=a.exTotal+b.exTotal+fam;
    const ok=Math.round(sumInc)===Math.round(allInc)&&Math.round(sumExp)===Math.round(allExp);
    return `<details class="card" ${ok?"":"open"}><summary>田んぼ・畑の内訳と申告用の合計との照合（${year}年分）${ok?"":" 不一致"}</summary>
      <div class="dgrid">${dashDivCard("田んぼ","",a)}${dashDivCard("畑","",b)}</div>
      <div class="card"><h2>申告用の合計との照合</h2><div class="scroll"><table>
        <tr><th></th><th class="n">収入</th><th class="n">経費</th><th class="n">差引</th></tr>
        <tr><td>田んぼ</td><td class="n">${yen(a.income)}</td><td class="n">${yen(a.exTotal)}</td><td class="n">${yen(a.diff)}</td></tr>
        <tr><td>畑</td><td class="n">${yen(b.income)}</td><td class="n">${yen(b.exTotal)}</td><td class="n">${yen(b.diff)}</td></tr>
        <tr><td>全体だけの項目（棚卸高の増減／専従者給与）${q("棚卸高")}</td><td class="n">${yen(inv)}</td><td class="n">${yen(fam)}</td><td class="n">${yen(inv-fam)}</td></tr>
        <tr><th>合計（申告用）</th><th class="n">${yen(sumInc)}</th><th class="n">${yen(sumExp)}</th><th class="n">${yen(sumInc-sumExp)}</th></tr></table></div>
        <p class="hint ${ok?"":"warn"}">${ok?"申告用の合計と一致しています。":`区分（田・畑）が付いていない記録などで、全記録の合計（収入 ${yen(allInc)} 円・経費 ${yen(allExp)} 円）と合いません。`}</p></div></details>`;
  }catch(e){
    console.error(e);
    return `<div class="card"><p class="warn">田んぼと畑の別々の集計を作れませんでした：${esc(e.message||e)}</p></div>`;
  }
}
function varietySummary(prow){
  const m=Object.create(null);
  prow.forEach(r=>{const k=r.p.variety;m[k]=m[k]||{area:0,cost:0,y:0};m[k].area+=r.area;m[k].cost+=r.cost;m[k].y+=r.y;});
  const ks=Object.keys(m);if(!ks.length)return"";
  return `<h2 style="margin-top:14px">品種別まとめ</h2><div class="scroll"><table>
   <tr><th>品種</th><th class="n">面積(a)</th><th class="n">原価計</th><th class="n">10aあたり</th><th class="n">収量(kg)</th><th class="n">60kgあたり</th></tr>
   ${ks.map(k=>{const v=m[k];return `<tr><td>${esc(k)}</td><td class="n">${v.area?esc(v.area):"-"}</td><td class="n">${yen(v.cost)}</td><td class="n">${v.area?yen(v.cost/v.area*10):"-"}</td><td class="n">${v.y?yen(v.y):"-"}</td><td class="n">${v.y?yen(v.cost/v.y*60):"-"}</td></tr>`}).join("")}</table></div>`;
}
