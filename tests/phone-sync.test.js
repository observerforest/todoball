import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhoneSync } from '../src/phone/sync.js';

const status = (changes = {}) => ({ supported: true, authorization: 'authorized', enabled: true, calendars: [], sources: [], pendingIds: [], managedReminders: [{ id: 'one', at: 9000 }], ...changes });
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

test('startup reads status without permission prompts; preview never calls native APIs', async () => {
  const calls = [];
  const invoke = async command => { calls.push(command); return status(); };
  const preview = createPhoneSync({ invoke, preview: true });
  await preview.initialize(); await preview.connect(); await preview.sync();
  assert.deepEqual(calls, []);
  const native = createPhoneSync({ invoke, preview: false });
  await native.initialize();
  assert.deepEqual(calls, ['apple_reminders_status']);
});

test('an optional native exception or malformed status cannot interrupt app startup observers', async () => {
  const sync = createPhoneSync({ preview: false, invoke: async () => ({ supported: true, authorization: null, calendars: null, sources: null, managedReminders: null, pendingIds: null, error: 'native_error' }) });
  let observed = 0;
  sync.subscribe(state => { state.calendars.map(item => item.title); observed++; });
  await sync.initialize();
  assert.equal(sync.snapshot().authorization, 'unavailable');
  assert.deepEqual(sync.snapshot().managedReminders, []);
  assert.equal(sync.snapshot().error, 'native_error');
  assert.equal(observed, 2);
});

test('only the exact successfully mirrored alarm suppresses the desktop alert; sync failure keeps existing proof', async () => {
  const sync = createPhoneSync({ preview: false, invoke: async command => {
    if (command === 'apple_reminders_sync') throw new Error('store unavailable');
    return status();
  } });
  await sync.initialize(); sync.setDataReady(true);
  assert.equal(sync.manages({ id: 'one', remindAt: 9000 }), true);
  assert.equal(sync.manages({ id: 'one', remindAt: 10000 }), false);
  await sync.sync();
  assert.equal(sync.manages({ id: 'one', remindAt: 9000 }), true);
  assert.equal(sync.snapshot().error, 'unavailable');
});

test('sync waits for task load, serializes work and coalesces changes into one follow-up', async () => {
  let release, active = 0, maxActive = 0;
  const calls = [];
  const sync = createPhoneSync({ preview: false, invoke: async command => {
    calls.push(command); active++; maxActive = Math.max(maxActive, active);
    if (command === 'apple_reminders_sync' && calls.filter(x => x === command).length === 1) await new Promise(resolve => { release = resolve; });
    active--; return status();
  } });
  await sync.initialize(); await sync.sync();
  assert.deepEqual(calls, ['apple_reminders_status']);
  sync.setDataReady(true); await nextTurn();
  for (let i = 0; i < 8; i++) void sync.sync();
  release(); await nextTurn(); await nextTurn();
  assert.equal(calls.filter(x => x === 'apple_reminders_sync').length, 2);
  assert.equal(maxActive, 1);
});

test('pause stops queued writes but retains exact alarm delegation; edited times fall back locally', async () => {
  let release;
  const calls = [];
  const sync = createPhoneSync({ preview: false, invoke: async command => {
    calls.push(command);
    if (command === 'apple_reminders_sync') await new Promise(resolve => { release = resolve; });
    return status({ enabled: command !== 'apple_reminders_pause' });
  } });
  await sync.initialize(); sync.setDataReady(true);
  const pending = sync.sync(); await nextTurn();
  const paused = sync.pause(); void sync.sync();
  release(); await Promise.all([pending, paused]);
  assert.equal(calls.filter(x => x === 'apple_reminders_sync').length, 1);
  assert.equal(sync.manages({ id: 'one', remindAt: 9000 }), true);
  assert.equal(sync.manages({ id: 'one', remindAt: 10000 }), false);
});

function clockFixture(error) {
  const calls = [], jobs = new Map();
  let now = 0, id = 0, reply = status({calendarId:'a',error});
  const sync = createPhoneSync({preview:false, now:()=>now,
    schedule(fn,ms){jobs.set(++id,{fn,at:now+ms});return id;},cancel(key){jobs.delete(key);},
    invoke:async (cmd,args)=>{
      if (cmd === 'apple_reminders_status') return status({calendarId:'a'});
      calls.push({cmd,args,now});
      return reply;
    },
  });
  return {sync, calls, jobs, reply(value){reply=value;}, async tick(time){
    now=time;
    for (const [key,job] of [...jobs]) if(job.at<=now){jobs.delete(key);job.fn();}
    await nextTurn(); await nextTurn();
  }};
}

