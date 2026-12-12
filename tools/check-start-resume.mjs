import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const raw=await readFile(new URL('../ranking-client.js',import.meta.url),'utf8');
assert.equal(raw.split('counter = import(url)').length,2);
const source=raw.replace('counter = import(url)','counter = loadFixtureModule(url)');
const journal='chameleonjp-lab-play-start-fallback-v1';
const outbox='chameleonjp-lab-play-start-batch-v2';
const stable='ab150000-4321-4abc-8abc-012345678901';

function indexedDBFor(stores){
 return {
  open(name){
   const request={};
   queueMicrotask(()=>{
    if(!Object.hasOwn(stores,name)){
     request.transaction={abort:()=>request.onerror()};
     request.onupgradeneeded();
     return;
    }
    const {store,rows}=stores[name];
    request.result={
     close(){},
     objectStoreNames:{contains:k=>k===store},
     transaction(k,mode){
      assert.equal(k,store);assert.equal(mode,'readonly');
      const tx={objectStore:()=>({openCursor(){
       const r={};let index=0;
       function next(){
        const current=rows[index++];let continued=false;
        r.result=current?{value:current,continue(){continued=true;queueMicrotask(next);}}:null;
        r.onsuccess();
        if(!continued)tx.oncomplete();
       }
       queueMicrotask(next);return r;
      }})};
      return tx;
     },
    };
    request.onsuccess();
   });
   return request;
  },
 };
}

for(const c of [
 {name:'healthy empty',count:0},
 {name:'denied empty',denied:true,count:0},
 {name:'malformed and acknowledged receipts',denied:true,j:[{id:'broken'},{id:'batch-used',used:true}],b:[{total:1,ack:1}],count:0},
 {name:'pending receipt in durable journal',denied:true,j:[{id:stable,slug:'galaxy_shark',mode:'default',time:1,batch:true}],count:1},
 {name:'recover through outbox marker after connectivity returns',denied:true,offline:true,j:[{id:'batch-used',used:true}],b:[{total:2,ack:1}],count:1},
 {name:'existing legacy flag skips shared-journal probes, but checks the game backup',local:true,count:1},
 {name:'other origins cannot resume',foreign:true,denied:true,j:[{id:stable,slug:'galaxy_shark',mode:'default',time:1,batch:true}],count:0},
 {name:'debug stays on its own',debug:true,denied:true,j:[{id:stable,slug:'galaxy_shark',mode:'default',time:1,batch:true}],count:0},
]){
 test(c.name,async()=>{
  let imports=0, probes=0, requests=0, starts=0;const events=new Map(), stores={};
  if(c.j)stores[journal]={store:'receipts',rows:c.j};
  if(c.b)stores[outbox]={store:'buckets',rows:c.b};
  const add=(name,fn)=>events.set(name,fn), online={onLine:!c.offline};
  const sandbox={
   window:{addEventListener:add}, document:{addEventListener:add,visibilityState:'visible'}, crypto:{randomUUID:()=>stable},
   location:{origin:c.foreign?'https://example.invalid':'https://chameleonjp-lab.github.io',search:c.debug?'?debug=1':''}, navigator:online,
   indexedDB:c.local?{open(name){assert.equal(name,'chameleonjp-lab:pre-client-start-backup:v1:galaxy_shark');probes++;return indexedDBFor(stores).open(name);}}:indexedDBFor(stores),
   fetch(){requests++;throw new Error('unexpected request');},
   loadFixtureModule(url){
    assert.equal(url,'../chameleonjp_lab/play-start.js');imports++;
    return Promise.resolve({recordPlayStart(){starts++;}});
   },
  };
  Object.defineProperty(sandbox,'localStorage',{get(){if(c.denied)throw new Error('fixture denied');return {length:0,getItem:key=>c.local&&key==='chameleonjp-lab:play-start-batch-used:v2'?'1':null};}});
  vm.runInNewContext(source,sandbox,{filename:'ranking-client.js'});
  await new Promise(r=>setImmediate(r));
  if(c.offline){
   assert.equal(imports,0);online.onLine=true;
   events.get('online')();events.get('visibilitychange')();events.get('online')();
   await new Promise(r=>setImmediate(r));
  }
  assert.equal(imports,c.count);assert.equal(probes,c.local?1:0);assert.equal(requests,0);assert.equal(starts,0);
 });
}

