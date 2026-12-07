import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState } from 'react';
import { ARCHIVE_REASONS } from '../../application/pet-form';
import type { ArchiveReason } from '../../application/pet-form';
import type { StoredRecord } from '../../application/ports/record-store';
import { t } from '../../i18n/t';
import type { MessageKey } from '../../i18n/en';
import { formatDate } from '../../lib/format';
import { useConnectivityStore } from '../../state/connectivity';
import { useSessionStore } from '../../state/session';
import { Banner, Button, Dialog, SegmentedControl, Sheet, SheetHead, TextField } from '../../ui';
import { useDemo } from '../shared/demo';
import { useCan, useHouseholdId } from '../shared/permissions';
import { useServices } from '../shared/services-context';
import { useFocusInvalid } from '../shared/use-focus-invalid';
import { useToastStore } from '../shared/toast';
import { useToday } from '../health/hooks';
import { PetForm } from './PetForm';

function Fact({
  label,
  children,
  copyable,
}: {
  label: string;
  children: string;
  copyable?: boolean;
}) {
  if (!children) return null;
  return (
    <div>
      <span className="label">{label}</span>
      <b data-copyable={copyable ? '' : undefined}>{children}</b>
    </div>
  );
}

/** The edit sheet, shared by the details footer and, from 860 px, the profile header. */
export function PetEditSheet({
  pet,
  open,
  onClose,
  focusField,
  onSaved,
}: {
  pet: StoredRecord;
  open: boolean;
  onClose: () => void;
  /** Called once the changes are saved, just before the sheet closes. */
  onSaved?: () => void;
  focusField?: 'microchipId';
}) {
  const { pets } = useServices();
  const show = useToastStore((s) => s.show);
  const name = String(pet.data.name);
  return (
    <Sheet open={open} label={t('pet.editTitle', { name })} onClose={onClose}>
      <SheetHead title={t('pet.editTitle', { name })} onClose={onClose} />
      <PetForm
        initial={pets.formValues(pet)}
        submitLabel={t('petForm.saveChanges')}
        onCancel={onClose}
        {...(focusField ? { focusField } : {})}
        onSubmit={async (values) => {
          await pets.update(pet.id, values);
          show(t('pet.saved', { name: values.name.trim() || name }));
          onSaved?.();
          onClose();
        }}
      />
    </Sheet>
  );
}

const NO_ERRORS = {};

/**
 * The archive dialog (SPEC-petcare-003 5.8.3). "Passed away" asks for a date, says that lost mode
 * goes off, and offers to turn off the tag link: a checkbox when an active link is known
 * (online, not in the demo), else a note that it can be done later from the emergency card.
 */
