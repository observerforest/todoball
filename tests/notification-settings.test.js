import test from 'node:test';
import assert from 'node:assert/strict';
import { createNotificationSettings } from '../src/notifications/controller.js';

const permission = (authorization, extras = {}) => ({ authorization, alerts: null, sound: null,
  canOpenSettings: true, platform: 'macos', ...extras });

test('reading or refreshing settings never requests permission; only an explicit action does', async () => {
  const calls = [];
  const settings = createNotificationSettings({ preview: false, async invoke(command) {
    calls.push(command);
    return permission(command === 'request_desktop_notification_permission' ? 'authorized' : 'notDetermined');
  } });
  await settings.refresh();
  await settings.refresh();
  assert.deepEqual(calls, ['desktop_notification_status', 'desktop_notification_status']);
  assert.equal(settings.snapshot().authorization, 'notDetermined');
  await settings.activate();
  assert.equal(calls.at(-1), 'request_desktop_notification_permission');
  assert.equal(settings.snapshot().authorization, 'authorized');
});

test('denied permission opens system settings without claiming that permission changed', async () => {
  let status = 'denied';
  const calls = [];
  const settings = createNotificationSettings({ preview: false, async invoke(command) {
    calls.push(command);
    if (command === 'desktop_notification_status') return permission(status);
  } });
  await settings.refresh();
  await settings.activate();
  assert.deepEqual(calls, ['desktop_notification_status', 'open_desktop_notification_settings']);
  assert.equal(settings.snapshot().authorization, 'denied');
  status = 'authorized';
  await settings.refresh();
  assert.equal(settings.snapshot().authorization, 'authorized');
});

test('denying the authorization prompt routes later actions to system settings', async () => {
  const calls = [];
  const settings = createNotificationSettings({ preview: false, async invoke(command) {
    calls.push(command);
    return permission(command === 'desktop_notification_status' ? 'notDetermined' : 'denied');
  } });
  await settings.refresh();
  await settings.activate();
  await settings.activate();
  assert.deepEqual(calls, ['desktop_notification_status', 'request_desktop_notification_permission', 'open_desktop_notification_settings']);
});

test('a pending authorization cannot be duplicated or overwritten by a focus refresh', async () => {
  let finish;
  const calls = [];
  const settings = createNotificationSettings({ preview: false, async invoke(command) {
    calls.push(command);
    if (command === 'desktop_notification_status') return permission('notDetermined');
    return new Promise(resolve => { finish = resolve; });
  } });
  await settings.refresh();
  const pending = settings.activate();
  assert.equal(settings.snapshot().busy, true);
  assert.equal(await settings.activate(), false);
  assert.equal(await settings.refresh(), false);
  finish(permission('authorized'));
  assert.equal(await pending, true);
  assert.equal(settings.snapshot().busy, false);
  assert.equal(calls.length, 2);
});

test('failed or malformed status reads clear stale authorization and preserve the settings route', async () => {
  let result = permission('authorized');
  const settings = createNotificationSettings({ preview: false, async invoke(command) {
    if (command === 'open_desktop_notification_settings') return;
    if (result instanceof Error) throw result;
    return result;
  } });
  await settings.refresh();
  for (const bad of [permission('definitely-on'), null, { authorization: 'authorized' }, new Error('native unavailable')]) {
    result = bad;
    assert.equal(await settings.refresh(), false);
    assert.equal(settings.snapshot().authorization, 'unknown');
    assert.equal(settings.snapshot().error, 'notificationReadError');
    assert.equal(await settings.activate(), true);
  }
});

test('request failure is visible and does not report successful authorization', async () => {
  const settings = createNotificationSettings({ preview: false, async invoke(command) {
    if (command === 'desktop_notification_status') return permission('notDetermined');
    throw new Error('authorization_timeout');
  } });
  await settings.refresh();
  assert.equal(await settings.activate(), false);
  assert.equal(settings.snapshot().authorization, 'unknown');
  assert.equal(settings.snapshot().error, 'notificationRequestError');
  assert.equal(settings.snapshot().busy, false);
});

test('settings-launch errors retain known permission and are surfaced for manual recovery', async () => {
  const settings = createNotificationSettings({ preview: false, async invoke(command) {
    if (command === 'desktop_notification_status') return permission('denied');
    throw new Error('no settings handler');
  } });
  await settings.refresh();
  assert.equal(await settings.activate(), false);
  assert.equal(settings.snapshot().authorization, 'denied');
  assert.equal(settings.snapshot().error, 'notificationOpenError');
});

test('quiet notifications and unknown Windows settings retain their actual state', async () => {
  const mac = createNotificationSettings({ preview: false, invoke: async () => permission('authorized', { alerts: false, sound: false }) });
  await mac.refresh();
  assert.equal(mac.snapshot().alerts, false);
  assert.equal(mac.snapshot().sound, false);
  const win = createNotificationSettings({ preview: false, invoke: async () => permission('unknown', { platform: 'windows' }) });
  await win.refresh();
  assert.equal(win.snapshot().authorization, 'unknown');
  assert.equal(win.snapshot().canOpenSettings, true);
});

test('browser preview and unsupported platforms cannot request OS permissions', async () => {
  const preview = createNotificationSettings({ preview: true, invoke() { assert.fail('preview touched native bridge'); } });
  assert.equal(await preview.refresh(), false);
  assert.equal(await preview.activate(), false);
  const calls = [];
  const other = createNotificationSettings({ preview: false, async invoke(command) {
    calls.push(command);
    return permission('unsupported', { platform: 'other', canOpenSettings: false });
  } });
  await other.refresh();
  assert.equal(await other.activate(), false);
  assert.deepEqual(calls, ['desktop_notification_status']);
});
