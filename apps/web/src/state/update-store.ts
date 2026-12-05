import { create } from 'zustand';

interface UpdateState {
  /** A newer version of the app is installed and waiting; the banner offers Reload (SPEC-petcare-003 5.7.6). */
  updateReady: boolean;
  setUpdateReady: (ready: boolean) => void;
  /**
   * What Reload does. `app/pwa.ts` sets it to `applyUpdate` when it registers the worker; features
   * may not import `app/`, so the banner reaches it through this store.
   */
  apply: () => void;
  setApply: (apply: () => void) => void;
}

export const useUpdateStore = create<UpdateState>()((set) => ({
  updateReady: false,
  setUpdateReady: (ready) => set({ updateReady: ready }),
  apply: () => location.reload(),
  setApply: (apply) => set({ apply }),
}));
