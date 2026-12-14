"use strict";
// 農業AI：自分のPCで動かしている AI サーバー（ai-server/）に、スマホ・PCからつなぐ
/* ========== 農業AI ==========
   ・つなぎ先（サーバーのURL）と鍵は、この端末だけに保存する（localStorage）。帳簿のデータ・共有ファイルには入れない
   ・「農業AI」タブ：栽培相談のチャット。選んだ田んぼ（畑）の作付・入水記録を資料として一緒に送れる
   ・「入水記録」タブの上：今日あと何時間入水すればよいかの予測 */
const AI_CONF_KEY="agri-ai-conf";
let aiConf={url:"",key:"",name:""};
try{const c=JSON.parse(localStorage.getItem(AI_CONF_KEY)||"{}");aiConf={url:String(c.url||""),key:String(c.key||""),name:String(c.name||"").slice(0,30),pin:c.pin!==false};}catch(e){}
let aiMsgs=[];          // 画面に出している会話（PCには端末ごとに記録される）
let aiChatId=null;      // 今の会話の番号（PCの記録。null＝新しい会話）
let aiHist={open:false,list:null,err:"",busy:false}; // 過去の会話の一覧
let aiInput="chat";     // chat＝相談する / record＝文から帳簿の記録の下書きを作る
let aiDrafts=[];        // 記録の下書き（確認してから保存する）

/* ----- 端末の番号：会話の記録を端末ごとに分けるため、最初に1回だけ作ってこの端末に保存する ----- */
let aiDeviceMem=""; // 保存できない端末（プライベートモードなど）では、開いている間だけ使う
function aiDevice(){
  try{
    let id=localStorage.getItem("agri-ai-device")||"";
    if(!/^[A-Za-z0-9_-]{16,64}$/.test(id)){
      id=aiDeviceMem||aiNewId();
      localStorage.setItem("agri-ai-device",id);
    }
    return id;
  }catch(e){return aiDeviceMem=aiDeviceMem||aiNewId();}
}
function aiNewId(){
  const b=new Uint8Array(16);crypto.getRandomValues(b);
  return "d"+Array.from(b,x=>x.toString(16).padStart(2,"0")).join(""); // 推測できない33文字
}
let aiBusy=false,aiStatus="",aiField="all",aiSendData=true,aiSetOpen=!aiConf.url||!aiConf.name.trim();
let aiPred={field:0,current:"",target:"",gate:"",canal:"",res:null,busy:false};
const AI_MAXCTX=20000; // 資料として送る文字数の上限（サーバー側の上限より少なめ）

// サーバーのURLとして使えるか（https だけ。テスト用に、このPCの中の http://localhost も許す）
function aiUrlOk(u){
  try{
    const x=new URL(String(u||"").trim());
    if(x.username||x.password)return false;
    return x.protocol=="https:"||(x.protocol=="http:"&&["localhost","127.0.0.1"].includes(x.hostname));
  }catch(e){return false;}
}
const aiBase=()=>String(aiConf.url||"").trim().replace(/\/+$/,"");
// 端末の名前を整える（改行などを消して最大30文字）。PCの記録に出るので必須
const aiCleanName=s=>String(s||"").replace(/[\x00-\x1f\x7f]/g,"").trim().slice(0,30);
const aiReady=()=>aiUrlOk(aiConf.url)&&aiConf.key.length>=24&&!!aiCleanName(aiConf.name);

function aiSaveConf(){
  try{
    const url=$("aiUrl").value.trim(),key=$("aiKey").value.trim(),name=aiCleanName($("aiName")?$("aiName").value:"");
    if(!aiUrlOk(url)){aiStatus="サーバーのURLは https:// から始まるものを入れてください（例：https://pc名.xxxx.ts.net）";render();return;}
    if(key.length<24){aiStatus="鍵が短すぎます。PCの画面に出た鍵をそのまま貼ってください";render();return;}
    if(!name){aiStatus="「この端末の名前」を入れてください（例：スマホ、父のスマホ）。PCの記録でどの端末か分かるようにするためです";render();return;}
    const next={url,key,name,pin:$("aiPin").checked};
    localStorage.setItem(AI_CONF_KEY,JSON.stringify(next));
    aiConf=next;
    aiStatus="保存しました。「接続テスト」で確かめられます";
  }catch(e){console.error(e);aiStatus="この端末に保存できませんでした（プライベートモードでは保存できないことがあります）";}
  render();
}
function aiForget(){
  try{localStorage.removeItem(AI_CONF_KEY);}catch(e){}
  aiConf={url:"",key:"",name:""};aiSetOpen=true;aiHist={open:false,list:null,err:"",busy:false};aiStatus="この端末から、つなぎ先と鍵を消しました";render();
}

