import { EmergencyError } from '../../application/ports/emergency-api';
import type {
  EmergencyActivity,
  EmergencyApi,
  EmergencyLink,
  EmergencyLinkState,
  FinderReply,
  EmergencySummary,
  PublicEmergencyBoard,
  PublicEmergencyCard,
} from '../../application/ports/emergency-api';
import { NetworkError } from '../../application/ports/remote-api';
import { http } from './http';

/** `onConflict`: the error for a 409, on the one route that has one (a full board). */
async function call(
  method: string,
  path: string,
  ok: number[],
  body?: unknown,
  onConflict?: 'boardFull',
) {
  try {
    const result = await http(method, path, body);
    if (ok.includes(result.status)) return result;
    if (result.status === 404) throw new EmergencyError('notFound');
    if (result.status === 403) throw new EmergencyError('forbidden');
    if (result.status === 409 && onConflict) throw new EmergencyError(onConflict);
    if (result.status === 429) throw new EmergencyError('rateLimited');
    throw new EmergencyError('other');
  } catch (error) {
    if (error instanceof NetworkError) throw new EmergencyError('offline');
    throw error;
  }
}

/** The emergency link and public page endpoints over HTTP. */
export function createEmergencyRemote(): EmergencyApi {
  return {
    async createLink(cardId) {
      const { body } = await call('POST', `/api/emergency/${cardId}/link`, [201]);
      return body as EmergencyLink;
    },
    async getLink(cardId) {
      try {
        const { body } = await call('GET', `/api/emergency/${cardId}/link`, [200]);
        return body as EmergencyLinkState;
      } catch (error) {
        if (error instanceof EmergencyError && error.kind === 'notFound') return null;
        throw error;
      }
    },
    async revokeLink(cardId) {
      await call('DELETE', `/api/emergency/${cardId}/link`, [204]);
    },
    async listActivity(cardId) {
      const { body } = await call('GET', `/api/emergency/${cardId}/activity`, [200]);
      return body as EmergencyActivity;
    },
    async createNote(cardId, message) {
      const { body } = await call(
        'POST',
        `/api/emergency/${cardId}/notes`,
        [201],
        { message },
        'boardFull',
      );
      return body as { id: string; at: string };
    },
    async deleteNote(cardId, noteId) {
      await call('DELETE', `/api/emergency/${cardId}/notes/${noteId}`, [204]);
    },
    async hideReply(cardId, replyId) {
      await call('PUT', `/api/emergency/${cardId}/replies/${replyId}/hidden`, [204]);
    },
    async showReply(cardId, replyId) {
      await call('DELETE', `/api/emergency/${cardId}/replies/${replyId}/hidden`, [204]);
    },
    async sendReply(token, reply: FinderReply) {
      await call('POST', `/api/public/emergency/${token}/reply`, [204], reply);
    },
    async summary(householdId) {
      const { body } = await call('GET', `/api/households/${householdId}/emergency-summary`, [200]);
      return body as EmergencySummary;
    },
    async markSeen(cardId, upTo) {
      await call('PUT', `/api/emergency/${cardId}/seen`, [204], { upTo });
    },
    async publicBoard(token) {
      try {
        const { body } = await call('GET', `/api/public/emergency/${token}/board`, [200]);
        return body as PublicEmergencyBoard;
      } catch (error) {
        if (error instanceof EmergencyError && error.kind === 'notFound') return null;
        throw error;
      }
    },
    async publicCard(token) {
      try {
        const { body } = await call('GET', `/api/public/emergency/${token}`, [200]);
        return body as PublicEmergencyCard;
      } catch (error) {
        if (error instanceof EmergencyError && error.kind === 'notFound') return null;
        throw error;
      }
    },
  };
}
