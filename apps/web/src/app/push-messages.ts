import type { QueryClient } from '@tanstack/react-query';

interface InAppNavigator {
  navigate(options: { href: string }): unknown;
}

/**
 * The in-app target of a same-origin path, or undefined. The URL parser strips tabs and newlines,
 * so the prefix alone is not enough: resolve the url and compare the origin.
 */
function localTarget(url: unknown): string | undefined {
  if (typeof url !== 'string' || !url.startsWith('/')) return undefined;
  try {
    const resolved = new URL(url, location.origin);
    if (resolved.origin !== location.origin) return undefined;
    return resolved.pathname + resolved.search + resolved.hash;
  } catch {
    return undefined;
  }
}

/**
 * Listens for the push worker's messages (SPEC-petcare-003 5.9.3). A push about an emergency tag
 * refreshes the summary (dots, lines) and the open activity lists at once; a tap on the
 * notification (`petcare:open`) also moves this page there without a reload. Installed once.
 */
export function installPushMessages(queries: QueryClient, router: InAppNavigator): void {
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
    if (type === 'petcare:open') {
      const href = localTarget(url);
      if (href) void router.navigate({ href });
    }
  });
  container.startMessages();
}
