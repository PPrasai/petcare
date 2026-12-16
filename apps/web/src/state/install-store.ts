import { create } from 'zustand';
import {
  isDue,
  localDay,
  nextState,
  parseStored,
  serialize,
  type InstallEvent,
  type InstallState,
} from '../lib/install-rule';
import { isPhoneOrTablet, isStandalone } from '../lib/platform';

/**
 * The install invitation (INC-petcare-003, SPEC-petcare-003 5.9). The rule lives in
 * `lib/install-rule.ts`; this store reads and writes the one `petcare-install` key and keeps the
 * browser's `beforeinstallprompt` event. It is a leaf (`client-state-limits`): storage and the
 * device come in through `configure`, as in `state/form-stack.ts`.
 */

export const INSTALL_KEY = 'petcare-install';

/** What Chromium's `beforeinstallprompt` event offers. */
export interface InstallPromptEvent {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type AnswerEvent = Exclude<InstallEvent, 'open' | 'offered'>;

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

interface Env {
  storage: () => KeyValueStore | null;
  /** The local day, `YYYY-MM-DD`. */
  today: () => string;
  device: () => { phoneOrTablet: boolean; installed: boolean };
  /** No-account mode (W-15). It does not exist yet, so it is false until slices 1+2 wire it. */
  noAccount: () => boolean;
}

const env: Env = {
  storage: () => {
    try {
      return localStorage;
    } catch {
      return null;
    }
  },
  today: () => localDay(new Date()),
  device: () => ({ phoneOrTablet: isPhoneOrTablet(), installed: isStandalone() }),
  noAccount: () => false,
};

interface InstallStoreState {
  /** The rule says to invite now (the banner still has its own conditions). */
  due: boolean;
  /** Running standalone, or this browser saw `appinstalled`. */
  installed: boolean;
  /** A `beforeinstallprompt` event is kept, so Install can open the browser's own dialog. */
  canPrompt: boolean;
  configure: (partial: Partial<Env>) => void;
  /** One opening of the app: once per page load. */
  recordOpen: () => void;
  answer: (event: AnswerEvent) => void;
  /** `app/install.ts` passes the kept `beforeinstallprompt` event. */
  offer: (event: InstallPromptEvent) => void;
  promptInstall: () => Promise<'accepted' | 'dismissed' | 'none'>;
}

/** An opening is recorded once per page load: a remount of the shell adds nothing (Q-A). */
let recorded = false;
let kept: InstallPromptEvent | null = null;

function read(store: KeyValueStore): InstallState {
  return parseStored(store.getItem(INSTALL_KEY));
}

export const useInstallStore = create<InstallStoreState>()((set, get) => {
  const view = (current: InstallState) => {
    const device = env.device();
    return {
      due: isDue(current, { ...device, noAccount: env.noAccount() }, env.today()),
      installed: device.installed || current.installed,
    };
  };

  /** Re-reads the key, applies the event and writes the result; the store's own copy is never written back. */
  const apply = (event: InstallEvent): InstallState | null => {
    try {
      const store = env.storage();
      if (!store) return null;
      const next = nextState(read(store), event, env.today());
      store.setItem(INSTALL_KEY, serialize(next));
      return next;
    } catch {
      return null;
    }
  };

  return {
    due: false,
    installed: env.device().installed,
    canPrompt: false,
    configure: (partial) => {
      Object.assign(env, partial);
    },
    recordOpen: () => {
      if (recorded) return;
      recorded = true;
      // One synchronous call: the key is written before the store says whether to invite.
      const next = apply('open');
      if (next === null) {
        set({ due: false, installed: env.device().installed });
        return;
      }
      set(view(next));
    },
    answer: (event) => {
      const next = apply(event);
      if (event === 'installed') kept = null;
      if (next === null) {
        // Storage failed: an install is still true for this page (the row and the invitation go away).
        set({
          due: false,
          canPrompt: kept !== null,
          ...(event === 'installed' ? { installed: true } : {}),
        });
        return;
      }
      set({ ...view(next), canPrompt: kept !== null });
    },
    offer: (event) => {
      kept = event;
      const next = apply('offered');
      set({ canPrompt: true, ...(next ? view(next) : {}) });
    },
    promptInstall: async () => {
      const event = kept;
      if (!event) return 'none';
      // The event is used once, whatever happens: `prompt()` first, in the user's gesture.
      kept = null;
      set({ canPrompt: false });
      try {
        const pending = event.prompt();
        await pending;
        const { outcome } = await event.userChoice;
        get().answer(outcome === 'accepted' ? 'installed' : 'dismissed');
        return outcome;
      } catch {
        return 'none';
      }
    },
  };
});
