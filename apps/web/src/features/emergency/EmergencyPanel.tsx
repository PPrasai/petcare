import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_VISIBLE } from '../../application/emergency-service';
import { EmergencyError } from '../../application/ports/emergency-api';
import type { EmergencyLinkState } from '../../application/ports/emergency-api';
import type { StoredRecord } from '../../application/ports/record-store';
import { t } from '../../i18n/t';
import type { MessageKey } from '../../i18n/en';
import { formatDate, formatMeasurement } from '../../lib/format';
import { useSessionStore } from '../../state/session';
import {
  Banner,
  Button,
  Card,
  CopyButton,
  Dialog,
  EmptyState,
  Icon,
  Line,
  SectionHeader,
  Sheet,
  SheetHead,
  TextField,
} from '../../ui';
import { useHealthList, useToday } from '../health/hooks';
import { PetEditSheet } from '../pets/PetOverview';
import { LinkQr } from '../shared/LinkQr';
import { PetAvatar } from '../shared/PetAvatar';
import { newsText } from '../shared/PetFlags';
import { useSaveFailure } from '../shared/save-failure';
import type { NewsSnapshot } from '../shared/pet-flags';
import { usePetFlags } from '../shared/pet-flags';
import { useDemo } from '../shared/demo';
import { Flow } from '../shared/Flow';
import type { FlowPlan } from '../shared/Flow';
import { useCan, useHouseholdId } from '../shared/permissions';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';
import { useWideScreen } from '../shared/use-wide-screen';
import { EmergencyActivity, useComposerDrafts } from './EmergencyActivity';
import { EmergencyCardSheet } from './EmergencyCardSheet';
import { FinderPreview } from './FinderPreview';
import { ReunionDialog } from './ReunionDialog';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

function LostSheet({
  petId,
  petName,
  onClose,
}: {
  petId: string;
  petName: string;
  onClose: () => void;
}) {
  const { emergency } = useServices();
  const householdId = useHouseholdId();
  const showToast = useToastStore((s) => s.show);
  const [message, setMessage] = useState('');
  const failure = useSaveFailure();
  return (
    <>
      <SheetHead title={t('emergency.markLostNamed', { name: petName })} onClose={onClose} />
      <form
        aria-label={t('emergency.markLostNamed', { name: petName })}
        onSubmit={(e) => {
          e.preventDefault();
          failure.clear();
          // A failed write keeps the sheet open with the typed message (UQ-19).
          emergency.markLost(householdId, petId, message).then(
            () => {
              showToast(t('emergency.lostToast', { name: petName }));
              onClose();
            },
            (error: unknown) => failure.fail(error),
          );
        }}
      >
        <p>{t('emergency.lostSheetBody')}</p>
        <TextField
          label={t('emergency.lostMessage')}
          value={message}
          maxLength={1000}
          onChange={(e) => setMessage(e.target.value)}
        />
        {failure.view}
        <Button variant="danger" type="submit">
          {t('emergency.markLost')}
        </Button>
      </form>
    </>
  );
}

/** Names of what a finder would be told about: active allergies, conditions and medications. */
function useMedicalTags(petId: string, visible: readonly string[]): string[] {
  const today = useToday();
  const conditions = useHealthList('condition', petId);
  const medications = useHealthList('medication', petId);
  const open = (conditions.data ?? []).filter((c) => !text(c.data.resolvedOn));
  const tags: string[] = [];
  if (visible.includes('allergies')) {
    tags.push(...open.filter((c) => c.data.kind === 'allergy').map((c) => String(c.data.name)));
  }
  if (visible.includes('conditions')) {
    tags.push(
      ...open
        .filter((c) => c.data.kind === 'chronic' || c.data.kind === 'other')
        .map((c) => String(c.data.name)),
    );
  }
  if (visible.includes('medications')) {
    tags.push(
      ...(medications.data ?? [])
        .filter((m) => {
          const end = (m.data.schedule as { endOn?: string | null } | null | undefined)?.endOn;
          return !end || end >= today;
        })
        .map((m) => String(m.data.name)),
    );
  }
  return tags;
}

const PLAN: FlowPlan = {
  wide: [
    [1.2, 'card'],
    [1, 'found', 'medical', 'activity'],
    [1, 'lost', 'preview'],
  ],
  mid: [
    [1, 'card', 'medical', 'activity'],
    [1, 'found', 'lost', 'preview'],
  ],
};

