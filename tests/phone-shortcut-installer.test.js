import test from 'node:test';
import assert from 'node:assert/strict';
import { createShortcutInstaller } from '../src/phone/shortcut-installer.js';

test('startup prepares once per language, coalesces requests and never writes in browser preview', async () => {
  const calls = [];
  const invoke = async (command, args) => { calls.push([command, args.language]); return { icloud: true, path: '/test/shortcut' }; };
  const preview = createShortcutInstaller({ invoke, preview: true });
  await preview.ensure('zh'); await preview.download('zh');
  assert.deepEqual(calls, []);
  const installer = createShortcutInstaller({ invoke, preview: false });
  await Promise.all([installer.ensure('zh'), installer.ensure('zh')]);
  await installer.ensure('zh'); await installer.ensure('en');
  assert.deepEqual(calls, [['prepare_phone_shortcut', 'zh'], ['prepare_phone_shortcut', 'en']]);
  assert.equal(installer.snapshot('zh').phase, 'cloud');
});

test('unavailable iCloud does not write Downloads automatically; saving there requires an explicit action', async () => {
  const calls = [];
  const installer = createShortcutInstaller({ preview: false, invoke: async command => {
    calls.push(command);
    return { icloud: false, path: command === 'export_phone_shortcut' ? '/Downloads/TodoBall/capture.shortcut' : null };
  } });
  await installer.ensure('zh');
  assert.equal(installer.snapshot('zh').phase, 'local');
  assert.deepEqual(calls, ['prepare_phone_shortcut']);
  await installer.download('zh');
  assert.equal(installer.snapshot('zh').phase, 'downloaded');
});

test('setup failure is visible without rejecting startup or silently retrying; explicit retry can recover', async () => {
  let calls = 0;
  const installer = createShortcutInstaller({ preview: false, invoke: async () => {
    if (++calls === 1) throw 'shortcut_exists';
    return { icloud: true, path: '/test/capture.shortcut' };
  } });
  await installer.ensure('zh');
  assert.equal(installer.snapshot('zh').phase, 'conflict');
  await installer.ensure('zh'); assert.equal(calls, 1);
  await installer.retry('zh');
  assert.equal(installer.snapshot('zh').phase, 'cloud');
});

test('a failed save or malformed ready response cannot be shown as a prepared shortcut', async () => {
  const installer = createShortcutInstaller({ preview: false, invoke: async () => ({ icloud: true, path: null }) });
  await installer.ensure('zh');
  assert.equal(installer.snapshot('zh').phase, 'error');
});

test('only a successful iCloud replacement requests re-adding shortcuts on the phone', async () => {
  let result = { icloud: true, path: '/fixture/capture.shortcut', updated: true };
  const installer = createShortcutInstaller({ preview: false, invoke: async () => result });
  await installer.ensure('en');
  assert.equal(installer.snapshot('en').phase, 'updated');
  assert.equal(installer.snapshot('zh').phase, 'idle');
  result = { ...result, updated: false };
  await installer.retry('en');
  assert.equal(installer.snapshot('en').phase, 'cloud');
  result = { ...result, updated: 'false' };
  await installer.retry('en');
  assert.equal(installer.snapshot('en').phase, 'error');
  result = { ...result, icloud: false, updated: true };
  await installer.download('en');
  assert.equal(installer.snapshot('en').phase, 'error');
});

test('a partial iCloud update keeps both the failure and the re-add notice', async () => {
  for (const [error,phase] of [['shortcut_exists:updated','conflict'],['shortcut_prepare_failed:updated','error']]) {
    const installer = createShortcutInstaller({ preview:false, invoke:async () => { throw error; } });
    await installer.ensure('zh');
    assert.equal(installer.snapshot('zh').phase,phase);
    assert.equal(installer.snapshot('zh').updated,true);
  }
});
