import test from 'node:test';
import assert from 'node:assert/strict';
import { newItem } from '../src/core.js';
import { createTaskRepository } from '../src/storage/task-repository.js';
import { createTaskLifecycle } from '../src/storage/task-lifecycle.js';

function fixture({ readError, writeError } = {}) {
  const state = { data: { version: 1, items: [] }, pending: [], calls: [], saves: 0 };
  const invoke = async (cmd, args) => {
    state.calls.push(cmd);
    if (cmd === 'read_text') {
      if (readError) throw readError;
      return JSON.stringify(state.data);
    }
    if (cmd === 'write_data_if_unchanged' && writeError) throw writeError;
    if (cmd === 'save_pending_capture') state.pending.push(args.item);
  };
  state.repo = createTaskRepository({ invoke, getData: () => state.data, setData: data => { state.data = data; },
    onSaved: () => state.saves++, onQueued: () => state.queued = true });
  return state;
}

test('a new capture on a confirmed offline cloud stays out of normal task data', async () => {
  const item = newItem({text:'Milk'});
  const state = fixture({readError:'cloud_offline'});
  await state.repo.add(item);
  assert.deepEqual(state.pending, [item]);
  assert.equal(state.queued, true);
  assert.equal(state.saves, 0);
  assert.deepEqual(state.data.items, []);
  assert.deepEqual(state.calls, ['read_text', 'save_pending_capture']);
});

test('an unknown outcome, corrupt library, or unresolved choice cannot create an offline copy', async () => {
  for (const options of [{writeError:'cloud_offline'}, {writeError:'file_not_ready'}, {readError:'storage_choice_required'}, {readError:'data_directory_unavailable'}, {readError:'task_schema_newer'}, {readError:'file_not_ready'}]) {
    const state = fixture(options);
    await assert.rejects(state.repo.add(newItem({text:'Milk'})));
    assert.deepEqual(state.pending, []);
  }
});

test('cloud availability has a watcher and does not start a recurring save retry', async () => {
  let online = false, retries = 0, ready = 0;
  const data = {version:1,items:[]};
  const lifecycle = createTaskLifecycle({
    repository: { async read() { if (!online) throw 'cloud_offline'; return {data}; }, async flush() {} },
    getData: () => data, setData: () => {}, readLegacy: () => null, clearLegacy() {},
    schedule: () => ++retries, onReady: () => ready++,
  });
  assert.equal(await lifecycle.start(), false);
  assert.equal(retries, 0);
  online = true;
  assert.equal(await lifecycle.reload(), true);
  assert.equal(ready, 1);
});

test('recovery processes a snapshot once, preserves tombstones and stops at the first conflict', async () => {
  const { createPendingSync } = await import('../src/storage/pending-sync.js');
  const items = ['one','two','three'].map(id => ({...newItem({text:id}), id}));
  const actual = {version:1, items:[{...items[1],deleted:true,updatedAt:1}]};
  const calls = [];
  const invoke = async (cmd,args) => {
    if (cmd === 'read_pending_captures') return items;
    if (cmd === 'read_text') return JSON.stringify(actual);
    if (cmd === 'ack_pending_capture') {
      calls.push(args.item.id);
      assert.equal(args.expected,JSON.stringify(actual));
      actual.items.push(args.item);
    }
  };
  const sync = createPendingSync({invoke,changed() {}});
  await Promise.all([sync.start(), sync.start()]);
  assert.deepEqual(calls,['one']);
  assert.equal(sync.snapshot().failed,true);
  assert.deepEqual(sync.snapshot().items.map(item=>item.id),['two','three']);
});

test('an interrupted acknowledgement is retained until a manual or later recovery check', async () => {
  const { createPendingSync } = await import('../src/storage/pending-sync.js');
  const items = [newItem({text:'Milk'})];
  const doc = {version:1,items:[]};
  let calls = 0;
  const invoke = async cmd => {
    if (cmd === 'read_pending_captures') return items;
    if (cmd === 'read_text') return JSON.stringify(doc);
    if (cmd === 'ack_pending_capture' && ++calls === 1) {doc.items.push(items[0]); throw 'lost';}
  };
  const sync = createPendingSync({invoke,changed() {}});
  assert.equal(await sync.start(),false);
  assert.equal(calls,1);
  assert.equal(sync.snapshot().items.length,1);
  assert.equal(await sync.start(),true);
  assert.equal(doc.items.length,1);
  assert.equal(sync.snapshot().items.length,0);
});

test('future versions, duplicate identities and a missed deadline do not authorize any acknowledgement', async () => {
  const { createPendingSync } = await import('../src/storage/pending-sync.js');
  const item=newItem({text:'Milk'});
  for(const [doc,slow] of [[{version:2,items:[]},false],[{version:1,items:[item,item]},false],[{version:1,items:[]},true]]){
    let writes=0, clock=0;
    const sync=createPendingSync({now:()=>clock, changed() {}, invoke:async cmd=>{
      if(cmd==='read_pending_captures')return [item];
      if(cmd==='read_text'){if(slow)clock=31000;return JSON.stringify(doc);}
      if(cmd==='ack_pending_capture')writes++;
    }});
    assert.equal(await sync.start(),false);
    assert.equal(writes,0);
  }
});