test('rechecks only read at 30 and 120 seconds, with a two-call cap', async () => {
  for (const reason of ['fetch_timeout','fetch_failed','pending_read_only']) {
    const f=clockFixture(reason);
    await f.sync.initialize(); f.sync.setDataReady(true); await f.sync.sync();
    for (const t of [29000,30000,119000,120000,310000]) await f.tick(t);
    assert.deepEqual(f.calls.map(c=>[c.now,c.args?.retry]),[[0,false],[30000,true],[120000,true]]);
    assert.equal(f.jobs.size,0);
  }
});

test('sleep, revoke, pause, success, unavailable data and ambiguous writes stop rechecks', async () => {
  for (const outcome of ['sleep','revoke','pause','success','offline','save_failed','settings_write_failed','native_error']) {
    const f=clockFixture(outcome.includes('_')?outcome:'fetch_failed');
    await f.sync.initialize(); f.sync.setDataReady(true); await f.sync.sync();
    if(outcome==='offline')f.sync.setDataReady(false);
    if(outcome==='pause')await f.sync.pause();
    if(outcome==='revoke')f.reply(status({authorization:'denied'}));
    if(outcome==='success')f.reply(status({calendarId:'a'}));
    if(outcome!=='sleep')await f.tick(30000);
    await f.tick(outcome==='sleep'?300001:120000);
    assert.equal(f.calls.filter(c=>c.args?.retry).length,Number(['success','revoke'].includes(outcome)),outcome);
  }
});

test('enabling already syncs natively, and at due time only a fresh move is accepted',async () => {
  const f=clockFixture(null);
  await f.sync.initialize();f.sync.setDataReady(true);await f.sync.enable('a');
  assert.equal(f.calls.length,1);
  f.reply(status({calendarId:'a', movedReminders:[{id:'one',at:9000}]}));
  assert.deepEqual(await f.sync.checkMoved(),[{id:'one',at:9000}]);
  f.reply(status({calendarId:'a'}));
  assert.deepEqual(await f.sync.checkMoved(),[]);
  assert.equal(f.calls.at(-1).args.retry,true);
});

test('the first render cannot lose an overdue move to the startup sync',async ()=>{
  const {createMovedChecks}=await import('../src/phone/moved-checks.js');
  const calls=[];
  const sync=createPhoneSync({preview:false,invoke:async (command,args)=>{
    calls.push([command,args]);
    return status({calendarId:'a',movedReminders:args?.retry?[{id:'one',at:9000}]:[]});
  }});
  const check=createMovedChecks({check:()=>sync.checkMoved(),changed(){},now:()=>10000});
  const item={id:'one',remindAt:9000};
  await sync.initialize();sync.setDataReady(true);
  check.track([item]);
  await sync.sync();
  await nextTurn();
  assert.equal(check.confirmed(item),true);
  assert.equal(calls.filter(([,a])=>a?.retry).length,1);
});

test('cold-starting offline requires new ownership evidence before handing alarms to the desktop',async()=>{
  const calls=[];
  const sync=createPhoneSync({preview:false, invoke:async command=>{
    calls.push(command);
    if(calls.length===1)throw 'cloud_offline';
    return status({calendarId:'a'});
  }});
  await sync.initialize();
  sync.setDataReady(false);
  sync.setDataReady(true);
  assert.equal(sync.canSchedule?.(),false);
  await sync.sync();
  assert.equal(sync.canSchedule(),true);
  assert.equal(sync.manages({id:'one',remindAt:9000}),true);
  assert.deepEqual(calls,['apple_reminders_status','apple_reminders_status','apple_reminders_sync']);
});

