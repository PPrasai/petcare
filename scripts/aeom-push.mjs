// AEOM external reality (AIP-aeom-core-008): one real Web Push send, through the same library and options as
// apps/api/src/infra/push-sender.ts. Two uses:
//   capture a fixture:  node scripts/aeom-push.mjs --subscription sub.json --out .aeom/fixtures/external/web-push/fcm-201.json
//   live check:         node scripts/aeom-push.mjs --subscription sub.json --expect ok
// sub.json is a browser's PushSubscription.toJSON() ({ endpoint, keys: { p256dh, auth } }) or a row of
// push_subscriptions ({ endpoint, p256dh, auth }). The VAPID keys must be the ones the subscription was made
// with: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT, by default the evaluator stack's (stack.aeom.ts).
// The request headers (they carry the VAPID JWT) are never written; the response is written as it came.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const webpush = createRequire(new URL('../apps/api/package.json', import.meta.url))('web-push');

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const file = arg('--subscription');
if (!file) {
  console.error(
    'usage: node scripts/aeom-push.mjs --subscription <file> [--out <fixture>] [--expect ok|gone]',
  );
  process.exit(2);
}
const raw = JSON.parse(readFileSync(file, 'utf8'));
const target = {
  endpoint: raw.endpoint,
  keys: { p256dh: raw.keys?.p256dh ?? raw.p256dh, auth: raw.keys?.auth ?? raw.auth },
};
const vapid = {
  subject: process.env.VAPID_SUBJECT ?? 'mailto:aeom-eval@example.com',
  publicKey:
    process.env.VAPID_PUBLIC_KEY ??
    'BKWonvARONJvl6nEILDKTIw4GC5x4dLUWGGXGsAPAMzkms1g3rPN9U9W-Bdk3wu5laUjdEG1ePCj2dvets5bkq4',
  privateKey: process.env.VAPID_PRIVATE_KEY ?? 'sDWV9C9wYwBsr-mPddd8dffmybVctwJ3zmEgLuYMxZc',
};
const payload = { title: 'PetCare', body: 'Test message (AEOM live check)', url: '/', tag: 'aeom' };

let status;
let headers;
let body;
try {
  const res = await webpush.sendNotification(target, JSON.stringify(payload), {
    vapidDetails: vapid,
    TTL: 24 * 3600,
    urgency: 'normal',
  });
  ({ statusCode: status, headers = {}, body = '' } = res);
} catch (error) {
  ({ statusCode: status, headers = {}, body = '' } = error);
  if (status === undefined) {
    console.error(`no answer from the push service: ${error.message}`);
    process.exit(1);
  }
}

const host = new URL(target.endpoint).host;
console.log(`${host} answered ${status}`);
const out = arg('--out');
if (out) {
  let parsed = body;
  try {
    parsed = body ? JSON.parse(body) : '';
  } catch {
    // a text body stays text
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    out,
    JSON.stringify(
      {
        _capture: {
          // The path is the subscription's token: only the host is kept.
          url: `https://${host}/<subscription token>`,
          method: 'POST',
          captured_at: new Date().toISOString(),
          http_status: status,
          source: 'scripts/aeom-push.mjs (web-push, same options as push-sender.ts)',
          headers,
        },
        body: parsed,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(`wrote ${out}`);
}
const expect = arg('--expect');
if (expect === 'ok' && !(status >= 200 && status < 300)) process.exit(1);
if (expect === 'gone' && status !== 404 && status !== 410) process.exit(1);
