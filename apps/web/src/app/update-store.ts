import { create } from 'zustand';

interface UpdateState {
  /** A newer version of the app is installed and waiting; the banner offers Reload (SPEC-petcare-003 5.7.6). */
  updateReady: boolean;
  setUpdateReady: (ready: boolean) => void;
}

export const useUpdateStore = create<UpdateState>()((set) => ({
  updateReady: false,
  setUpdateReady: (ready) => set({ updateReady: ready }),
}));
