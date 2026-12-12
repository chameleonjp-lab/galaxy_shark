import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, resolve } from 'node:path';
const {chromium, webkit} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const engine = process.argv[2] || 'chromium';
const official = 'https://chameleonjp-lab.github.io/galaxy_shark/';
const prefix = 'chameleonjp-lab:pre-client-start:v1:galaxy_shark:';
const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.json':'application/json'};
async function until(check, message) {
  for(let i=0;i<200;i++) {
    const value = await check();
    if(value) return value;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail(message);
}
const browser = await {chromium,webkit}[engine].launch(engine==='chromium'?{
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),
  args:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'],
}:{});
try {
  const ctx = await browser.newContext({serviceWorkers:'block',locale:'ja-JP',viewport:{width:402,height:700}});
  let counterOnline = false, imports = 0;
  const unexpected = [];
  await ctx.addInitScript(()=>{window.seen = [];});
  await ctx.route('**/*', async r=>{
    const u=new URL(r.request().url());
    if(u.href.startsWith(official)) {
      const path=resolve(decodeURIComponent(u.pathname.slice('/galaxy_shark/'.length))||'index.html');
      if(!path.startsWith(process.cwd()+'/')) return r.abort();
      try {return await r.fulfill({body:await readFile(path),contentType:mime[extname(path)]||'application/octet-stream'});}
      catch {return r.fulfill({status:404});}
    }
    if(u.origin==='https://chameleonjp-lab.github.io'&&u.pathname==='/chameleonjp_lab/play-start.js') {
      imports++;
      return counterOnline ? r.fulfill({contentType:'text/javascript',body:
        'export function recordPlayStart(){throw Error("unexpected direct call")}\nrecordPlayStart.batchOnlyProtocol=1;\nrecordPlayStart.durable=async(s,o)=>{window.seen.push([s,o]);return true;};'
      }) : r.fulfill({status:503,body:'counter unavailable'});
    }
    if(u.hostname==='mlpnjgezrnhdxsxolyzj.supabase.co') {
      if(u.pathname.endsWith('/get_game_play_stats')) return r.fulfill({json:[{total_play_count:0}]});
      // The finished-game share scenario can also load its read-only leaderboard.
      // Return an empty fixture, and keep blocking every unrecognized RPC.
      if(u.pathname.endsWith('/lab_ranking_page_v1')) return r.fulfill({json:[]});
      unexpected.push(u.pathname);
    }
    return r.abort();
  });
  const rows = page=>page.evaluate(p=>Object.entries(localStorage).filter(([k])=>k.startsWith(p)).map(([,v])=>JSON.parse(v)),prefix);
  const first=await ctx.newPage();
  await first.goto(official);
  await first.locator('#play-btn').waitFor();
  assert.deepEqual(await rows(first),[]);
  assert.equal(imports,0,'a title screen did not attempt a start import');
  await first.locator('#play-btn').click();
  await first.locator('#hud.active').waitFor();
  const [start]=await until(async()=>{const v=await rows(first);return v.length===1&&v;},'real play did not create exactly one start');
  await until(()=>imports===1,'handoff outage was not observed');
  await first.keyboard.press('Escape');
  await first.locator('#pause-overlay.active').waitFor();
  assert.deepEqual(await rows(first),[start],'pausing does not start another game');
  await first.keyboard.press('Escape');
  assert.deepEqual(await rows(first),[start],'resuming does not start another game');
  await first.close();
  counterOnline=true;
  const next=await ctx.newPage();
  await next.goto(official);
  await until(()=>next.evaluate(()=>window.seen.length===1),'reopening did not hand off the original start');
  assert.deepEqual(await next.evaluate(()=>window.seen),[['galaxy_shark',{id:start.id,startedAt:start.startedAt,legacyOwned:true}]]);
  await until(async()=>(await rows(next)).length===0,'accepted start did not get cleared');
  await next.reload();
  await next.locator('#play-btn').waitFor();
  assert.deepEqual(await next.evaluate(()=>window.seen),[],'reloading an empty queue cannot replay the old start');
  await next.locator('#play-btn').click();
  await next.locator('#hud.active').waitFor();
  await until(()=>next.evaluate(()=>window.seen.length===1),'a fresh game did not hand off exactly one start');
  const [[slug, second]]=await next.evaluate(()=>window.seen);
  assert.equal(slug,'galaxy_shark');
  assert.notEqual(second.id,start.id);
  assert.equal(second.legacyOwned,true);
  assert.deepEqual(unexpected,[],'anonymous play cannot send a named score or start update to the mock API');
  console.log(engine+': game start saved once and recovered with original ID/time after closing during a module outage');
  // Test the prepared Pages artifact. The source file alone cannot prove that
  // the image helper was copied to the published directory.
  assert.equal(await next.evaluate(() => typeof window.GalaxyResultShare?.prepare), 'function',
    'result-image-share.js must be present and load on the published game page');
  await next.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async data => {
      window.mockShare = data;
    }});
    window.__galaxyShark.showResult(false);
  });
  await next.locator('#result-image-fallback [download][href^="blob:"]').waitFor({state:'attached', timeout:10000});
  await next.locator('#res-share-btn').click();
  const shared = await next.evaluate(async () => {
    const {files, text, url} = window.mockShare;
    return {
      count: files.length, type: files[0].type,
      signature: [...new Uint8Array(await files[0].slice(0,8).arrayBuffer())],
      score: document.querySelector('#res-score').textContent, text, url
    };
  });
  assert.equal(shared.count, 1);
  assert.equal(shared.type, 'image/png');
  assert.deepEqual(shared.signature, [137,80,78,71,13,10,26,10]);
  assert.ok(shared.score && shared.text.includes(shared.score));
  assert.equal(shared.url, official);
  console.log(engine+': the packaged game shared a PNG, final score and game URL with the mock share target');
  await next.close();
  counterOnline=false;
  const denied=await ctx.newPage();
  await denied.addInitScript(p=>{
    const native=window.indexedDB, nativeSet=Storage.prototype.setItem;
    window.nativeReceiptDB=native;
    window.releaseReceiptGetter=false;
    window.recordedStart=null;
    Object.defineProperty(window,'indexedDB',{configurable:true,get(){
      if(!window.releaseReceiptGetter) throw new DOMException('Fixture getter denied','SecurityError');
      return native;
    }});
    Storage.prototype.setItem=function(key,value){
      if(key.startsWith(p)){
        window.recordedStart??=JSON.parse(value);
        throw new DOMException('Fixture local receipt write denied','QuotaExceededError');
      }
      return nativeSet.call(this,key,value);
    };
  },prefix);
  await denied.goto(official);
  await denied.locator('#play-btn').click();
  await denied.locator('#hud.active').waitFor();
  const original=await until(()=>denied.evaluate(()=>window.recordedStart),'failed to record the original ID and date on attempted local write');
  assert.deepEqual(await rows(denied),[]);
  await denied.evaluate(()=>{
    window.releaseReceiptGetter=true;
    window.dispatchEvent(new Event('pageshow'));
  });
  const persisted=await until(()=>denied.evaluate(({key,dbName})=>new Promise(done=>{
    const req=window.nativeReceiptDB.open(dbName);
    req.onupgradeneeded=()=>{req.transaction.abort();};
    req.onerror=()=>done(null);
    req.onsuccess=()=>{
      const db=req.result;
      if(!db.objectStoreNames.contains('receipts')){db.close();done(null);return;}
      const tx=db.transaction('receipts','readonly'), read=tx.objectStore('receipts').get(key);
      tx.oncomplete=()=>{db.close();done(read.result?JSON.parse(read.result):null);};
      tx.onabort=()=>{db.close();done(null);};
    };
  }),{key:prefix+original.id,dbName:'chameleonjp-lab:pre-client-start-backup:v1:galaxy_shark'}),'restored IndexedDB did not retain the original start before closing');
  assert.deepEqual(persisted,original);
  await denied.close();
  counterOnline=true;
  const reopened=await ctx.newPage();
  await reopened.goto(official);
  await until(()=>reopened.evaluate(()=>window.seen.length===1),'reopening did not recover the IndexedDB-only receipt');
  assert.deepEqual(await reopened.evaluate(()=>window.seen),[['galaxy_shark',{id:original.id,startedAt:original.startedAt,legacyOwned:true}]]);
  assert.deepEqual(unexpected,[],'neither scenario may attempt a ranking or start write outside the mocked counter');
  console.log(engine+': start recovered after the IndexedDB accessor was initially denied and local writes stayed blocked');
} finally {
  await browser.close();
}