// サーバーを呼ぶ。失敗の理由は、画面に出せる日本語の文にして投げる
async function aiFetch(path,body,ms,method){
  if(!aiReady())throw new Error(aiUrlOk(aiConf.url)&&aiConf.key.length>=24?"先に「接続の設定」で「この端末の名前」を入れて保存してください":"先に「接続の設定」で、サーバーのURL・鍵・この端末の名前を入れてください");
  const ac=new AbortController(),t=setTimeout(()=>ac.abort(),ms||30000);
  let r;
  try{
    r=await fetch(aiBase()+path,{method:method||(body?"POST":"GET"),signal:ac.signal,
      headers:Object.assign({"Authorization":"Bearer "+aiConf.key,"X-Device-Id":aiDevice(),"X-Device-Name":encodeURIComponent(aiCleanName(aiConf.name))},body?{"Content-Type":"application/json"}:{}),
      body:body?JSON.stringify(body):undefined});
  }catch(e){
    clearTimeout(t);
    throw new Error(e.name=="AbortError"?"PCのAIから返事がありません（時間切れ）":"PCのAIにつながりません。PCが起動しているか、AIサーバーと Tailscale が動いているか確認してください");
  }
  clearTimeout(t);
  if(!r.ok){
    let m="";try{m=(await r.json()).error||"";}catch(e){}
    if(r.status==401)throw new Error(m||"鍵が違います");
    if(r.status==422)throw new Error("送った内容が長すぎるか、形がおかしいようです");
    throw new Error(m||`PCのAIがエラーを返しました（${r.status}）`);
  }
  return r;
}
// ハーネスの道具のうち、準備ができていないものを知らせる（接続テストの結果に添える）
function aiToolsText(t){
  if(!t||typeof t!="object")return "";
  const need=[[t.weather_point,"天気の場所（WEATHER_LAT/LON）"],[t.models,"気温の補正モデル"],[t.amedas,"アメダスCSV（作業時期）"],[t.docs,"資料（docs）"],[t.field_info,"土と地形（field_info.json）"]].filter(x=>!x[0]).map(x=>x[1]);
  return need.length?`\n未準備：${need.join("・")}`:"\n天気・作業時期・入水・土と地形・資料、すべて使えます";
}
async function aiTest(){
  aiStatus="確かめています…";render();
  try{
    const j=await (await aiFetch("/api/health",null,10000)).json();
    aiStatus=!j.ollama?"サーバーにはつながりましたが、PCの Ollama が動いていません"
      :!j.model_ready?`サーバーにはつながりましたが、モデル「${j.model}」が入っていません（PCで ollama list を確認）`
      :`つながりました（モデル：${j.model}${j.harness?"・ハーネスあり":""}）${aiToolsText(j.tools)}`;
    if(j.ollama&&j.model_ready)aiSetOpen=false; // つながったら設定をたたんで、チャットを前に出す
  }catch(e){aiStatus=""+e.message;}
  render();
}

/* ----- 資料：選んだ圃場の作付・入水記録を、短い文にまとめる ----- */
function aiContext(){
  try{
    const fs=db.fields.filter(inMode).filter(f=>aiField=="all"||f.id==aiField);
    if(!fs.length)return "";
    const y0=new Date().getFullYear()-2;
    const parts=fs.map(f=>{
      const ps=db.plantings.filter(p=>p.fieldId==f.id&&(+p.year||0)>=y0).sort((a,b)=>String(a.plantDate||a.year).localeCompare(String(b.plantDate||b.year)));
      const ws=(db.waterlogs||[]).filter(w=>w.fieldId==f.id).sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,15);
      const lines=[`■ ${f.name}（${MODE_NAME[divOf(f)=="畑"?"hat":"rice"]}・面積 ${f.area||"?"}a）`];
      ps.forEach(p=>lines.push(`作付：${p.year}年 ${p.variety||"?"}${p.purpose?"（"+p.purpose+"）":""} 植付${p.plantDate||"未入力"} 収穫${p.harvestDate||(p.harvestPlan?"予定"+p.harvestPlan:"未入力")}${hasNum(p.yield)?" 収量"+p.yield+"kg":""}${p.note?" メモ："+String(p.note).slice(0,100):""}`));
      ws.forEach(w=>lines.push(`入水記録：${w.date} ${isInflow(w)?`入水 ${w.start||"?"}〜${w.end||"?"} 水深${w.depthBefore??"?"}→${w.depthAfter??"?"}cm`:`水深だけ ${w.start||""} ${w.depthBefore??"?"}cm`} 雨${w.rain||"なし"}${w.gate?" 給水口"+w.gate:""}${w.canal?" 水路"+w.canal:""}`));
      const loss=typeof waterLossText=="function"?waterLossText(f.id):"";
      if(loss)lines.push(`減水深の目安：${loss}`);
      return lines.join("\n");
    });
    return (`今日は${today()}。\n`+parts.join("\n\n")).slice(0,AI_MAXCTX);
  }catch(e){console.error(e);return "";}
}

