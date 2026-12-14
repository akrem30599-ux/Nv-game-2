import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

const html = readFileSync('index.html', 'utf8');
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
check(scripts.length > 0, 'index.html: no script found');
for (const [i, script] of scripts.entries()) {
  try { new vm.Script(script); }
  catch (error) { failures.push(`index.html script ${i}: ${error.message}`); }
}

// A duplicated function declaration silently shadows the first definition.
const names = [...scripts.join('\n').matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map(m => m[1]);
const duplicates = [...new Set(names.filter((name, i) => names.indexOf(name) !== i))];
check(duplicates.length === 0, `duplicate function definitions: ${duplicates.join(', ')}`);

check(!html.includes('user-scalable=no'), 'index.html: zoom must not be disabled');

// Local files referenced by the page, manifest and service worker must exist.
const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const serviceWorker = readFileSync('service-worker.js', 'utf8');
try { new vm.Script(serviceWorker); }
catch (error) { failures.push(`service-worker.js: ${error.message}`); }

const referenced = new Set([
  ...[...html.matchAll(/(?:src|href)="([^"#]+)"/g)].map(m => m[1]),
  ...(manifest.icons ?? []).map(icon => icon.src),
  ...[...serviceWorker.matchAll(/'\.\/([^']+)'/g)].map(m => m[1]),
].filter(path => path && !/^(https?:|data:)/.test(path)));
for (const path of referenced) check(existsSync(path), `referenced file is missing: ${path}`);

// Referenced PNG icons must be structurally valid (chunk CRCs and IEND),
// which catches truncated or corrupted icon files.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = buffer => {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
for (const icon of manifest.icons ?? []) {
  if (!icon.src.endsWith('.png') || !existsSync(icon.src)) continue;
  const data = readFileSync(icon.src);
  check(data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    `${icon.src}: bad PNG signature`);
  let offset = 8, sawIend = false, width = 0, height = 0;
  while (offset + 12 <= data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.subarray(offset + 4, offset + 8).toString('latin1');
    if (offset + 12 + length > data.length) { failures.push(`${icon.src}: truncated ${type} chunk`); break; }
    const storedCrc = data.readUInt32BE(offset + 8 + length);
    check(crc32(data.subarray(offset + 4, offset + 8 + length)) === storedCrc,
      `${icon.src}: CRC mismatch in ${type} chunk`);
    if (type === 'IHDR') { width = data.readUInt32BE(offset + 8); height = data.readUInt32BE(offset + 12); }
    offset += 12 + length;
    if (type === 'IEND') { sawIend = true; break; }
  }
  check(sawIend, `${icon.src}: missing IEND chunk`);
  const declared = (icon.sizes ?? '').split(/\s+/);
  check(declared.includes(`${width}x${height}`),
    `${icon.src}: actual size ${width}x${height} is not declared in manifest sizes "${icon.sizes}"`);
}

if (failures.length) {
  console.error('Checks failed:');
  for (const failure of failures) console.error('-', failure);
  process.exit(1);
}
console.log('All checks passed.');
