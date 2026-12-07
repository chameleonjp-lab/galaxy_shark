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
 {name:'existing legacy localStorage fast path does not read IndexedDB',local:true,count:1},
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
   indexedDB:c.local?{open(){probes++;throw new Error('unexpected probe');}}:indexedDBFor(stores),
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
  assert.equal(imports,c.count);assert.equal(probes,0);assert.equal(requests,0);assert.equal(starts,0);
 });
}
