import test from 'node:test';
import assert from 'node:assert/strict';
import { getLanguage, setLanguage, t } from '../src/i18n/index.js';
import { messages } from '../src/i18n/messages.js';
import { formatWhen } from '../src/core.js';
import { initialTimers, changeClock, countdownReminder } from '../src/timer/model.js';
import { timerPresentation } from '../src/timer/presentation.js';

test('both languages cover every interface label and interpolation', () => {
  assert.deepEqual(Object.keys(messages.en).sort(), Object.keys(messages.zh).sort());
  for (const key of Object.keys(messages.zh)) {
    assert.ok(messages.en[key].trim());
    assert.deepEqual(messages.en[key].match(/\{\w+\}/g), messages.zh[key].match(/\{\w+\}/g), key);
  }
});

test('switching language changes timer presentation without restarting or changing its reminder', () => {
  const state = changeClock(initialTimers(), 'countdown', 'start', 1000, 'countdown:language-test');
  const before = JSON.stringify(state);
  try {
    setLanguage('en');
    assert.equal(getLanguage(), 'en');
    assert.equal(t('clearReminder'), 'Clear reminder');
    assert.equal(timerPresentation(state, 2000).caption, 'DOWN');
    assert.match(countdownReminder(state, getLanguage()).text, /Countdown finished/);
    setLanguage('zh');
    assert.equal(timerPresentation(state, 2000).caption, '倒计时');
    assert.equal(JSON.stringify(state), before);
    assert.equal(countdownReminder(state, 'en').at, countdownReminder(state, 'zh').at);
  } finally { setLanguage('zh'); }
});

test('localized reminder dates retain the same local calendar day and time', () => {
  const now = new Date(2026, 10, 7, 10).getTime();
  const tomorrow = new Date(2026, 10, 8, 15, 30).getTime();
  assert.equal(formatWhen(tomorrow, now), '明天 15:30');
  assert.equal(formatWhen(tomorrow, now, 'en'), 'Tomorrow 15:30');
});