test('queued guest start survives failed import and next document without changing its identity', async () => {
  const entries = new Map();
  const seen = [];
  let online = false;
  let imports = 0;
  const timestamp = Date.parse('2026-12-07T14:59:59Z');
  function open() {
    class Clock extends Date { static now() { return timestamp + (online ? 2000 : 0); } }
    const recordPlayStart = Object.assign(() => assert.fail('unstable legacy call'), {
      batchOnlyProtocol: 1,
      durable: async (slug, data) => {
        seen.push([slug, ...Object.values(data)]);
        return true;
      },
    });
    const context = {
      Date: Clock,
      location: { origin: 'https://chameleonjp-lab.github.io', search: '' },
      navigator: { onLine: true }, crypto: { randomUUID: () => stable },
      window: { addEventListener() {} }, document: { addEventListener() {} },
      indexedDB: indexedDBFor({}),
      localStorage: {
        get length() { return entries.size; },
        key: i => [...entries.keys()][i],
        getItem: k => entries.get(k) ?? null,
        setItem: (k, v) => entries.set(k, v),
        removeItem: k => entries.delete(k),
      },
      loadFixtureModule: async () => {
        imports++;
        if (!online) throw Error('module offline');
        return {recordPlayStart};
      },
      fetch: () => assert.fail('external network forbidden'),
    };
    vm.runInNewContext(source, context);
    return context.window.GalaxyRanking;
  }
  open().begin('');
  await new Promise(r => setImmediate(r));
  assert.equal(imports, 1);
  assert.equal(entries.size, 1);
  online = true;
  open();
  await new Promise(r => setImmediate(r));
  assert.deepEqual(seen, [['galaxy_shark', stable, timestamp, true]]);
  assert.equal(entries.size, 0);
  open();
  await new Promise(r => setImmediate(r));
  assert.equal(seen.length, 1);
});

test('recovery in the same tab can import again after more than three failures', async () => {
  const entries = new Map();
  const events = new Map();
  const attempted = [];
  let saved = 0;
  const recordPlayStart = Object.assign(() => assert.fail('unstable call'), {
    batchOnlyProtocol: 1,
    durable: async () => { saved++; return true; },
  });
  const context = {
    location: { origin: 'https://chameleonjp-lab.github.io', search: '' },
    navigator: { onLine: true }, crypto: {randomUUID: () => stable},
    window: { addEventListener: (k, fn) => events.set(k, fn) }, document: {addEventListener() {}},
    indexedDB: indexedDBFor({}),
    localStorage: {
      get length() { return entries.size; },
      key: i => [...entries.keys()][i],
      getItem: k => entries.get(k) ?? null,
      setItem: (k, v) => entries.set(k, v),
      removeItem: k => entries.delete(k),
    },
    loadFixtureModule: async url => {
      assert.ok(!attempted.includes(url), 'a failed URL remains cached');
      attempted.push(url);
      if (attempted.length <= 5) throw Error('module unavailable');
      return {recordPlayStart};
    },
    fetch: () => assert.fail('external network forbidden'),
  };
  const tick = () => new Promise(r => setImmediate(r));
  vm.runInNewContext(source, context);
  context.window.GalaxyRanking.begin('');
  await tick();
  for (let i = 0; i < 5; i++) { events.get('pageshow')(); await tick(); }
  assert.equal(saved, 1);
  assert.equal(attempted.length, 6);
  assert.equal(entries.size, 0);
});