test('recovering at the same path does not copy yesterday’s cached list into another account',async()=>{
  let raw = JSON.stringify({version:1,items:[newItem({text:'old account'})]}), online=true;
  let data = {version:1,items:[]};
  const getData=()=>data, setData=value=>{data=value;};
  const repository=createTaskRepository({getData,setData,invoke:async(cmd,args)=>{
    if(!online)throw 'cloud_offline';
    if(cmd==='read_text')return raw;
    if(cmd==='write_data_if_unchanged')raw=args.json;
  }});
  const lifecycle=createTaskLifecycle({repository,getData,setData,readLegacy:()=>null,clearLegacy(){}});
  await lifecycle.start();
  online=false;
  assert.equal(await lifecycle.reload(),false);
  online=true;
  raw=JSON.stringify({version:1,items:[newItem({text:'new account'})]});
  assert.equal(await lifecycle.reload(),true);
  await repository.add(newItem({text:'added later'}));
  assert.deepEqual(JSON.parse(raw).items.map(item=>item.text),['new account','added later']);
});

test('delayed offline preview does not block typing another capture', async t=>{
  const { createSourceController } = await import('../src/storage/source-controller.js');
  const old = globalThis.document;
  const element=()=>({append(){},addEventListener(){},setAttribute(){},replaceChildren(){},classList:{toggle(){}}});
  globalThis.document={createElement:element,createTextNode:text=>text};
  t.after(()=>{globalThis.document=old;});
  let disabled, hold=false, entries=[];
  const delayed=Promise.withResolvers();
  const controller=createSourceController({root:element(),base:element(),enabled:true,ready:()=>false,locked:()=>false,
    refresh:()=>{disabled=controller.busy();},
    invoke:async(cmd,args)=>{
      if(cmd==='storage_source_status')return 'offline';
      if(cmd==='read_pending_captures'){if(hold)await delayed.promise;return entries;}
      if(cmd==='save_pending_capture')entries.push(args.item);
    },
  });
  controller.observe(false,'cloud_offline');
  await new Promise(resolve=>setImmediate(resolve));
  hold=true;
  const saving=controller.save(newItem({text:'first'}));
  await new Promise(resolve=>setImmediate(resolve));
  delayed.resolve();
  await saving;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(disabled,false);
  assert.equal(await controller.save(newItem({text:'second'})),true);
  assert.equal(entries.length,2);
});

test('one sync gesture has one commit pass on recovery, even across a transient placeholder', async t=>{
  const {createSourceController}=await import('../src/storage/source-controller.js');
  const old=globalThis.document;
  const node=()=>({append(){},addEventListener(){},setAttribute(){},replaceChildren(){},classList:{toggle(){}}});
  globalThis.document={createElement:node,createTextNode:text=>text};
  t.after(()=>{globalThis.document=old;});
  for(const placeholder of [false,true]) {
    let online=false, writes=0;
    const item=newItem({text:'kept'});
    const controller=createSourceController({root:node(),base:node(),enabled:true,ready:()=>online,locked:()=>false,
      refresh(){},invoke:async cmd=>{
        if(cmd==='storage_source_status')return online?'icloud':'offline';
        if(cmd==='read_pending_captures')return [item];
        if(cmd==='read_text')return '{"version":1,"items":[]}';
        if(cmd==='ack_pending_capture'){writes++;throw 'view_write_failed';}
      }});
    controller.observe(false,'cloud_offline');
    await new Promise(resolve=>setImmediate(resolve));
    if(placeholder) controller.observe(false,'data_not_ready');
    online=true;
    controller.observe(true);
    if(!placeholder)await controller.manual();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(writes,1);
  }
});

test('a list replaced between watcher ticks never gets the previous cached list',async()=>{
  let raw=JSON.stringify({version:1,items:[newItem({text:'old account'})]});
  let data={version:1,items:[]};
  const getData=()=>data,setData=value=>{data=value;};
  const repository=createTaskRepository({getData,setData,invoke:async(cmd,args)=>{
    if(cmd==='read_text')return raw;
    if(cmd==='write_data_if_unchanged')raw=args.json;
  }});
  const lifecycle=createTaskLifecycle({repository,getData,setData,readLegacy:()=>null,clearLegacy(){}});
  await lifecycle.start();
  raw=JSON.stringify({version:1,items:[newItem({text:'new account'})]});
  await lifecycle.reload();
  await repository.add(newItem({text:'added later'}));
  assert.deepEqual(JSON.parse(raw).items.map(item=>item.text),['new account','added later']);
});

test('an offline preview finishing after recovery cannot consume the only commit pass', async()=>{
  const {createPendingSync}=await import('../src/storage/pending-sync.js');
  let acks=0, reads=0;
  const item=newItem({text:'Milk'}), delayed=Promise.withResolvers();
  const sync=createPendingSync({changed(){},invoke:async cmd=>{
    if(cmd==='read_pending_captures'){if(++reads===1)await delayed.promise;return [item];}
    if(cmd==='read_text')return '{"version":1,"items":[]}';
    if(cmd==='ack_pending_capture')acks++;
  }});
  const preview=sync.inspect(), commit=sync.start();
  delayed.resolve();await Promise.all([preview,commit]);
  assert.equal(acks,1);
});

