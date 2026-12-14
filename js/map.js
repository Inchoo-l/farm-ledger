"use strict";
// 区画マップ（畑ごとの地図に区画を並べ、今の作付と日数を表示）
/* ========== 区画マップ ==========
   ・「畑の一覧」に登録した畑 ＝ 1枚のマップ（右上のダウンリストで切り替える）
   ・その畑の中を分けた「区画」(db.plots) を、地図に四角として置く（位置・大きさ・色は区画に保存）
   ・作付(plantings)は plotId で区画に紐づく。作物の帯の色は「作物名」ごとに自動で決まる（同じ名前なら同じ色）
   ・基準日を変えると、その日に何を植えていたかが見られる。「履歴（時間軸）」タブは maptl.js
   ・収穫予定日を3日過ぎた作付は、地図には出さない（収穫日を入れていない場合）
   ・藁・マルチ（被覆資材）は作物ごとに設定する。作物の帯の上に、紺の斜線（マルチ）・黄の斜線（藁）が半透明で重なり、
     角に「マ」「藁」の丸い印も出る。被覆資材のある帯は、同じ区画の中で前に出す
   ・見た目は「畑」らしく：地図は地面の色、区画は土の色に畝（うね）の筋、作物の帯は畝に植わった株の点々の模様。
     空いている区画には「＋ 植える」の印を出す。区画を押すと、かんたん入力（mapquick.js）が画面の下から出る
   ・スマホ幅（720px以下）では、地図全体を画面の幅に収める。方角の文字とコンパスは地図の外の余白に置き、文字は大きく・長い名前は「…」で省略する */
const MAPW=1000,MAPH=640,MAPSNAP=10;
const MAP_SEED=["#2e7d32","#1565c0","#8e24aa","#c2185b","#d84315","#00796b","#6d4c41","#546e7a"]; // 最初の8作物はこの色
const MAP_GRACE=3;                     // 収穫予定日からこの日数を超えたら地図に出さない
const MAP_RIM=6;                       // 藁・マルチの枠の太さ
const MAP_RIMS=[["straw","#dcb25c","藁"],["mulch","#1a2a6c","マルチ"]]; // 藁色・紺色
const MAP_WORK=[["baseFert","元肥","元"],["topdress","追肥","追"],["hill1","土寄せ1回目","土1"],["hill2","土寄せ2回目","土2"],["thinning","間引き","間"]];
let mapSel=null,mapEdit=false,mapDate=today(),mapDrag=null,mapCurId=null,mapSub="map";
let mapSetOpen=false; // スマホ幅で「設定」（畑の追加・畑の情報・地図の上の方角）を開いているか。PC幅ではいつも見えている

const mapDays=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/864e5); // a から b までの日数
const mapMD=d=>d?`${+d.slice(5,7)}/${+d.slice(8,10)}`:"";
const mapCrop=p=>String(p.variety||"").trim()||"（作物未入力）";
const mapCoarse=()=>{try{return matchMedia("(pointer:coarse)").matches;}catch(e){return false;}}; // 指で操作する端末か

/* ----- 画面の幅に合わせた地図の見え方（スマホ幅だけ変える。PC表示は今までどおり） -----
   m: スマホ幅か / k: 文字などを大きくする倍率 / sc: 地図1単位が何pxで表示されるか / vb: SVGの表示範囲(viewBox) */
const mapMobile=()=>{try{return matchMedia("(max-width:720px)").matches;}catch(e){return false;}};
const MAP_PCGEO={m:false,k:1,sc:1,vb:[0,0,MAPW,MAPH]};
let mapGeoLast=MAP_PCGEO;
function mapGeo(){
  try{
    if(!mapMobile())return MAP_PCGEO;
    const vb=[-36,-100,MAPW+72,MAPH+100+46]; // 上・左右・下の余白に、方角の文字とコンパスを置く（区画と重ならない）
    const cw=Math.max(240,Math.min(innerWidth,720)-44); // 地図に使える横幅(px)＝画面の幅から余白を引いたもの
    const sc=cw/vb[2];
    return{m:true,k:Math.max(1,Math.min(2.6,0.72/sc)),sc,vb};
  }catch(e){return MAP_PCGEO;}
}
// 長い名前を、幅(maxW)に入る長さで「…」にする（全角は1文字ぶん、半角は約0.56文字ぶんで数える）
function mapFitText(s,maxW,fs){
  try{
    s=String(s??"");
    const w=ch=>/[\u0000-ÿ｡-ﾟ]/.test(ch)?0.56*fs:fs;
    let total=0;for(const ch of s)total+=w(ch);
    if(total<=maxW)return s;
    let out="",used=0;
    for(const ch of s){if(used+w(ch)+fs>maxW)break;out+=ch;used+=w(ch);}
    return out?out+"…":(maxW>=fs?"…":"");
  }catch(e){return String(s??"");}
}

/* ----- 被覆資材（マルチ・藁）の模様。作物の帯の上に半透明で重ねるので、作物の色と文字は読める -----
   マルチ＝紺の斜線（右下がり）／藁＝黄の斜線（右上がり）。どちらも細い白線を添えて、暗い背景でも見えるようにする */
function mapDefs(){
  // 畝（うね）の筋：区画の短い辺の向きに並べる（作物の帯が並ぶ向きと同じ）。patRidgeV＝縦の筋／patRidgeH＝横の筋
  // 株の点々：作物の帯の上に薄く重ねて、植わっている様子を出す
  return `<pattern id="patRidgeV" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="5" height="16" fill="#000" fill-opacity=".18"/><rect x="5" width="1.5" height="16" fill="#fff" fill-opacity=".1"/></pattern>
    <pattern id="patRidgeH" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="5" fill="#000" fill-opacity=".18"/><rect y="5" width="16" height="1.5" fill="#fff" fill-opacity=".1"/></pattern>
    <pattern id="patLeaf" width="14" height="14" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="2.4" fill="#fff" fill-opacity=".2"/><circle cx="11" cy="11" r="2.4" fill="#fff" fill-opacity=".2"/></pattern>
    <pattern id="patMulch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4.5" height="10" fill="#1a237e" fill-opacity=".6"/><rect x="4.5" width="1.2" height="10" fill="#fff" fill-opacity=".75"/></pattern>
    <pattern id="patStraw" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><rect width="4.5" height="10" fill="#e0a800" fill-opacity=".7"/><rect x="4.5" width="1.2" height="10" fill="#fff" fill-opacity=".7"/></pattern>`;
}
const mapCvN=p=>{const c=coverOf(p);return (c.mulch?1:0)+(c.straw?1:0);};
// 帯の全面にかぶせる模様（被覆資材がなければ空）
function mapCoverOverlay(p,rx){
  const c=coverOf(p);
  return (c.mulch?`<rect class="cv" width="100%" height="100%" rx="${rx}" fill="url(#patMulch)"/>`:"")+(c.straw?`<rect class="cv" width="100%" height="100%" rx="${rx}" fill="url(#patStraw)"/>`:"");
}
// 帯の右上の角の丸い印（マ＝マルチ／藁）。帯が小さいときは出さない
function mapCoverBadges(p,bw,bh,K){
  const c=coverOf(p),list=[];
  if(c.mulch)list.push(["マ","#1a237e","#fff"]);
  if(c.straw)list.push(["藁","#e0a800","#3e2a00"]);
  const r=7*K;
  if(!list.length||bh<2*r+6||bw<(2*r+4)*list.length+24*K)return "";
  return list.map((b,n)=>{const cx=bw-r-4-n*(2*r+4),cy=r+4;
    return `<g class="cvb"><circle cx="${cx}" cy="${cy}" r="${r}" fill="${b[1]}" stroke="#fff" stroke-width="1.5"/><text x="${cx}" y="${cy+r*0.38}" text-anchor="middle" style="font-size:${r*1.15}px;font-weight:700;fill:${b[2]}">${b[0]}</text></g>`;}).join("");
}

