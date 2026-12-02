import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('native quick capture does not borrow the main window for all-Spaces presentation', () => {
  const source = readFileSync(new URL('../src-tauri/src/capture/mod.rs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /get_webview_window\("main"\)/, 'the ball must never acquire the capture window collection behavior');
  assert.match(source, /surface::window\(&?app\)/);
  assert.doesNotMatch(source, /shell::set_ghost/);
});
