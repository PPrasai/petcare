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
    '7fe8f779f414ece98b93fd2e2622a642dc773edc6f124b38de6b41e1bd85a0ff',
  'packages/contracts/schema.sql':
    '4eca9f06e19b1da344b280656e72cac4995ab1d1d13490a501543cecc46efbfc',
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
