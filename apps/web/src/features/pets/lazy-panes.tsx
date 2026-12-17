import { lazy } from 'react';
import type { ComponentProps, ComponentType } from 'react';
import type { StoredRecord } from '../../application/ports/record-store';
import type WeightChartView from './WeightChart';
import type { ProfileTab } from './profile-tabs';

// The Health and Files tabs are separate chunks, so the first paint does not wait for them. The
// service worker precaches them and the app preloads them once it has loaded, so both open offline
// (QA-36, DIS-petcare-006). The weight chart is one more such chunk, shared by the Overview's weight
// card and the Health tab's measurements.

type Pane = ComponentType<{ pet: StoredRecord }>;

/**
 * A component that renders straight away once its chunk is in. `React.lazy` suspends on its first
 * render even when the module was already fetched, and the loading placeholder in between
 * collapses the page and moves the scroll position; after the preload it is not needed. A
 * suspended boundary also reveals its content up to 300 ms later, on a timer (React's fallback
 * throttle), so the chart of a tab just opened would render in the middle of the next gesture
 * (QA-80, M3-6: a 45 ms task in the swipe).
 */
function ready<P extends object>(load: () => Promise<ComponentType<P>>) {
  let loaded: ComponentType<P> | undefined;
  const fetch = () =>
    load().then((component) => {
      loaded = component;
      return { default: component };
    });
  const Lazy = lazy(fetch);
  const Ready = (props: P) => {
    const Component = (loaded ?? Lazy) as ComponentType<P>;
    return <Component {...props} />;
  };
  return { Ready, fetch, isReady: () => loaded !== undefined };
}

const health = ready<{ pet: StoredRecord }>(() =>
  import('./HealthPane').then((m) => m.HealthPane as Pane),
);
const files = ready<{ pet: StoredRecord }>(() =>
  import('./FilesPane').then((m) => m.FilesPane as Pane),
);
const chart = ready<ComponentProps<typeof WeightChartView>>(() =>
  import('./WeightChart').then((m) => m.default),
);

export const HealthPane = health.Ready;
export const FilesPane = files.Ready;
/** The weight chart (its own chunk): under a `Suspense` until the chunk is in, then at once. */
export const WeightChart = chart.Ready;

/** The tab's chunks are in, so its pane renders without suspending (a neighbour waits for this). */
export function paneReady(tab: ProfileTab): boolean {
  switch (tab) {
    case 'overview':
      return chart.isReady(); // the weight card's chart
    case 'health':
      return health.isReady() && chart.isReady(); // its own chunk and the chart
    case 'files':
      return files.isReady();
    default:
      return true; // care needs no chunk
  }
}

/** Fetches the chunks `paneReady(tab)` waits for. */
export async function loadPane(tab: ProfileTab): Promise<void> {
  const need =
    tab === 'overview'
      ? [chart]
      : tab === 'health'
        ? [health, chart]
        : tab === 'files'
          ? [files]
          : [];
  await Promise.all(need.map(({ fetch }) => fetch()));
}

/** Fetches the tab chunks and the weight chart ahead of use. */
export const preloadProfilePanes = () => {
  for (const { fetch } of [health, files, chart]) void fetch().catch(() => undefined);
};
