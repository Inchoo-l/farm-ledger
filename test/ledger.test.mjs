import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {webcrypto} from "node:crypto";

// ブラウザや実際のクラウドを使わず、実コードを独立した環境で実行する。
function app(saved){
  const storage=new Map(saved?[["agri-ledger-v1",JSON.stringify(saved)]]:[]);
  const elements=new Map(),downloads=[],alerts=[],timers=new Map();
  let timerId=0,failStorage=false;
  const element=id=>{
    if(!elements.has(id))elements.set(id,{textContent:"",hidden:true,open:false,style:{},dataset:{},addEventListener(){}});
    return elements.get(id);
  };
  const context=vm.createContext({
    console,Date,TextEncoder,TextDecoder,crypto:webcrypto,btoa,atob,
    window:{crypto:webcrypto,addEventListener(){}},
    document:{getElementById:element,addEventListener(){},querySelector:()=>null},
    localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>{if(failStorage)throw new Error("Quota exceeded");storage.set(k,v);}},
    alert:s=>alerts.push(s),confirm:()=>false,
    setTimeout:fn=>{const id=++timerId;timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id),
    setInterval:()=>++timerId,clearInterval(){},
    q:()=>"",totalBal:()=>0,scanBtn:()=>"",tanbaStr:()=>"",hy:v=>v||"-",
  });
  const run=code=>vm.runInContext(code,context);
  for(const name of ["state","utils","history","entities","list","dialog","edit","expfilter","depreciation","etax","dashboard","backup","crypto","merge","sync","app"]){
    vm.runInContext(readFileSync(new URL(`../js/${name}.js`,import.meta.url),"utf8"),context,{filename:`js/${name}.js`});
  }
  context.captureDownload=(name,text)=>downloads.push({name,text});
  run("render=()=>updateSyncUI();idbSet=async()=>{};dl=captureDownload;year=2026;");
  return{run,context,storage,elements,downloads,alerts,timers,failStorage:()=>{failStorage=true;}};
}

function ledger(amount=100,rev=1){
  return{fields:[],expenses:[{id:1,date:"2026-06-01",category:"肥料費",amount}],sales:[],accounts:[],plantings:[],assets:[],settings:{deduction:100000},seq:2,rev};
}
function fileHandle(data){
  let text=JSON.stringify(data),modified=1,writes=0,onClose=null,onRead=null;
  return{
    name:"test.json",requestPermission:async()=>"granted",
    async getFile(){const snapshot=text;return{lastModified:modified,text:async()=>{if(onRead){const fn=onRead;onRead=null;await fn();}return snapshot;}};},
    async createWritable(){let buffer;return{write:async s=>{buffer=s;},close:async()=>{text=buffer;modified++;writes++;if(onClose){const fn=onClose;onClose=null;await fn();}}};},
    replace(data,sameTime=false){text=JSON.stringify(data);if(!sameTime)modified++;},
    raw(s){text=s;},get data(){return JSON.parse(text);},get writes(){return writes;},
    afterClose(fn){onClose=fn;},duringRead(fn){onRead=fn;},
  };
}
async function connected(){
  const a=app(ledger()),f=fileHandle(ledger());a.context.fh=f;
  await a.run("startSync(fh,'open',false)");
  assert.equal(a.run("sync.state"),"ok");
  return{...a,f};
}

test("赤字・控除上限・黒字の計算が集計とe-Taxで一致する",()=>{
  for(const [income,expense,ded,diff,shotoku] of [[1000000,1200000,100000,-200000,-200000],[50000,0,100000,50000,0],[300000,0,100000,300000,200000],[0,0,650000,0,0]]){
    const a=app(ledger(expense));
    a.run(`db.sales=[{id:2,date:'2026-06-01',kind:'直売・相対売上',amount:${income}}];db.settings.deduction=${ded};mode='all';`);
    assert.equal(a.run("etaxData().diff"),diff);
    assert.equal(a.run("etaxData().shotoku"),shotoku);
    assert.equal(a.run("ledgerTotals(inMode,true).shotoku"),shotoku);
    assert.match(a.run("dash()"),new RegExp(`農業所得[^]*?<b>${shotoku.toLocaleString('ja-JP')} 円</b>`));
  }
});

test("集計では未入力・同額・利益・赤字を区別し、全体のみの年度調整も見落とさない",()=>{
  const a=app();
  assert.match(a.run("dash()"),/まだ取引がありません/);
  a.run("db.sales=[{date:'2026-05-01',amount:0}]");
  assert.match(a.run("dash()"),/差し引き0円/);
  a.run("db.sales[0].amount=250;db.expenses=[{date:'2026-05-02',amount:250,category:'肥料費'}]");
  assert.match(a.run("dash()"),/差し引き0円/);
  a.run("db.sales[0].amount++");assert.match(a.run("dash()"),/もうけが出ています/);
  a.run("db.sales[0].amount-=2");assert.match(a.run("dash()"),/赤字になっています/);
  a.run("mode='all';db.sales=[];db.expenses=[];db.yearly={2026:{invClose:200,fam:200}}");
  assert.match(a.run("dash()"),/差し引き0円/);
});

test("集計の詳細は該当する年・部門の記録があるときだけ出す",()=>{
  const a=app();
  a.run(`db.expenses=[{date:'2026-02-01',category:'種苗費',amount:1200,div:'田'}];
    db.sales=[{date:'2025-05-01',kind:'家事消費',amount:100}];
    db.assets=[{name:'機械',acquireDate:'2027-01-01',cost:100000,life:5,ratio:100,div:'田'}];`);
  const rice=a.run("dash()");assert.match(rice,/苗・種苗の購入一覧/);assert.match(rice,/経費の内訳/);
  assert.doesNotMatch(rice,/収入の内訳|>飼料費|作付別 原価計算|減価償却費（2026年）/);
  assert.doesNotMatch(a.run("mode='hat';dash()"),/<table>/);
  assert.match(a.run("mode='rice';year=2027;dash()"),/減価償却費（2027年）/);
});

