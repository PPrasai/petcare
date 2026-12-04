// Starts Postgres, Redis and the real API for the e2e run, and keeps them up until killed.
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { GenericContainer } from 'testcontainers';
import { buildServer, loadConfig } from '../../apps/api/src/server';
import type { PushPayload, PushSender } from '../../apps/api/src/services/ports';

const postgres = await new PostgreSqlContainer('postgres:17-alpine').start();
const redis = await new GenericContainer('redis:7-alpine').withExposedPorts(6379).start();

// A fixed test key, used only by the e2e run (DIS-petcare-010: the emergency QR shows again).
const EMERGENCY_LINK_KEY = 'ZTJlLWVtZXJnZW5jeS1saW5rLWtleS0zMi1ieXRlcyE';

const env = {
  NODE_ENV: 'test',
  APP_ORIGIN: 'http://localhost:4173',
  BETTER_AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-123',
  OTEL_SDK_DISABLED: 'true',
  LOG_LEVEL: 'warn',
  RUN_JOBS: 'false',
  // Throwaway keys, used only by the e2e run.
  VAPID_PUBLIC_KEY:
    'BKWonvARONJvl6nEILDKTIw4GC5x4dLUWGGXGsAPAMzkms1g3rPN9U9W-Bdk3wu5laUjdEG1ePCj2dvets5bkq4',
  VAPID_PRIVATE_KEY: 'sDWV9C9wYwBsr-mPddd8dffmybVctwJ3zmEgLuYMxZc',
  DATABASE_URL: postgres.getConnectionUri(),
  REDIS_URL: `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
};

/** Every push the API sends is recorded here; tests read it at GET /__test/pushes (QA-47). */
const pushes: { endpoint: string; payload: PushPayload }[] = [];
const pushSender: PushSender = {
  send: async (target, payload) => {
    pushes.push({ endpoint: target.endpoint, payload });
    return { ok: true };
  },
};

const app = await buildServer({
  config: loadConfig({ ...env, PORT: '3100', EMERGENCY_LINK_KEY }),
  relaxRateLimits: true,
  pushSender,
  beforeReady(instance) {
    instance.get('/__test/pushes', async () => pushes);
  },
});
await app.listen({ port: 3100, host: '127.0.0.1' });

// The same database without EMERGENCY_LINK_KEY: the shown-once fallback (QA-46).
const noKey = await buildServer({
  config: loadConfig({ ...env, PORT: '3101', RUN_MIGRATIONS: 'false' }),
  relaxRateLimits: true,
  pushSender,
});
await noKey.listen({ port: 3101, host: '127.0.0.1' });
console.log('e2e API ready on 3100 (no-key API on 3101)');

const stop = async () => {
  await noKey.close();
  await app.close();
  await redis.stop();
  await postgres.stop();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