/** The pet's emergency card: what a finder sees, lost mode, and the public link with its QR. */
export function EmergencyPanel({
  pet,
  snapshot,
}: {
  pet: StoredRecord;
  /** The news snapshot S-33 took for this pet (SPEC-petcare-003 5.9.2). */
  snapshot: NewsSnapshot;
}) {
  const petId = pet.id;
  const petName = String(pet.data.name);
  const { emergency, measurements } = useServices();
  const householdId = useHouseholdId();
  const demo = useDemo();
  const wide = useWideScreen();
  const canEdit = useCan('update', 'emergencyCard');
  const canEditPet = useCan('update', 'pet');
  // A pet that passed away keeps only the clean-up path: no lost mode, no new link (5.9.5).
  const passed = usePetFlags(petId, pet).passed;
  const prefs = useSessionStore((s) => s.preferences);
  const showToast = useToastStore((s) => s.show);
  const [editing, setEditing] = useState(false);
  const [losing, setLosing] = useState(false);
  const [confirming, setConfirming] = useState<'new' | 'revoke' | null>(null);
  const [error, setError] = useState('');
  const [reunion, setReunion] = useState(false);
  // The last question asked: the confirmation shows it while it leaves.
  const [lastAsked, setLastAsked] = useState<'new' | 'revoke'>('new');
  if (confirming !== null && confirming !== lastAsked) setLastAsked(confirming);
  const asked = lastAsked;
  const drafts = useComposerDrafts();
  // The microchip number sheet (SPEC-petcare-003 5.7.9). The button is gone once a number is
  // saved, so focus goes to the hero's heading once a save has closed the sheet and the number
  // has arrived; a cancel leaves focus to the sheet's own return. No timing is involved.
  const [chipSheet, setChipSheet] = useState(false);
  const chipSaved = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // Where focus goes once its button exists: the dialog's opener is replaced by another button.
  const focusNext = useRef<'lost' | 'print' | null>(null);
  const queries = useQueryClient();

  const card = useQuery({
    queryKey: ['emergencyCard', householdId, { petId }],
    queryFn: () => emergency.get(householdId, petId),
    enabled: householdId !== '',
  });
  const weights = useQuery({
    queryKey: ['measurement', householdId, { petId }],
    queryFn: () => measurements.list(householdId, petId),
    enabled: householdId !== '',
  });
  const data = card.data ?? null;
  const cardId = data?.id ?? '';
  // The reunion dialog keeps the last card id while it leaves.
  const [lastCardId, setLastCardId] = useState(cardId);
  if (cardId !== '' && cardId !== lastCardId) setLastCardId(cardId);
  // The active link, read from the server, so the QR is there again after a reload (E1).
  const linkKey = ['emergency-link', cardId];
  const linkQuery = useQuery({
    queryKey: linkKey,
    queryFn: () => emergency.getLink(cardId),
    enabled: cardId !== '' && !demo,
  });
  const linkState: EmergencyLinkState | null = linkQuery.data ?? null;
  const url = linkState?.url ?? null;
  const visible = (data?.data.visibleFields as string[] | undefined) ?? DEFAULT_VISIBLE;
  const tags = useMedicalTags(petId, visible);
  const lastWeight = (weights.data ?? []).filter((m) => m.data.kind === 'weight').at(-1);
  const lost = data?.data.isLost === true;
  const microchip = text(pet.data.microchipId);
  useEffect(() => {
    if (chipSaved.current && !chipSheet && microchip !== '') {
      chipSaved.current = false;
      heading.current?.focus();
    }
  }, [microchip, chipSheet]);
  const owner = canEdit;

  const run = async (work: () => Promise<void>) => {
    setError('');
    try {
      await work();
    } catch (err) {
      if (!(err instanceof EmergencyError)) throw err;
      setError(t(`emergency.error.${err.kind}` as MessageKey));
    }
  };

  const print = () => {
    document.body.classList.add('printing-card');
    const done = () => {
      document.body.classList.remove('printing-card');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    window.print();
  };

  const breed = [
    text(pet.data.breed),
    lastWeight ? formatMeasurement('weight', Number(lastWeight.data.value), prefs) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  // If found lists exactly what the public page shows (SPEC-petcare-003 5.6.2): a value only
  // when it is ticked and filled, with no fallback to the account's name.
  const shown = (field: 'ownerDisplayName' | 'ownerPhone' | 'notes') =>
    visible.includes(field) ? text(data?.data[field]) : '';
  const contactName = shown('ownerDisplayName');
  const phone = shown('ownerPhone');
  const notes = shown('notes');
  const phoneSaved = text(data?.data.ownerPhone) !== '';
  const lostBody = t(phone ? 'emergency.lostAlertBody' : 'emergency.lostAlertBodyNoPhone', {
    name: petName,
  });
  const editButton = (key: 'emergency.editCard' | 'emergency.setUp') => (
    <button type="button" className="linkbtn" onClick={() => setEditing(true)}>
      {t(key)}
    </button>
  );

  /** The new link goes straight into the cache: without a key the server shows it only now. */
  const makeLink = (toast?: string) =>
    run(async () => {
      const created = await emergency.createLink(cardId);
      queries.setQueryData(linkKey, created);
      void queries.invalidateQueries({ queryKey: ['emergency-activity', cardId] });
      if (toast) showToast(toast);
    });
  const revokeLink = () =>
    run(async () => {
      await emergency.revokeLink(cardId);
      queries.setQueryData(linkKey, null);
      void queries.invalidateQueries({ queryKey: ['emergency-activity', cardId] });
      showToast(t('emergency.linkRevoked'));
    });
  const manages = owner && data !== null && !demo;
  const revoke =
    manages && linkState ? (
      <Button variant="secondary" onClick={() => setConfirming('revoke')}>
        {t('emergency.revokeLink')}
      </Button>
    ) : null;
  const linkBusy = cardId !== '' && !demo && linkQuery.isPending;
  const activeSince = linkState ? (
    <p className="muted">
      {t('emergency.activeSince', { date: formatDate(linkState.createdAt, prefs) })}
    </p>
  ) : null;
  const foundToast = () => showToast(t('emergency.foundToast', { name: petName }));
  // Read when markFound resolves, not when it was tapped (SPEC-petcare-003 5.6.8).
  const reunionReady = useRef(false);
  useEffect(() => {
    reunionReady.current = linkState !== null && !demo;
  });
  useEffect(() => {
    if (focusNext.current === null) return;
    // Skip an inert copy in a hidden neighbour pane (R-SW-11).
    const target = Array.from(
      document.querySelectorAll<HTMLElement>(`[data-focus="${focusNext.current}"]`),
    ).find((el) => el.closest('[inert]') === null);
    if (!target) return;
    target.focus();
    focusNext.current = null;
  });
  const turnOff = () => {
    emergency.markFound(householdId, petId).then(
      () => {
        if (passed) {
          // No reunion dialog for a pet that passed away, and the opener is about to go: focus
          // goes to the hero heading (UQ-10).
          foundToast();
          heading.current?.focus();
        } else if (reunionReady.current) setReunion(true);
        else foundToast();
      },
      () => showToast(t('form.saveFailed')),
    );
  };
  const lostButton = lost ? (
    <Button variant="secondary" onClick={turnOff}>
      {t('emergency.markFound')}
    </Button>
  ) : passed ? null : (
    <Button variant="danger" data-focus="lost" onClick={() => setLosing(true)}>
      {t('emergency.markLostNamed', { name: petName })}
    </Button>
  );

  if (card.isPending) {
    return (
      <Card>
        <EmptyState busy>{t('ui.loading')}</EmptyState>
      </Card>
    );
  }

  const cardPanel = (
    <Card data-area="card">
      <div className="emhero">
        <PetAvatar pet={pet} size={wide ? 88 : 96} />
        <div className="l">
          <h2 ref={heading} tabIndex={-1}>
            {petName}
          </h2>
          {snapshot.news ? <p className="news">{newsText(snapshot.news)}</p> : null}
          {breed ? <span className="muted">{breed}</span> : null}
          <span className="chip-id" data-copyable={microchip ? '' : undefined}>
            {microchip ? (
              t('emergency.microchipLine', { id: microchip })
            ) : canEditPet ? (
              <button
                type="button"
                className="linkbtn"
                onClick={() => {
                  chipSaved.current = false;
                  setChipSheet(true);
                }}
              >
                {t('emergency.addMicrochip')}
              </button>
            ) : (
              t('emergency.microchipNone')
            )}
          </span>
        </div>
      </div>
      {demo ? <Banner>{t('demo.emergencyDisabled')}</Banner> : null}
      {!owner ? <Banner>{t('emergency.ownerOnly')}</Banner> : null}
      {error ? <Banner tone="warn">{error}</Banner> : null}
      {linkQuery.isError ? (
        <Banner tone="warn">
          {t(
            `emergency.error.${linkQuery.error instanceof EmergencyError ? linkQuery.error.kind : 'other'}` as MessageKey,
          )}{' '}
          <button type="button" className="linkbtn" onClick={() => void linkQuery.refetch()}>
            {t('ui.retry')}
          </button>
        </Banner>
      ) : null}
      <div className="qrrow">
        {url ? (
          <LinkQr link={url} label={t('emergency.qr')} />
        ) : (
          <div className="qr empty-qr" aria-busy={linkBusy || undefined}>
            <Icon name="shield" />
            <span>
              {linkBusy
                ? t('ui.loading')
                : linkState
                  ? t(passed ? 'emergency.passedLinkHidden' : 'emergency.linkHidden')
                  : passed
                    ? t('emergency.passedNoLink', { name: petName })
                    : t('emergency.qrPlaceholder')}
            </span>
          </div>
        )}
        <div className="l">
          {url ? (
            <>
              <code data-testid="emergency-link" data-copyable>
                {url}
              </code>
              <div className="acts">
                <CopyButton
                  value={url}
                  label={t('emergency.copy')}
                  copiedToast={t('emergency.copied')}
                  onNotify={showToast}
                />
                <Button variant="secondary" data-focus="print" onClick={print}>
                  {t('emergency.print')}
                </Button>
              </div>
            </>
          ) : null}
          {activeSince}
          {manages && !linkBusy && !linkQuery.isError && (!passed || (linkState && wide)) ? (
            <div className="acts">
              {passed ? null : linkState ? (
                <Button
                  variant={url ? 'secondary' : 'primary'}
                  onClick={() => setConfirming('new')}
                >
                  {t('emergency.newLink')}
                </Button>
              ) : (
                <Button onClick={() => void makeLink()}>{t('emergency.createLink')}</Button>
              )}
              {wide ? revoke : null}
            </div>
          ) : null}
          <p className="muted">{t('emergency.linkHint')}</p>
        </div>
      </div>
      {url ? (
        <div data-print-card aria-hidden="true">
          <h2>{t('emergency.printTitle')}</h2>
          <LinkQr link={url} label={t('emergency.qr')} />
          <p>{t('emergency.printHint', { name: petName })}</p>
        </div>
      ) : null}
    </Card>
  );
  const foundPanel = (
    <Card data-area="found">
      <SectionHeader
        title={t('emergency.ifFound')}
        {...(owner && data ? { aside: editButton('emergency.editCard') } : {})}
      />
      {!data ? (
        <EmptyState
          {...(owner
            ? {
                action: <Button onClick={() => setEditing(true)}>{t('emergency.setUp')}</Button>,
              }
            : {})}
        >
          {t('emergency.linkNeedsCard')}
        </EmptyState>
      ) : (
        <>
          {phone ? null : phoneSaved ? (
            <EmptyState
              {...(owner
                ? {
                    action: (
                      <Button variant="secondary" onClick={() => setEditing(true)}>
                        {t('emergency.editCard')}
                      </Button>
                    ),
                  }
                : {})}
            >
              {t('emergency.phoneHidden')}
            </EmptyState>
          ) : (
            <EmptyState
              {...(owner
                ? {
                    action: (
                      <Button variant="secondary" onClick={() => setEditing(true)}>
                        {t('emergency.editCard')}
                      </Button>
                    ),
                  }
                : {})}
            >
              {t('emergency.noContact')}
            </EmptyState>
          )}
          {contactName || phone || notes ? (
            <ul>
              {contactName || phone ? (
                <Line
                  title={contactName || t('emergency.ownerRole')}
                  sub={contactName ? t('emergency.ownerRole') : undefined}
                  aside={phone ? <span data-copyable>{phone}</span> : undefined}
                />
              ) : null}
              {notes ? <Line title={t('emergency.field.notes')} sub={notes} /> : null}
            </ul>
          ) : null}
        </>
      )}
    </Card>
  );
  const medicalPanel = (
    <Card data-area="medical">
      <SectionHeader title={t('emergency.medical')} />
      {tags.length > 0 ? (
        <div className="tags">
          {tags.map((name, i) => (
            <span key={`${name}-${i}`} className="tag">
              {name}
            </span>
          ))}
        </div>
      ) : (
        <EmptyState>{t('emergency.noMedical')}</EmptyState>
      )}
    </Card>
  );
  // Not drawn for a pet that passed away unless it is still lost: "Turn off lost mode" is then its
  // only control.
  const lostPanel =
    passed && !lost ? null : (
      <Card data-area="lost">
        <SectionHeader title={t('emergency.lostMode')} />
        <p className="muted">{lostBody}</p>
        {owner ? <div className="acts">{lostButton}</div> : null}
      </Card>
    );
  // Shown while a link exists, to every member who can read the card (SPEC-petcare-003 5.6.4).
  const activityPanel =
    linkState && !demo ? (
      <EmergencyActivity cardId={cardId} wide={wide} drafts={drafts} newSince={snapshot.newSince} />
    ) : null;
  const previewPanel = (
    <Card data-area="preview">
      <SectionHeader
        title={t('emergency.editTitle')}
        {...(url
          ? {
              aside: (
                <a className="linkbtn" href={url} target="_blank" rel="noreferrer">
                  {t('emergency.openPublic')}
                </a>
              ),
            }
          : {})}
      />
      {data ? (
        <FinderPreview pet={pet} card={data.data} />
      ) : (
        <EmptyState>{t('emergency.linkNeedsCard')}</EmptyState>
      )}
    </Card>
  );

  // The phone's two buttons, where the desktop shows the lost and preview panels.
  const acts =
    owner && (lostButton || revoke) ? (
      <div className="acts">
        {lostButton}
        {revoke}
      </div>
    ) : null;

  return (
    <>
      {lost ? (
        <div className="alert" role="status">
          <Icon name="shield" />
          <div>
            <b>{t('emergency.lostAlertTitle')}</b> {lostBody}
            <br />
            {t('emergency.isLost', { date: formatDate(text(data?.data.lostSince), prefs) })}
          </div>
        </div>
      ) : null}
      <Flow
        layout={wide ? 'emergency' : undefined}
        panels={{
          card: cardPanel,
          found: foundPanel,
          medical: medicalPanel,
          activity: activityPanel,
          lost: wide ? lostPanel : null,
          preview: wide ? previewPanel : null,
          acts: wide ? null : acts,
        }}
        plan={PLAN}
        flat={[['card'], ['found', 'medical', 'activity', 'lost', 'preview', 'acts']]}
      />
      {/* Always mounted, so it can leave with an exit; it keeps its last question for its text. */}
      <Dialog
        open={confirming !== null}
        title={
          asked === 'revoke' ? t('emergency.confirmRevokeTitle') : t('emergency.confirmNewTitle')
        }
        onClose={() => setConfirming(null)}
      >
        <p>{t('emergency.confirmBody')}</p>
        <div className="acts">
          <Button
            variant="danger"
            onClick={() => {
              setConfirming(null);
              void (asked === 'revoke' ? revokeLink() : makeLink(t('emergency.newLinkToast')));
            }}
          >
            {asked === 'revoke' ? t('emergency.revokeLink') : t('emergency.newLink')}
          </Button>
          <Button variant="secondary" onClick={() => setConfirming(null)}>
            {t('emergency.cancel')}
          </Button>
        </div>
      </Dialog>
      <ReunionDialog
        open={reunion && cardId !== ''}
        cardId={lastCardId}
        petName={petName}
        onKeep={() => {
          setReunion(false);
          foundToast();
          focusNext.current = 'lost';
        }}
        onMade={() => {
          setReunion(false);
          focusNext.current = 'print';
        }}
      />
      <Sheet open={editing} label={t('emergency.editTitle')} onClose={() => setEditing(false)}>
        <EmergencyCardSheet card={data} petId={petId} onClose={() => setEditing(false)} />
      </Sheet>
      <PetEditSheet
        pet={pet}
        open={chipSheet}
        focusField="microchipId"
        onSaved={() => {
          chipSaved.current = true;
        }}
        onClose={() => setChipSheet(false)}
      />
      <Sheet
        open={losing}
        label={t('emergency.markLostNamed', { name: petName })}
        onClose={() => setLosing(false)}
      >
        <LostSheet petId={petId} petName={petName} onClose={() => setLosing(false)} />
      </Sheet>
    </>
  );
}
