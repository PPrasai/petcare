import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmergencyError } from '../../application/ports/emergency-api';
import { createEmergencyRemote } from './emergency-remote';

// The message-board routes of DIS-petcare-013: method, path, body and the 409 mapping.
afterEach(() => vi.unstubAllGlobals());

function stub(status: number, body = '') {
  const fetchMock = vi.fn(async () => new Response(body || null, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
const lastCall = (m: ReturnType<typeof stub>) => {
  const [path, init] = m.mock.calls.at(-1) as unknown as [string, RequestInit];
  return { path, method: init.method, body: init.body };
};

describe('emergency remote, message board', () => {
  it('createNote POSTs the message and returns the id', async () => {
    const m = stub(201, JSON.stringify({ id: 'n1', at: '2026-12-04T10:00:00Z' }));
    await expect(createEmergencyRemote().createNote('c1', 'Hello')).resolves.toEqual({
      id: 'n1',
      at: '2026-12-04T10:00:00Z',
    });
    expect(lastCall(m)).toEqual({
      path: '/api/emergency/c1/notes',
      method: 'POST',
      body: JSON.stringify({ message: 'Hello' }),
    });
  });

  it('deleteNote, hideReply and showReply use their method and path', async () => {
    const m = stub(204);
    const api = createEmergencyRemote();
    await api.deleteNote('c1', 'n1');
    expect(lastCall(m)).toMatchObject({ path: '/api/emergency/c1/notes/n1', method: 'DELETE' });
    await api.hideReply('c1', 'r1');
    expect(lastCall(m)).toMatchObject({
      path: '/api/emergency/c1/replies/r1/hidden',
      method: 'PUT',
    });
    await api.showReply('c1', 'r1');
    expect(lastCall(m)).toMatchObject({
      path: '/api/emergency/c1/replies/r1/hidden',
      method: 'DELETE',
    });
  });

  it('a 409 on createNote is boardFull; a 409 elsewhere is other', async () => {
    stub(409);
    const api = createEmergencyRemote();
    await expect(api.createNote('c1', 'x')).rejects.toEqual(new EmergencyError('boardFull'));
    await expect(api.hideReply('c1', 'r1')).rejects.toEqual(new EmergencyError('other'));
    await expect(api.deleteNote('c1', 'n1')).rejects.toEqual(new EmergencyError('other'));
  });

  it('maps 404 and 403 as for the other routes', async () => {
    const api = createEmergencyRemote();
    stub(404);
    await expect(api.deleteNote('c1', 'n1')).rejects.toEqual(new EmergencyError('notFound'));
    stub(403);
    await expect(api.createNote('c1', 'x')).rejects.toEqual(new EmergencyError('forbidden'));
  });
});