test("年度・田畑区分・棚卸・専従者給与・減価償却を反映する",()=>{
  const a=app();
  a.run(`db.sales=[{date:'2026-01-01',amount:1000000,div:'田'},{date:'2026-01-01',amount:300000,div:'畑'},{date:'2025-01-01',amount:9000000}];
    db.expenses=[{date:'2026-01-01',amount:200000,div:'田'},{date:'2026-01-01',amount:100000,div:'畑'}];
    db.yearly={2026:{invOpen:20000,invClose:50000,fam:100000}};
    db.assets=[{acquireDate:'2026-01-01',cost:100000,life:5,ratio:100,div:'田'}];db.settings.deduction=100000;`);
  assert.equal(a.run("etaxData().shotoku"),810000);
  assert.equal(a.run("ledgerTotals(inMode,false).diff"),780000);
  a.run("mode='hat'");
  assert.equal(a.run("ledgerTotals(inMode,false).diff"),200000);
});

test("未来の資産があってもe-Tax画面を描画でき、参照では帳簿を変更しない",()=>{
  const a=app();
  a.run("db.assets=[{name:'将来の機械',acquireDate:'2027-01-01',cost:100000,life:5,ratio:100}]");
  const before=a.run("JSON.stringify(db)");
  assert.equal(a.run("etaxData().dep"),0);
  a.run("etaxView();dash()");
  assert.equal(a.run("JSON.stringify(db)"),before);
});

test("新規は控除未設定、既存の控除設定は保持する",()=>{
  const fresh=app();
  assert.equal(fresh.run("db.settings.deduction"),null);
  assert.ok(fresh.run("checkBlue().some(s=>s.includes('控除額が未設定'))"));
  const old=ledger();old.settings.deduction=650000;
  assert.equal(app(old).run("db.settings.deduction"),650000);
});

test("端末保存・共有同期・バックアップの状態は独立する",async()=>{
  const a=await connected();
  a.run("db.expenses[0].amount=200;save();backup()");
  assert.equal(a.run("db.dirty"),true);
  assert.equal(a.run("db.backupDirty"),false);
  await a.run("writeFile()");
  assert.equal(a.run("db.dirty"),false);
  a.run("db.expenses[0].amount=300;save()");
  await a.run("writeFile()");
  assert.equal(a.run("db.backupDirty"),true);
  assert.match(a.elements.get("lastBk").textContent,/以降に変更あり/);
});

test("保存失敗を画面に残し、メモリ内データをバックアップできる",()=>{
  const a=app();a.failStorage();
  a.run("db.expenses.push({amount:123});save();render()");
  assert.equal(a.elements.get("saveError").hidden,false);
  assert.match(a.elements.get("lastBk").textContent,/保存失敗/);
  a.run("backup()");
  assert.equal(JSON.parse(a.downloads[0].text).expenses[0].amount,123);
  assert.equal(a.elements.get("saveError").hidden,false);
});

test("暗号化バックアップ中の変更をバックアップ済みにしない",async()=>{
  const a=app(ledger());
  a.run("askPassword=async()=>'test-password';encryptText=async text=>{db.expenses[0].amount=999;save();return text;}");
  await a.run("backupEnc()");
  assert.equal(JSON.parse(a.downloads[0].text).expenses[0].amount,100);
  assert.equal(a.run("db.backupDirty"),true);
});

test("管理項目・キー順の差は競合にせず、同じ版数の内容差は検出する",()=>{
  const a=app(ledger());
  assert.ok(a.run("ledgerSignature(db)===ledgerSignature({...db,rev:99,dirty:true,lastBackup:'2026-11-11',backupDirty:false})"));
  assert.ok(a.run("ledgerSignature(db)!==ledgerSignature({...db,expenses:[{amount:200}]})"));
});

for(const rev of [0,1,9]){
  test(`再接続時、相手の版数${rev}でも異なる内容を自動上書きしない`,async()=>{
    const a=app(ledger()),f=fileHandle(ledger(200,rev));a.context.fh=f;
    await a.run("startSync(fh,'reconnect',true)");
    assert.equal(a.run("sync.state"),"conflict");
    assert.equal(a.run("db.expenses[0].amount"),100);
    assert.equal(f.writes,0);
  });
}

test("空の端末には共有ファイルを読み込める",async()=>{
  const a=app(),f=fileHandle(ledger());a.context.fh=f;
  await a.run("startSync(fh,'open',false)");
  assert.equal(a.run("db.expenses[0].amount"),100);
  assert.equal(a.run("sync.state"),"ok");
});

test("同一更新日時・同一版数でも競合を検出し、保留中は書き込まない",async()=>{
  const a=await connected();
  a.run("db.expenses[0].amount=300;save()");
  a.f.replace(ledger(200),true);
  await a.run("writeFile()");
  assert.equal(a.run("sync.state"),"conflict");
  await a.run("resolveSyncConflict('hold');writeFile();pollTick()");
  assert.equal(a.f.writes,0);
  assert.equal(a.run("db.expenses[0].amount"),300);
});

for(const choice of ["local","remote"]){
  test(`${choice}を採用する前に両方を退避する`,async()=>{
    const a=await connected();a.f.replace(ledger(200));
    a.run("db.expenses[0].amount=300;save()");
    await a.run("writeFile()");
    await a.run(`resolveSyncConflict('${choice}')`);
    const copies=JSON.parse(a.storage.get("agri-ledger-v1-conflict-pair"));
    assert.equal(copies.local.expenses[0].amount,300);
    assert.equal(copies.remote.expenses[0].amount,200);
    assert.equal(a.run("db.expenses[0].amount"),choice==="local"?300:200);
    assert.equal(a.f.data.expenses[0].amount,choice==="local"?300:200);
    assert.equal(a.run("sync.state"),"ok");
  });
}

