import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium }=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE??'playwright');
const raw=await readFile(new URL('../ranking-client.js',import.meta.url),'utf8');
assert.ok(raw.includes('const GALAXY_BATCH_CANDIDATE = false'));
// Use the exact prior adapter when supplied; the default models its v1-only scan.
const legacyReader=process.env.LEGACY_FIXTURE ? await readFile(process.env.LEGACY_FIXTURE,'utf8') : raw.replace("await backup.list('chameleonjp-lab:pre-client-start:v')","await backup.list(preStartPrefix)")
 .replace("if (!key?.startsWith(preStartPrefix) && !key?.startsWith(preBatchPrefix)) continue;","if (!key?.startsWith(preStartPrefix)) continue;");
const pilot=raw.replace('const GALAXY_BATCH_CANDIDATE = false','const GALAXY_BATCH_CANDIDATE = true');
const origin='https://chameleonjp-lab.github.io', at=Date.parse('2026-12-07T14:59:59Z');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
let allow=false;
const blocked=[];
try{
 const ctx=await browser.newContext({serviceWorkers:'block'});
 await ctx.addInitScript(t=>{
   const q=new URLSearchParams(location.search);
   Date.now=()=>t+(q.has('denied')?0:2000);
   if(q.has('denied'))Object.defineProperty(window,'localStorage',{get(){throw new Error('fixture storage denied');}});
   window.seen=[];
 },at);
 await ctx.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.origin!==origin){blocked.push(u.pathname);return r.abort();}
   if(u.pathname==='/galaxy_shark/')return r.fulfill({contentType:'text/html',body:'<script src="ranking-client.js"></script>'});
   if(u.pathname==='/galaxy_shark/ranking-client.js'){
     const from=new URL(r.request().headers().referer??origin);
     return r.fulfill({contentType:'text/javascript',body:from.searchParams.has('pilot')?pilot:from.searchParams.has('legacy')?legacyReader:raw});
   }
   if(u.pathname==='/chameleonjp_lab/play-start.js')return allow?r.fulfill({contentType:'text/javascript',body:`
    export function recordPlayStart(){throw Error('unsafe call');}
    recordPlayStart.batchOnlyProtocol=1;
    recordPlayStart.durable=async(slug,o)=>{window.seen.push([slug,o]);return window.allow===true;};
   `}):r.fulfill({status:503,body:'unavailable'});
   return r.abort();
 });
 const open=async q=>{const p=await ctx.newPage();await p.goto(origin+'/galaxy_shark/'+q);await p.waitForFunction(()=>window.GalaxyRanking);return p;};
 const rows=p=>p.evaluate(async()=>{
   const name='chameleonjp-lab:pre-client-start-backup:v1:galaxy_shark';
   if(!(await indexedDB.databases()).some(x=>x.name===name))return [];
   const wait=q=>new Promise((ok,fail)=>{q.onsuccess=()=>ok(q.result);q.onerror=()=>fail(q.error);});
   const db=await wait(indexedDB.open(name));
   try{return (await wait(db.transaction('receipts').objectStore('receipts').getAll())).map(JSON.parse);}
   finally{db.close();}
 });
 const until=async(fn,label)=>{for(let i=0;i<150;i++){if(await fn())return;await new Promise(r=>setTimeout(r,30));}assert.fail(label);};
 const first=await open('?pilot&denied');
 await first.evaluate(()=>window.GalaxyRanking.begin(''));
 await until(async()=> (await rows(first)).length===1,'persist before closing');
 const [saved]=await rows(first);await first.close();
 assert.equal(saved.startedAt,at);assert.equal(saved.mode,'default');
 allow=true;
 const oldTab=await open('?legacy');
 await oldTab.evaluate(()=>new Promise(requestAnimationFrame));
 await new Promise(r=>setTimeout(r,160));
 assert.deepEqual(await oldTab.evaluate(()=>window.seen),[]);
 assert.deepEqual(await rows(oldTab),[saved]);
 await oldTab.close();
 const next=await open('?off');
 await next.evaluate(()=>localStorage.setItem('sibling-save-fixture','untouched'));
 await next.waitForFunction(()=>window.seen.length>=1);
 const expected=['galaxy_shark',{id:saved.id,startedAt:at,mode:'default',requireBatch:true}];
 assert.deepEqual(await rows(next),[saved]);
 const seen=await next.evaluate(()=>window.seen);
 assert.ok(seen.length>=1);
 assert.deepEqual(seen,seen.map(()=>expected));
 await next.evaluate(()=>{window.allow=true;window.dispatchEvent(new PageTransitionEvent('pageshow'));});
 await until(async()=> (await rows(next)).length===0,'remove exactly the acknowledged durable row');
 assert.deepEqual(await next.evaluate(()=>window.seen),[...seen,expected]);
 assert.equal(await next.evaluate(()=>localStorage.getItem('sibling-save-fixture')),'untouched');
 assert.deepEqual(blocked,[]);
 console.log('PASS: Chromium IDB held the staged receipt during denied storage; OFF reopen preserved its ID, JST time and route.');
}finally{await browser.close();}
