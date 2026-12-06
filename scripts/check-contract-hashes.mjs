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
    '7fe8f779f414ece98b93fd2e2622a642dc773edc6f124b38de6b41e1bd85a0ff',
  'packages/contracts/schema.sql':
    '6220581c5870dfd2c279498b40673b94325421b6a2e0c7e034079eb0add6b958',
  'packages/contracts/samples/CON-petcare-002.samples.json':
    'd4a0d57e6d228a8a785e09bef0beff271f423157587c562f5d906a8451427900',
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
