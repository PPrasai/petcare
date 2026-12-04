import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { EmergencyService } from '../services/emergency-service';
import { requireActor } from './actor';
import { uuidParam } from './params';
import { AUTHENTICATED_LIMIT } from './rate-limiting';

const limited = { config: { rateLimit: AUTHENTICATED_LIMIT } };
/** 60 requests a minute per IP on the public page (CON-petcare-001 section 2.1). */
const publicLimit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
/**
 * A finder reply has its own bucket of 5 an hour per IP (CON-petcare-001 2.1, v0.2.0). It is on
 * top of the 60 a minute, which 5 an hour can never exceed, so this one bucket enforces both.
 */
const replyLimit = {
  config: {
    rateLimit: {
      max: (request: FastifyRequest) => (request.server.rateLimitsRelaxed ? 1_000_000 : 5),
      timeWindow: '1 hour',
    },
  },
};
const iso = (d: Date) => d.toISOString().replace(/\.000Z$/, 'Z');

/**
 * createEmergencyLink, getEmergencyLink, revokeEmergencyLink, listEmergencyActivity,
 * getPublicEmergencyCard, sendEmergencyReply, getPublicEmergencyPhoto.
 */
export function registerEmergencyRoutes(app: FastifyInstance, emergency: EmergencyService): void {
  app.post('/api/emergency/:cardId/link', limited, async (request, reply) => {
    const link = await emergency.createLink(
      requireActor(request).userId,
      uuidParam(request, 'cardId'),
    );
    return reply.code(201).send({ url: link.url, createdAt: iso(link.createdAt) });
  });

  app.get('/api/emergency/:cardId/link', limited, async (request) => {
    const link = await emergency.getLink(
      requireActor(request).userId,
      uuidParam(request, 'cardId'),
    );
    return { url: link.url, createdAt: iso(link.createdAt) };
  });

  app.delete('/api/emergency/:cardId/link', limited, async (request, reply) => {
    await emergency.revokeLink(requireActor(request).userId, uuidParam(request, 'cardId'));
    return reply.code(204).send();
  });

  app.get('/api/emergency/:cardId/activity', limited, async (request) => {
    const activity = await emergency.listActivity(
      requireActor(request).userId,
      uuidParam(request, 'cardId'),
    );
    return {
      scanCount: activity.scanCount,
      scans: activity.scans.map((s) => ({ at: iso(s.at), device: s.device })),
      replies: activity.replies.map((r) => ({ ...r, at: iso(r.at) })),
    };
  });

  app.get<{ Params: { token: string } }>(
    '/api/public/emergency/:token',
    {
      ...publicLimit,
      // The finder gets the page first; the scan and its push follow (AS-002 4.9 flow 3).
      // Errors are logged with the route template only, never shown to the finder.
      onResponse: async (request, reply) => {
        if (reply.statusCode !== 200) return;
        await emergency
          .recordScan(request.params.token, request.ip, request.headers['user-agent'])
          .catch((error: unknown) =>
            request.log.error(
              { route: request.routeOptions.url, err: (error as Error).name },
              'emergency scan not recorded',
            ),
          );
      },
    },
    async (request, reply) => {
      const card = await emergency.publicCard(request.params.token);
      return reply.header('cache-control', 'no-store').send(card);
    },
  );

  app.post<{ Params: { token: string } }>(
    '/api/public/emergency/:token/reply',
    replyLimit,
    async (request, reply) => {
      await emergency.reply(request.params.token, request.body);
      return reply.code(204).send();
    },
  );

  app.get<{ Params: { token: string } }>(
    '/api/public/emergency/:token/photo',
    publicLimit,
    async (request, reply) => {
      const photo = await emergency.publicPhoto(request.params.token);
      return reply
        .header('content-type', photo.mimeType)
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', 'sandbox')
        .header('cache-control', 'no-store')
        .send(photo.bytes);
    },
  );
}
