import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './app/App';
import { registerServiceWorker } from './app/pwa';
import { installPushMessages } from './app/push-messages';
import { createRuntime } from './app/runtime';
import { router } from './app/router';
import { captureInstallEvents } from './app/install';
import { installStandaloneMenu } from './app/standalone-menu';
import { recordEvent, startBrowserTelemetry } from './app/telemetry';
import { useSessionStore } from './state/session';

const container = document.getElementById('root');
if (!container) throw new Error('missing #root');

if (import.meta.env.VITE_OTEL_ENABLED !== 'false') {
  const ratio = Number(import.meta.env.VITE_OTEL_SAMPLE_RATIO ?? '1');
  startBrowserTelemetry({
    sampleRatio: Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 1,
    isDemo: () => useSessionStore.getState().demo,
  });
}

// Decide who is signed in before the first render so the router never flashes the wrong page.
const runtime = createRuntime();
// Listen from the start so a message sent while the app boots is not lost.
installPushMessages(runtime.queryClient, router);
installStandaloneMenu();
captureInstallEvents();
await runtime.bootstrap();
createRoot(container).render(
  <StrictMode>
    <App runtime={runtime} />
  </StrictMode>,
);
// The entry loaded: let the boot guard in index.html reload once again if a later load fails (DEF-030).
try {
  // A key still set means the boot guard reloaded this page once and the reload worked: record it, then clear it.
  if (sessionStorage.getItem('pc:boot-reload')) recordEvent('boot.reload_recovered');
  sessionStorage.removeItem('pc:boot-reload');
} catch {
  // Storage is blocked: the guard has nothing stored either.
}
registerServiceWorker();