// 同じ記録を、PCのハーネスが計算に使える形で（入水時間の見積もり・作業時期の判定など）
function aiLedger(){
  try{
    const pick=(r,ks)=>Object.fromEntries(ks.filter(k=>r[k]!==undefined&&r[k]!=="").map(k=>[k,r[k]]));
    const fs=db.fields.filter(inMode);
    const ids=new Set(fs.map(f=>f.id));
    return {
      fields:fs.map(f=>pick(f,["id","name","div","area"])).map(f=>Object.assign(f,{div:divOf(f)})),
      mode, // 田んぼ・畑のどちらから聞いたか
      plots:(db.plots||[]).filter(p=>ids.has(p.fieldId)).slice(-2000).map(p=>pick(p,["id","fieldId","name"])),
      plantings:db.plantings.filter(p=>ids.has(p.fieldId)).slice(-3000).map(p=>Object.assign(
        pick(p,["fieldId","plotId","year","variety","purpose","plantDate","harvestPlan","harvestDate","yield","baseFert","topdress","hill1","hill2","thinning"]),
        {note:String(p.note||"").slice(0,80)},divOf(p)=="畑"?coverOf(p):{})),
      // 経費・売上（「去年の肥料代は？」などに、PCで集計して答える。今のタブ（田んぼ／畑）の分だけ）
      expenses:db.expenses.filter(inMode).slice(-8000).map(e=>Object.assign(pick(e,["date","category","amount","plantingId"]),{desc:String(e.desc||"").slice(0,30)})),
      sales:db.sales.filter(inMode).slice(-4000).map(r=>pick(r,["date","kind","amount","qty","variety","plantingId"])),
      waterlogs:(db.waterlogs||[]).filter(w=>ids.has(w.fieldId)).slice(-3000).map(w=>Object.assign(pick(w,["id","date","fieldId","wkind","start","end","depthBefore","depthAfter","gate","canal","rain","measured"]),{spread:!!w.spread,div:divOf(w)}))};
  }catch(e){console.error(e);return null;}
}

