// Verifies the copied contract files are byte-identical to the frozen versions (SPEC 6).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const expected = {
  'packages/contracts/openapi.yaml':
    '25dec1839549654db5731c41265786c3649c21be5d495ab026419e423894e267',
  'packages/contracts/redocly.yaml':
    'b91ca1ba8a2e95bf92bdc7b307911f234474c27d3a18f9e028365eb3486f2a25',
  'packages/contracts/samples/CON-petcare-001.samples.json':
    'f8cd4b4465c5be2ac88aa57571d8b220acf011e4e9db0b43a295ffffb73d7d42',
  'packages/contracts/records.schema.json':
    '2aea535dff90636f97111668acac73f5e8d933b5667bd9844194051a632a351c',
  'packages/contracts/schema.sql':
    'a5f4699cdcdca1b202e0b0076c7789f57f00b41732a271cec6df512b0ad72500',
  'packages/contracts/samples/CON-petcare-002.samples.json':
    '8d1def51425110fa62de86b5b92f700f3d3cbe029bfd4817406f573f8e1a7d98',
};

let bad = 0;
for (const [file, hash] of Object.entries(expected)) {
  const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (actual !== hash) {
    console.error(`HASH MISMATCH ${file}\n  expected ${hash}\n  actual   ${actual}`);
    bad++;
  }
}
if (bad) process.exit(1);
console.log(`contract hashes ok (${Object.keys(expected).length} files)`);
