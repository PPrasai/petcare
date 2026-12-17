import { isPhoneOrTablet } from '../lib/platform';
import { useInstallStore, type InstallPromptEvent } from '../state/install-store';

/**
 * Wires the browser's install events into the install store (INC-petcare-003 5.1), as `pwa.ts`
 * does for the update store. Called once from `main.tsx`, early, so an event fired while the app
 * boots is kept. It records no opening: the app shell does that on its first mount.
 */
export function captureInstallEvents(): () => void {
  const onOffer = (event: Event) => {
    // A desktop keeps the browser's own install button: the event is left alone there.
    if (!isPhoneOrTablet()) return;
    event.preventDefault();
    useInstallStore.getState().offer(event as Event & InstallPromptEvent);
  };
  const onInstalled = () => useInstallStore.getState().answer('installed');
  window.addEventListener('beforeinstallprompt', onOffer);
  window.addEventListener('appinstalled', onInstalled);
  return () => {
    window.removeEventListener('beforeinstallprompt', onOffer);
    window.removeEventListener('appinstalled', onInstalled);
  };
}