/* ----- 作物の色：名前ごとに必ず別の色。同じ名前は同じ色（db.cropColors に覚えて、共有ファイルにも入る） ----- */
function mapHsl(h,s,l){ // → #rrggbb
  s/=100;l/=100;const k=n=>(n+h/30)%12,a=s*Math.min(l,1-l);
  const f=n=>{const v=l-a*Math.max(-1,Math.min(k(n)-3,Math.min(9-k(n),1)));return Math.round(v*255).toString(16).padStart(2,"0");};
  return "#"+f(0)+f(8)+f(4);
}
const mapRgb=hex=>{const n=parseInt(hex.slice(1),16);return[n>>16,(n>>8)&255,n&255];};
function mapFarthest(used){ // 既に使った色から、いちばん離れた（見分けやすい）色を選ぶ
  const u=used.map(mapRgb);let best=null,bd=-1;
  for(let h=0;h<360;h+=6)for(const s of[65,45])for(const l of[30,40,50]){
    const c=mapHsl(h,s,l),r=mapRgb(c);
    const d=u.length?Math.min(...u.map(x=>(x[0]-r[0])**2+(x[1]-r[1])**2+(x[2]-r[2])**2)):1e9;
    if(d>bd){bd=d;best=c;}
  }
  return best;
}
function mapAssignColors(){
  const cc=db.cropColors=db.cropColors||{};let ch=false;
  [...new Set(db.plantings.map(mapCrop))].forEach(n=>{
    if(cc[n])return;
    const used=Object.values(cc);
    cc[n]=MAP_SEED.find(c=>!used.includes(c))||mapFarthest(used);ch=true;
  });
  if(ch)save(false,false,true); // 色を決めただけなので「元に戻す」には入れない
}
const mapColor=crop=>(db.cropColors&&db.cropColors[crop])||"#546e7a";

/* ----- その日(D)の区画の状態：育成中(grow) / 植付予定(plan) / 空き(empty) ----- */
// 収穫日の当日からは「栽培中」に数えない（「収穫した」を押したら、その日のうちに区画が空きになり、次の作物を植えられる）
const mapActive=(p,D)=>p.plantDate?(p.plantDate<=D&&(!p.harvestDate||p.harvestDate>D)):(String(p.year)==D.slice(0,4)&&!p.harvestDate);
const mapHidden=(p,D)=>!p.harvestDate&&!!p.harvestPlan&&mapDays(p.harvestPlan,D)>MAP_GRACE; // 収穫予定日を3日超えた（収穫日の入力なし）
function mapState(pl,D){
  const ps=db.plantings.filter(p=>p.plotId==pl.id);
  const grow=ps.filter(p=>mapActive(p,D)&&!mapHidden(p,D))
    .sort((a,b)=>(b.plantDate||"").localeCompare(a.plantDate||""));
  // 1つの区画に複数の作物があれば、すべて list に入れる（栽培中が1つでもあれば栽培中を優先）
  if(grow.length)return{k:"grow",list:grow};
  const plan=ps.filter(p=>p.plantDate&&p.plantDate>D).sort((a,b)=>a.plantDate.localeCompare(b.plantDate));
  if(plan.length)return{k:"plan",list:plan};
  const prev=ps.filter(p=>p.plantDate&&p.plantDate<=D).sort((a,b)=>b.plantDate.localeCompare(a.plantDate))[0];
  return{k:"empty",list:[],prev};
}
// 栽培中の作物1つぶんの文字（作物名・植付からの日数・収穫まで）
function mapCropLines(p,D){
  const L=[mapCrop(p),p.plantDate?`植付から${mapDays(p.plantDate,D)}日`:"植付日 未入力"];
  if(p.harvestPlan){const d=mapDays(D,p.harvestPlan);L.push(d>=0?`収穫まで${d}日`:`予定を${-d}日超過`);}
  return L;
}
function mapLines(pl,st,D){ // 栽培中以外（植付予定・空き）の文字
  const L=[pl.name];
  if(st.k=="plan"){
    st.list.forEach(p=>L.push(`${mapCrop(p)} ${mapMD(p.plantDate)} 植付予定`));
  }else{
    L.push("空き");
    if(st.prev)L.push("前作："+mapCrop(st.prev));
  }
  return L;
}
// 作業日（元肥・追肥・土寄せ・間引き）を「元肥 3/1・追肥 4/10」の形に
const mapWorkText=p=>MAP_WORK.filter(w=>workDates(p,w[0]).length).map(w=>{const a=workDates(p,w[0]);return `${w[1]} ${a.length>1?a.map((d,i)=>`${i+1}回目 ${mapMD(d)}`).join("・"):mapMD(a[0])}`;}).join("、");

/* ----- 畑（マップ）の選択 ----- */
const mapHats=()=>db.fields.filter(inMode);
const mapCur=()=>{const l=mapHats();return l.find(f=>f.id==mapCurId)||l[0];};
const mapPlots=f=>(db.plots||[]).filter(p=>p.fieldId==f.id);

/* ----- 区画の色（自由に選べる）と方角 ----- */
const mapCustom=p=>/^#[0-9a-f]{6}$/i.test(p.mcolor||"")?p.mcolor:"";
function mapText(hex){ // 背景が明るければ黒、暗ければ白の文字にする
  const n=parseInt(hex.slice(1),16),r=n>>16,g=(n>>8)&255,b=n&255;
  return (0.299*r+0.587*g+0.114*b)>150?"#111":"#fff";
}
function mapSetColor(id,v){const p=db.plots.find(x=>x.id==id);if(!p)return;if(v)p.mcolor=v;else delete p.mcolor;save();render();}
// 作物ごとの被覆資材（マルチ・藁）のチェック。もう片方も今の表示のまま、はっきり記録する
function mapSetCover(pid,k,on){
  try{
    const p=db.plantings.find(x=>x.id==pid);
    if(!p||(k!="mulch"&&k!="straw"))throw new Error("対象の作付が見つかりません");
    const c=coverOf(p);p.mulch=c.mulch;p.straw=c.straw;
    p[k]=!!on;
    save();render();
  }catch(e){alert("被覆資材を保存できませんでした："+(e.message||e));}
}
const MAP_DIRS=["北","東","南","西"];
const mapTop=()=>{const f=mapCur(),k=f?+f.mapUp:0;return k>=0&&k<4?k:0;}; // 地図の上が向いている方角（0=北 1=東 2=南 3=西）
function mapSetTop(v){const f=mapCur();if(!f)return;f.mapUp=+v;save();render();}
// 地図の縁の方角ラベルと、右上のコンパス（北の向きを赤い矢印で示す）
function mapCompass(){
  const k=mapTop(),d=i=>MAP_DIRS[(k+i)%4],G=mapGeoLast;
  if(G.m){ // スマホ幅：方角の文字とコンパスは、地図の外の余白に置く（区画の文字と重ならない）
    const fs=15*G.k,r=36,cx=MAPW-52,cy=-54,th=-Math.PI/2*k;
    return `<g class="dir" style="font-size:${fs}px">
      <text x="${MAPW/2}" y="-10" text-anchor="middle" style="font-size:${fs}px">${d(0)}</text>
      <text x="${MAPW+34}" y="${MAPH/2+fs*0.35}" text-anchor="end" style="font-size:${fs}px">${d(1)}</text>
      <text x="${MAPW/2}" y="${MAPH+fs*0.95}" text-anchor="middle" style="font-size:${fs}px">${d(2)}</text>
      <text x="-34" y="${MAPH/2+fs*0.35}" style="font-size:${fs}px">${d(3)}</text>
      <g transform="translate(${cx},${cy})"><circle r="${r}" class="rose"/><g transform="rotate(${-90*k}) scale(1.2)"><path d="M0-26L7 4H-7Z" class="north"/><path d="M0 26L7-4H-7Z" class="south"/></g></g>
      <text x="${cx+20*Math.sin(th)}" y="${cy-20*Math.cos(th)+fs*0.25}" text-anchor="middle" class="nl nlm" style="font-size:${fs*0.7}px">北</text></g>`; // 北の印は、コンパスの中（北の矢印のそば）に出す
  }
  const lx=940+42*Math.sin(-Math.PI/2*k), ly=56-42*Math.cos(-Math.PI/2*k);
  return `<g class="dir">
    <text x="${MAPW/2}" y="16" text-anchor="middle">${d(0)}</text>
    <text x="${MAPW-8}" y="${MAPH/2}" text-anchor="end">${d(1)}</text>
    <text x="${MAPW/2}" y="${MAPH-6}" text-anchor="middle">${d(2)}</text>
    <text x="8" y="${MAPH/2}">${d(3)}</text>
    <g transform="translate(940,56)"><circle r="30" class="rose"/><g transform="rotate(${-90*k})"><path d="M0-26L7 4H-7Z" class="north"/><path d="M0 26L7-4H-7Z" class="south"/></g></g>
    <text x="${lx}" y="${ly+5}" text-anchor="middle" class="nl">北</text></g>`;
}

