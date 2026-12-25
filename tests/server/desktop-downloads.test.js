import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopTargets, parseDesktopRelease } from '../../public/desktop-releases.js';
const catalog = () => ({ product: 'ACCB', version: '0.1.1', source_commit: 'a'.repeat(40), files: desktopTargets.map(target => ({ target: target.id, name: 'Anthropic-ccb-0.1.1-' + target.suffix, size: 1234, sha256: 'b'.repeat(64) })) });
test('ACCB downloads use finite system choices and same-origin versioned paths', () => {
  const value = catalog(); value.files[0].url = 'https://untrusted.example/download';
  const parsed = parseDesktopRelease(value);
  assert.equal(parsed.files.length, 4);
  assert.equal(parsed.files[0].href, '/downloads/accb/0.1.1/Anthropic-ccb-0.1.1-windows-x64-setup.exe');
  assert.deepEqual(parsed.files.map(file => file.id), desktopTargets.map(target => target.id));
  assert.deepEqual(parseDesktopRelease({ product: 'ACCB', version: null, files: [] }), { version: null, files: [] });
});
test('invalid or ambiguous release metadata never becomes a download link', () => {
  for (const mutate of [value => value.version = '../../private', value => value.product = 'CCB Code', value => value.source_commit = '', value => value.files[0].target = 'unknown', value => value.files[0].name = '../secret.exe', value => value.files[0].sha256 = '', value => value.files[0].size = -1, value => value.files[0].size = 0.1, value => value.files[0].size = 2147483649, value => value.files[1] = value.files[0], value => value.files.push(value.files[0])]) {
    const value = catalog(); mutate(value); assert.throws(() => parseDesktopRelease(value));
  }
  for (const value of [null, {}, { product: 'ACCB', files: null }]) assert.throws(() => parseDesktopRelease(value));
});

test('published catalog and supported release targets exclude the withdrawn Windows portable target', () => {
  const expected = ['windows-x64-setup', 'mac-arm64', 'mac-x64', 'linux-x64'];
  assert.deepEqual(desktopTargets.map(target => target.id), expected);
  const published = JSON.parse(readFileSync(new URL('../../public/accb-releases.json', import.meta.url), 'utf8'));
  assert.deepEqual(parseDesktopRelease(published).files.map(file => file.id), expected);
  const retired = catalog();
  retired.files = [{ target: 'win-x64', name: 'Anthropic-ccb-0.1.1-win-x64.zip', size: 1234, sha256: 'b'.repeat(64) }];
  assert.throws(() => parseDesktopRelease(retired), /Invalid ACCB artifact/);
});

test('ACCB catalog is replaced only when all four artifacts match the updater release', t => {
  const root = mkdtempSync(join(tmpdir(), 'accb-catalog-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  for (const name of ['scripts/prepare-desktop-release.mjs', 'public/desktop-releases.js']) {
    mkdirSync(join(root, name.split('/')[0]));
    copyFileSync(new URL('../../' + name, import.meta.url), join(root, name));
  }
  const output = join(root, 'public/accb-releases.json');
  const targets = [['win32', 'x64', 'nsis'], ['darwin', 'arm64', 'zip'], ['darwin', 'x64', 'zip'], ['linux', 'x64', 'zip']];
  const artifacts = desktopTargets.map(({ suffix }, i) => {
    const [platform, arch, kind] = targets[i];
    const bytes = Buffer.from('test-' + suffix);
    writeFileSync(join(root, 'Anthropic-ccb-0.1.8-' + suffix), bytes);
    return { platform, arch, kind, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  const feed = { format: 1, version: '0.1.8', claudeVersion: '2.1.354', artifacts };
  writeFileSync(output, 'previous');
  for (const change of [
    { claudeVersion: '2.1.321' }, { version: '0.1.7' }, { artifacts: artifacts.slice(1) },
    { artifacts: [...artifacts, artifacts[0]] }, { artifacts: [{ ...artifacts[0], kind: 'zip' }, ...artifacts.slice(1)] },
    { artifacts: [...artifacts.slice(0, 3), { ...artifacts[3], sha256: '0'.repeat(64) }] }, null,
  ]) {
    writeFileSync(join(root, 'release.json'), JSON.stringify({ ...feed, ...change }));
    const result = spawnSync(process.execPath, ['scripts/prepare-desktop-release.mjs', '.', 'release.json', 'a'.repeat(40)], { cwd: root });
    if (change) {
      assert.notEqual(result.status, 0);
      assert.equal(readFileSync(output, 'utf8'), 'previous');
    } else {
      assert.equal(result.status, 0, result.stderr.toString());
      const parsed = parseDesktopRelease(JSON.parse(readFileSync(output, 'utf8')));
      assert.equal(parsed.version, feed.version);
      assert.deepEqual(parsed.files.map(file => file.sha256), artifacts.map(file => file.sha256));
    }
  }
});
