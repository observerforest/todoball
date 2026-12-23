import test from 'node:test';
import assert from 'node:assert/strict';
import { createMovedChecks } from '../src/phone/moved-checks.js';
const item = {id:'one',text:'Milk',remindAt:3000,status:'todo'};
const moved = [{id:'one',at:3000}];

test('check once when due, never trust an earlier move after a deletion', async () => {
  for(const actual of [moved,[],[{id:'one',at:2000}]]){
    let calls=0, wake, now=0;
    const checks=createMovedChecks({
      check:async()=>{calls++;return actual;},changed(){},now:()=>now,
      schedule(fn,ms){wake=fn;assert.equal(ms,3000);return 1;},cancel(){},
    });
    checks.track([item]);
    assert.equal(checks.confirmed(item),false);
    now=3100;
    await wake(); checks.track([item]); checks.track([item]);
    assert.equal(checks.confirmed(item),actual===moved);
    assert.equal(calls,1);
  }
});
test('a new deadline or cleared task invalidates an in-flight reply', async () => {
  let finish;
  const checks=createMovedChecks({check:()=>new Promise(resolve=>{finish=resolve;}),changed(){},now:()=>9000});
  checks.track([item]);
  checks.track([]);
  finish(moved);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(checks.confirmed(item),false);
});