function ArchiveDialog({
  pet,
  card,
  open,
  onClose,
  onArchived,
}: {
  pet: StoredRecord;
  card: StoredRecord | null;
  open: boolean;
  onClose: () => void;
  /** After the write succeeded; the opener is gone by then, so the page moves focus. */
  onArchived: () => void;
}) {
  const { pets, emergency } = useServices();
  const queries = useQueryClient();
  const show = useToastStore((s) => s.show);
  const demo = useDemo();
  const online = useConnectivityStore((s) => s.online);
  const today = useToday();
  const name = String(pet.data.name);
  const reasonId = useId();
  const [reason, setReason] = useState<ArchiveReason>('other');
  const [passedOn, setPassedOn] = useState(today);
  const [revoke, setRevoke] = useState(true);
  const [invalid, setInvalid] = useState<{ passedOn: true } | null>(null);
  const dialogEl = useRef<HTMLElement | null>(null);
  useFocusInvalid(dialogEl, invalid ?? NO_ERRORS);
  const passing = reason === 'deceased';
  const cardId = card?.id ?? '';
  const link = useQuery({
    queryKey: ['emergency-link', cardId],
    queryFn: () => emergency.getLink(cardId),
    enabled: open && passing && cardId !== '' && !demo && online,
  });
  const hasLink = online && !demo && link.data != null;
  const offlineNote = cardId !== '' && !demo && (!online || link.isError);
  const lostNow = card?.data.isLost === true;

  const confirm = async () => {
    if (passing && (passedOn === '' || passedOn > today)) {
      setInvalid({ passedOn: true });
      return;
    }
    const revokeLink = passing && online && hasLink && revoke;
    onClose();
    try {
      await pets.archive(pet.id, reason, passing ? passedOn : undefined);
    } catch {
      show(t('form.saveFailed'));
      return;
    }
    onArchived();
    if (!revokeLink) return;
    try {
      await emergency.revokeLink(cardId);
      void queries.invalidateQueries({ queryKey: ['emergency-link', cardId] });
      void queries.invalidateQueries({ queryKey: ['emergency-activity', cardId] });
    } catch {
      show(t('pet.revokeFailed', { name }));
    }
  };

  return (
    <Dialog open={open} title={t('pet.archiveTitle', { name })} onClose={onClose}>
      <p
        ref={(el) => {
          dialogEl.current = el?.closest('dialog') ?? null;
        }}
      >
        {passing ? t('pet.passedBody', { name }) : t('pet.archiveBody')}
      </p>
      <div className="fld">
        <span id={reasonId} className="label">
          {t('pet.archiveReason')}
        </span>
        <SegmentedControl
          labelledBy={reasonId}
          value={reason}
          onChange={(v) => {
            setReason(v as ArchiveReason);
            setInvalid(null);
          }}
          options={ARCHIVE_REASONS.map((r) => ({
            value: r,
            label: t(`pet.archiveReason.${r}` as MessageKey),
          }))}
        />
      </div>
      {passing ? (
        <>
          <TextField
            label={t('pet.passedOn')}
            type="date"
            value={passedOn}
            max={today}
            error={invalid ? t('pet.passedOnInvalid') : undefined}
            onChange={(e) => {
              setPassedOn(e.target.value);
              setInvalid(null);
            }}
          />
          {lostNow ? <p className="muted">{t('pet.passedLostOff')}</p> : null}
          {hasLink ? (
            <label className="check">
              <input
                type="checkbox"
                checked={revoke}
                onChange={(e) => setRevoke(e.target.checked)}
              />
              {t('pet.passedRevoke')}
            </label>
          ) : offlineNote ? (
            <p className="muted">{t('pet.passedRevokeOffline', { name })}</p>
          ) : null}
        </>
      ) : null}
      <div className="acts">
        <Button variant="danger" onClick={() => void confirm()}>
          {t('pet.archiveConfirm')}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t('ui.cancel')}
        </Button>
      </div>
    </Dialog>
  );
}

