// Publish metadata only after all supported local release files have been verified.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopTargets, parseDesktopRelease } from '../public/desktop-releases.js';
const [directory, feed, source] = process.argv.slice(2);
if (!directory || !feed || !/^[a-f0-9]{40}$/.test(source || '')) {
  throw new Error('Usage: node scripts/prepare-desktop-release.mjs ARTIFACT_DIRECTORY RELEASE_JSON SOURCE_COMMIT');
}
const release = JSON.parse(await readFile(feed, 'utf8'));
const { version, artifacts } = release;
if (release.format !== 1 || typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)
  || release.claudeVersion !== '2.1.354' || !Array.isArray(artifacts)) throw new Error('Invalid ACCB update feed');
const targets = {
  'windows-x64-setup': ['win32', 'x64', 'nsis'],
  'mac-arm64': ['darwin', 'arm64', 'zip'],
  'mac-x64': ['darwin', 'x64', 'zip'],
  'linux-x64': ['linux', 'x64', 'zip'],
};
const manifest = { product: 'ACCB', version, source_commit: source, files: [] };
for (const target of desktopTargets) {
  const name = 'Anthropic-ccb-' + version + '-' + target.suffix;
  const [platform, arch, kind] = targets[target.id];
  const matches = artifacts.filter(item => item.platform === platform && item.arch === arch);
  if (matches.length !== 1 || matches[0].kind !== kind) throw new Error('Missing or ambiguous release target: ' + name);
  const file = resolve(directory, name), info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size <= 0) throw new Error('Invalid release file: ' + name);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const sha256 = hash.digest('hex');
  if (matches[0].size !== info.size || matches[0].sha256 !== sha256) throw new Error('Release package mismatch: ' + name);
  manifest.files.push({ target: target.id, name, size: info.size, sha256 });
}
parseDesktopRelease(manifest);
const output = resolve(dirname(fileURLToPath(import.meta.url)), '../public/accb-releases.json');
const temporary = output + '.' + process.pid + '.tmp';
try {
  await writeFile(temporary, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  await rename(temporary, output);
} finally {
  await rm(temporary, { force: true });
}
console.log('Verified ' + manifest.files.length + ' ACCB artifacts; wrote public/accb-releases.json.');