test("退避できないときは両方とも変更しない",async()=>{
  const a=await connected();a.f.replace(ledger(200));
  a.run("db.expenses[0].amount=300;save()");await a.run("writeFile()");a.failStorage();
  await a.run("resolveSyncConflict('remote')");
  assert.equal(a.run("db.expenses[0].amount"),300);
  assert.equal(a.f.writes,0);
  assert.equal(a.run("sync.state"),"conflict");
});

test("選択中に共有内容が変わったら再確認する",async()=>{
  const a=await connected();a.f.replace(ledger(200));
  a.run("db.expenses[0].amount=300;save()");await a.run("writeFile()");
  a.f.replace(ledger(400));await a.run("resolveSyncConflict('local')");
  assert.equal(a.run("sync.conflict.obj.expenses[0].amount"),400);
  assert.equal(a.f.writes,0);
});

test("送信中に追加した変更を同期済みにしない",async()=>{
  const a=await connected();a.run("db.expenses[0].amount=200;save()");
  a.f.afterClose(()=>a.run("db.expenses[0].amount=300;save()"));
  await a.run("writeFile()");
  assert.equal(a.f.data.expenses[0].amount,200);
  assert.equal(a.run("db.dirty"),true);
  assert.equal(a.run("sync.state"),"queued");
  await a.run("writeFile()");
  assert.equal(a.f.data.expenses[0].amount,300);
  assert.equal(a.run("db.dirty"),false);
});

test("自動読込の通信中に入力された変更を消さない",async()=>{
  const a=await connected();a.f.replace(ledger(200));
  a.f.duringRead(()=>a.run("db.expenses[0].amount=300;save()"));
  await a.run("pollTick()");
  assert.equal(a.run("sync.state"),"conflict");
  assert.equal(a.run("db.expenses[0].amount"),300);
});

test("端末が未変更なら同じ版数の共有更新も読み込む",async()=>{
  const a=await connected();a.f.replace(ledger(200),true);
  await a.run("pollTick()");
  assert.equal(a.run("db.expenses[0].amount"),200);
  assert.equal(a.run("db.backupDirty"),true);
});

test("壊れた・空の共有ファイルを自動で上書きしない",async()=>{
  for(const raw of ["null","[]","{bad","",'{"fields":[],"expenses":[],"sales":{}}']){
    const a=await connected();a.f.raw(raw);
    a.run("db.expenses[0].amount=200;save()");await a.run("writeFile()");
    assert.equal(a.f.writes,0,raw);
    assert.equal(a.run("sync.state"),"err",raw);
  }
});

test("暗号化した共有ファイルでも変更を保存・検証できる",async()=>{
  const a=await connected();
  await a.run("newCrypto('test-password').then(c=>sync.crypto=c)");
  a.run("db.expenses[0].amount=200;save()");await a.run("writeFile()");
  assert.equal(a.f.data.format,"agri-ledger-enc");
  assert.equal(a.run("sync.state"),"ok");
  assert.equal(await a.run("readRemote(false).then(r=>r.obj.expenses[0].amount)"),200);
});

test("暗号化途中に版数が進んでも、封筒と中身の版数は一致する",async()=>{
  const a=app(ledger());
  await a.run("newCrypto('test-password').then(c=>sync.crypto=c)");
  const result=await a.run("(async()=>{const pending=encryptText(JSON.stringify(db),sync.crypto);db.rev=99;return JSON.parse(await pending);})()");
  assert.equal(result.rev,1);
});

test("パスワード変更・暗号化解除でも旧鍵で内容を確認してから保存する",async()=>{
  const a=await connected();
  await a.run("newCrypto('old-password').then(c=>sync.crypto=c)");
  await a.run("writeFile()");
  const oldSalt=a.f.data.salt;
  await a.run("newCrypto('new-password').then(c=>{sync.previousCrypto=sync.crypto;sync.crypto=c;})");
  a.run("save()");await a.run("writeFile()");
  assert.notEqual(a.f.data.salt,oldSalt);
  assert.equal(a.run("sync.state"),"ok");
  a.run("sync.previousCrypto=sync.crypto;sync.crypto=null;save()");await a.run("writeFile()");
  assert.equal(a.f.data.expenses[0].amount,100);
  assert.equal(a.run("sync.state"),"ok");
});

test("他端末で暗号鍵が変わったファイルを同じ更新日時でも上書きしない",async()=>{
  const a=await connected();
  await a.run("newCrypto('test-password').then(c=>sync.crypto=c)");
  await a.run("writeFile()");
  a.f.replace({...a.f.data,salt:'different-salt'},true);
  a.run("db.expenses[0].amount=300;save()");
  await a.run("writeFile()");
  assert.equal(a.f.writes,1);
  assert.equal(a.run("sync.state"),"err");
});

test("数量・単価の小数は一覧と検索で丸めない",()=>{
  const a=app();
  assert.equal(a.run("cell('sales',ENT.sales.cols.find(c=>c.k==='qty'),{qty:0.25})"),'0.25');
  assert.equal(a.run("expText(ENT.expenses.cols.find(c=>c.k==='qty'),{qty:1.25})"),'1.25');
  assert.equal(a.run("cell('expenses',ENT.expenses.cols.find(c=>c.k==='unitPrice'),{unitPrice:12.5})"),'12.5');
});

test("分離した濁点・半角カナを同じ語で検索し、元の表記をハイライトする",()=>{
  const a=app();
  assert.equal(a.run("expNormStr('か\\u3099')"),'が');
  assert.equal(a.run("expNormStr('ｶﾞ')"),'が');
  assert.equal(a.run("expMarkHtml('か\\u3099',expRanges('か\\u3099',['が'],false))"),'<mark>が</mark>');
});

