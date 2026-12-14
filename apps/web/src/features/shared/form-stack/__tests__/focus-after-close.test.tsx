// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Dialog } from '../../../../ui/Dialog';
import { Sheet } from '../../../../ui/Sheet';
import { returnFocus } from '../opener';

// jsdom has no <dialog> modal API; this stands in for it.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('returnFocus after a close the browser started (Escape, DEF-075)', () => {
  // Escape: the browser closes the dialog and fires `close`; the owner then sets `open` false. With no opener to
  // restore, focus is still on the control inside the closed dialog: returnFocus must count it as lost (DEF-075).
  function Calendar({ kind }: { kind: 'sheet' | 'dialog' }) {
    const [open, setOpen] = useState(true);
    useEffect(() => {
      if (!open) returnFocus('cal-switch');
    }, [open]);
    const body = (
      <button type="button" id="done">
        Done
      </button>
    );
    return (
      <>
        <button type="button" data-focus="cal-switch" id="opener">
          Calendar feed
        </button>
        {kind === 'sheet' ? (
          <Sheet open={open} label="Link" onClose={() => setOpen(false)}>
            {body}
          </Sheet>
        ) : (
          <Dialog open={open} title="Link" onClose={() => setOpen(false)}>
            {body}
          </Dialog>
        )}
      </>
    );
  }

  for (const kind of ['sheet', 'dialog'] as const) {
    it(`Escape on a ${kind}: focus inside the closed dialog counts as lost and goes to the opener`, () => {
      render(<Calendar kind={kind} />);
      document.getElementById('done')?.focus();
      const dialog = screen.getByRole('dialog', { name: 'Link' });
      act(() => {
        dialog.removeAttribute('open');
        dialog.dispatchEvent(new Event('close'));
      });
      expect(document.activeElement?.id).toBe('opener');
    });
  }
});
