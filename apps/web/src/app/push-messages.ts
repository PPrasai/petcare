import type { QueryClient } from '@tanstack/react-query';

interface Navigator {
  navigate(options: { href: string }): unknown;
}

/** A path on this origin: it starts with one slash, so not `//host`, `/\host` or a full URL. */
function isLocalPath(url: unknown): url is string {
  return typeof url === 'string' && url[0] === '/' && url[1] !== '/' && url[1] !== '\\';
}

/**
 * Listens for the push worker's messages (SPEC-petcare-003 5.9.3). A push about an emergency tag
 * refreshes the summary (dots, lines) and the open activity lists at once; a tap on the
 * notification (`petcare:open`) also moves this page there without a reload. Installed once.
 */
export function installPushMessages(queries: QueryClient, router: Navigator): void {
  const container = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  if (!container) return;
  container.addEventListener('message', (event) => {
    const data: unknown = event.data;
    if (typeof data !== 'object' || data === null) return;
    const { type, tag, url } = data as { type?: unknown; tag?: unknown; url?: unknown };
    if (type !== 'petcare:push' && type !== 'petcare:open') return;
    if (typeof tag === 'string' && tag.startsWith('emergency-')) {
      void queries.invalidateQueries({ queryKey: ['emergency-summary'] });
      void queries.invalidateQueries({ queryKey: ['emergency-activity'] });
    }
    if (type === 'petcare:open' && isLocalPath(url)) void router.navigate({ href: url });
  });
  container.startMessages();
}