test('staged starts never become legacy, even after the flag is rolled back', async()=>{
 const date=Date.parse('2026-12-07T14:59:59Z');
 const v1='chameleonjp-lab:pre-client-start:v1:galaxy_shark:';
 const v2='chameleonjp-lab:pre-client-start:v2:galaxy_shark:';
 const prior='ab150000-4321-4abc-8abc-012345678902';
 const other='ab150000-4321-4abc-8abc-012345678903';
 const sibling='unrelated-adventure-save';
 const entries=new Map([[v1+prior,JSON.stringify({id:prior,slug:'galaxy_shark',startedAt:date-10})],[sibling,'checkpoint']]);
 const seen=[];
 let permitBatch=false;
 let uuidIndex=0;
 function open(pilot){
   const sandbox={
     Date:class extends Date{static now(){return date;}},
     location:{origin:'https://chameleonjp-lab.github.io',search:''},navigator:{onLine:true},
     crypto:{randomUUID:()=>[stable,other][uuidIndex++]},
     window:{addEventListener(){}},document:{addEventListener(){}},indexedDB:indexedDBFor({}),
     localStorage:{get length(){return entries.size;},key:i=>[...entries.keys()][i],getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)},
     loadFixtureModule:async()=>({recordPlayStart:Object.assign(()=>assert.fail('unexpected non-durable transfer'),{
       batchOnlyProtocol:1,durable:async(slug,o)=>{seen.push([slug,JSON.parse(JSON.stringify(o))]);return !o.requireBatch||permitBatch;}
     })}),
     fetch:()=>assert.fail('must stay isolated')
   };
   const code=pilot?source.replace('const GALAXY_BATCH_CANDIDATE = false','const GALAXY_BATCH_CANDIDATE = true'):source;
   vm.runInNewContext(code,sandbox);
   return sandbox.window.GalaxyRanking;
 }
 const wait=()=>new Promise(r=>setImmediate(r));
 open(true).begin('');
 await wait();
 const batch=['galaxy_shark',{id:stable,startedAt:date,mode:'default',requireBatch:true}];
 assert.ok(seen.some(x=>x[1].id===prior&&x[1].legacyOwned&&!x[1].requireBatch));
 const tried=seen.filter(x=>x[1].id===stable);
 assert.ok(tried.length>=1);
 assert.deepEqual(tried,tried.map(()=>batch));
 assert.ok(entries.has(v2+stable));
 assert.equal(entries.has(v1+stable),false);
 assert.equal(entries.get(sibling),'checkpoint');
 permitBatch=true;
 open(false);
 await wait();
 assert.deepEqual(seen.filter(x=>x[1].id===stable),[...tried,batch]);
 assert.equal(entries.has(v2+stable),false);
 assert.equal(entries.get(sibling),'checkpoint');
});

for(const deniedGetter of [false,true])test('an unread start backup never silently picks one receipt route (getter denied: '+deniedGetter+')', async () => {
 const key='chameleonjp-lab:pre-client-start:v1:galaxy_shark:'+stable;
 const values = new Map([[key,JSON.stringify({slug:'galaxy_shark',id:stable,startedAt:42})]]);
 const events = new Map(), seen=[];
 let unavailable = true;
 const indexedDB = {open(name){
   if (!unavailable) return indexedDBFor({}).open(name);
   const request={error:new Error('fixture transient read failure')};
   queueMicrotask(()=>request.onerror());
   return request;
 }};
 const sandbox={
   location:{origin:'https://chameleonjp-lab.github.io',search:''}, navigator:{onLine:true}, indexedDB, crypto:{randomUUID:()=>stable},
   window:{addEventListener:(k,fn)=>events.set(k,fn)},document:{addEventListener(){}},
   localStorage:{get length(){return values.size},key:i=>[...values.keys()][i],getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k)},
   loadFixtureModule:async()=>({recordPlayStart:Object.assign(()=>assert.fail('non-durable receipt path'),{
     batchOnlyProtocol:1,durable:async(_,data)=>{seen.push(data.id);return true;},
   })}),
   fetch:()=>assert.fail('must stay isolated'),
 };
 if(deniedGetter) {
   // Use a plain host object: the Node VM global proxy can turn a throwing
   // getter on the sandbox itself into undefined, unlike a browser Window.
   sandbox.globalThis={crypto:sandbox.crypto,localStorage:sandbox.localStorage,get indexedDB(){
     if(unavailable)throw Error('fixture access denied');
     return indexedDB;
   }};
 }
 vm.runInNewContext(source,sandbox);
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(seen,[]);
 assert.ok(values.has(key));
 unavailable=false;
 events.get('pageshow')();
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(seen,[stable]);
 assert.equal(values.size,0);
});