/** Profile details with edit (a sheet) and archive (a dialog); `onEdit` hands the sheet to the profile. */
export function PetOverview({ pet, onEdit }: { pet: StoredRecord; onEdit?: () => void }) {
  const { pets } = useServices();
  const prefs = useSessionStore((s) => s.preferences);
  const show = useToastStore((s) => s.show);
  const canEdit = useCan('update', 'pet');
  const canArchive = useCan('update', 'pet', ['archivedAt']);
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  // The dialog is re-created each time it opens, never when it closes, so close() returns focus.
  const [openCount, setOpenCount] = useState(0);
  const bannerRef = useRef<HTMLDivElement>(null);
  const focusBanner = useRef(false);
  const householdId = useHouseholdId();
  const { emergency } = useServices();
  const card = useQuery({
    queryKey: ['emergencyCard', householdId, { petId: pet.id }],
    queryFn: () => emergency.get(householdId, pet.id),
    enabled: householdId !== '',
  });
  const d = pet.data;
  const name = String(d.name);
  const text = (key: string) => (typeof d[key] === 'string' ? (d[key] as string) : '');
  const date = (key: string) => (text(key) ? formatDate(text(key), prefs) : '');
  const archived = Boolean(d.archivedAt);
  const passed = archived && d.archivedReason === 'deceased';
  useEffect(() => {
    if (archived && focusBanner.current) {
      focusBanner.current = false;
      bannerRef.current?.focus();
    }
  }, [archived]);
  const insurance = (d.insurance ?? {}) as Record<string, string | undefined>;
  const species =
    d.species === 'other' && text('speciesOther')
      ? text('speciesOther')
      : t(`pets.species.${text('species')}` as MessageKey);
  const breed = [text('breed'), d.isMixedBreed === true ? t('petForm.mixed') : '']
    .filter(Boolean)
    .join(' · ');
  const sex = text('sex') ? t(`petForm.sex.${text('sex')}` as MessageKey) : '';
  const born = date('birthDate')
    ? `${date('birthDate')}${d.birthDateEstimated === true ? ` ${t('pet.field.estimated')}` : ''}`
    : '';
  const neutered =
    d.neutered === true
      ? t('petForm.neutered.yes')
      : d.neutered === false
        ? t('petForm.neutered.no')
        : '';
  const insured = [
    insurance.provider,
    insurance.policyNumber,
    insurance.renewsOn ? formatDate(insurance.renewsOn, prefs) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const size = text('sizeCategory') ? t(`petForm.size.${text('sizeCategory')}` as MessageKey) : '';
  const shown = [
    species,
    breed,
    sex,
    born,
    date('adoptedOn'),
    neutered,
    text('colour'),
    text('markings'),
    text('microchipId'),
    insured,
    text('diet'),
    text('bloodType'),
    size,
  ].some(Boolean);

  return (
    <>
      {archived ? (
        <Banner tone="warn" ref={bannerRef} tabIndex={-1}>
          {passed
            ? text('passedOn')
              ? t('pet.passedBanner', { name, date: date('passedOn') })
              : t('pet.passedBannerNoDate', { name })
            : t('pet.archivedBanner')}
          {card.data || canArchive ? (
            <div className="acts">
              {card.data ? (
                <Link to="/emergency" search={{ pet: pet.id }} className="linkbtn">
                  {t('pet.openEmergency')}
                </Link>
              ) : null}
              {canArchive ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    void pets
                      .archive(pet.id, null)
                      .then(() => show(t('pet.restored', { name })))
                      .catch(() => show(t('form.saveFailed')))
                  }
                >
                  {t('pet.restore')}
                </button>
              ) : null}
            </div>
          ) : null}
        </Banner>
      ) : null}
      {!canEdit ? <Banner>{t('pet.readOnly')}</Banner> : null}
      {shown ? (
        <div className="facts">
          <Fact label={t('pet.field.species')}>{species}</Fact>
          <Fact label={t('pet.field.breed')}>{breed}</Fact>
          <Fact label={t('pet.field.sex')}>{sex}</Fact>
          <Fact label={t('pet.field.born')}>{born}</Fact>
          <Fact label={t('pet.field.adopted')}>{date('adoptedOn')}</Fact>
          <Fact label={t('pet.field.neutered')}>{neutered}</Fact>
          <Fact label={t('pet.field.colour')}>{text('colour')}</Fact>
          <Fact label={t('pet.field.markings')}>{text('markings')}</Fact>
          <Fact label={t('pet.field.microchip')} copyable>
            {text('microchipId')}
          </Fact>
          <Fact label={t('pet.field.insurance')}>{insured}</Fact>
          <Fact label={t('pet.field.diet')}>{text('diet')}</Fact>
          <Fact label={t('pet.field.bloodType')}>{text('bloodType')}</Fact>
          <Fact label={t('pet.field.size')}>{size}</Fact>
        </div>
      ) : (
        <p className="empty">{t('pet.noDetails')}</p>
      )}
      {canEdit || (canArchive && !archived) ? (
        <div className="acts">
          {canEdit ? (
            <Button variant="secondary" onClick={onEdit ?? (() => setEditing(true))}>
              {t('pet.editDetails')}
            </Button>
          ) : null}
          {canArchive && !archived ? (
            <Button
              variant="secondary"
              onClick={() => {
                setOpenCount((n) => n + 1);
                setArchiving(true);
              }}
            >
              {t('pet.archive')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {onEdit ? null : <PetEditSheet pet={pet} open={editing} onClose={() => setEditing(false)} />}
      <ArchiveDialog
        key={openCount}
        pet={pet}
        card={card.data ?? null}
        open={archiving}
        onClose={() => setArchiving(false)}
        onArchived={() => {
          if (bannerRef.current) bannerRef.current.focus();
          else focusBanner.current = true;
        }}
      />
    </>
  );
}