test("作付削除で経費・売上の紐づけを解除し、元に戻すと復旧する",()=>{
  const a=app();a.context.confirm=()=>true;
  a.run("db.plantings=[{id:2,year:2026}];db.expenses=[{id:3,plantingId:2,amount:100}];db.sales=[{id:4,plantingId:2,amount:200}];resetHist();del('plantings',2)");
  assert.equal(a.run("db.expenses[0].plantingId"),'');
  assert.equal(a.run("db.sales[0].plantingId"),'');
  a.run("undo()");
  assert.equal(a.run("db.expenses[0].plantingId"),2);
  assert.equal(a.run("db.plantings.length"),1);
});

test("作付で使っている圃場は削除して参照切れにしない",()=>{
  const a=app();a.context.confirm=()=>true;
  a.run("db.fields=[{id:1,name:'畑'}];db.plots=[{id:2,fieldId:1}];db.plantings=[{id:3,fieldId:1,plotId:2}];del('fields',1)");
  assert.equal(a.run("db.fields.length"),1);
  assert.equal(a.run("db.plots.length"),1);
});

test("連番の古いバックアップを復元しても既存IDを再利用しない",()=>{
  const a=app();
  a.run("db.seq=1;db.expenses=[{id:1}];db.plantings=[{id:99}]");
  assert.equal(a.run("uid()"),100);
  assert.equal(a.run("uid()"),101);
});

test("特殊な名前の作物・取引先も通常どおり集計する",()=>{
  const a=app();
  a.run("db.fields=[{id:1,area:10}];db.plantings=[{id:2,fieldId:1,year:2026,variety:'__proto__',yield:30}];db.expenses=[{date:'2026-01-01',category:'小作料・賃借料',vendor:'constructor',amount:100}]");
  assert.equal(a.run("etaxData().crops['__proto__'].area"),10);
  assert.equal(a.run("etaxData().rents.constructor"),100);
  assert.ok(a.run("Object.keys(etaxData().crops).includes('__proto__')"));
});

test("減価償却の事業割合未設定は100%、不正値でNaNやInfinityを出さない",()=>{
  const a=app();
  assert.equal(a.run("depreciation({acquireDate:'2026-01-01',cost:100000,life:5},2026).biz"),20000);
  for(const life of [0,-1]){
    assert.ok(a.run(`Object.values(depreciation({acquireDate:'2026-01-01',cost:100000,life:${life}},2026)).every(Number.isFinite)`));
  }
});

test("コピー失敗時に成功と表示しない",async()=>{
  const a=app();
  a.context.navigator={};
  a.context.document.createElement=()=>({value:'',select(){},remove(){}});
  a.context.document.body={appendChild(){}};
  a.context.document.execCommand=()=>false;
  a.context.btn={textContent:'コピー',dataset:{}};
  await a.run("copyVal(123,btn)");
  assert.equal(a.context.btn.textContent,'コピー');
  assert.ok(a.alerts.length>0);
});

test("入力検証は空白・存在しない参照・不正な数値を保存前に拒否する",()=>{
  const a=app();
  assert.notEqual(a.run("recordError({name:'   '},ENT.fields.cols)"),'');
  assert.notEqual(a.run("recordError({year:2026,fieldId:999,variety:'米'},ENT.plantings.cols)"),'');
  for(const value of ['Infinity','NaN','-1']){
    assert.notEqual(a.run(`recordError({life:${value}},[ENT.assets.cols.find(c=>c.k==='life')])`),'');
  }
  assert.notEqual(a.run("recordError({ratio:101},[ENT.assets.cols.find(c=>c.k==='ratio')])"),'');
  assert.equal(a.run("recordError({ratio:0},[ENT.assets.cols.find(c=>c.k==='ratio')])"),'');
  assert.equal(a.run("recordError({qty:0.25},[ENT.expenses.cols.find(c=>c.k==='qty')])"),'');
});

test("正常なコピーは成功と表示し、拒否時は代替方式で再試行する",async()=>{
  const a=app();let copied='';
  a.context.btn={textContent:'コピー',dataset:{}};
  a.context.navigator={clipboard:{writeText:async text=>{copied=text;}}};
  await a.run("copyVal(-123,btn)");
  assert.equal(copied,'-123');assert.equal(a.context.btn.textContent,'コピーしました');
  a.context.navigator.clipboard.writeText=async()=>{throw new Error('Denied');};
  a.context.document.createElement=()=>({select(){},remove(){}});
  a.context.document.body={appendChild(){}};
  a.context.document.execCommand=()=>true;
  await a.run("copyVal(0,btn)");
  assert.equal(a.alerts.length,0);
});

test("減価償却の初年度月割り・償却終了・事業割合0%を保つ",()=>{
  const a=app();
  assert.equal(a.run("depreciation({acquireDate:'2026-07-01',cost:100000,life:5,ratio:100},2026).dep"),10000);
  assert.equal(a.run("depreciation({acquireDate:'2026-01-01',cost:100000,life:5,ratio:0},2026).biz"),0);
  assert.equal(a.run("depreciation({acquireDate:'2020-01-01',cost:100000,life:5,ratio:100},2026).rest"),1);
});

test("償却率は国の償却率表どおり、小数第3位を切り上げる",()=>{
  const a=app();
  assert.equal(a.run("JSON.stringify([3,4,6,7,9,12,14,15].map(l=>depreciation({acquireDate:'2026-01-10',cost:1000000,life:l,ratio:100},2026).rate))"),
    JSON.stringify([0.334,0.25,0.167,0.143,0.112,0.084,0.072,0.067]));
  // 取得日は文字から年月を読む（時差で前の月・前の年にずれない）
  assert.equal(a.run("depreciation({acquireDate:'2026-01-01',cost:120000,life:4,ratio:100},2026).months"),12);
  assert.equal(a.run("depreciation({acquireDate:'2026-13-01',cost:120000,life:4,ratio:100},2026).dep"),0);
});

test("一覧が壊れた保存データでも起動でき、残りの記録はそのまま読める",()=>{
  const a=app({fields:"x",expenses:null,plantings:[{id:5,year:2026,variety:"米"},null],sales:[],accounts:[],assets:[],settings:null,seq:9});
  assert.equal(a.run("JSON.stringify([db.fields.length,db.expenses.length,db.plantings.length,db.seq,typeof db.settings])"),JSON.stringify([0,0,1,9,"object"]));
});