test('conflicting copies on one route cannot expose the alternate route', async () => {
 const slug='galaxy_shark';
 const v1='chameleonjp-lab:pre-client-start:v1:'+slug+':',v2='chameleonjp-lab:pre-client-start:v2:'+slug+':';
 const other='ab150000-4321-4abc-8abc-012345678903';
 const make=(id,startedAt,mode)=>JSON.stringify({slug,id,startedAt,...(mode?{mode}:{})});
 const readQueue=source.slice(source.indexOf('  async function queuedStarts()'),source.indexOf('  function handOffStarts()'));
 const local=new Map([[v1+stable,make(stable,52)],[v2+stable,make(stable,42,'default')],[v2+other,make(other,62,'default')]]);
 const x=vm.runInNewContext(readQueue+'\nqueuedStarts()',{
   backupWrites:new Map(),bufferedStarts:new Map([[v1+stable,make(stable,42)]]),preStartPrefix:v1,preBatchPrefix:v2,slug,
   localStorage:{get length(){return local.size},key:i=>[...local.keys()][i],getItem:k=>local.get(k)??null},
   getStartBackup:()=>({list:async()=>[]}),
   journalUuid:/^[0-9a-f-]{36}$/i,
 });
 const out=await x;
 assert.deepEqual(Array.from(out,({row,batch})=>[row.id,row.startedAt,batch]),[[other,62,true]]);
 assert.equal(local.size,3,'this check must not delete any source copy');
});

test('a readable local store that fails partway through must be re-read before handing off', async () => {
 const slug='galaxy_shark', short='chameleonjp-lab:pre-client-start:';
 const v1=short+'v1:'+slug+':', v2=short+'v2:'+slug+':';
 const other='ab150000-4321-4abc-8abc-012345678903';
 const row=(id,mode)=>JSON.stringify({slug,id,startedAt:42,...(mode?{mode}:{})});
 const queue=source.slice(source.indexOf('  async function queuedStarts()'),source.indexOf('  function handOffStarts()'));
 const local=new Map([[v1+stable,row(stable)],[v2+stable,row(stable,'default')]]);
 let interrupt=true;
 const sandbox={
   backupWrites:new Map(),bufferedStarts:new Map(),knownPendingStart:false,preStartPrefix:v1,preBatchPrefix:v2,slug,
   localStorage:{get length(){return local.size},key:i=>[...local.keys()][i],getItem:k=>{
    if(interrupt&&k===v2+stable) throw Error('fixture local snapshot interrupted');
    return local.get(k)??null;
   }},
   getStartBackup:()=>({list:async()=>[{key:v2+other,raw:row(other,'default')}]}),
   journalUuid:/^[0-9a-f-]{36}$/i,
 };
 assert.equal(await vm.runInNewContext(queue+'\nqueuedStarts()',sandbox),null);
 assert.equal(sandbox.knownPendingStart,true);
 interrupt=false;
 const after=await vm.runInNewContext(queue+'\nqueuedStarts()',sandbox);
 assert.deepEqual(Array.from(after,({row})=>row.id),[other]);
 assert.equal(local.size,2);
});

test('a pending start retries without a lifecycle event after an import failure', async () => {
 const key='chameleonjp-lab:pre-client-start:v1:galaxy_shark:'+stable;
 const raw=JSON.stringify({slug:'galaxy_shark',id:stable,startedAt:42});
 const values=new Map([[key,raw]]), imports=[], deliveries=[], timers=new Map();
 let now=100_000, seq=0, ready=false;
 const events=new Map(), add=(type,fn)=>events.set(type,fn);
 const sandbox={
  location:{origin:'https://chameleonjp-lab.github.io',search:''},
  navigator:{onLine:true}, window:{addEventListener:add},
  document:{addEventListener:add,visibilityState:'visible'}, Date:{now:()=>now},
  setTimeout(fn,delay){const id=++seq;timers.set(id,{fn,due:now+delay});return id;},
  clearTimeout(id){timers.delete(id);}, crypto:{randomUUID:()=>stable},
  localStorage:{get length(){return values.size;},key:i=>[...values.keys()][i],
    getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k)},
  async loadFixtureModule(url){imports.push(url);if(!ready)throw Error('isolated outage');
   return {recordPlayStart:Object.assign(()=>{},{batchOnlyProtocol:1,durable:async(_,x)=>{deliveries.push(x);return true;}})};
  },fetch:()=>assert.fail('unexpected RPC'),
 };
 const drain=()=>new Promise(r=>setImmediate(r));
 vm.runInNewContext(source,sandbox);await drain();
 assert.equal(imports.length,1);
 assert.equal(values.get(key),raw);
 assert.equal(timers.size,1);
 const due=[...timers.values()][0].due;
 assert.ok(due>=now+60_000);
 ready=true;events.get('pageshow')();await drain();
 assert.equal(imports.length,1,'lifecycle cannot skip the wait');
 now=due;
 for(const [id,timer] of timers){timers.delete(id);timer.fn();}
 await drain();
 assert.equal(imports.length,2);
 assert.notEqual(imports[0],imports[1]);
 assert.deepEqual(deliveries.map(x=>[x.id,x.startedAt]),[[stable,42]]);
 assert.equal(values.has(key),false);
 assert.equal(timers.size,0);
});

