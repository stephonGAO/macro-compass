const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium}=require(process.env.COMPASS_PLAYWRIGHT || "playwright");

const root=process.env.COMPASS_BASE_URL || "http://127.0.0.1:8780";
const expected={
  inflation:["cpi","coreCpi","pce","corePce","T10YIE","T5YIFR"],
  inflationMoM:["cpiMoM","coreCpiMoM","pceMoM","corePceMoM"],
  employment:["avgHourlyYoY","ADP_NER_PULSE","UNRATE","ICSA","CCSA"]
};
const selectors={
  visibleSeries:"#legend [data-legend]",
  refresh:"#refresh-action"
};

async function chart(page,id) {
  await page.locator('[data-chart="'+id+'"]').click();
  const ids=await page.locator(selectors.visibleSeries).evaluateAll(nodes=>nodes.map(el=>el.dataset.legend));
  assert.deepEqual(ids,expected[id]);
  assert.ok(await page.locator('#trend').evaluate(el=>el.getContext("2d").getImageData(0,0,el.width,el.height).data.some(x=>x)));
}

async function manual(page) {
  await page.waitForFunction(()=>!document.querySelector('#refresh-action').disabled);
  const before=await page.request.get(root+"/api/status").then(r=>r.json());
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith("/api/refresh") && r.request().method()==="POST"),
    page.locator(selectors.refresh).click()
  ]);
  assert.equal(response.status(),202);
  const job=await response.json();
  assert.equal(job.started,true);
  assert.equal(job.run.kind,"manual");
  let after;
  const deadline=Date.now()+240000;
  do {
    await new Promise(resolve=>setTimeout(resolve,1500));
    after=await page.request.get(root+"/api/status").then(r=>r.json());
  } while ((after.running || after.last_run?.id!==job.run.id) && Date.now()<deadline);
  assert.equal(after.running,null);
  assert.equal(after.last_run?.id,job.run.id);
  assert.ok(after.revision>=(before.revision ?? 0)+1);
  assert.ok(after.last_run.succeeded>=20,JSON.stringify(after.last_run));
  await page.waitForFunction(version=>window.compassSnapshot?.status?.revision===version,after.revision,{timeout:18000});
  assert.equal(await page.locator('[data-chart="employment"]').getAttribute("aria-pressed"),"true");
  console.log("Manual refresh through browser:",JSON.stringify(after.last_run));
}

(async()=>{
  const browser=await chromium.launch({
    headless:true,
    ...(process.env.COMPASS_CHROME ? {executablePath:process.env.COMPASS_CHROME} : {})
  });
  try {
    for (const width of [1440,390,320]) {
      const context=await browser.newContext({viewport:{width,height:960},hasTouch:width<500});
      const page=await context.newPage();
      const issues=[];
      page.on("pageerror",error=>issues.push(error.message));
      await page.goto(root);
      await page.waitForSelector('[data-legend="EFFR"]');
      assert.equal(await page.locator("#metrics .metric").count(),6);
      assert.equal(await page.locator('#ticker .quote').count(),7);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      for (const id of Object.keys(expected)) await chart(page,id);
      const [download]=await Promise.all([
        page.waitForEvent("download"),
        page.locator("#export-chart").click()
      ]);
      const csv=fs.readFileSync(await download.path(),"utf8");
      assert.ok(csv.includes(",ADP_NER_PULSE,") && csv.includes(",ICSA,"));
      const views=page.locator("#liq-views button");
      assert.deepEqual(await views.allTextContents(),["联储水位","金融状况","银行信贷","M2","货币基金"]);
      await page.locator('#liq-views [data-liq-view="growth"]').click();
      assert.deepEqual(await page.locator("#liq-legend [data-liq-legend]").evaluateAll(nodes=>nodes.map(el=>el.dataset.liqLegend)),["liqM2","liqRealM2"]);
      await page.locator('#liq-views [data-liq-view="bankCredit"]').click();
      assert.deepEqual(await page.locator("#liq-legend [data-liq-legend]").evaluateAll(nodes=>nodes.map(el=>el.dataset.liqLegend)),["liqBankCredit","liqBankLoans","liqSloos"]);
      await page.locator('#liq-views [data-liq-view="conditions"]').click();
      assert.ok(await page.locator('[data-liq-legend="liqNFCI"]').isVisible());
      await page.locator('[data-liq-tab="funding"]').click();
      assert.deepEqual(await views.allTextContents(),["隔夜融资","应急窗口","企业信用"]);
      await page.locator('[data-info="liq-glossary"]').click();
      const macro=page.locator(".glossary-group").filter({has:page.getByRole("heading",{level:3,name:"宏观流动性"})});
      assert.deepEqual(await macro.locator("h4").allTextContents(),["联储水位","金融状况","银行信贷","M2","货币基金"]);
      const bank=macro.locator(".glossary-view").filter({has:page.getByRole("heading",{level:4,name:"银行信贷"})});
      assert.deepEqual(await bank.locator(".glossary-item-head strong").allTextContents(),["商业银行总信贷同比","银行贷款与租赁同比","SLOOS 大中型企业贷款标准净收紧比例"]);
      const funding=page.locator(".glossary-group").filter({has:page.getByRole("heading",{level:3,name:"融资流动性"})});
      assert.deepEqual(await funding.locator("h4").allTextContents(),["隔夜融资","应急窗口","企业信用"]);
      await page.locator('[data-close="details"]').click();
      await page.locator('[data-info="sync-status"]').click();
      assert.ok(await page.locator("#details").isVisible());
      await page.locator('[data-close="details"]').click();
      await page.locator("#history-open").click();
      assert.ok(await page.locator("#history-economy-table tbody tr").count()>5);
      assert.ok(await page.locator("#history-a option").count()>=36);
      assert.ok(await page.locator("#qra-table tbody tr").count()>=2);
      assert.ok(await page.locator("#calendar-list .calendar-item").count()>=3);
      assert.deepEqual(issues,[]);
      if (width===1440 && process.env.COMPASS_SKIP_MANUAL!=="1") await manual(page);
      if (width===390 && process.env.COMPASS_SCREENSHOT) {
        await page.locator("#history-open").click();
        await page.locator(".chart-panel").screenshot({path:process.env.COMPASS_SCREENSHOT});
      }
      await context.close();
      console.log("Docker browser smoke passed at "+width+"px");
    }
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
