// Verifies the copied contract files are byte-identical to the frozen versions (SPEC 6).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const expected = {
  'packages/contracts/openapi.yaml':
    '10a89b7b42e4f87e1a495495c14fc6434f905462a1e9e24dfd26b526a512fd9f',
  'packages/contracts/redocly.yaml':
    'b91ca1ba8a2e95bf92bdc7b307911f234474c27d3a18f9e028365eb3486f2a25',
  'packages/contracts/samples/CON-petcare-001.samples.json':
    'f9d9711bcde1fb1ba392451d47d916ab0cdc058db727514769ec833d16ec8e42',
  'packages/contracts/records.schema.json':
    'a0f9ad64098816179e3646a488ffe468119f364757408b52da68cfa823e44b75',
  'packages/contracts/schema.sql':
    '57fd0ac1c7ca43d4a7215bf4dd46791ace2aee7be3377af463971d8f9cb13a60',
  'packages/contracts/samples/CON-petcare-002.samples.json':
    'f6b8fa8854c169ce7518b3edd8de8c1e4181e1eea1e6893ede3384b418e58a3d',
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