test('a readable pending start survives temporary backup failure and retries without events',async()=>{
 const key='chameleonjp-lab:pre-client-start:v1:galaxy_shark:'+stable;
 const raw=JSON.stringify({slug:'galaxy_shark',id:stable,startedAt:42});
 const values=new Map([[key,raw]]), timers=new Map(), accepted=[];
 let now=100_000, available=false, next=0, imports=0;
 const sandbox={
  window:{addEventListener(){}},document:{addEventListener(){},visibilityState:'visible'},
  location:{origin:'https://chameleonjp-lab.github.io',search:''},navigator:{onLine:true},
  Date:{now:()=>now},crypto:{randomUUID:()=>stable},
  setTimeout(fn,delay){const id=++next;timers.set(id,{fn,due:now+delay});return id;},
  clearTimeout(id){timers.delete(id);},
  indexedDB:{open(name){
   if(available)return indexedDBFor({}).open(name);
   const req={error:Error('temporary read failure')};queueMicrotask(()=>req.onerror());return req;
  }},
  localStorage:{get length(){return values.size;},key:i=>[...values.keys()][i],getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k)},
  async loadFixtureModule(){imports++;return {recordPlayStart:Object.assign(()=>{},{batchOnlyProtocol:1,durable:async(_,x)=>{accepted.push([x.id,x.startedAt]);return true;}})};},
  fetch:()=>assert.fail('unexpected external request'),
 };
 const drain=()=>new Promise(r=>setImmediate(r));
 vm.runInNewContext(source,sandbox);await drain();
 assert.equal(imports,0);
 assert.equal(values.get(key),raw);
 assert.equal(timers.size,1);
 const [id,wake]=timers.entries().next().value;
 available=true;now=wake.due;timers.delete(id);wake.fn();await drain();
 assert.deepEqual(accepted,[[stable,42]]);
 assert.equal(values.has(key),false);
 assert.equal(timers.size,0);
});

test('a failed import retries when only the shared durable journal has a pending start',async()=>{
 let now=100_000, next=0, ready=false, imports=0;
 const timers=new Map(),events=new Map(),add=(k,fn)=>events.set(k,fn);
 const stores={[journal]:{store:'receipts',rows:[{id:stable,slug:'galaxy_shark',mode:'default',time:42,batch:false}]}};
 let resume=0;
 const sandbox={
  window:{addEventListener:add},document:{addEventListener:add,visibilityState:'visible'},
  location:{origin:'https://chameleonjp-lab.github.io',search:''},navigator:{onLine:true},
  Date:{now:()=>now},crypto:{randomUUID:()=>stable},indexedDB:indexedDBFor(stores),
  localStorage:{length:0,getItem:()=>null},
  setTimeout(fn,delay){const id=++next;timers.set(id,{fn,due:now+delay});return id;},
  clearTimeout(id){timers.delete(id);},
  async loadFixtureModule(){imports++;if(!ready)throw Error('isolated module outage');resume++;return {recordPlayStart(){}};},
  fetch:()=>assert.fail('unexpected external request'),
 };
 const drain=()=>new Promise(r=>setImmediate(r));
 vm.runInNewContext(source,sandbox);await drain();
 assert.equal(imports,1);
 assert.equal(timers.size,1);
 const [id,job]=timers.entries().next().value;
 assert.ok(job.due-now>=60_000);
 ready=true;events.get('online')();await drain();
 assert.equal(imports,1);
 now=job.due;timers.delete(id);job.fn();await drain();
 assert.equal(imports,2);assert.equal(resume,1);assert.equal(timers.size,0);
});

