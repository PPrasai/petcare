import { create } from 'zustand';

/** How long a toast stays on screen (the Undo window, PO-petcare-002 Q-01). */
export const TOAST_MS = 5000;

export interface ToastOptions {
  /** Shows an Undo button that runs this. */
  undo?: () => void;
  /** Shows a button with this label (its name is its text) that runs `run`. */
  action?: { label: string; run: () => void };
}

interface ToastState {
  message: string | null;
  undo: (() => void) | null;
  action: { label: string; run: () => void } | null;
  /** Bumped on every toast so the same text shown twice restarts the timer. */
  serial: number;
  show: (message: string, options?: ToastOptions) => void;
  dismiss: () => void;
}

export const useToastStore = create<ToastState>()((set) => ({
  message: null,
  undo: null,
  action: null,
  serial: 0,
  show: (message, options) =>
    set((s) => ({
      message,
      undo: options?.undo ?? null,
      action: options?.action ?? null,
      serial: s.serial + 1,
    })),
  dismiss: () => set({ message: null, undo: null, action: null }),
}));
