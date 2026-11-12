import test from 'node:test';
import assert from 'node:assert/strict';
import { fullProtocolText } from '../src/protocol/content.js';
import { connectionGuide } from '../src/protocol/connection-guide.js';

test('both languages require a version check before tasks and a full read when contents are forgotten', () => {
  for (const language of ['zh', 'en']) {
    const text = fullProtocolText(language, 'Fixture notes');
    assert.match(text, /known_content_version/);
    assert.match(text, /content_version/);
    assert.match(text, /unchanged/);
    assert.match(text, language === 'zh' ? /每次读写事项前/ : /Before each item read or write/);
    assert.match(text, language === 'zh' ? /忘记/ : /forgotten/);
    const guide = connectionGuide(language, { preview: true });
    assert.match(guide, /known_content_version/);
  }
});
