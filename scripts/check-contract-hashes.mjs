// Verifies the copied contract files are byte-identical to the frozen versions (SPEC 6).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const expected = {
  'packages/contracts/openapi.yaml':
    'bc72d7c86f6c26ad06d084903a035e069de39b9f8dfcb287c5f5d62cf57e83f8',
  'packages/contracts/redocly.yaml':
    'b91ca1ba8a2e95bf92bdc7b307911f234474c27d3a18f9e028365eb3486f2a25',
  'packages/contracts/samples/CON-petcare-001.samples.json':
    'b3269f263d205df13512426aaaf11de2487ea2e0559f1ab31b7d787b60aebd28',
  'packages/contracts/records.schema.json':
    'f20c3bdd7450524918c715439584b0d9e496ac98f11700efd3be2e6949e95469',
  'packages/contracts/schema.sql':
    'a1e2d2a27ca3716ad09547613692453693e93455e89fc99adda3463f7288a4e0',
  'packages/contracts/samples/CON-petcare-002.samples.json':
    '65a19deca857e525d46a33accfc387fe0f3cf1ecebe531a9c50a7eb9f415531d',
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