test('failed offline submission blocks exit until a retry or an explicit discard', async t=>{
  const { createSourceController } = await import('../src/storage/source-controller.js');
  const old=globalThis.document;
  const element=()=>({append(){},addEventListener(){},setAttribute(){},replaceChildren(){},classList:{toggle(){}}});
  globalThis.document={createElement:element,createTextNode:text=>text};
  t.after(()=>{globalThis.document=old;});
  const view=createSourceController({root:element(),base:element(),enabled:true,ready:()=>false,locked:()=>false,refresh(){},
    invoke:async cmd=>{
      if(cmd==='storage_source_status')return 'offline';
      if(cmd==='read_pending_captures')return [];
      if(cmd==='save_pending_capture')throw Error('disk full');
    }});
  view.observe(false,'cloud_offline');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(await view.save(newItem({text:'Milk'})),false);
  await assert.rejects(view.settle(),/unsaved_work/);
  view.discardDraft();
  await view.settle();
});

test('a stale status, interrupted recovery or status read failure never consumes the first online pass',async t=>{
  const {createSourceController}=await import('../src/storage/source-controller.js');
  const old=globalThis.document;
  const node=()=>({append(){},addEventListener(){},setAttribute(){},replaceChildren(){},classList:{toggle(){}}});
  globalThis.document={createElement:node,createTextNode:text=>text};
  t.after(()=>{globalThis.document=old;});
  for(const failure of ['offline','interrupted','rejected']) {
    const tick=()=>new Promise(resolve=>setImmediate(resolve));
    const delayed=Promise.withResolvers();
    let online=false, acks=0, stable=false;
    const item=newItem({text:'Offline'});
    const controller=createSourceController({root:node(),base:node(),enabled:true,ready:()=>online,locked:()=>false,
      refresh(){},invoke:async cmd=>{
        if(cmd==='storage_source_status') {
          if(stable)return 'icloud';
          if(!online || failure==='offline')return 'offline';
          if(failure==='rejected')throw Error('retry later');
          return delayed.promise;
        }
        if(cmd==='read_pending_captures')return [item];
        if(cmd==='read_text')return '{"version":1,"items":[]}';
        if(cmd==='ack_pending_capture')acks++;
      }});
    controller.observe(false,'cloud_offline');await tick();
    online=true;controller.observe(true);await tick();
    if(failure==='interrupted'){controller.observe(false,'data_not_ready');delayed.resolve('icloud');await tick();}
    stable=true;controller.observe(true);await tick();
    assert.equal(acks,1,failure);
    assert.equal(controller.offline(),false);
  }
});

test('a lost response keeps the very same draft identity across manual retry',async t=>{
  const {createSourceController}=await import('../src/storage/source-controller.js');
  const old=globalThis.document;
  const node=()=>({append(){},addEventListener(){},setAttribute(){},replaceChildren(){},classList:{toggle(){}}});
  globalThis.document={createElement:node,createTextNode:text=>text};
  t.after(()=>{globalThis.document=old;});
  const seen=[];
  const controller=createSourceController({root:node(),base:node(),enabled:true,ready:()=>true,locked:()=>false,
    refresh(){},submit:async item=>{seen.push(item);if(seen.length===1)throw 'lost';}});
  assert.equal(await controller.save(newItem({text:'Milk'}),'Milk'),false);
  assert.equal(await controller.save(newItem({text:'Milk'}),'Milk'),true);
  assert.equal(seen[0],seen[1]);
  await controller.settle();
});

test('explicitly clearing a failed main draft removes its save barrier even with the library locked', async()=>{
  const {readFileSync}=await import('node:fs');
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  assert.match(main,/clear\(\)\s*\{[^}]*input\.value = '';[^}]*sources\.discardDraft\(\)/);
});

test('unresolved edits stay in memory when a different library appears and the UI explains why writes stopped',async()=>{
  const {renderStorageStatus}=await import('../src/storage/status.js');
  const one=newItem({text:'Old list'});
  let data={version:1,items:[]}, raw=JSON.stringify({version:1,items:[one]}), writes=0, reason;
  const repository=createTaskRepository({getData:()=>data,setData:d=>data=d,onUnavailable:e=>reason=e,invoke:async cmd=>{
    if(cmd==='read_text')return raw;
    if(cmd==='write_data_if_unchanged'){writes++;throw 'cloud_offline';}
  }});
  data=(await repository.read()).data;
  data.items[0].text='changed';
  data.items[0].updatedAt++;
  await assert.rejects(repository.save());
  raw=JSON.stringify({version:1,items:[newItem({text:'Other list'})]});
  await assert.rejects(repository.flush(),/cloud_edit_conflict/);
  assert.equal(writes,1);
  assert.equal(data.items[0].text,'changed');
  const root={};
  renderStorageStatus({root,pages:[],input:{},ready:false,pending:true,reason,translate:key=>key});
  assert.equal(root.textContent,'storageEditConflict');
});