/* ----- 区画ごとの縁の太い枠（以前の仕様。藁・マルチは作物ごとの設定に変わったため、今は使わない） -----
   古いデータの plots.straw / plots.mulch は、作物側の coverOf() が引き継ぐ。関数は互換のために残す */
const mapRimN=pl=>0;
function mapRims(pl){
  let o="",k=0;
  MAP_RIMS.forEach(([f,c])=>{
    if(!pl[f])return;
    const i=k*MAP_RIM+MAP_RIM/2;
    o+=`<rect class="rim" data-k="${k}" x="${i}" y="${i}" width="${Math.max(2,pl.mw-2*i)}" height="${Math.max(2,pl.mh-2*i)}" rx="${Math.max(1,5-k*2)}" fill="none" stroke="${c}" stroke-width="${MAP_RIM}"/>`;
    k++;
  });
  return o;
}

/* ----- 作物を植える（畑の選択の下）-----
   「作物を植える」を押す → 区画を選ぶドロップダウンと、よく使う作物のボタンが出る
   → 作物を押すと、その区画の「かんたん入力」（mapquick.js）が、作物を入れた状態で開く（日付・収穫予定を確かめて保存） */
let mapPlantOpen=false; // 「作物を植える」を開いているか
const MAP_PLANT_CHIPS=8; // よく使う作物のボタンの数
function mapPlantBox(cur,plots){
  try{
    const btn=`<button class="b" onclick="mapPlantOpen=!mapPlantOpen;render()" aria-expanded="${mapPlantOpen}">${mapPlantOpen?"閉じる":"作物を植える"}</button>`;
    if(!mapPlantOpen)return `<div class="mapplant">${btn}</div>`;
    if(!plots.length)return `<div class="mapplant open">${btn}<p class="hint">この畑にはまだ区画がありません。「＋ 区画を追加」で区画を作ってください。</p></div>`;
    // 区画は、地図で選んでいる区画。選んでいなければ、空いている区画のいちばん初め
    const stOf=pl=>mapState(pl,mapDate);
    const sel=plots.find(p=>p.id==mapSel)||plots.find(p=>stOf(p).k=="empty")||plots[0];
    const label=pl=>{const st=stOf(pl);return `${pl.name}（${st.k=="grow"?st.list.map(mapCrop).join("・")+"を栽培中":st.k=="plan"?"植付予定あり":"空き"}）`;};
    const crops=mapFreqCrops(MAP_PLANT_CHIPS);
    return `<div class="mapplant open">${btn}
      <label class="mpplot">区画 <select id="mpPlot" onchange="mapSel=+this.value;render()">${plots.map(p=>`<option value="${p.id}" ${p.id==sel.id?"selected":""}>${esc(label(p))}</option>`).join("")}</select></label>
      <div class="qchips mpcrops" role="group" aria-label="よく使う作物">${crops.map(c=>`<button type="button" class="qchip" onclick="mapPlantGo(${JSON.stringify(c).replace(/"/g,"&quot;")})"><i class="sw" style="background:${mapColor(c)}"></i>${esc(c)}</button>`).join("")}
        <button type="button" class="qchip" onclick="mapPlantGo('')">${crops.length?"ほかの作物":"作物名を入れて植える"}</button></div>
      </div>`;
  }catch(e){console.error(e);return "";}
}
// よく使う作物のボタンを押した：ドロップダウンの区画の、植える画面を開く（crop が空なら作物名は自分で入れる）
function mapPlantGo(crop){
  try{
    const v=$("mpPlot")?+$("mpPlot").value:mapSel;
    const pl=(db.plots||[]).find(p=>p.id==v);
    if(!pl){alert("区画を選んでください");return;}
    mapSel=pl.id;render();
    mapQuickOpen(pl.id,crop||undefined);
  }catch(e){console.error(e);alert("植える画面を開けませんでした："+(e.message||e));}
}

/* ----- 大きさを変える取っ手（Windows のウィンドウのように、四隅と四辺のどこでも） -----
   dir：nw n ne e se s sw w（北西・北…の向き。n＝上の辺、e＝右の辺）
   ・辺：辺に沿った透明な帯（辺のどこをつかんでもよい）
   ・つまみ：四隅と各辺の真ん中に出す小さな四角（目印。つかんでもよい）
   inset＝枠の内側に置く（作物の帯は外にはみ出すと切れるため）。区画は枠の線の上にまたがって置く */
const MAP_DIR8=["nw","n","ne","e","se","s","sw","w"];
const MAP_CURSOR={nw:"nwse-resize",se:"nwse-resize",ne:"nesw-resize",sw:"nesw-resize",n:"ns-resize",s:"ns-resize",e:"ew-resize",w:"ew-resize"};
function mapHandleBoxes(w,h,k,t,inset){ // k＝つまみの大きさ、t＝辺の帯の太さ
  const out=[];
  const ex={w:inset?0:-t/2,e:inset?w-t:w-t/2},ey={n:inset?0:-t/2,s:inset?h-t:h-t/2};
  out.push({dir:"n",kind:"e",x:0,y:ey.n,w,h:t},{dir:"s",kind:"e",x:0,y:ey.s,w,h:t},
           {dir:"w",kind:"e",x:ex.w,y:0,w:t,h},{dir:"e",kind:"e",x:ex.e,y:0,w:t,h});
  const kx={w:inset?0:-k/2,c:w/2-k/2,e:inset?w-k:w-k/2},ky={n:inset?0:-k/2,c:h/2-k/2,s:inset?h-k:h-k/2};
  for(const d of MAP_DIR8)out.push({dir:d,kind:"k",x:kx[d.includes("w")?"w":d.includes("e")?"e":"c"],y:ky[d.includes("n")?"n":d.includes("s")?"s":"c"],w:k,h:k});
  return out;
}
function mapHandlesSvg(w,h,k,t,inset,down){ // down(dir) → pointerdown の処理の文字
  return mapHandleBoxes(w,h,k,t,inset).map(b=>`<rect class="hz ${b.kind=="e"?"he":"hk"}" data-dir="${b.dir}" data-kind="${b.kind}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" style="cursor:${MAP_CURSOR[b.dir]}" onpointerdown="event.stopPropagation();${down(b.dir)}"/>`).join("");
}
function mapHandlesMove(el,w,h,k,t,inset){ // ドラッグ中に、取っ手の位置を新しい大きさに合わせる
  const boxes=mapHandleBoxes(w,h,k,t,inset);
  el.querySelectorAll(":scope > rect.hz").forEach(r=>{
    const b=boxes.find(x=>x.dir==r.dataset.dir&&x.kind==r.dataset.kind);if(!b)return;
    r.setAttribute("x",b.x);r.setAttribute("y",b.y);r.setAttribute("width",b.w);r.setAttribute("height",b.h);
  });
}
function mapPlotHandleSize(pl){ // 区画の取っ手の大きさ（スマホは指で押せる大きさ。小さい区画では重ならないよう小さく）
  const G=mapGeoLast,hz=G.m?Math.max(18,Math.min(30/G.sc,pl.mw*0.5,pl.mh*0.5)):(mapCoarse()?32:16);
  const k=Math.max(8,Math.min(hz,pl.mw/4,pl.mh/4)); // 区画の名前が隠れないよう、区画の大きさの1/4まで
  return{k,t:Math.max(6,Math.min(hz*0.8,pl.mw/4,pl.mh/4))}; // 辺の帯（透明）は指でつかみやすい太さ
}
function mapBandHandleSize(bw,bh){ // 作物の帯の取っ手の大きさ（細い帯でははみ出さない大きさ）
  const G=mapGeoLast,s=G.m?24/G.sc:(mapCoarse()?26:14);
  const k=Math.max(4,Math.min(s,bw/3,bh/3));
  return{k,t:Math.max(3,Math.min(k*0.7,bw/4,bh/4))};
}
// 配置を編集できる区画か（選んだ区画は、そのまま動かしたり大きさを変えたりできる）
const mapEditable=pl=>!!pl&&pl.id==mapSel;

/* ----- 作物の帯の重なり順（あとから植えた作物・最後にさわった帯ほど手前） -----
   作付の sz（重なり順の値）。無ければ作付の番号（id）＝登録した順。
   さわった帯は「区画の中でいちばん大きい値」と「次の整数」の間の値にする
   （新しく登録する作物の番号は必ずそれより大きいので、新しい作物はいつも手前に出る） */
const mapZ=p=>Number.isFinite(+p.sz)&&p.sz!==""&&p.sz!=null?+p.sz:+p.id||0;
function mapDrawOrder(list){
  return list.map((p,i)=>i).sort((a,b)=>mapZ(list[a])-mapZ(list[b])||(+list[a].id||0)-(+list[b].id||0));
}
function mapBringFront(plotId,pid){
  const ps=db.plantings.filter(p=>p.plotId==plotId),me=ps.find(p=>p.id==pid);if(!me)return;
  const others=ps.filter(p=>p!==me);
  if(!others.length||others.every(o=>mapZ(o)<mapZ(me)))return; // もういちばん手前
  let top=Math.max(...others.map(mapZ)),next=Math.floor(top)+1,z=(top+next)/2;
  if(!(next-top>1e-6)||!Number.isFinite(z)){ // 何度もさわって間がなくなったら、順番を保ったまま番号を振り直す
    const ids=ps.map(p=>+p.id||0).sort((a,b)=>a-b);
    ps.slice().sort((a,b)=>mapZ(a)-mapZ(b)).forEach((p,i)=>{p.sz=ids[i];});
    top=Math.max(...others.map(mapZ));next=Math.floor(top)+1;z=(top+next)/2;
  }
  me.sz=Math.round(z*1e9)/1e9;
}

/* ----- 作物の帯（区画の中の四角） ----- */
function mapBandSvg(pl,list,i){
  const G=mapGeoLast,K=G.k;
  const p=list[i],b=mapBandBox(pl,list,i),bw=Math.max(4,b.w),bh=Math.max(4,b.h);
  const col=mapColor(mapCrop(p)),tc=mapText(col),lh=15*K,fit=Math.floor((bh-5*K)/lh);
  // スマホ幅では、長い文字を帯の幅に合わせて「…」で省略する（PCは今までどおり、はみ出た分は切れるだけ）
  const lines=mapCropLines(p,mapDate).map((t,j)=>G.m?mapFitText(t,bw-10*K,(j?13:14)*K):t);
  let tx;
  if(fit>=1)tx=lines.slice(0,fit).map((t,j)=>`<text x="${6}" y="${16*K+j*lh}" class="bt ${j?"":"b"}" style="fill:${tc}">${esc(t)}</text>`).join("");
  else{const fs=Math.max(6,Math.min(13*K,bh-2));tx=`<text x="4" y="${bh/2+fs*0.36}" class="bt" style="font-size:${fs}px;fill:${tc}">${esc(lines[0])}</text>`;} // 細い帯は作物名だけ
  const ed=mapEditable(pl),hs=mapBandHandleSize(bw,bh);
  return `<svg data-pid="${p.id}" x="${b.x}" y="${b.y}" width="${bw}" height="${bh}"${ed?` onpointerdown="event.stopPropagation();mapDownCrop(event,${pl.id},${p.id},'move')"`:""}><rect width="100%" height="100%" rx="5" fill="${col}" stroke="rgba(0,0,0,.4)" stroke-width="2"/><rect class="cv" width="100%" height="100%" rx="5" fill="url(#patLeaf)"/>${mapCoverOverlay(p,5)}${tx}${mapCoverBadges(p,bw,bh,K)}${
    ed?mapHandlesSvg(bw,bh,hs.k,hs.t,true,d=>`mapDownCrop(event,${pl.id},${p.id},'size:${d}')`):""}</svg>`;
}

// 空いている区画の真ん中に出す「＋ 植える」の印（区画が小さいときは「＋」だけ）。top＝区画名などの文字の下端
function mapPlantMark(pl,top,K){
  try{
    const fs=14*K,ph=Math.min(30*K,pl.mh-top-6);
    if(ph<fs*1.15)return ""; // 入らないほど小さい区画には出さない
    const full=pl.mw>=fs*5.6+16,pw=full?fs*5.6:Math.min(pl.mw-12,ph*1.3);
    if(pw<fs*1.2)return "";
    const cx=pl.mw/2,cy=top+(pl.mh-top)/2;
    return `<g class="pm"><rect x="${cx-pw/2}" y="${cy-ph/2}" width="${pw}" height="${ph}" rx="${ph/2}"/><text x="${cx}" y="${cy+fs*0.36}" text-anchor="middle" style="font-size:${fs}px">${full?"＋ 植える":"＋"}</text></g>`;
  }catch(e){return "";}
}

/* ----- 画面 ----- */
function mapView(){
  const hats=mapHats();
  if(!hats.length)return `<div class="card"><h2>区画マップ</h2><p>まだ畑が登録されていません。先に「畑の一覧」で畑（例：北の畑）を登録すると、畑ごとのマップができます。</p>
    <div class="bar"><button class="b" onclick="edit('fields')">＋ 畑を追加</button></div></div>`;
  mapAssignColors();
  const cur=mapCur(),plots=mapPlots(cur);
  if(!plots.some(p=>p.id==mapSel))mapSel=null;
  const head=`<div class="bar"><h2 style="margin:0">区画マップ</h2>
      <span class="subtab"><button class="${mapSub=="map"?"on":""}" onclick="mapSub='map';render()">地図</button><button class="${mapSub=="time"?"on":""}" onclick="mapSub='time';mapTLScroll='today';render()">履歴（時間軸）</button></span>
      <span class="mapsel"><select aria-label="畑（マップ）を選ぶ" onchange="mapCurId=+this.value;mapSel=null;mapTLPlot=0;render()">${hats.map(f=>`<option value="${f.id}" ${f.id==cur.id?"selected":""}>${esc(f.name)}</option>`).join("")}</select>
        <button class="g mapgear" onclick="mapSetOpen=!mapSetOpen;render()" aria-expanded="${mapSetOpen}" aria-label="畑の設定を${mapSetOpen?"閉じる":"開く"}">設定</button>
        <button class="g mapmore" onclick="edit('fields')" title="畑の一覧に新しい畑を登録します">＋ 畑を追加</button>
        <button class="g mapmore" onclick="edit('fields',${cur.id})">畑の情報を編集</button></span></div>`;
  if(mapSub=="time")return `<div class="card ${mapSetOpen?"mapopen":""}">${head}${mapTimeline(cur)}</div>`;
  const plantBox=mapPlantBox(cur,plots);

  const G=mapGeoLast=mapGeo(),K=G.k; // 画面の幅に合わせた見え方（PCは K=1 で今までどおり）
  const placed=plots.filter(p=>p.mx!=null),unplaced=plots.filter(p=>p.mx==null);
  // 被覆資材のある作物がある区画は、重なったときに手前へ出す（描く順番を後ろにする）。同じ点数なら今までの順
  const cvScore=pl=>{const st=mapState(pl,mapDate);return st.k=="grow"?Math.max(0,...st.list.map(mapCvN)):0;};
  // 選んでいる区画は、動かすときに隠れないよう、いちばん手前に描く
  const drawOrder=placed.map((p,i)=>[p,i,cvScore(p)]).sort((a,b)=>(a[0].id==mapSel)-(b[0].id==mapSel)||a[2]-b[2]||a[1]-b[1]).map(x=>x[0]);
  const shapes=drawOrder.map(pl=>{
    const st=mapState(pl,mapDate),cu=mapCustom(pl); // cu＝自分で決めた区画の色（栽培中は区画の地色、空き・予定は薄い地色）
    const col=cu||(st.list[0]?mapColor(mapCrop(st.list[0])):"");
    // 区画は土の色（自分で色を決めた区画はその色）。文字は、土の上では白、選んだ色が明るければ黒
    const style=`--c:${col||"transparent"};--t:${cu?mapText(cu):"#fff"}${cu?`;--cu:${cu}`:""}`;
    const ridge=pl.mw>=pl.mh?"patRidgeV":"patRidgeH"; // 畝の筋の向き（作物の帯が並ぶ向きに合わせる）
    const ed=mapEditable(pl),hs=mapPlotHandleSize(pl); // 選んだ区画は、そのまま動かす・大きさを変えることができる
    const nameMax=pl.mw-16; // 区画名・文字を入れられる幅
    const fit=t=>G.m?mapFitText(t,nameMax,15*K):t; // スマホ幅だけ、長い名前を「…」にする
    let inner;
    if(st.k=="grow"){ // 作物ごとの帯を区画の中に置く（位置・大きさを決めていなければ、長い辺の向きに等分）
      // あとから植えた作物・最後に動かした帯ほど手前に描く（位置の計算は元の並びのまま、描く順番だけ変える）
      const order=mapDrawOrder(st.list);
      inner=`<text x="8" y="${18*K}" class="b">${esc(fit(pl.name))}</text>`+order.map(i=>mapBandSvg(pl,st.list,i)).join("");
    }else{
      const lines=mapLines(pl,st,mapDate).filter(t=>t!="空き"); // 「空き」は文字ではなく「＋ 植える」の印で示す
      const step=17*(G.m?K*0.9:1);
      inner=lines.map((t,i)=>`<text x="8" y="${(20+i*17)*(G.m?K*0.9:1)}" class="${i?"":"b"}">${esc(fit(t))}</text>`).join("")
        +(st.k=="empty"&&!ed?mapPlantMark(pl,6+lines.length*step,K):"");
    }
    return `<g class="fz ${st.k} ${cu?"tint":""} ${pl.id==mapSel?"sel":""}" data-id="${pl.id}" style="${style}" transform="translate(${pl.mx},${pl.my})" onpointerdown="mapDown(event,${pl.id},'move')" tabindex="0" role="button" aria-label="${esc(pl.name)}（${st.k=="grow"?"栽培中":st.k=="plan"?"植付予定":"空き"}）${ed?"。もう一度押すと植える画面を開く。矢印キーで動かせます":"を選ぶ"}" onkeydown="mapKey(event,${pl.id})">
      <clipPath id="cp${pl.id}"><rect width="${pl.mw}" height="${pl.mh}" rx="8"/></clipPath>
      <rect class="bg" width="${pl.mw}" height="${pl.mh}" rx="8"/>
      <rect class="rg" width="${pl.mw}" height="${pl.mh}" rx="8" fill="url(#${ridge})"/>
      <g class="inner" clip-path="url(#cp${pl.id})">${inner}</g>
      ${ed?mapHandlesSvg(pl.mw,pl.mh,hs.k,hs.t,false,d=>`mapDown(event,${pl.id},'size:${d}')`):""}
    </g>`;
  }).join("");
  // 凡例（いま地図に出ている作物）
  const crops=[...new Set(placed.flatMap(p=>mapState(p,mapDate).list).map(mapCrop))];
  const legend=crops.map(c=>`<span class="maplg"><i style="background:${mapColor(c)}"></i>${esc(c)}</span>`).join("")
    +`<span class="maplg"><i class="lgsoil"></i>空き（土）</span>`
    +`<span class="maplg"><i class="lgsoil plan"></i>植付予定</span>`
    +`<span class="maplg"><i class="cvsw mulch"></i>マルチ（紺の斜線）</span><span class="maplg"><i class="cvsw straw"></i>藁（黄の斜線）</span><span class="maplg"><i class="cvsw both"></i>マルチ＋藁</span>`;
  const empties=placed.filter(p=>mapState(p,mapDate).k=="empty").length;
  const loose=db.plantings.filter(p=>p.fieldId==cur.id&&!p.plotId); // 区画を決めていない作付
  const selPl=placed.find(p=>p.id==mapSel);
  return `<div class="card ${mapSetOpen?"mapopen":""}">${head}${plantBox}
    <div class="bar">
      <span class="mapdate"><label style="margin:0">基準日 <input type="date" value="${esc(mapDate)}" onchange="mapDate=this.value||today();render()"></label>
      <button class="g" onclick="mapDate=today();render()">今日</button></span>
      <span class="maptop"><label class="mapmore" style="margin:0">地図の上＝<select onchange="mapSetTop(this.value)">${MAP_DIRS.map((n,i)=>`<option value="${i}" ${i==mapTop()?"selected":""}>${n}</option>`).join("")}</select></label>
      <button class="g" onclick="mapAddPlot()">＋ 区画を追加</button>
      ${selPl?`<button class="b" onclick="mapSel=null;render()">選ぶのをやめる</button>`:""}</span></div>
    ${unplaced.length?`<div class="bar"><span class="hint">地図に置いていない区画：</span>${unplaced.map(p=>`<button class="g" onclick="mapPlace(${p.id})">＋ ${esc(p.name)}</button>`).join("")}</div>`:""}
    <div class="scroll mapscroll"><svg id="mapSvg" class="mapsvg ${selPl?"edit":""}" viewBox="${G.vb.join(" ")}"${G.m?` style="--fs:${K.toFixed(2)}"`:""} role="img" aria-label="${esc(cur.name)}の区画マップ">
      <defs><pattern id="mapGrid" width="50" height="50" patternUnits="userSpaceOnUse"><path d="M50 0H0V50" class="grid"/></pattern>${mapDefs()}</defs>
      <rect width="${MAPW}" height="${MAPH}" fill="url(#mapGrid)" onpointerdown="mapSel=null;render()"/>
      <rect class="aze" x="3" y="3" width="${MAPW-6}" height="${MAPH-6}" rx="12"/>
      ${shapes}
      ${mapCompass()}</svg></div>
    <div style="margin-top:8px">${legend}</div>
    ${placed.length?`<p class="hint">${placed.length}区画のうち、${mapDate} に空いているのは<b>${empties}</b>区画です。</p>`:""}
    ${loose.length?`<p class="hint">この畑の作付のうち、区画を決めていないもの（地図には出ません）：${loose.map(p=>`<button class="g" onclick="edit('plantings',${p.id})">${esc(plantLabel(p))}</button>`).join(" ")}<br>編集で「区画」を選ぶと、地図に出ます。</p>`:""}
  </div>${mapPanel(cur)}`;
}

// 選んだ区画の詳しい情報と、作付の履歴
function mapPanel(cur){
  const pl=(db.plots||[]).find(x=>x.id==mapSel);
  if(!pl)return "";
  const st=mapState(pl,mapDate);
  const ps=db.plantings.filter(p=>p.plotId==pl.id).sort((a,b)=>(b.plantDate||b.year+"").localeCompare(a.plantDate||a.year+""));
  const hid=ps.filter(p=>mapActive(p,mapDate)&&mapHidden(p,mapDate));
  const pre=`{fieldId:${cur.id},plotId:${pl.id},year:${+mapDate.slice(0,4)},plantDate:'${mapDate}'}`;
  return `<div class="card"><div class="bar"><h2 style="margin:0">${esc(cur.name)}　${esc(pl.name)}</h2>
      <button class="b" onclick="mapQuickOpen(${pl.id})">作物を植える</button>
      <button class="g" onclick="edit('plantings',null,null,${pre})">詳しく入力して追加</button>
      <button class="g" onclick="edit('plots',${pl.id})">区画名・メモを変える</button>
      ${pl.mx!=null?`<button class="g" onclick="mapUnplace(${pl.id})">地図から外す</button>`:""}
      ${ps.some(p=>p.sx!=null)?`<button class="g" onclick="mapResetBands(${pl.id})">作物の配置を自動に戻す</button>`:""}
      <button class="g d" onclick="del('plots',${pl.id})">区画を削除</button></div>
    <div class="bar"><label style="margin:0">区画の色 <input type="color" value="${mapCustom(pl)||(st.list[0]?mapColor(mapCrop(st.list[0])):"#9e9e9e")}" onchange="mapSetColor(${pl.id},this.value)"></label>
      ${mapCustom(pl)?`<button class="g" onclick="mapSetColor(${pl.id},'')">作物の色に戻す</button>`:""}</div>
    <p>${mapDate} の状態：<b>${st.k=="grow"?esc(st.list.map(p=>mapCrop(p)+(mapCvN(p)?"（"+coverText(p)+"）":"")).join("・"))+"を栽培中":st.k=="plan"?esc(st.list.map(p=>mapCrop(p)+"（"+mapMD(p.plantDate)+"）").join("・"))+" の植付予定":"空き"+(st.prev?"（前作："+esc(mapCrop(st.prev))+"）":"")}</b></p>
    ${hid.length?`<p class="hint">収穫予定日を過ぎて地図に出していない作物：${esc(hid.map(mapCrop).join("・"))}（収穫日を入れてください）</p>`:""}
    ${pl.note?`<p class="hint">メモ：${esc(pl.note)}</p>`:""}
    <div class="scroll"><table class="lt"><tr class="hd"><th>年産</th><th>作物</th><th>植付日</th><th>収穫予定日</th><th>収穫日</th><th>被覆資材</th><th>作業</th><th></th></tr>
    ${ps.map(p=>{const cv=coverOf(p);return `<tr><td data-label="年産">${esc(p.year)}</td><td data-label="作物">${esc(mapCrop(p))}</td>
      <td data-label="植付日">${hy(esc(p.plantDate))}</td><td data-label="収穫予定日">${hy(esc(p.harvestPlan))}</td><td data-label="収穫日">${hy(esc(p.harvestDate))}</td>
      <td data-label="被覆資材"><label class="chk"><input type="checkbox" ${cv.mulch?"checked":""} onchange="mapSetCover(${p.id},'mulch',this.checked)"> マルチ</label> <label class="chk"><input type="checkbox" ${cv.straw?"checked":""} onchange="mapSetCover(${p.id},'straw',this.checked)"> 藁</label></td>
      <td data-label="作業">${hy(esc(mapWorkText(p)))}</td>
      <td class="act"><button class="g" onclick="edit('plantings',${p.id})">編集</button> <button class="g d" onclick="del('plantings',${p.id})">削除</button></td></tr>`;}).join("")
      ||`<tr><td colspan="8" class="hint">この区画の作付はまだありません</td></tr>`}
    </table></div></div>`;
}

/* ----- スマホ向け：ボタンとスライダーで、区画・作物の位置と大きさを調整する ----- */
function mapNudge(id,dx,dy,dw,dh){
  const pl=db.plots.find(x=>x.id==id);if(!pl||pl.mx==null)return;
  const w=mapClamp(pl.mw+dw,60,MAPW),h=mapClamp(pl.mh+dh,40,MAPH);
  Object.assign(pl,{mw:w,mh:h,mx:mapClamp(pl.mx+dx,0,MAPW-w),my:mapClamp(pl.my+dy,0,MAPH-h)});
  save();render();
}

/* ----- 配置 ----- */
const mapSnap=v=>Math.round(v/MAPSNAP)*MAPSNAP;
const mapClamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function mapAddPlot(){ // 名前を付けると、区画を作ってそのまま地図に置く
  const cur=mapCur();if(!cur)return;
  const def=`区画${mapPlots(cur).length+1}`;
  const n=prompt("区画の名前（例：A区・北側・手前）",def);
  if(n===null)return;
  const pl={id:uid(),fieldId:cur.id,name:n.trim()||def,div:DIV()};
  (db.plots=db.plots||[]).push(pl);
  mapPlace(pl.id);
}
function mapPlace(id){ // 地図の空いている場所に置く
  const pl=db.plots.find(x=>x.id==id);if(!pl)return;
  const w=140,h=100;
  const others=mapPlots(mapCur()).filter(o=>o.id!=id&&o.mx!=null);
  let px=10,py=10;
  find:for(let y=10;y<=MAPH-h;y+=10)for(let x=10;x<=MAPW-w;x+=10){
    if(!others.some(o=>x<o.mx+o.mw+10&&x+w+10>o.mx&&y<o.my+o.mh+10&&y+h+10>o.my)){px=x;py=y;break find;}
  }
  Object.assign(pl,{mx:px,my:py,mw:w,mh:h});
  mapSel=id;mapSub="map";save();render();
}
function mapUnplace(id){
  const pl=db.plots.find(x=>x.id==id);if(!pl)return;
  delete pl.mx;delete pl.my;delete pl.mw;delete pl.mh;
  save();render();
}
/* ----- 区画の中の作物（帯）の位置と大きさ -----
   作付(planting)に sx,sy,sw,sh（区画に対する割合 0〜1）を保存する。無ければ等分で自動配置。 */
function mapBandBox(pl,list,i){ // 帯の位置と大きさ（区画の中の座標）
  const p=list[i];
  if(p.sx!=null)return{x:p.sx*pl.mw,y:p.sy*pl.mh,w:p.sw*pl.mw,h:p.sh*pl.mh};
  const rw=mapRimN(pl)*MAP_RIM; // 藁・マルチの枠の内側に置く
  const n=list.length,x0=6+rw,y0=8+18*mapGeoLast.k+rw,gap=3,aw=Math.max(10,pl.mw-12-2*rw),ah=Math.max(10,pl.mh-y0-6-rw),horiz=aw>=ah; // y0＝区画名の下から（PCは26。スマホは文字が大きいぶん下げる）
  const bw=horiz?(aw-gap*(n-1))/n:aw,bh=horiz?ah:(ah-gap*(n-1))/n;
  return horiz?{x:x0+i*(bw+gap),y:y0,w:bw,h:bh}:{x:x0,y:y0+i*(bh+gap),w:bw,h:bh};
}
function mapFreeze(pl,list){ // 自動配置のままの帯に、今の位置を書き込む
  const r=v=>Math.round(v*1000)/1000;
  list.forEach((p,i)=>{if(p.sx==null){const b=mapBandBox(pl,list,i);Object.assign(p,{sx:r(b.x/pl.mw),sy:r(b.y/pl.mh),sw:r(b.w/pl.mw),sh:r(b.h/pl.mh)});}});
}
function mapResetBands(id){
  db.plantings.forEach(p=>{if(p.plotId==id){delete p.sx;delete p.sy;delete p.sw;delete p.sh;}});
  save();render();
}
function mapDownCrop(e,plotId,pid,how){
  try{
    if(e.button>0)return; // 右クリックなどは何もしない
    const pl=db.plots.find(x=>x.id==plotId);if(!pl)return;
    const list=mapState(pl,mapDate).list,i=list.findIndex(p=>p.id==pid);if(i<0)return;
    const b=mapBandBox(pl,list,i),pt=mapPt(e),g=e.currentTarget.closest("svg[data-pid]");
    const hs=mapBandHandleSize(Math.max(4,b.w),Math.max(4,b.h));
    mapDrag={crop:pid,id:plotId,how,sx:pt.x,sy:pt.y,ox:b.x/pl.mw,oy:b.y/pl.mh,ow:b.w/pl.mw,oh:b.h/pl.mh,moved:false,cur:null,g,hs,wasSel:mapSel==plotId,
      edges:mapBandEdges(pl,list,pid),k:mapScreenK()}; // 吸い付く先（ほかの帯の端・区画の端）と、画面1pxあたりの地図の大きさ
    e.preventDefault();
  }catch(x){console.error(x);mapDrag=null;}
}
/* ----- 作物の帯を、近くの帯・区画の端に吸い付かせる -----
   値はすべて区画に対する割合（0〜1）。端から離れているときは、そのまま自由に置ける。 */
const MAP_SNAP_PX=8; // 画面の上で、この距離（px）より近ければ吸い付く
// 吸い付く先の線：区画の端（0・1）と、同じ区画のほかの帯の上下左右の端
function mapBandEdges(pl,list,pid){
  const xs=[0,1],ys=[0,1];
  try{
    list.forEach((p,i)=>{
      if(p.id==pid)return;
      const b=mapBandBox(pl,list,i);
      xs.push(b.x/pl.mw,(b.x+b.w)/pl.mw);ys.push(b.y/pl.mh,(b.y+b.h)/pl.mh);
    });
  }catch(e){console.error("吸い付く先を求められませんでした（自由に配置します）",e);}
  return{xs,ys};
}
// v に一番近い線を返す（t より遠ければ null）
function mapNearEdge(v,list,t){
  let best=null,dist=t;
  for(const e of list){const d=Math.abs(e-v);if(d<=dist){dist=d;best=e;}}
  return best;
}
/* 帯の位置・大きさ c を吸い付かせる。dir＝""（移動）または "nw" など（大きさ変更で動かしている辺）
   tx,ty＝吸い付く距離（割合）。戻り値 {c, gx, gy}：gx,gy は吸い付いた線（目安の線を出す用） */
function mapSnapBand(c,dir,edges,tx,ty,min){
  let {x,y,w,h}=c;const gx=[],gy=[];min=min||0.02;
  if(!edges)return{c,gx,gy};
  if(!dir){
    // 左端・右端のうち、近い線に近いほうをそろえる（上下も同じ）
    const l=mapNearEdge(x,edges.xs,tx),r=mapNearEdge(x+w,edges.xs,tx);
    const dl=l==null?Infinity:Math.abs(l-x),dr=r==null?Infinity:Math.abs(r-(x+w));
    if(dl<=dr&&l!=null){x=l;gx.push(l);}else if(r!=null){x=r-w;gx.push(r);}
    const t=mapNearEdge(y,edges.ys,ty),b=mapNearEdge(y+h,edges.ys,ty);
    const dt=t==null?Infinity:Math.abs(t-y),db_=b==null?Infinity:Math.abs(b-(y+h));
    if(dt<=db_&&t!=null){y=t;gy.push(t);}else if(b!=null){y=b-h;gy.push(b);}
    x=mapClamp(x,0,1-w);y=mapClamp(y,0,1-h);
  }else{
    if(dir.includes("w")){const R=x+w,e=mapNearEdge(x,edges.xs,tx);if(e!=null&&R-e>=min){x=e;w=R-e;gx.push(e);}}
    if(dir.includes("e")){const e=mapNearEdge(x+w,edges.xs,tx);if(e!=null&&e-x>=min){w=e-x;gx.push(e);}}
    if(dir.includes("n")){const B=y+h,e=mapNearEdge(y,edges.ys,ty);if(e!=null&&B-e>=min){y=e;h=B-e;gy.push(e);}}
    if(dir.includes("s")){const e=mapNearEdge(y+h,edges.ys,ty);if(e!=null&&e-y>=min){h=e-y;gy.push(e);}}
  }
  const r=v=>Math.round(v*100000)/100000; // 割合の小さな誤差で、境目が 1px ずれないように
  return{c:{x:r(x),y:r(y),w:r(w),h:r(h)},gx,gy};
}
// 吸い付いた線を、区画の中に点線で出す（離すと消える）
function mapSnapGuides(d,pl,gx,gy){
  try{
    const host=d.g&&d.g.parentNode;if(!host)return;
    host.querySelectorAll(":scope > line.snapg").forEach(l=>l.remove());
    const ns="http://www.w3.org/2000/svg";
    const add=(x1,y1,x2,y2)=>{const l=document.createElementNS(ns,"line");l.setAttribute("class","snapg");
      l.setAttribute("x1",x1);l.setAttribute("y1",y1);l.setAttribute("x2",x2);l.setAttribute("y2",y2);host.appendChild(l);};
    gx.forEach(v=>add(v*pl.mw,0,v*pl.mw,pl.mh));
    gy.forEach(v=>add(0,v*pl.mh,pl.mw,v*pl.mh));
  }catch(e){console.error(e);}
}
// 地図1単位が画面で何pxか（吸い付く距離を、画面の上で同じに感じられるように）
function mapScreenK(){
  try{const s=$("mapSvg"),r=s.getBoundingClientRect(),[,,vw,vh]=mapGeoLast.vb;return Math.min(r.width/vw,r.height/vh)||1;}
  catch(e){return 1;}
}
function mapPt(e){ // 画面の座標 → 地図の座標（Safariでも安定するよう、表示サイズから計算する。スマホ幅は余白ぶん表示範囲がずれている）
  const s=$("mapSvg"),r=s.getBoundingClientRect(),[vx,vy,vw,vh]=mapGeoLast.vb,k=Math.min(r.width/vw,r.height/vh)||1;
  return{x:vx+(e.clientX-r.left-(r.width-vw*k)/2)/k,y:vy+(e.clientY-r.top-(r.height-vh*k)/2)/k};
}
function mapDown(e,id,how){
  try{
    if(e.button>0)return;
    const pl=db.plots.find(x=>x.id==id);if(!pl||pl.mx==null)return;
    const p=mapPt(e),wasSel=mapSel==id;
    // 指の操作では、選んでいない区画は「押して選ぶ」だけ（地図を指でスクロールできるように）。マウスはそのままドラッグできる
    const noDrag=!wasSel&&e.pointerType=="touch";
    mapDrag={id,how,sx:p.x,sy:p.y,ox:pl.mx,oy:pl.my,ow:pl.mw,oh:pl.mh,moved:false,cur:null,g:e.currentTarget.closest("g.fz"),hs:mapPlotHandleSize(pl),wasSel,noDrag};
    if(!noDrag)e.preventDefault();
  }catch(x){console.error(x);mapDrag=null;}
}
// 向きつきの大きさ変更。o＝元の {x,y,w,h}、d＝ずれ、dir＝nw など、lim＝{minW,minH,maxW,maxH}、snap＝丸め方
function mapResize(o,dx,dy,dir,lim,snap){
  let {x,y,w,h}=o;
  if(dir.includes("w")){const r=o.x+o.w;x=mapClamp(snap(o.x+dx),0,r-lim.minW);w=r-x;}
  if(dir.includes("e"))w=mapClamp(snap(o.w+dx),lim.minW,lim.maxW-o.x);
  if(dir.includes("n")){const b=o.y+o.h;y=mapClamp(snap(o.y+dy),0,b-lim.minH);h=b-y;}
  if(dir.includes("s"))h=mapClamp(snap(o.h+dy),lim.minH,lim.maxH-o.y);
  return{x,y,w,h};
}
// キーボード：Enter・スペース＝選ぶ（選んでいればかんたん入力を開く）、矢印＝選んだ区画を動かす、Esc＝選ぶのをやめる
function mapKey(e,id){
  try{
    if(e.key=="Enter"||e.key==" "){
      e.preventDefault();const was=mapSel==id;mapTap(id);
      if(!was){const g=document.querySelector(`#mapSvg g.fz[data-id="${id}"]`);if(g)g.focus();} // 描き直しで外れた選択（フォーカス）を戻し、続けて矢印で動かせるように
      return;
    }
    if(e.key=="Escape"&&mapSel!=null){e.preventDefault();mapSel=null;render();return;}
    const mv={ArrowUp:[0,-10],ArrowDown:[0,10],ArrowLeft:[-10,0],ArrowRight:[10,0]}[e.key];
    if(mv&&mapSel==id){
      e.preventDefault();
      if(e.shiftKey)mapNudge(id,0,0,mv[0],mv[1]); // Shift＋矢印は大きさ
      else mapNudge(id,mv[0],mv[1],0,0);
      const g=document.querySelector(`#mapSvg g.fz[data-id="${id}"]`);if(g)g.focus();
    }
  }catch(x){console.error(x);}
}
document.addEventListener("pointermove",e=>{
  const d=mapDrag;if(!d||!$("mapSvg"))return;
  const p=mapPt(e),dx=p.x-d.sx,dy=p.y-d.sy;
  if(!d.moved&&Math.abs(dx)+Math.abs(dy)<4)return;
  d.moved=true;
  if(d.noDrag)return; // 指で、選んでいない区画の上をなぞった（地図のスクロール）
  if(!d.g||!d.g.isConnected)return;
  const dir=d.how.startsWith("size:")?d.how.slice(5):"";
  if(d.crop){ // 区画の中の作物の帯を動かす／大きさを変える（区画に対する割合で扱う）
    const pl=db.plots.find(x=>x.id==d.id);if(!pl)return;
    let c={x:d.ox,y:d.oy,w:d.ow,h:d.oh};
    if(!dir)c={x:mapClamp(d.ox+dx/pl.mw,0,1-d.ow),y:mapClamp(d.oy+dy/pl.mh,0,1-d.oh),w:d.ow,h:d.oh};
    else c=mapResize(c,dx/pl.mw,dy/pl.mh,dir,{minW:0.02,minH:0.02,maxW:1,maxH:1},v=>v);
    // 近くの帯・区画の端に吸い付かせる（Alt を押している間は吸い付かない）
    const k=d.k||1,sn=e.altKey?{c,gx:[],gy:[]}:mapSnapBand(c,dir,d.edges,MAP_SNAP_PX/k/pl.mw,MAP_SNAP_PX/k/pl.mh);
    c=sn.c;mapSnapGuides(d,pl,sn.gx,sn.gy);
    d.cur=c;
    const bw=Math.max(4,c.w*pl.mw),bh=Math.max(4,c.h*pl.mh);
    d.g.setAttribute("x",c.x*pl.mw);d.g.setAttribute("y",c.y*pl.mh);d.g.setAttribute("width",bw);d.g.setAttribute("height",bh);
    if(d.g.parentNode&&d.g.parentNode.lastElementChild!==d.g)d.g.parentNode.appendChild(d.g); // 動かしている帯を手前に
    mapHandlesMove(d.g,bw,bh,d.hs.k,d.hs.t,true);
    return;
  }
  let c;
  if(!dir)c={x:mapClamp(mapSnap(d.ox+dx),0,MAPW-d.ow),y:mapClamp(mapSnap(d.oy+dy),0,MAPH-d.oh),w:d.ow,h:d.oh};
  else c=mapResize({x:d.ox,y:d.oy,w:d.ow,h:d.oh},dx,dy,dir,{minW:60,minH:40,maxW:MAPW,maxH:MAPH},mapSnap);
  d.cur=c;
  const {x,y,w,h}=c;
  if(!d.front){ // 動かしている区画を、ほかの区画より手前に（方角の表示よりは後ろ）
    d.front=true;
    const fz=[...d.g.parentNode.querySelectorAll(":scope > g.fz")],last=fz[fz.length-1];
    if(last&&last!==d.g)last.after(d.g);
  }
  // 動かしている間は図の見た目だけ更新する（離したときに保存する）
  d.g.setAttribute("transform",`translate(${x},${y})`);
  d.g.querySelectorAll("rect.bg,rect.rg,clipPath rect").forEach(r=>{r.setAttribute("width",w);r.setAttribute("height",h);});
  d.g.querySelectorAll("rect.rim").forEach(r=>{const i=+r.dataset.k*MAP_RIM+MAP_RIM/2;r.setAttribute("width",Math.max(2,w-2*i));r.setAttribute("height",Math.max(2,h-2*i));});
  if(dir){const iw=d.g.querySelector(".inner");if(iw)iw.style.display="none";} // 大きさを変えている間は中の帯を隠す（離すと描き直す）
  mapHandlesMove(d.g,w,h,d.hs.k,d.hs.t,false);
});
// 画面の幅が変わったとき（スマホの向きを変えた・ウィンドウを縮めた）、地図の見え方（PC／スマホ）が変わるなら描き直す
(function(){
  let t=null;
  const key=()=>{const g=mapGeo();return g.m+":"+Math.round(g.k*10);};
  let last=key();
  const chk=()=>{
    try{
      const k=key();
      if(k===last)return;
      if(typeof tab=="undefined"||tab!="map"||mapDrag)return; // 地図を開いていない間や、ドラッグ中は何もしない（次に開いたとき描き直される）
      const dl=document.getElementById("dlg");if(dl&&dl.open)return;
      last=k;render();
    }catch(e){console.error(e);}
  };
  const later=ms=>{clearTimeout(t);t=setTimeout(chk,ms);};
  window.addEventListener("resize",()=>later(200));
  window.addEventListener("orientationchange",()=>later(350));
})();
function mapUp(){
  const d=mapDrag;mapDrag=null;if(!d)return;
  try{
    const pl=db.plots.find(x=>x.id==d.id);if(!pl)return;
    if(d.noDrag){if(!d.moved)mapTap(d.id);return;} // 指で、選んでいない区画を押した → 選ぶ
    if(d.crop){
      if(d.moved&&d.cur){
        mapFreeze(pl,mapState(pl,mapDate).list); // 動かさなかった帯も、今の見た目のまま固定する（重ならないように）
        const p=db.plantings.find(x=>x.id==d.crop),r=v=>Math.round(v*1000)/1000;
        if(p){Object.assign(p,{sx:r(d.cur.x),sy:r(d.cur.y),sw:r(d.cur.w),sh:r(d.cur.h)});mapBringFront(d.id,d.crop);save();}
        mapSel=d.id;render();return;
      }
      mapTap(d.id);return; // 帯を押しただけ＝区画をもう一度押したのと同じ
    }
    if(d.moved&&d.cur&&!(d.cur.x==pl.mx&&d.cur.y==pl.my&&d.cur.w==pl.mw&&d.cur.h==pl.mh)){
      Object.assign(pl,{mx:d.cur.x,my:d.cur.y,mw:d.cur.w,mh:d.cur.h});mapSel=d.id;save();render();return;
    }
    if(d.moved){mapSel=d.id;render();return;} // 少し動かしたが、元の位置に戻した
    mapTap(d.id);
  }catch(e){console.error(e);render();}
}
// 区画を押したとき：選んでいなければ選ぶ（そのまま配置を変えられる）。選んでいれば、かんたん入力（mapquick.js）を開く
function mapTap(id){
  try{
    if(mapSel!=id){mapSel=id;render();return;}
    render();
    mapQuickOpen(id);
  }catch(e){console.error(e);alert("区画の画面を開けませんでした："+(e.message||e));}
}
// 地図の画面で Esc を押すと、区画を選ぶのをやめる（入力画面などが開いているときは何もしない）
document.addEventListener("keydown",e=>{
  try{
    if(e.key!="Escape"||mapSel==null||typeof tab=="undefined"||tab!="map"||!$("mapSvg"))return;
    const dl=document.getElementById("dlg");if(dl&&dl.open)return;
    if(document.querySelector("dialog[open]"))return;
    if(e.target&&e.target.closest&&e.target.closest("#mapSvg"))return; // 区画の上では mapKey が受け持つ
    mapSel=null;render();
  }catch(x){console.error(x);}
});
document.addEventListener("pointerup",mapUp);
document.addEventListener("pointercancel",()=>{if(mapDrag){mapDrag=null;render();}});
// iPhone・iPad の Safari は、図形の上でのドラッグでも画面がスクロールしてしまうことがあるので、ドラッグ中は止める
document.addEventListener("touchmove",e=>{if(mapDrag&&!mapDrag.noDrag&&e.cancelable)e.preventDefault();},{passive:false});

// 再描画（ボタンやスライダーを操作したとき）で、地図・時間軸の横スクロール位置が先頭に戻らないようにする
const mapRenderBase=render;
render=function(){
  const keep={};
  [".mapscroll",".tlscroll"].forEach(c=>{const s=document.querySelector(c);if(s)keep[c]=s.scrollLeft;});
  mapRenderBase();
  Object.keys(keep).forEach(c=>{const s=document.querySelector(c);if(s&&keep[c])s.scrollLeft=keep[c];});
  mapTLApplyScroll();
};
