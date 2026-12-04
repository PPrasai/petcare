import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { EmergencyService } from '../services/emergency-service';
import { requireActor } from './actor';
import { uuidParam } from './params';
import { AUTHENTICATED_LIMIT } from './rate-limiting';

const limited = { config: { rateLimit: AUTHENTICATED_LIMIT } };
/** 60 requests a minute per IP on the public photo (CON-petcare-001 section 2.1): its own bucket. */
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
 * getPublicEmergencyCard, sendEmergencyReply, getPublicEmergencyPhoto, createEmergencyNote,
 * deleteEmergencyNote, hideEmergencyReply, showEmergencyReply, getEmergencySummary,
 * markEmergencySeen, getPublicEmergencyBoard.
 */
export function registerEmergencyRoutes(app: FastifyInstance, emergency: EmergencyService): void {
  // One bucket of 60 a minute per IP, shared by the card GET and the board GET: a route's own
  // config.rateLimit gets its own store, so both routes take this one preHandler (CON-001 2.1).
  const publicPage = app.rateLimit({
    max: 60,
    timeWindow: '1 minute',
    // public paths have no actor, so this is the IP key of CON-001 2.1, with a readable bucket name
    keyGenerator: (req) => `public-page:${req.ip}`,
  });

  app.get('/api/households/:householdId/emergency-summary', limited, async (request) => ({
    cards: (
      await emergency.summary(requireActor(request).userId, uuidParam(request, 'householdId'))
    ).map((c) => ({ ...c, seenAt: c.seenAt === null ? null : iso(c.seenAt) })),
  }));

  app.put('/api/emergency/:cardId/seen', limited, async (request, reply) => {
    await emergency.markSeen(
      requireActor(request).userId,
      uuidParam(request, 'cardId'),
      request.body,
    );
    return reply.code(204).send();
  });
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
      notes: activity.notes.map((n) => ({ ...n, at: iso(n.at) })),
    };
  });

  app.post('/api/emergency/:cardId/notes', limited, async (request, reply) => {
    const note = await emergency.createNote(
      requireActor(request).userId,
      uuidParam(request, 'cardId'),
      request.body,
    );
    return reply.code(201).send({ id: note.id, at: iso(note.at) });
  });

  app.delete('/api/emergency/:cardId/notes/:noteId', limited, async (request, reply) => {
    await emergency.deleteNote(
      requireActor(request).userId,
      uuidParam(request, 'cardId'),
      uuidParam(request, 'noteId'),
    );
    return reply.code(204).send();
  });

  app.put('/api/emergency/:cardId/replies/:replyId/hidden', limited, async (request, reply) => {
    await emergency.setReplyHidden(
      requireActor(request).userId,
      uuidParam(request, 'cardId'),
      uuidParam(request, 'replyId'),
      true,
    );
    return reply.code(204).send();
  });

  app.delete('/api/emergency/:cardId/replies/:replyId/hidden', limited, async (request, reply) => {
    await emergency.setReplyHidden(
      requireActor(request).userId,
      uuidParam(request, 'cardId'),
      uuidParam(request, 'replyId'),
      false,
    );
    return reply.code(204).send();
  });

  app.get<{ Params: { token: string } }>(
    '/api/public/emergency/:token',
    {
      preHandler: publicPage,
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
      const board = card.board.map((e) => ({ ...e, at: iso(e.at) }));
      return reply.header('cache-control', 'no-store').send({ ...card, board });
    },
  );

  // Only the board and the lost flag: no scan, no push, whatever the IP (CON-003 2.7.6).
  app.get<{ Params: { token: string } }>(
    '/api/public/emergency/:token/board',
    { preHandler: publicPage },
    async (request, reply) => {
      const board = await emergency.publicBoard(request.params.token);
      return reply
        .header('cache-control', 'no-store')
        .send({ ...board, board: board.board.map((e) => ({ ...e, at: iso(e.at) })) });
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
