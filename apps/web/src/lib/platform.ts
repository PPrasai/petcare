/**
 * Platform facts (INC-petcare-003 Q-C): one home for "is this an Apple device", "a phone or tablet"
 * and "installed". Each helper takes an environment, defaulting to the globals, so the Node `unit`
 * project (which has no `matchMedia`) can test it.
 */

export interface PlatformEnv {
  userAgent: string;
  maxTouchPoints: number;
  matchMedia?: ((query: string) => { matches: boolean }) | undefined;
  /** `navigator.standalone` (iPhone Safari's own flag). */
  standalone?: boolean | undefined;
}

export function defaultEnv(): PlatformEnv {
  const nav: Partial<Navigator> & { standalone?: boolean } =
    typeof navigator === 'undefined' ? {} : navigator;
  return {
    userAgent: nav.userAgent ?? '',
    maxTouchPoints: nav.maxTouchPoints ?? 0,
    matchMedia: typeof matchMedia === 'function' ? (q) => matchMedia(q) : undefined,
    standalone: nav.standalone,
  };
}

const resolve = (env?: Partial<PlatformEnv>): PlatformEnv => ({ ...defaultEnv(), ...env });

function media(env: PlatformEnv, query: string): boolean {
  try {
    return env.matchMedia?.(query).matches === true;
  } catch {
    return false;
  }
}

/** iPhone, iPad or iPod in the user agent, or the iPadOS desktop user agent (`Macintosh` with touch). */
export function isApple(env?: Partial<PlatformEnv>): boolean {
  const e = resolve(env);
  return (
    /iPhone|iPad|iPod/.test(e.userAgent) || (/Macintosh/.test(e.userAgent) && e.maxTouchPoints > 1)
  );
}

export function isPhoneOrTablet(env?: Partial<PlatformEnv>): boolean {
  const e = resolve(env);
  return media(e, '(pointer: coarse)') || (isApple(e) && e.maxTouchPoints > 0);
}

export function isStandalone(env?: Partial<PlatformEnv>): boolean {
  const e = resolve(env);
  return media(e, '(display-mode: standalone)') || e.standalone === true;
}
