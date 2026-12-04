import { EmergencyError } from '../../application/ports/emergency-api';
import type {
  EmergencyActivity,
  EmergencyApi,
  EmergencyLink,
  EmergencyLinkState,
  FinderReply,
  PublicEmergencyCard,
} from '../../application/ports/emergency-api';
import { NetworkError } from '../../application/ports/remote-api';
import { http } from './http';

async function call(method: string, path: string, ok: number[], body?: unknown) {
  try {
    const result = await http(method, path, body);
    if (ok.includes(result.status)) return result;
    if (result.status === 404) throw new EmergencyError('notFound');
    if (result.status === 403) throw new EmergencyError('forbidden');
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
    async sendReply(token, reply: FinderReply) {
      await call('POST', `/api/public/emergency/${token}/reply`, [204], reply);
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
