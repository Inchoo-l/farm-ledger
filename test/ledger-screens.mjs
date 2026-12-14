import assert from 'node:assert/strict';

// 初めて使う端末からの操作を確認。AI設定もダミーで、通信はローカルのテストサイトだけに限定する。
export async function checkLedgerScreens(browser,origin,viewport){
  const ctx=await browser.newContext({viewport,locale:'ja-JP'});
  try{
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const main=page.locator('main'),nav=page.locator('nav'),ai=nav.getByRole('button',{name:/農業AI/,includeHidden:true});
    const go=async name=>{
      const item=nav.getByRole('button',{name});
      if(!await item.isVisible())await nav.getByRole('button',{name:/その他/}).click();
      await item.click();
    };
    const extras=async()=>{await page.locator('#extras summary').click();await page.getByRole('button',{name:/農業AIを開く/}).click();};
    await page.goto(origin);
    assert.match(await main.innerText(),/まだ取引がありません/);
    assert.equal(await main.locator('table').count(),0);
    assert.equal(await main.locator('.step').count(),3);
    assert.equal(await main.getByRole('button',{name:/売上を入力/}).count(),1);
    assert.equal(await main.getByRole('button',{name:/経費を入力/}).count(),1);
    assert.equal(await page.locator('#status').isVisible(),false);
    assert.equal(await ai.count(),0);

    // 小さい文字の説明は、必要なものだけにした（記入例・水深の測り方の説明は出さない）
    for(const [menu,summary] of [[/経費/,/記入例/],[/入水記録/,/水深の測り方/]]){
      await go(menu);
      assert.equal(await main.locator('summary').filter({hasText:summary}).count(),0);
    }

    await page.locator('#modes').getByRole('button',{name:/全体/}).click();
    assert.match(await main.getByRole('heading').first().innerText(),/申告用の合計/);
    assert.equal(await page.locator('#status').isVisible(),true);
    const compare=main.getByRole('heading',{name:'申告用の合計との照合',exact:true});
    assert.equal(await compare.isVisible(),false);
    await main.locator('summary').filter({hasText:/内訳と申告用/}).click();
    assert.equal(await compare.isVisible(),true);
    await page.locator('#status button').first().click();
    assert.match(await page.locator('#status').innerText(),/売上・収入が1件も/);
    await go(/口座/);assert.equal(await page.locator('#status').isVisible(),false);
    await go(/e-Tax/);assert.equal(await page.locator('#status').isVisible(),true);

    await page.locator('#modes').getByRole('button',{name:/畑/}).click();
    await extras();
    await page.locator('#aiUrl').fill('https://ai.example.invalid');
    await page.locator('#aiKey').fill('example-only-not-a-real-key');
    await page.locator('#aiName').fill('テスト端末');
    await main.getByRole('button',{name:'保存',exact:true}).click();
    assert.equal(await ai.count(),1);
    await page.reload();assert.equal(await ai.count(),1);
    await go(/農業AI/);await main.locator('summary').filter({hasText:/接続の設定/}).click();
    await page.locator('#aiPin').uncheck();
    await main.getByRole('button',{name:'保存',exact:true}).click();
    await page.reload();assert.equal(await ai.count(),0);
    await extras();assert.equal(await main.getByRole('heading',{name:/農業AI/}).isVisible(),true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.deepEqual(errors,[]);
  }finally{await ctx.close();}
}