/* ----- チャット ----- */
const aiBubble=m=>`<div class="aimsg ${m.role}">${m.role=="user"?"":`<b>農業AI</b>`}<div class="aitext">${esc(m.content)||(m.role=="assistant"?"…":"")}</div></div>`;
function aiView(){
  const fs=db.fields.filter(inMode);
  setTimeout(()=>{const l=$("aiLog");if(l)l.scrollTop=l.scrollHeight;},0); // 開いたときは、いちばん新しい会話を見せる
  const set=`<details class="aiset" ${aiSetOpen?"open":""} ontoggle="aiSetOpen=this.open"><summary>接続の設定 ${aiReady()?"（設定済み）":aiUrlOk(aiConf.url)&&aiConf.key.length>=24?"（端末の名前が未設定）":"（未設定）"}</summary>
      <label>サーバーのURL<input id="aiUrl" type="url" inputmode="url" autocomplete="off" placeholder="https://pc名.xxxx.ts.net" value="${esc(aiConf.url)}"></label>
      <label>鍵（PCに表示されたもの）<input id="aiKey" type="password" autocomplete="off" value="${esc(aiConf.key)}"></label>
      <label>この端末の名前（必須。PCの画面と記録に出ます。例：スマホ）<input id="aiName" type="text" maxlength="30" required autocomplete="off" placeholder="例：スマホ" value="${esc(aiConf.name)}"></label>
      <label class="chk"><input type="checkbox" id="aiPin" ${aiConf.pin!==false?"checked":""}> この端末の主要タブに農業AIを表示する</label>
      ${typeof opEnabled=="function"?`<label class="chk"><input type="checkbox" ${opEnabled()?"checked":""} onchange="opSetEnabled(this.checked)"> この端末の操作をPCに記録する（画面の移動・押したボタン・記録の追加/修正/削除・エラー。PCの画面と operations.log に出ます）</label>
      <p class="hint">まだ送っていない操作：${opPending()}件${oplog.stat?"・"+esc(oplog.stat):""}</p>`:""}
      <div class="bar" style="margin-top:8px"><button class="b" onclick="aiSaveConf()">保存</button><button class="g" onclick="aiTest()" ${aiReady()?"":"disabled"}>接続テスト</button>${aiConf.url?`<button class="g" onclick="aiForget()">この端末から消す</button>`:""}</div>
    </details>`;
  const st=aiStatus?`<p class="hint aist" role="status">${esc(aiStatus)}</p>`:"";
  const log=aiMsgs.length?aiMsgs.map(aiBubble).join("")
    :"";
  return `<div class="card"><div class="bar"><h2 id="aiHeading" tabindex="-1" style="margin:0">農業AI</h2></div>${set}${st}
    ${aiInput=="chat"?`<div class="bar aiopt"><label style="margin:0">相談する${MODE_NAME[mode]}<select onchange="aiField=this.value=='all'?'all':+this.value">
        <option value="all" ${aiField=="all"?"selected":""}>すべて</option>${fs.map(f=>`<option value="${f.id}" ${aiField==f.id?"selected":""}>${esc(f.name)}</option>`).join("")}</select></label>
      <label class="chk" style="margin:0"><input type="checkbox" ${aiSendData?"checked":""} onchange="aiSendData=this.checked"> 作付・入水記録を資料として送る</label></div>
    ${aiHistView()}
    <div id="aiLog" class="ailog" aria-live="polite">${log}</div>`:""}
    ${aiInput=="record"?aiDraftsView():""}
    <div class="subtab aimode" role="tablist"><button class="${aiInput=="chat"?"on":""}" onclick="aiInput='chat';render()">相談する</button><button class="${aiInput=="record"?"on":""}" onclick="aiInput='record';render()">記録する</button></div>
    <div class="aiin"><textarea id="aiQ" rows="2" maxlength="2000" aria-label="${aiInput=="record"?"記録したいこと":"農業AIへの質問"}" placeholder="${aiInput=="record"?"記録したいことを書く":"質問を入力"}" onkeydown="if(event.key=='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();aiSend();}"></textarea>
      <button class="b" id="aiGo" onclick="aiSend()" ${aiBusy?"disabled":""}>${aiBusy?(aiInput=="record"?"読み取っています…":"答えています…"):(aiInput=="record"?"下書きを作る":"送る")}</button></div>
    <div class="bar" style="margin-top:6px">${aiMsgs.length?`<button class="g" onclick="aiClear()" ${aiBusy?"disabled":""}>＋ 新しい会話</button>`:""}<span class="hint">AIの答えはまちがうことがあります。農薬・肥料はラベルに従ってください。</span></div></div>`;
}
// 新しい会話：画面を空にする（PCの記録は残る。「過去の会話」から開ける）
function aiClear(){aiMsgs=[];aiChatId=null;aiStatus="";render();}