test('a verified write and another pending phone item only recheck twice without a second normal sync',async()=>{
  const f=clockFixture(null);
  const waiting=status({calendarId:'a',pendingIds:['two'],error:'pending_read_only'});
  f.reply(waiting);
  await f.sync.initialize();f.sync.setDataReady(true);await f.sync.sync();
  assert.equal(f.sync.manages({id:'one',remindAt:9000}),true);
  await f.tick(30000);
  f.reply(status({calendarId:'a',managedReminders:[{id:'one',at:9000},{id:'two',at:15000}]}));
  await f.tick(120000);await f.tick(290000);
  assert.equal(f.sync.manages({id:'two',remindAt:15000}),true);
  assert.deepEqual(f.calls.map(c=>[c.cmd,c.now,c.args]),[
    ['apple_reminders_sync',0,{retry:false}],
    ['apple_reminders_sync',30000,{retry:true}],
    ['apple_reminders_sync',120000,{retry:true}],
  ]);
  assert.equal(f.jobs.size,0);
});

test('enabling or creating an Apple list cannot arm a read retry even for a malformed pending response',async()=>{
  for (const command of ['enable','createList']) {
    const f=clockFixture('pending_read_only');
    await f.sync.initialize();f.sync.setDataReady(true);
    await f.sync[command]('a');
    assert.equal(f.jobs.size,0);
    await f.tick(30000);await f.tick(120000);
    assert.equal(f.calls.length,1);
  }
});

test('switching Apple lists or receiving an ambiguous result ends the observation window',async()=>{
  for (const next of [{calendarId:'b',error:'pending_read_only'},{calendarId:'a',error:'native_error'}]) {
    const f=clockFixture('pending_read_only');
    await f.sync.initialize();f.sync.setDataReady(true);await f.sync.sync();
    f.reply(status(next));await f.tick(30000);await f.tick(120000);
    assert.deepEqual(f.calls.map(c=>c.args.retry),[false,true]);
  }
});

test('a duplicate leaves an independently verified move visible without arming retries', async () => {
  const f = clockFixture('duplicate_reminder');
  await f.sync.initialize(); f.sync.setDataReady(true); await f.sync.sync();
  const moved = { id: 'two', at: 15000 };
  const partial = { calendarId: 'a', error: 'duplicate_reminder', movedReminders: [moved],
    managedReminders: [{ id: 'one', at: 9000 }, moved] };
  f.reply(status(partial));
  assert.deepEqual(await f.sync.checkMoved(), [moved]);
  assert.equal(f.sync.snapshot().error, 'duplicate_reminder');
  assert.equal(f.sync.manages({ id: 'two', remindAt: 15000 }), true);
  assert.equal(f.jobs.size, 0);
  assert.deepEqual(f.calls.map(c => c.args.retry), [false, true]);
  f.reply(status({ ...partial, movedReminders: [{ ...moved, at: 15001 }] }));
  assert.deepEqual(await f.sync.checkMoved(), []);
  for (const error of ['save_failed', 'native_error', 'data_conflict']) {
    f.reply(status({ ...partial, error }));
    assert.deepEqual(await f.sync.checkMoved(), []);
  }
});

test('a separate pending phone item still gets two bounded read-only checks next to a duplicate', async () => {
  const waiting = status({ calendarId: 'a', error: 'duplicate_reminder', pendingIds: ['two'] });
  const f = clockFixture(null);
  f.reply(waiting);
  await f.sync.initialize(); f.sync.setDataReady(true); await f.sync.sync();
  await f.tick(30000);
  f.reply({ ...waiting, pendingIds: [], managedReminders: [{ id: 'two', at: 15000 }] });
  await f.tick(120000); await f.tick(310000);
  assert.deepEqual(f.calls.map(c => [c.now, c.args.retry]), [[0, false], [30000, true], [120000, true]]);
  assert.equal(f.sync.manages({ id: 'two', remindAt: 15000 }), true);
  assert.equal(f.sync.snapshot().error, 'duplicate_reminder');
  assert.equal(f.jobs.size, 0);

  for (const stop of [{ pendingIds: [] }, { error: 'save_failed' }, { error: 'native_error' }, { calendarId: 'b' }]) {
    const g = clockFixture(null);
    g.reply(waiting);
    await g.sync.initialize(); g.sync.setDataReady(true); await g.sync.sync();
    g.reply({ ...waiting, ...stop }); await g.tick(30000); await g.tick(120000);
    assert.deepEqual(g.calls.map(c => c.args.retry), [false, true]);
  }
});
