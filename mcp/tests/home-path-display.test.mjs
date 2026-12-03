import test from 'node:test';
import assert from 'node:assert/strict';
import { homePathDisplay } from '../tool-display.mjs';

test('abbreviates complete home prefixes in lists, prose and quoted errors', () => {
  const home = '/Volumes/Fixture Disk/人员 [fixture].one';
  const display = homePathDisplay(home);
  assert.equal(display(home), '~');
  assert.equal(display(`数据文件：${home}/清单/任务`), '数据文件：~/清单/任务');
  assert.equal(display(`**${home}/文稿**`), '**~/文稿**');
  assert.equal(display(`见附件。${home}/文稿`), '见附件。~/文稿');
  assert.equal(display(`open '${home}' then read "${home}/library"`), 'open \'~\' then read "~/library"');
  assert.equal(display(`open '${home}' then read relative/file`), "open '~' then read relative/file");
  assert.equal(display(`file://${home}/file`), 'file://~/file');
  for (const other of [`/other${home}/file`, `${home}2/file`, `${home}.old/file`, home.toUpperCase(),
    `${home} Archive/任务`, `数据文件：${home},archive/任务`, `open '${home} (old)/任务'`, `open '${home} Archive'`]) {
    assert.equal(display(other), other);
  }
  const quotedHome = '/Volumes/"Test"\\name';
  const embedded = JSON.stringify({ file: quotedHome + '/test.txt' });
  assert.equal(JSON.parse(homePathDisplay(quotedHome)(embedded)).file, '~/test.txt');
});

test('recognizes drive, UNC and extended Windows homes in raw paths and embedded JSON', () => {
  const raw = String.raw;
  const display = homePathDisplay(raw`D:\Redirected Users\Fixture`);
  assert.equal(display(raw`数据文件：d:/redirected users/FIXTURE/AppData/Roaming`), '数据文件：~/AppData/Roaming');
  assert.equal(display(raw`open '\\?\D:\Redirected Users\Fixture\todos.json'`), raw`open '~\todos.json'`);
  const embedded = JSON.stringify({ file: raw`D:\Redirected Users\FIXTURE\protocol.json` });
  assert.equal(JSON.parse(display(embedded)).file, raw`~\protocol.json`);
  const unc = homePathDisplay(raw`\\server\space\Fixture`);
  assert.equal(unc(raw`\\?\UNC\server\space\fixture\todos.json`), raw`~\todos.json`);
  assert.equal(unc(raw`\\server\space\FixtureBackup\todos.json`), raw`\\server\space\FixtureBackup\todos.json`);
  for (const other of [raw`D:\Redirected Users\Fixture Archive\todos.json`, raw`D:\Redirected Users\Fixture (old)\todos.json`]) {
    assert.equal(display(other), other);
  }
  assert.equal(homePathDisplay('D:\\')('D:\\other'), 'D:\\other');
});