for (const mode of ['restored receipt','restored empty','restored route conflict','permanently unreadable','blocked request']) {
 test('clean reopen with unknown game backup: '+mode, async () => {
  const backupName='chameleonjp-lab:pre-client-start-backup:v1:galaxy_shark';
  const key='chameleonjp-lab:pre-client-start:v1:galaxy_shark:'+stable;
  const conflicting=mode==='restored route conflict';
  let raw=mode==='restored receipt'||conflicting?JSON.stringify({id:stable,slug:'galaxy_shark',startedAt:42}):undefined;
  let now=100_000, next=0, available=false, reads=0, imports=0;
  const timers=new Map(), receipts=[];
  const sandbox={
   window:{addEventListener(){}}, document:{addEventListener(){},visibilityState:'visible'},
   location:{origin:'https://chameleonjp-lab.github.io',search:''},navigator:{onLine:true},
   localStorage:{length:0,getItem:()=>null},
   IDBKeyRange:{bound:()=>({})},
   Date:{now:()=>now},crypto:{randomUUID:()=>stable},
   setTimeout(fn,delay){const id=++next;timers.set(id,{fn,due:now+delay});return id;},
   clearTimeout(id){timers.delete(id);},
   indexedDB:{open(name){
    if(name!==backupName)return indexedDBFor({}).open(name);
    reads++;
    const request={error:Error('temporary game backup failure')};
    if(!available){
     queueMicrotask(()=>mode==='blocked request'?request.onblocked():request.onerror());
     return request;
    }
    request.result={close(){},transaction(){
     const tx={objectStore:()=>({
      openCursor(){
       const q={};
       const rows=raw===undefined?[]:[[key,raw]];
       if(conflicting)rows.push([key.replace(':v1:',':v2:'),JSON.stringify({...JSON.parse(raw),mode:'default'})]);
       const advance=()=>{
        const row=rows.shift();
        q.result=row?{key:row[0],value:row[1],continue(){queueMicrotask(advance);}}:null;
        q.onsuccess();if(q.result===null)tx.oncomplete();
       };
       queueMicrotask(advance);return q;
      },
      get(){const q={result:raw};queueMicrotask(()=>{q.onsuccess();tx.oncomplete();});return q;},
      delete(){raw=undefined;},
     })};return tx;
    }};
    queueMicrotask(()=>request.onsuccess());return request;
   }},
   async loadFixtureModule(){
    imports++;
    return {recordPlayStart:Object.assign(()=>assert.fail('non-durable handoff'),{
     batchOnlyProtocol:1,durable:async(slug,row)=>{receipts.push([slug,JSON.parse(JSON.stringify(row))]);return true;},
    })};
   },
   fetch:()=>assert.fail('unexpected network request'),
  };
  const settle=()=>new Promise(r=>setImmediate(r));
  vm.runInNewContext(source,sandbox);await settle();
  assert.equal(imports,0,'do not import for an unread game backup');
  assert.equal(reads,1);
  assert.equal(timers.size,1,'unread is not empty on a clean reload');
  available=mode.startsWith('restored');
  for(let wake=0;timers.size>0&&wake<4;wake++){
   const [id, timer]=timers.entries().next().value;timers.delete(id);now=timer.due;timer.fn();await settle();
  }
  assert.equal(timers.size,0,'local-only retries are bounded');
  if(mode==='restored receipt'){
   assert.deepEqual(receipts,[['galaxy_shark',{id:stable,startedAt:42,legacyOwned:true}]]);
   assert.equal(raw,undefined);
   assert.equal(imports,1);
  }else{
   assert.deepEqual(receipts,[]);
   assert.equal(imports,0);
   assert.equal(reads,mode==='blocked request'?1:available?2:3);
   if(conflicting)assert.ok(raw,'do not discard either unresolved receipt');
  }
 });
}
