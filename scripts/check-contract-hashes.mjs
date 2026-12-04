// Verifies the copied contract files are byte-identical to the frozen versions (SPEC 6).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const expected = {
  'packages/contracts/openapi.yaml':
    'ee16170158a8642a653b2d6a395dce505414eba8e4421fad642e10d6b66260b9',
  'packages/contracts/redocly.yaml':
    'b91ca1ba8a2e95bf92bdc7b307911f234474c27d3a18f9e028365eb3486f2a25',
  'packages/contracts/samples/CON-petcare-001.samples.json':
    '118043446538f8cff48713c92a02be0b0c4b2eaef1cdf1ff31cb04051e42f7a6',
  'packages/contracts/records.schema.json':
    '2aea535dff90636f97111668acac73f5e8d933b5667bd9844194051a632a351c',
  'packages/contracts/schema.sql':
    '5b9c67c564746781a7cb73efdb352ea4863704c939b6a61b4cfa34cb49cdec67',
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
