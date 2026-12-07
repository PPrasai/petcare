import { NetworkError } from '../../application/ports/remote-api';

/**
 * The server answered a sync request with a 5xx. The device is online, so this is a sync problem
 * to show, not "offline"; it is still retried later like a NetworkError (DEF-041, UQ-21).
 */
export class ServerError extends NetworkError {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
    this.name = 'ServerError';
  }
}