/* ----- 過去の会話（この端末の分。PCに記録されている） ----- */
const aiDate=t=>{try{const d=new Date(t*1000);return `${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;}catch(e){return "";}};
function aiHistView(){
  const H=aiHist;
  let body="";
  if(H.busy)body=`<p class="hint">読み込んでいます…</p>`;
  else if(H.err)body=`<p class="hint aipr warn">${esc(H.err)}</p>`;
  else if(H.list&&!H.list.length)body=`<p class="hint">まだ記録された会話はありません。</p>`;
  else if(H.list)body=`<ul class="aihist">${H.list.map(c=>`<li class="${c.id==aiChatId?"on":""}">
      <button class="g aiho" onclick="aiOpenChat(${c.id})"><b>${esc(c.title||"（題名なし）")}</b><small>${esc(aiDate(c.updated))}・${c.count}件</small></button>
      <button class="g aihd" aria-label="この会話を消す" onclick="aiDeleteChat(${c.id})">消す</button></li>`).join("")}</ul>
    <button class="g" onclick="aiDeleteAll()">この端末の会話をすべて消す</button>`;
  return `<details class="aiset" ${H.open?"open":""} ontoggle="aiHistToggle(this.open)"><summary>過去の会話${H.list?`（${H.list.length}件）`:""}</summary>
    ${body}</details>`;
}
function aiHistToggle(open){
  if(open==aiHist.open)return;
  aiHist.open=open;
  if(open)aiLoadHist();
}
async function aiLoadHist(){
  if(!aiReady()){aiHist.err="先に「接続の設定」をしてください";render();return;}
  aiHist.busy=true;aiHist.err="";render();
  try{aiHist.list=(await (await aiFetch("/api/chats",null,15000)).json()).chats||[];}
  catch(e){aiHist.err=/404|Not Found/.test(e.message)?"PCのAIサーバーが古いため、会話の記録が使えません（git pull して起動し直してください）":e.message;}
  aiHist.busy=false;render();
}
async function aiOpenChat(id){
  if(aiBusy)return;
  try{
    const c=(await (await aiFetch("/api/chats/"+(+id),null,15000)).json()).chat;
    aiMsgs=(c.messages||[]).map(m=>({role:m.role,content:m.content}));
    aiChatId=c.id;aiStatus=`「${c.title||"会話"}」を開きました。続けて質問できます`;
  }catch(e){aiStatus=""+e.message;}
  render();
}
async function aiDeleteChat(id){
  if(!confirm("この会話の記録を消します。元に戻せません。よろしいですか？"))return;
  try{
    await aiFetch("/api/chats/"+(+id),null,15000,"DELETE");
    if(aiChatId==id){aiMsgs=[];aiChatId=null;}
    aiStatus="会話の記録を消しました";
  }catch(e){aiStatus=""+e.message;}
  await aiLoadHist();
}
async function aiDeleteAll(){
  if(!confirm("この端末の会話の記録を、すべて消します。元に戻せません。よろしいですか？"))return;
  try{
    const j=await (await aiFetch("/api/chats",null,15000,"DELETE")).json();
    aiMsgs=[];aiChatId=null;aiStatus=`この端末の会話の記録を消しました（${j.deleted||0}件）`;
  }catch(e){aiStatus=""+e.message;}
  await aiLoadHist();
}
// 答えを少しずつ画面に足す（画面全体は描き直さないので、入力中の文字は消えない）
function aiPaint(){
  const log=$("aiLog");if(!log)return;
  log.innerHTML=aiMsgs.map(aiBubble).join("");
  log.scrollTop=log.scrollHeight;
}
async function aiSend(){
  const q=($("aiQ")&&$("aiQ").value||"").trim();
  if(!q||aiBusy)return;
  if(aiInput=="record")return aiExtract(q);
  if(!aiReady()){aiSetOpen=true;aiStatus="先に「接続の設定」で、サーバーのURLと鍵を入れてください";render();return;}
  aiMsgs.push({role:"user",content:q});
  const ans={role:"assistant",content:""};aiMsgs.push(ans);
  aiBusy=true;aiStatus="";render();
  const history=aiMsgs.slice(0,-1).slice(-20).map(m=>({role:m.role,content:String(m.content).slice(0,4000)}));
  try{
    const r=await aiFetch("/api/chat",{messages:history,context:aiSendData?aiContext():"",ledger:aiSendData?aiLedger():null,chatId:aiChatId},300000);
    const rd=r.body.getReader(),dec=new TextDecoder();let buf="",wait=""; // wait＝「根拠を集めています…」などの途中の知らせ
    for(;;){
      const {value,done}=await rd.read();
      if(done)break;
      buf+=dec.decode(value,{stream:true});
      let i;
      while((i=buf.indexOf("\n"))>=0){
        const line=buf.slice(0,i).trim();buf=buf.slice(i+1);
        if(!line)continue;
        let d;try{d=JSON.parse(line);}catch(e){continue;}
        if(d.k=="chat"){aiChatId=d.id;aiHist.list=null;continue;} // PCに記録された会話の番号（一覧は開き直したときに読み直す）
        if(d.k=="text")ans.content+=d.t;
        else if(d.k=="replace")ans.content=d.t; // 根拠にない数字があったので、根拠そのものに差し替え
        else if(d.k=="error")throw new Error(d.m);
        if(d.k=="status")wait=d.m||"";
        aiPaint();
        if(!ans.content&&(d.k=="think"||wait)){const t=document.querySelector("#aiLog .aimsg.assistant:last-child .aitext");if(t)t.textContent=wait||"考えています…";}
      }
    }
    if(!ans.content)ans.content="（答えが空でした）";
  }catch(e){
    ans.content=ans.content||"";
    aiStatus=""+(e.message||e);
    if(!ans.content)aiMsgs.splice(aiMsgs.indexOf(ans),1); // 答えが無ければ、空の吹き出しを残さない
  }
  aiBusy=false;
  const keep=aiStatus?q:""; // 失敗したときは、質問を入力欄に戻す
  if(aiHist.open)aiLoadHist(); // 過去の会話を開いているときは、一覧を新しくする
  render();
  if($("aiQ"))$("aiQ").value=keep;
}

/* ----- 入水時間の予測（「入水記録」タブの上） ----- */
function aiWaterCard(){
  try{
    const fs=db.fields.filter(inMode);
    if(!fs.length)return "";
    if(!fs.some(f=>f.id==aiPred.field))aiPred.field=fs[0].id;
    const P=aiPred,r=P.res;
    const sel=(k,opts)=>`<select onchange="aiPred.${k}=this.value">${opts.map(o=>`<option value="${o}" ${P[k]==o?"selected":""}>${o||"（指定なし）"}</option>`).join("")}</select>`;
    let out="";
    if(r&&r.error)out=`<p class="aipr warn">${esc(r.error)}</p>`;
    else if(r&&!r.ok)out=`<p class="aipr">${esc(r.note||"予測できませんでした")}</p>`;
    else if(r){
      const h=Math.floor(r.hours),m=Math.round((r.hours-h)*60);
      out=r.hours<=0?`<p class="aipr">${esc(r.note||"入水はいりません")}</p>`
        :`<p class="aipr">あと <b>${h}時間${String(m).padStart(2,"0")}分</b> ほど入水すると、目標の水深になる見込みです。</p>
          <p class="hint">${r.by=="harness"?"ハーネスの予測":"入水記録からの計算"}${r.rate?`：上がる速さ ${r.rate}cm/時`:""}${r.n?`（${esc(r.cond||"")}、${r.n}回分の記録）`:""}${r.note?"。"+esc(r.note):""}</p>`;
    }
    return `<div class="card aiwater"><details ${P.res||P.busy?"open":""}><summary><b>入水時間の予測（農業AI）</b></summary>
      ${aiReady()?"":`<p class="hint">「農業AI」タブの「接続の設定」をすると使えます。</p>`}
      <div class="aigrid">
        <label>田んぼ<select onchange="aiPred.field=+this.value;aiPred.res=null">${fs.map(f=>`<option value="${f.id}" ${f.id==P.field?"selected":""}>${esc(f.name)}</option>`).join("")}</select></label>
        <label>今の水深(cm)<input type="number" inputmode="decimal" step="0.1" min="0" max="100" value="${esc(P.current)}" oninput="aiPred.current=this.value"></label>
        <label>目標の水深(cm)<input type="number" inputmode="decimal" step="0.1" min="0" max="100" value="${esc(P.target)}" oninput="aiPred.target=this.value"></label>
        <label>給水口の開き具合${sel("gate",["","全開","半分","少し"])}</label>
        <label>水路の水量${sel("canal",["","多い","普通","少ない"])}</label>
      </div>
      <div class="bar" style="margin-top:8px"><button class="b" onclick="aiPredict()" ${P.busy||!aiReady()?"disabled":""}>${P.busy?"計算しています…":"予測する"}</button></div>
      ${out}</details></div>`;
  }catch(e){console.error(e);return "";}
}
async function aiPredict(){
  const P=aiPred,cur=Number(P.current),tgt=Number(P.target);
  if(!hasNum(P.current)||!hasNum(P.target)||cur<0||tgt<0||cur>100||tgt>100){P.res={error:"今の水深と目標の水深を、0〜100cmで入れてください"};render();return;}
  const f=db.fields.find(x=>x.id==P.field);
  if(!f){P.res={error:"田んぼを選んでください"};render();return;}
  P.busy=true;P.res=null;render();
  try{
    const logs=(db.waterlogs||[]).filter(w=>w.fieldId==f.id).slice(-2000).map(w=>({
      date:w.date||"",start:w.start||"",end:w.end||"",
      depthBefore:hasNum(w.depthBefore)?Number(w.depthBefore):null,depthAfter:hasNum(w.depthAfter)?Number(w.depthAfter):null,
      wkind:w.wkind||"",gate:w.gate||"",canal:w.canal||"",rain:w.rain||"",measured:w.measured||"",spread:!!w.spread}));
    const lv=typeof waterLossRates=="function"?waterLossRates(f.id).sort((a,b)=>a-b):[];
    const loss=lv.length?(lv.length%2?lv[(lv.length-1)/2]:(lv[lv.length/2-1]+lv[lv.length/2])/2):null;
    const body={field:f.name,logs,current:cur,target:tgt,gate:P.gate,canal:P.canal,lossPerDay:loss!=null&&loss<=50?Math.round(loss*100)/100:null};
    P.res=await (await aiFetch("/api/water/predict",body,30000)).json();
  }catch(e){P.res={error:e.message||String(e)};}
  P.busy=false;render();
}

/* ===== 文から帳簿の記録の下書きを作る（AIは読み取るだけ。保存は確認してから、ふだんの入力と同じ確認を通す） ===== */
const AI_DRAFT_TABLES=["expenses","sales","plantings"];
// AIに渡す名前の一覧（照合はPCの Python が行う）
function aiExtractCtx(){
  const pick=(r,ks)=>Object.fromEntries(ks.filter(k=>r[k]!==undefined&&r[k]!=="").map(k=>[k,r[k]]));
  return {
    fields:db.fields.map(f=>({id:f.id,name:f.name,div:divOf(f)})),
    plots:(db.plots||[]).map(p=>pick(p,["id","fieldId","name"])),
    plantings:db.plantings.slice(-5000).map(p=>pick(p,["id","fieldId","plotId","year","variety","plantDate","harvestDate"])),
    accounts:db.accounts.map(a=>({id:a.id,name:a.name})),
    categories:CATS,saleKinds:SALE_KINDS};
}
async function aiExtract(q){
  if(!aiReady()){aiSetOpen=true;aiStatus="先に「接続の設定」で、サーバーのURLと鍵を入れてください";render();return;}
  aiBusy=true;aiStatus="";render();
  let keep="";
  try{
    const j=await (await aiFetch("/api/extract",{text:q,today:today(),context:aiExtractCtx()},200000)).json();
    const got=(j.drafts||[]).filter(d=>AI_DRAFT_TABLES.includes(d.table)).map(d=>Object.assign(d,{src:q,state:""}));
    aiDrafts=got.concat(aiDrafts.filter(d=>!d.state)).slice(0,40); // 新しい下書きを上に。保存・取り消し済みは消す
    aiStatus=got.length?`下書きを${got.length}件作りました。内容を確かめて保存してください`:""+(j.note||"記録に当たる内容が見つかりませんでした");
    if(!got.length)keep=q;
  }catch(e){aiStatus=""+(/404|Not Found/.test(e.message)?"PCのAIサーバーが古いため、記録の下書きが使えません（git pull して起動し直してください）":e.message);keep=q;}
  aiBusy=false;render();
  if($("aiQ"))$("aiQ").value=keep;
}
// 入力欄の一覧（ふだんの入力画面と同じ。田んぼの記録には畑だけの項目を使わない）
function aiCols(table,div){return ENT[table].cols.filter(c=>!c.calc&&!(div!="畑"&&(c.k=="plotId"||c.hat)));}
function aiDraftDiv(d){
  if(d.table=="plantings"){
    if(d.op=="update"){const r=db.plantings.find(x=>x.id==d.id);return r?divOf(r):DIV();}
    const f=db.fields.find(x=>x.id==d.values.fieldId);return f?divOf(f):DIV();
  }
  return DIV(); // 経費・売上は、今のタブ（田んぼ／畑）の記録にする
}
// 値を、人が読める文字にする（id は名前に）
function aiShowVal(k,v){
  if(v===""||v==null)return "（空）";
  if(k=="fieldId")return (db.fields.find(f=>f.id==v)||{}).name||"（見つかりません）";
  if(k=="plotId")return ((db.plots||[]).find(p=>p.id==v)||{}).name||"（見つかりません）";
  if(k=="accountId")return (db.accounts.find(a=>a.id==v)||{}).name||"（見つかりません）";
  if(k=="amount"||k=="unitPrice")return yen(v)+" 円";
  if(typeof v=="boolean")return v?"あり":"なし";
  return String(v);
}
function aiDraftTitle(d){
  const t=d.target?[d.target.field,d.target.plot,d.target.variety].filter(Boolean).join(" "):"";
  return {expenses:"経費を追加",sales:"売上を追加"}[d.table]||(d.op=="update"?`作付を更新：${t||"（どの作付か不明）"}`:"作付を追加");
}
function aiDraftsView(){
  if(!aiDrafts.length)return "";
  const open=aiDrafts.filter(d=>!d.state);
  return `<div class="aidrafts">${open.length>1?`<div class="bar"><b>下書き ${open.length}件</b><button class="b" onclick="aiSaveAllDrafts()">すべて保存</button><button class="g" onclick="aiDrafts=[];aiStatus='';render()">すべて取り消す</button></div>`:""}
    ${aiDrafts.map((d,i)=>{
      const cols=aiCols(d.table,aiDraftDiv(d)),keys=Object.keys(d.values||{});
      const rows=cols.filter(c=>keys.includes(c.k)).map(c=>`<tr><th>${esc(c.l.replace(/（.*$|\(.*$/,""))}</th><td>${esc(aiShowVal(c.k,d.values[c.k]))}</td></tr>`).join("");
      const done=d.state=="saved"?`<p class="aipr">保存しました</p>`:d.state=="skip"?`<p class="hint">取り消しました</p>`:"";
      return `<div class="aidraft ${d.state}"><b>${esc(aiDraftTitle(d))}</b>
        <table class="aidt">${rows||`<tr><td class="hint">入れる項目がありません</td></tr>`}</table>
        ${(d.warnings||[]).map(w=>`<p class="aipr warn">${esc(w)}</p>`).join("")}${d.err?`<p class="aipr warn">保存できません：${esc(d.err)}</p>`:""}
        ${done||`<div class="bar"><button class="b" onclick="aiSaveDraft(${i})" ${d.op=="update"&&!d.id?"disabled":""}>保存</button>
          ${d.op=="new"?`<button class="g" onclick="aiEditDraft(${i})">入力画面で直す</button>`:""}<button class="g" onclick="aiDrafts[${i}].state='skip';render()">取り消す</button></div>`}</div>`;}).join("")}</div>`;
}
// 1件を帳簿に入れる（保存＝save はしない）。だめなら理由を返す
function aiApplyDraft(d){
  const div=aiDraftDiv(d),cols=aiCols(d.table,div),v=d.values||{};
  for(const c of cols.filter(c=>c.t=="date"))if(v[c.k]&&!validDate(v[c.k]))return `「${c.l}」の日付がおかしいです`;
  if(d.op=="update"){
    const r=db[d.table].find(x=>x.id==d.id);
    if(!r)return "更新する作付が見つかりません（消された可能性があります）";
    const o=Object.assign({},r,v),err=recordError(o,cols);
    if(err)return err;
    if(o.harvestDate&&o.plantDate&&o.harvestDate<o.plantDate)return "収穫日が植付日より前になっています";
    Object.assign(r,v);return "";
  }
  const o={};
  cols.forEach(c=>{o[c.k]=v[c.k]!==undefined?v[c.k]:(c.t=="check"?false:(c.def?c.def():""));});
  if(d.table=="expenses"&&(o.amount===""||o.amount==null)&&o.qty!==""&&o.unitPrice!=="")o.amount=Math.round(o.qty*o.unitPrice);
  if(d.table=="expenses"&&!o.amount&&o.amount!==0)return "金額がありません";
  const err=recordError(o,cols);
  if(err)return err;
  if((d.table=="expenses"||(d.table=="sales"&&!NOCASH.includes(o.kind)))&&!o.accountId)return "口座を選んでください（「入力画面で直す」から選べます）";
  if(d.table=="expenses"&&!db.accounts.length)return "先に口座を登録してください";
  o.id=uid();o.div=div;db[d.table].push(o);return "";
}
function aiSaveDraft(i){
  const d=aiDrafts[i];if(!d||d.state)return;
  try{
    d.err=aiApplyDraft(d);
    if(!d.err){d.state="saved";save();aiStatus="保存しました（「元に戻す」で戻せます）";}
  }catch(e){d.err=e.message||String(e);}
  render();
}
function aiSaveAllDrafts(){
  let ok=0,ng=0;
  try{
    aiDrafts.forEach(d=>{if(d.state)return;d.err=aiApplyDraft(d);if(d.err)ng++;else{d.state="saved";ok++;}});
    if(ok)save(); // まとめて1回だけ保存（「元に戻す」1回でまとめて戻せる）
    aiStatus=`${ok}件保存しました${ng?`。${ng}件は保存できませんでした（理由を見て直してください）`:""}`;
  }catch(e){aiStatus="保存に失敗しました："+(e.message||e);}
  render();
}
// 新しい記録の下書きを、ふだんの入力画面に入れて開く（直してから「確定」で保存）
function aiEditDraft(i){
  const d=aiDrafts[i];if(!d)return;
  d.state="skip"; // 入力画面で保存するので、下書きは閉じる
  edit(d.table,null,null,Object.assign({},d.values));
}
