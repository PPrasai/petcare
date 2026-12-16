import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { EmergencyLink } from '../../application/ports/emergency-api';
import { t } from '../../i18n/t';
import { Button, Dialog } from '../../ui';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';

/**
 * "{name} is home!" after lost mode is turned off while a link exists (SPEC-petcare-003 5.6.8):
 * make a new link (the old tag stops working, its messages go), or keep this one.
 *
 * `ui/Dialog`'s onClose fires on every native close, so `finished` makes sure only the first way
 * out counts: success must not also run the Keep path.
 */
export function ReunionDialog({
  open,
  cardId,
  petName,
  onKeep,
  onMade,
}: {
  /** Always mounted: the dialog leaves with an exit, and each opening starts fresh. */
  open: boolean;
  cardId: string;
  petName: string;
  /** Keep this link, Escape or the backdrop. */
  onKeep: () => void;
  /** A new link was made; the dialog is closing. */
  onMade: () => void;
}) {
  const { emergency } = useServices();
  const queries = useQueryClient();
  const showToast = useToastStore((s) => s.show);
  const finished = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // Each opening starts fresh: no error from an earlier attempt, and the buttons enabled.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setBusy(false);
      setFailed(false);
    }
  }
  useEffect(() => {
    if (open) finished.current = false;
  }, [open]);

  const keep = () => {
    // While the new link is being made, neither Keep nor Escape nor the backdrop may close it.
    if (finished.current || busy) return;
    finished.current = true;
    onKeep();
  };

  const makeNew = async () => {
    setFailed(false);
    setBusy(true);
    let created: EmergencyLink;
    try {
      created = await emergency.createLink(cardId);
    } catch {
      setBusy(false);
      setFailed(true);
      return;
    }
    finished.current = true;
    // The POST result goes straight into the cache: without a key the server shows it only once.
    queries.setQueryData(['emergency-link', cardId], created);
    void queries.invalidateQueries({ queryKey: ['emergency-activity', cardId] });
    showToast(t('emergency.newLinkToast'));
    onMade();
  };

  return (
    <Dialog
      open={open}
      title={t('emergency.reunionTitle', { name: petName })}
      onClose={keep}
      onCancel={(event) => busy && event.preventDefault()}
    >
      <p>{t('emergency.reunionBody')}</p>
      {failed ? (
        <p className="err" role="alert">
          {t('emergency.reunionError')}
        </p>
      ) : null}
      <div className="acts">
        <Button disabled={busy} aria-busy={busy || undefined} onClick={() => void makeNew()}>
          {t('emergency.newLink')}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={keep}>
          {t('emergency.reunionKeep')}
        </Button>
      </div>
    </Dialog>
  );
}
