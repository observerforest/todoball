import test from 'node:test';
import assert from 'node:assert/strict';
import { isLegalNotice } from '../src/about/legal-notice.js';

const sample = {
  version: '2028-02-29', important: false, title: 'Test', summary: 'Sample',
  sections: [{ title: 'A', paragraphs: ['<a>link</a>'] }, { title: 'B', items: ['One'] }],
};

test('untrusted cached and incoming notices must match the same bounded plain text contract', () => {
  assert.equal(isLegalNotice(sample), true);
  for (const change of [
    { version: '2027-02-29' }, { version: '2028-2-01' }, { version: '0000-01-01' },
    { important: 1 }, { title: ' ' }, { summary: 'x'.repeat(4097) }, { url: 'other' },
    { sections: [] }, { sections: [null] }, { sections: [{ title: 'Title', items: [] }] },
    { sections: [{ title: 'X', items: ['item'], paragraphs: ['paragraph'] }] },
    { sections: [{ title: 'X', items: [false] }] }, { sections: [{ title: 'X', items: ['item'], action: 'ignore' }] },
    { sections: [{ title: 'X', paragraphs: Array(32).fill('好'.repeat(700)) }] },
  ]) assert.equal(isLegalNotice({ ...sample, ...change }), false);
  assert.equal(isLegalNotice(null), false);
});