test("削除済みの作付を指したままの経費も、共通費として原価に入る",()=>{
  const a=app();
  a.run(`mode='rice';db.fields=[{id:1,name:'田',area:10,div:'田'}];
    db.plantings=[{id:2,year:2026,fieldId:1,variety:'米',div:'田'}];
    db.expenses=[{id:3,date:'2026-05-01',category:'肥料費',amount:1000,plantingId:2,div:'田'},
                 {id:4,date:'2026-05-02',category:'肥料費',amount:500,plantingId:999,div:'田'}];`);
  assert.equal(a.run("(()=>{const c=dashCalc('田');return c.prow.reduce((s,r)=>s+r.cost,0)===c.exTotal&&c.exTotal===1500;})()"),true);
});

test("年産は一覧でカンマを付けない",()=>{
  const a=app();
  assert.equal(a.run("cell('plantings',ENT.plantings.cols.find(c=>c.k=='year'),{year:2026})"),"2026");
});

test("バージョン番号が 大.中.小 の形で、更新履歴の先頭と一致する",()=>{
  const ctx=vm.createContext({console,document:{getElementById:()=>null}});
  vm.runInContext(readFileSync(new URL("../js/version.js",import.meta.url),"utf8"),ctx,{filename:"js/version.js"});
  const ver=vm.runInContext("APP_VERSION",ctx);
  assert.match(ver,/^\d+\.\d+\.\d+$/);
  assert.equal(vm.runInContext("appVersionText()",ctx),`帳簿アプリ Ver.${ver}`);
  assert.equal(vm.runInContext("showAppVersion()",ctx),false); // 表示先が無くても止まらない
  const log=readFileSync(new URL("../更新履歴.md",import.meta.url),"utf8");
  assert.equal((log.match(/^## Ver\.(\d+\.\d+\.\d+)/m)||[])[1],ver);
});

/* ===== 入水記録（Ver.1.4.0） ===== */
test("入水記録：入水した時間と、1時間に上がった水深を計算する（日付をまたぐ入水も）",()=>{
  const a=app();
  assert.equal(a.run("waterMinutes({wkind:'入水した',start:'07:30',end:'10:00'})"),150);
  assert.equal(a.run("waterMinutes({wkind:'入水した',start:'22:00',end:'01:30'})"),210); // 夜に始めて翌朝止めた
  assert.equal(a.run("waterMinutes({wkind:'入水した',start:'07:30',end:''})"),null);
  assert.equal(a.run("waterMinutes({wkind:'水深だけ測った（入水なし）',start:'07:30',end:'10:00'})"),null);
  assert.equal(a.run("waterRate({wkind:'入水した',start:'06:00',end:'08:00',depthBefore:2,depthAfter:5})"),1.5);
  assert.equal(a.run("waterRate({wkind:'入水した',start:'06:00',end:'08:00',depthBefore:2,depthAfter:''})"),null);
  assert.equal(a.run("waterDurText({wkind:'入水した',start:'06:00',end:''})"),"止めた時刻が未入力");
  assert.equal(a.run("waterRateText({wkind:'入水した',start:'06:00',end:'08:00',depthBefore:2,depthAfter:5})"),"+1.5cm/時");
});

test("入水記録：減水深は、入水していない間・雨なし・実測の組だけで求める",()=>{
  const a=app();
  a.run(`db.waterlogs=[
    {id:1,fieldId:1,date:'2026-06-01',wkind:'水深だけ測った（入水なし）',start:'07:00',depthBefore:5,rain:'なし',measured:'実測'},
    {id:2,fieldId:1,date:'2026-06-02',wkind:'水深だけ測った（入水なし）',start:'07:00',depthBefore:3,rain:'なし',measured:'実測'},
    {id:3,fieldId:1,date:'2026-06-02',wkind:'入水した',start:'08:00',end:'10:00',depthBefore:3,depthAfter:6,rain:'なし',measured:'実測'},
    {id:4,fieldId:1,date:'2026-06-03',wkind:'水深だけ測った（入水なし）',start:'10:00',depthBefore:4,rain:'なし',measured:'実測'},
    {id:5,fieldId:1,date:'2026-06-04',wkind:'水深だけ測った（入水なし）',start:'10:00',depthBefore:3,rain:'小雨',measured:'実測'},
    {id:6,fieldId:2,date:'2026-06-01',wkind:'水深だけ測った（入水なし）',start:'07:00',depthBefore:9,rain:'なし',measured:'実測'}]`);
  // 1→2：24時間で2cm（2cm/日）。2→3の入水開始：1時間なので使わない。入水終了→4：24時間で2cm（2cm/日）。4→5：雨なので使わない
  assert.equal(a.run("JSON.stringify(waterLossRates(1))"),JSON.stringify([2,2]));
  assert.equal(a.run("waterLossText(1)"),"2.0cm/日（2回分）");
  assert.equal(a.run("waterLossRates(2).length"),0); // 1回だけでは求めない
  // 止めた記録がない入水をはさむと、その前後はつながない
  a.run("db.waterlogs=[{id:1,fieldId:1,date:'2026-06-01',wkind:'水深だけ測った（入水なし）',start:'07:00',depthBefore:5},{id:2,fieldId:1,date:'2026-06-01',wkind:'入水した',start:'12:00',depthBefore:4},{id:3,fieldId:1,date:'2026-06-02',wkind:'水深だけ測った（入水なし）',start:'07:00',depthBefore:6}]");
  assert.equal(a.run("JSON.stringify(waterLossRates(1).map(v=>Math.round(v*10)/10))"),JSON.stringify([4.8])); // 1→入水開始（5時間で1cm）だけ
});

test("入水記録：時刻の形・水深の範囲を保存前に確認する",()=>{
  const a=app();
  a.run("db.fields=[{id:1,name:'田'}]");
  const ok="{date:'2026-06-25',fieldId:1,wkind:'入水した',start:'07:30',depthBefore:2}";
  assert.equal(a.run(`recordError(${ok},ENT.waterlogs.cols.filter(c=>!c.calc))`),'');
  assert.notEqual(a.run(`recordError(Object.assign(${ok},{start:'7時半'}),ENT.waterlogs.cols.filter(c=>!c.calc))`),'');
  assert.notEqual(a.run(`recordError(Object.assign(${ok},{start:'24:10'}),ENT.waterlogs.cols.filter(c=>!c.calc))`),'');
  assert.notEqual(a.run(`recordError(Object.assign(${ok},{depthBefore:-1}),ENT.waterlogs.cols.filter(c=>!c.calc))`),'');
  assert.notEqual(a.run(`recordError(Object.assign(${ok},{fieldId:9}),ENT.waterlogs.cols.filter(c=>!c.calc))`),'');
});

test("入水記録：古いデータ・壊れたデータでも起動でき、番号は入水記録とも重ならない",()=>{
  const a=app(ledger());
  assert.equal(a.run("Array.isArray(db.waterlogs)&&db.waterlogs.length===0"),true); // 入水記録が無い古いデータ
  const b=app({fields:[],expenses:[],waterlogs:"x",seq:1});
  assert.equal(b.run("Array.isArray(db.waterlogs)"),true);
  b.run("db.waterlogs=[{id:50}]");
  assert.equal(b.run("uid()"),51);
  assert.equal(a.run("validData({fields:[],expenses:[]})"),true); // 共有ファイルに入水記録が無くてもよい
  assert.equal(a.run("validData({fields:[],expenses:[],waterlogs:'x'})"),false);
});

test("入水記録がある圃場は削除して参照切れにしない",()=>{
  const a=app();a.context.confirm=()=>true;
  a.run("db.fields=[{id:1,name:'田'}];db.waterlogs=[{id:2,fieldId:1,date:'2026-06-25'}];del('fields',1)");
  assert.equal(a.run("db.fields.length"),1);
});

test("入水記録の一覧：今の年・田んぼだけを新しい順に出し、減水深の目安も表示する",()=>{
  const a=app();
  a.run(`mode='rice';db.fields=[{id:1,name:'東の田',div:'田'}];
    db.waterlogs=[
     {id:2,fieldId:1,div:'田',date:'2026-06-01',wkind:'水深だけ測った（入水なし）',start:'07:00',depthBefore:5,rain:'なし',measured:'実測'},
     {id:3,fieldId:1,div:'田',date:'2026-06-02',wkind:'水深だけ測った（入水なし）',start:'07:00',depthBefore:3,rain:'なし',measured:'実測'},
     {id:4,fieldId:1,div:'田',date:'2025-06-02',wkind:'入水した',start:'07:00',depthBefore:3,note:'去年の記録'},
     {id:5,fieldId:1,div:'田',date:'2026-06-02',wkind:'入水した',start:'09:00',end:'11:30',depthBefore:3,depthAfter:6}]`);
  const html=a.run("listView('waterlogs')");
  assert.match(html,/減水深の目安/);
  assert.match(html,/東の田 2\.0cm\/日（1回分）/);
  assert.match(html,/2時間30分/);
  assert.doesNotMatch(html,/去年の記録/);
  assert.ok(html.indexOf("09:00")<html.indexOf(">07:00<")); // 同じ日は時刻の新しい順
  assert.equal(a.run("tabsFor().some(t=>t[0]==='waterlogs')"),true);
  a.run("mode='hat'");
  assert.equal(a.run("tabsFor().some(t=>t[0]==='waterlogs')"),false); // 畑には出さない
});

/* ===== 両方の記録を合わせる（merge.js・sync.js） ===== */
const exp=(id,date,amount,extra={})=>({id,date,category:"肥料費",amount,...extra});
function led(expenses,extra={}){return{...ledger(),expenses,seq:50,...extra};}

test("片方ずつで足した記録は、同期のときに自動で両方残る",async()=>{
  const a=await connected();
  a.run("db.expenses.push({id:2,date:'2026-07-01',category:'肥料費',amount:300});save()");
  a.f.replace(led([exp(1,"2026-06-01",100),exp(2,"2026-07-05",500,{desc:"別の端末"})]));
  await a.run("writeFile()");
  // 番号2がぶつかったので、この端末の記録に新しい番号を付けて、両方残す
  await a.run("clearTimeout(sync.timer);sync.timer=null;writeFile()"); // 予約した書き込みをすぐ行う
  const amounts=a.f.data.expenses.map(e=>e.amount).sort((x,y)=>x-y);
  assert.deepEqual(amounts,[100,300,500]);
  assert.equal(a.run("sync.state"),"ok");
  assert.equal(new Set(a.f.data.expenses.map(e=>e.id)).size,3);
});

test("この端末に無い共有ファイルの記録を、端末の古い内容で消さない（同期していなかった端末）",()=>{
  const a=app();
  const p=(td,extra={})=>({id:7,variety:"カブ",topdress:td,...extra});
  const base=led([exp(1,"2026-06-01",100)],{plantings:[p([])]});
  const remote=led([exp(1,"2026-06-01",100),exp(9,"2026-11-27",2980)],{plantings:[p(["2026-11-07"])]});
  const local=led([exp(1,"2026-06-01",100)],{plantings:[p(["2026-10-24"],{note:"追肥と土寄せはセット"})]});
  for(const b of [base,null]){ // 前回の内容がある・無い（初めて合わせる）の両方
    a.context.M=[remote,local,b];
    const r=a.run("mergeLedgers(M[0],M[1],M[2])");
    assert.equal(r.conflicts.length,0);
    assert.equal(r.data.expenses.length,2);
    assert.equal(JSON.stringify(r.data.plantings),JSON.stringify([p(["2026-10-24","2026-11-07"],{note:"追肥と土寄せはセット"})]));
  }
});

test("前回の内容があれば、片方で消した記録は消える",()=>{
  const a=app();
  const base=led([exp(1,"2026-06-01",100),exp(2,"2026-06-02",200)]);
  const remote=led([exp(1,"2026-06-01",100)]);                       // 共有ファイルで #2 を消した
  const local=led([exp(1,"2026-06-01",150),exp(2,"2026-06-02",200)]); // この端末で #1 を直した
  a.context.M=[remote,local,base];
  const r=a.run("mergeLedgers(M[0],M[1],M[2])");
  assert.equal(r.conflicts.length,0);
  assert.equal(JSON.stringify(r.data.expenses.map(e=>[e.id,e.amount])),"[[1,150]]");
});

test("両方で同じ項目を違う値に直したら、自動では合わせず選んでもらう",async()=>{
  const a=await connected();
  a.run("db.expenses[0].amount=300;save()");
  a.f.replace(ledger(200));
  await a.run("writeFile()");
  assert.equal(a.run("sync.state"),"conflict");
  await a.run("resolveSyncConflict('merge')");
  await a.run("clearTimeout(sync.timer);sync.timer=null;writeFile()");
  assert.equal(a.run("db.expenses[0].amount"),300); // 「両方を合わせる」は、この端末の値
  assert.equal(a.f.data.expenses[0].amount,300);
});

test("番号がぶつかった区画を付け直すと、その区画の作付も付け直す",()=>{
  const a=app();
  const remote={...ledger(),plots:[{id:5,name:"A区",fieldId:1}],plantings:[],seq:6};
  const local={...ledger(),plots:[{id:5,name:"B区",fieldId:1}],plantings:[{id:6,variety:"白菜",plotId:5,fieldId:1}],seq:7};
  a.context.M=[remote,local];
  const r=a.run("mergeLedgers(M[0],M[1],null)");
  assert.equal(r.data.plots.length,2);
  const b=r.data.plots.find(p=>p.name=="B区");
  assert.notEqual(b.id,5);
  assert.equal(r.data.plantings[0].plotId,b.id);
  assert.ok(r.data.seq>Math.max(...r.data.plots.map(p=>p.id),...r.data.plantings.map(p=>p.id)));
});

test("追肥・間引きは何回でも入れられ、前の版の日付1つの記録も読める",()=>{
  const a=app({...ledger(),plantings:[{id:3,variety:"カブ",topdress:"2026-10-24",thinning:""}]});
  assert.equal(a.run("JSON.stringify(db.plantings[0].topdress)"),JSON.stringify(["2026-10-24"]));
  assert.equal(a.run("JSON.stringify(db.plantings[0].thinning)"),"[]");
  assert.equal(a.run("JSON.stringify(workDates({t:['2026-11-07','','2026-10-24','2026-11-07','x']},'t'))"),JSON.stringify(["2026-10-24","2026-11-07"]));
  assert.equal(a.run("ENT.plantings.cols.filter(c=>c.t=='dates').map(c=>c.k).join()"),"topdress,thinning");
});

test("作物の帯は、近くの帯・区画の端に吸い付き、離れていれば動かない",()=>{
  // 地図の画面（map.js）は画面の部品を使うので、吸い付く計算の関数だけを取り出して試す
  const src=readFileSync(new URL("../js/map.js",import.meta.url),"utf8");
  const pick=name=>{const i=src.indexOf(`function ${name}(`);assert.ok(i>=0,name);let d=0,j=src.indexOf("{",i);for(;j<src.length;j++){if(src[j]=="{")d++;else if(src[j]=="}"&&--d==0)break;}return src.slice(i,j+1);};
  const ctx=vm.createContext({});
  vm.runInContext("const mapClamp=(v,a,b)=>Math.min(b,Math.max(a,v));"+pick("mapNearEdge")+pick("mapSnapBand"),ctx);
  const a={run:c=>vm.runInContext(c,ctx)};
  const E={xs:[0,1,0.05,0.35],ys:[0,1,0.2,0.7]};
  const near=a.run(`mapSnapBand({x:0.36,y:0.21,w:0.2,h:0.3},"",${JSON.stringify(E)},0.02,0.02)`);
  assert.equal(JSON.stringify(near.c),JSON.stringify({x:0.35,y:0.2,w:0.2,h:0.3}));
  const far=a.run(`mapSnapBand({x:0.5,y:0.4,w:0.1,h:0.1},"",${JSON.stringify(E)},0.02,0.02)`);
  assert.equal(JSON.stringify(far.c),JSON.stringify({x:0.5,y:0.4,w:0.1,h:0.1}));
  const se=a.run(`mapSnapBand({x:0.7,y:0.5,w:0.29,h:0.21},"se",${JSON.stringify(E)},0.02,0.02)`);
  assert.equal(JSON.stringify(se.c),JSON.stringify({x:0.7,y:0.5,w:0.3,h:0.2})); // 右端＝区画の端、下端＝ほかの帯の下端
  const right=a.run(`mapSnapBand({x:0.88,y:0.5,w:0.11,h:0.1},"",${JSON.stringify(E)},0.02,0.02)`);
  assert.equal(right.c.x+right.c.w,1); // 右端を区画の端へ
});

test("入力する人の名前を、足した記録・直した記録に書く（取り消しでは書かない）",()=>{
  const a=app(ledger());
  assert.equal(a.run("userName()"),"");
  a.run("db.expenses.push({id:7,date:'2026-07-01',category:'肥料費',amount:300});save()");
  assert.equal(a.run("db.expenses.find(e=>e.id==7).by"),undefined); // 名前が無ければ書かない
  assert.equal(a.run("setUserName(' Har\\n ')"),"Har");
  a.run("db.expenses.push({id:8,date:'2026-07-02',category:'肥料費',amount:400,by:'父',upBy:'母'});save()"); // 複製でコピーされた名前
  assert.equal(a.run("db.expenses.find(e=>e.id==8).by"),"Har");
  assert.equal(a.run("db.expenses.find(e=>e.id==8).upBy"),undefined);
  a.run("setUserName('父');db.expenses.find(e=>e.id==8).amount=450;save()");
  assert.equal(a.run("db.expenses.find(e=>e.id==8).by"),"Har");
  assert.equal(a.run("db.expenses.find(e=>e.id==8).upBy"),"父");
  a.run("setUserName('母');undo()");
  assert.equal(a.run("db.expenses.find(e=>e.id==8).amount"),400);
  assert.equal(a.run("db.expenses.find(e=>e.id==8).upBy"),undefined);
  assert.throws(()=>a.run("setUserName('  ')"),/名前を入れてください/);
  assert.equal(a.run("cleanUserName('あ'.repeat(40)).length"),30);
});

test("入力した人の名前が両方で違っても、同期では競合にしない",()=>{
  const a=app();
  const base={...ledger(),expenses:[{id:1,date:"2026-06-01",category:"肥料費",amount:100}]};
  const remote={...ledger(),expenses:[{id:1,date:"2026-06-01",category:"肥料費",amount:100,desc:"堆肥",upBy:"父"}]};
  const local={...ledger(),expenses:[{id:1,date:"2026-06-01",category:"肥料費",amount:120,upBy:"Har"}]};
  a.context.M=[remote,local,base];
  const r=a.run("mergeLedgers(M[0],M[1],M[2])");
  assert.equal(r.conflicts.length,0);
  assert.equal(r.data.expenses[0].amount,120);
  assert.equal(r.data.expenses[0].desc,"堆肥");
});

test("読み込んだデータの番号・数値・日付・色は、決まった形にそろえる（スクリプトを入れられないように）",()=>{
  const P="alert(1)";
  const a=app({...ledger(),
    fields:[{id:1,name:"畑A",area:"5",div:"畑",mapUp:"2\" onclick=\"x"}],
    plots:[{id:2,name:"A区",fieldId:1,mx:`40" onmouseover="${P}`,my:"40",mw:200,mh:150,mcolor:"red"}],
    plantings:[{id:`3);${P};//`,year:"2026",fieldId:1,variety:"カブ",plantDate:"2026-10-01"},{id:4,year:2026,fieldId:"1",plotId:`2);${P}`,variety:"白菜",plantDate:`<img src=x onerror=${P}>`,mulch:"yes"}],
    cropColors:{"白菜":`red"/><image href="x" onerror="${P}`,"カブ":"#2e7d32"},
    yearly:{"2026":{invStart:`0" onfocus="${P}`,invEnd:"1200"},"<x>":{a:1}},
    settings:{deduction:`100000" selected onfocus="${P}`,approved:"yes"}});
  const d=a.run("db");
  assert.ok(Number.isSafeInteger(d.plantings[0].id)&&d.plantings[0].id>0,"番号は正の整数になる");
  assert.equal(d.plantings[1].plotId,undefined,"番号でない参照は消す");
  assert.equal(d.plantings[1].fieldId,1,"数字の文字は数値に直す");
  assert.equal(d.plantings[1].plantDate,undefined,"日付でないものは消す");
  assert.equal(d.plantings[1].mulch,false);
  assert.equal(d.plots[0].mx,undefined,"数値でない位置は消す");
  assert.equal(d.plots[0].my,40);
  assert.equal(d.plots[0].mcolor,undefined);
  assert.equal(d.fields[0].area,5);
  assert.equal(d.fields[0].mapUp,undefined);
  assert.equal(JSON.stringify(d.cropColors),JSON.stringify({"カブ":"#2e7d32"}));
  assert.equal(JSON.stringify(d.yearly),JSON.stringify({"2026":{invEnd:1200}}));
  assert.equal(d.settings.deduction,null);
  assert.equal(d.settings.approved,false);
  assert.ok(d.seq>Math.max(...d.plantings.map(p=>p.id)),"次の番号は重ならない");
});

test("ふつうのデータは、型をそろえても内容が変わらない",()=>{
  const src={...ledger(),fields:[{id:1,name:"上の田",area:30,div:"田"}],plots:[{id:2,name:"A",fieldId:1,mx:10,my:20,mw:100,mh:80,mcolor:"#aabbcc"}],
    plantings:[{id:3,year:2026,fieldId:1,plotId:2,variety:"にこまる",plantDate:"2026-06-01",harvestDate:"",topdress:["2026-07-01"],mulch:true,sx:0.1,sy:0,sw:0.5,sh:1,sz:2}],
    waterlogs:[{id:5,date:"2026-07-02",fieldId:1,start:"6:30",end:"",depthBefore:2,depthAfter:""}],
    cropColors:{"にこまる":"#2e7d32"},yearly:{"2026":{invStart:0,invEnd:12000}},settings:{deduction:100000,approved:true},seq:6};
  const a=app(JSON.parse(JSON.stringify(src)));
  const d=a.run("JSON.parse(JSON.stringify(db))");
  for(const k of ["fields","plots","plantings","waterlogs","cropColors","yearly"])assert.equal(JSON.stringify(d[k]),JSON.stringify(src[k]),k);
  assert.equal(d.settings.deduction,100000);assert.equal(d.seq,6);
});

test("CSV：= + - @ で始まる文字は、Excel で式にならないよう ' を付ける（数値はそのまま）",()=>{
  const a=app({...ledger(),accounts:[{id:9,name:"JA",bal:0}],expenses:[{id:1,date:"2026-03-01",category:"肥料費",desc:"=HYPERLINK(\"http://x\")",vendor:"@店",amount:-500,accountId:9}]});
  a.run("year=2026;mode='rice';csv('expenses')");
  const text=a.downloads.at(-1).content||a.downloads.at(-1).text||String(a.downloads.at(-1).data||a.downloads.at(-1));
  assert.match(text,/"'=HYPERLINK/);assert.match(text,/"'@店"/);assert.match(text,/"-500"/);
});
