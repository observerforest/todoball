import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { checkDomSinks, checkMarkup } from '../scripts/security/check-dom-sinks.mjs';

const root = new URL('../', import.meta.url);
const config = JSON.parse(await readFile(new URL('src-tauri/tauri.conf.json', root), 'utf8'));
const csp = config.app.security.csp;

test('desktop CSP blocks remote/inline scripts, frames and forms while permitting local styles and Tauri IPC', () => {
  assert.equal(typeof csp, 'string');
  const directives = new Map(csp.split(';').filter(part => part.trim()).map(part => {
    const [name, ...sources] = part.trim().split(/\s+/); return [name, sources];
  }));
  assert.deepEqual(directives.get('default-src'), ["'self'"]);
  assert.deepEqual(directives.get('script-src'), ["'self'"]);
  assert.deepEqual(directives.get('connect-src'), ["'self'", 'ipc:', 'http://ipc.localhost']);
  for (const name of ['object-src', 'base-uri', 'frame-src', 'form-action']) assert.deepEqual(directives.get(name), ["'none'"]);
  assert.ok(directives.get('style-src').includes("'unsafe-inline'"), 'sizing and positioning use inline styles');
  assert.ok(directives.get('img-src').includes('data:'), 'checkbox and select SVG masks use data URLs');
  assert.notEqual(config.app.security.dangerousDisableAssetCspModification, true, 'Tauri must inject bridge hashes/nonces');
});

test('DOM policy distinguishes text rendering and static markup from injection, even with escaped property names', () => {
  assert.deepEqual(checkDomSinks('node.textContent = task.text; node.innerHTML = `<div class="empty"></div>`;'), []);
  for (const source of [
    'node.innerHTML = task.text;',
    'node["innerHTML"] = `<p>${task.text}</p>`;',
    'node["inner" + "HTML"] = task.text;',
    'node["\\u0069nnerHTML"] = task.text;',
    'node.outerHTML += text;',
    'node.srcdoc = "<p>text</p>";',
    'node.insertAdjacentHTML("beforeend", task.text);',
    'new DOMParser().parseFromString(task.text, "text/html");',
    'node.setHTMLUnsafe(task.text);',
    'document.write(task.text);',
    'eval(task.text);',
    'new Function(task.text);',
    'node.innerHTML = `<svg onload="alert(1)"></svg>`;',
    'node.innerHTML = `<a href="java&#x73;cript:alert(1)">run</a>`;',
    'node.innerHTML = `<template><img src="x" onerror="alert(1)"></template>`;',
  ]) assert.notDeepEqual(checkDomSinks(source), [], source);
  assert.deepEqual(checkMarkup('<script type="module" src="main.js"></script>', { document: true }), []);
  assert.notDeepEqual(checkMarkup('<script>alert(1)</script>', { document: true }), []);
  assert.notDeepEqual(checkMarkup('<script src="https://example.com/code.js"></script>', { document: true }), []);
});

test('all shipped frontend modules and HTML satisfy the DOM rendering policy', async () => {
  const violations = [];
  async function scan(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
      if (entry.isDirectory()) await scan(url);
      else if (/\.(?:js|html)$/.test(entry.name)) {
        const source = await readFile(url, 'utf8');
        const errors = entry.name.endsWith('.js') ? checkDomSinks(source) : checkMarkup(source, { document: true });
        violations.push(...errors.map(error => `${url.pathname}: ${error}`));
      }
    }
  }
  await scan(new URL('src/', root));
  assert.deepEqual(violations, []);
});

test('browser preview serves the same CSP as the desktop configuration', { timeout: 10000 }, async t => {
  const child = spawn(process.execPath, ['scripts/preview.mjs'], { cwd: root, env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', value => { stderr += value; });
  const lines = createInterface({ input: child.stdout });
  t.after(async () => {
    lines.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
  });
  const [line] = await Promise.race([
    once(lines, 'line'),
    once(child, 'exit').then(() => { throw new Error(`Preview exited before serving: ${stderr}`); }),
  ]);
  const address = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(address, line);
  for (const route of ['/', '/main.js', '/style.css']) {
    const response = await fetch(`${address}${route}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-security-policy'), csp);
    await response.text();
  }
});
