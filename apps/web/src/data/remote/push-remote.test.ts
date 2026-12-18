// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPushRemote } from './push-remote';

// IF-122 (INC-petcare-003 5.4, AC-093): any Apple device, the iPad with the desktop user agent
// included, is told to install the app before it can turn push on.
const IPAD_DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15';
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36';

function env(
  userAgent: string,
  maxTouchPoints: number,
  standalone: boolean,
  legacyStandalone = false,
) {
  vi.stubGlobal('navigator', {
    userAgent,
    maxTouchPoints,
    serviceWorker: {},
    ...(legacyStandalone ? { standalone: true } : {}),
  });
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: standalone && q === '(display-mode: standalone)',
  }));
  vi.stubGlobal('PushManager', function PushManager() {});
  vi.stubGlobal('Notification', function Notification() {});
}
afterEach(() => vi.unstubAllGlobals());

describe('support', () => {
  it('an iPhone that is not installed needs to install', () => {
    env(IPHONE_UA, 5, false);
    expect(createPushRemote().support('key')).toBe('needsInstall');
  });

  it('an iPad with the desktop user agent that is not installed needs to install', () => {
    env(IPAD_DESKTOP_UA, 5, false);
    expect(createPushRemote().support('key')).toBe('needsInstall');
  });

  it('an iPad with the desktop user agent, installed, is ready', () => {
    env(IPAD_DESKTOP_UA, 5, true);
    expect(createPushRemote().support('key')).toBe('ready');
  });

  it('an iPad installed from Safari (navigator.standalone, no display-mode match) is ready', () => {
    env(IPAD_DESKTOP_UA, 5, false, true);
    expect(createPushRemote().support('key')).toBe('ready');
  });

  it('a Mac with no touch screen is not asked to install', () => {
    env(IPAD_DESKTOP_UA, 0, false);
    expect(createPushRemote().support('key')).toBe('ready');
  });

  it('a desktop browser is not asked to install', () => {
    env(CHROME_UA, 0, false);
    expect(createPushRemote().support('key')).toBe('ready');
  });
});
