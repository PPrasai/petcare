// The evaluator's stack (AEOM build.json#init, started by scripts/aeom-init.mjs). Postgres and Redis run in
// throwaway containers and the real API runs with its jobs, its real rate limits and the real Web Push sender.
// Unlike stack.ts and stack.local.ts nothing is relaxed or recorded: this is the app as a user meets it.
// Ports: AEOM_API_PORT (default 3300) and AEOM_WEB_PORT (default 4373, the app's origin). Kept up until killed.
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { GenericContainer } from 'testcontainers';
import { startJobs } from '../../apps/api/src/jobs';
import { buildServer, loadConfig } from '../../apps/api/src/server';

const apiPort = process.env.AEOM_API_PORT ?? '3300';
const webPort = process.env.AEOM_WEB_PORT ?? '4373';

const postgres = await new PostgreSqlContainer('postgres:17-alpine').start();
const redis = await new GenericContainer('redis:7-alpine').withExposedPorts(6379).start();

const config = loadConfig({
  NODE_ENV: 'development',
  PORT: apiPort,
  APP_ORIGIN: `http://localhost:${webPort}`,
  BETTER_AUTH_SECRET: 'aeom-eval-secret-aeom-eval-secret-1234',
  OTEL_SDK_DISABLED: 'true',
  LOG_LEVEL: 'warn',
  RUN_JOBS: 'true',
  // The e2e run's throwaway keys: a real browser subscribes with them, and pushes go to its real push service.
  VAPID_PUBLIC_KEY:
    'BKWonvARONJvl6nEILDKTIw4GC5x4dLUWGGXGsAPAMzkms1g3rPN9U9W-Bdk3wu5laUjdEG1ePCj2dvets5bkq4',
  VAPID_PRIVATE_KEY: 'sDWV9C9wYwBsr-mPddd8dffmybVctwJ3zmEgLuYMxZc',
  VAPID_SUBJECT: 'mailto:aeom-eval@example.com',
  EMERGENCY_LINK_KEY: 'ZTJlLWVtZXJnZW5jeS1saW5rLWtleS0zMi1ieXRlcyE',
  FILES_DIR: `.data/aeom-${webPort}/files`,
  DATABASE_URL: postgres.getConnectionUri(),
  REDIS_URL: `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
});

const app = await buildServer({ config });
const jobs = await startJobs(config, app.notifications, (error) =>
  app.log.error({ err: error }, 'job runner error'),
);
await app.listen({ port: Number(apiPort), host: '127.0.0.1' });
console.log(`evaluator API ready on ${apiPort} for http://localhost:${webPort}`);

const stop = async () => {
  await jobs.stop();
  await app.close();
  await redis.stop();
  await postgres.stop();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
