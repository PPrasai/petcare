import { useState } from 'react';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { StoredRecord } from '../../application/ports/record-store';
import { t } from '../../i18n/t';
import type { MessageKey } from '../../i18n/en';
import {
  Banner,
  Button,
  Card,
  CopyButton,
  EmptyState,
  Icon,
  Line,
  PageHeader,
  SectionHeader,
} from '../../ui';
import { usePresence } from '../../ui/use-presence';
import { LoadError } from '../shared/LoadError';
import { EditButton, useEditTap } from '../shared/EditButton';
import { useCan, useCanDelete, useHouseholdId } from '../shared/permissions';
import { useRemoval } from '../shared/removal';
import { useServices } from '../shared/services-context';
import { useWideScreen } from '../shared/use-wide-screen';
import { useToastStore } from '../shared/toast';
import { claimOpener } from '../shared/form-stack/opener';
import { contactDraft, contactValues } from './ContactForm';
import { useFormStackStore } from '../../state/form-stack';

export { CONTACT_ROLES } from './ContactForm';

const field = (c: StoredRecord, key: string) => (c.data[key] ? String(c.data[key]) : '');
const roleText = (c: StoredRecord) => t(`contacts.role.${String(c.data.role)}` as MessageKey);

/** The selected contact (S-24, from 860 px): its fields with Copy, the note and Delete. */
function ContactDetail({
  c,
  canEdit,
  canDelete,
  onEdit,
  onDelete,
}: {
  c: StoredRecord;
  canEdit: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const show = useToastStore((s) => s.show);
  const name = String(c.data.name);
  const row = (label: string, key: string, link?: ReactNode) =>
    field(c, key) ? (
      <Line
        key={key}
        title={label}
        sub={field(c, key)}
        subCopyable
        actions={
          <>
            {link}
            <CopyButton
              variant="link"
              value={field(c, key)}
              label={t('contacts.copy')}
              copiedToast={t('contacts.copied')}
              onNotify={show}
            />
          </>
        }
      />
    ) : null;
  return (
    <Card data-area="detail">
      <div className="sech">
        <h2>{name}</h2>
        <span className="muted">{roleText(c)}</span>
        {canEdit ? <EditButton name={name} onClick={onEdit} /> : null}
        {canDelete ? (
          <Button variant="danger" aria-label={t('form.deleteLabel', { name })} onClick={onDelete}>
            {t('form.delete')}
          </Button>
        ) : null}
      </div>
      <ul>
        {row(
          t('contacts.phone'),
          'phone',
          <a
            href={`tel:${field(c, 'phone')}`}
            className="linkbtn"
            aria-label={t('contacts.call', { name })}
          >
            {t('contacts.callShort')}
          </a>,
        )}
        {row(t('contacts.email'), 'email')}
        {row(
          t('contacts.websiteShort'),
          'website',
          <a
            href={field(c, 'website')}
            target="_blank"
            rel="noreferrer noopener"
            className="linkbtn"
          >
            {t('contacts.openLink')}
          </a>,
        )}
        {row(t('contacts.address'), 'address')}
      </ul>
      {field(c, 'note') ? <Banner>{field(c, 'note')}</Banner> : null}
    </Card>
  );
}

/** From 860 px: the search, the list and the selected contact side by side (S-24). */
function ContactsDesktop({
  rows,
  loading,
  canCreate,
  canEdit,
  canDelete,
  onAdd,
  onEdit,
  onRemove,
}: {
  rows: StoredRecord[];
  loading: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: (createdBy: string) => boolean;
  onAdd: () => void;
  onEdit: (c: StoredRecord) => void;
  onRemove: (c: StoredRecord, name: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState('');
  const q = query.trim().toLowerCase();
  const shown = rows.filter(
    (c) =>
      q === '' ||
      String(c.data.name).toLowerCase().includes(q) ||
      roleText(c).toLowerCase().includes(q),
  );
  const presence = usePresence(shown, (c) => c.id, { all: rows });
  const current = shown.find((c) => c.id === picked) ?? shown[0];
  const empty = !loading && rows.length === 0;
  const add = (
    <Button onClick={onAdd}>
      <Icon name="plus" /> {t('contacts.add')}
    </Button>
  );
  return (
    <>
      <PageHeader
        title={t('contacts.title')}
        lede={t('contacts.lede')}
        {...(canCreate && !empty ? { actions: add } : {})}
      />
      {empty || loading ? (
        <div className="two" data-layout="single">
          <Card data-area="empty">
            <EmptyState icon="vet" busy={loading} action={canCreate && !loading ? add : undefined}>
              {loading ? t('ui.loading') : t('empty.contacts')}
            </EmptyState>
          </Card>
        </div>
      ) : (
        <div className="two" data-layout="contacts">
          <Card data-area="list">
            <SectionHeader title={t('contacts.list')} />
            <input
              type="search"

              aria-label={t('contacts.search')}
              placeholder={t('contacts.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {shown.length === 0 ? <p className="muted">{t('contacts.noMatch')}</p> : null}
            <ul aria-label={t('contacts.list')} {...presence.listProps}>
              {presence.rows.map(({ item: c }) => {
                const name = String(c.data.name);
                const phone = field(c, 'phone');
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="prow"
                      data-testid="contact-row"
                      aria-current={c.id === current?.id ? 'true' : undefined}
                      onClick={() => setPicked(c.id)}
                    >
                      <span className="nm">
                        <b>{name}</b>
                        <span>{[roleText(c), phone].filter(Boolean).join(' · ')}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Card>
          {current ? (
            <ContactDetail
              key={current.id}
              c={current}
              canEdit={canEdit}
              onEdit={() => onEdit(current)}
              canDelete={canDelete(current.createdBy)}
              onDelete={() => onRemove(current, String(current.data.name))}
            />
          ) : null}
        </div>
      )}
    </>
  );
}

/** Vets, clinics, groomers and sitters the household calls (CAP-15). */
export function ContactsPage() {
  const { contacts } = useServices();
  const householdId = useHouseholdId();
  const canCreate = useCan('create', 'contact');
  const canEdit = useCan('update', 'contact');
  const tap = useEditTap();
  const canDelete = useCanDelete('contact');
  const removeRecord = useRemoval();
  const wide = useWideScreen();
  const openForm = (record?: StoredRecord) => {
    const opener = claimOpener();
    useFormStackStore.getState().open('contact', record ? { recordId: record.id } : {}, {
      ...(record
        ? { mode: 'edit' as const, draft: { ...contactValues(record) } }
        : { draft: { ...contactDraft() } }),
      ...(opener ? { opener } : {}),
    });
  };
  const list = useQuery({
    queryKey: ['contact', householdId],
    queryFn: () => contacts.list(householdId),
    enabled: householdId !== '',
  });
  const rows = list.data ?? [];
  const presence = usePresence(rows, (c) => c.id);
  if (wide) {
    return (
      <>
        {list.isError ? <LoadError onRetry={() => void list.refetch()} /> : null}
        <ContactsDesktop
          rows={rows}
          loading={list.isPending}
          canCreate={canCreate}
          canEdit={canEdit}
          canDelete={canDelete}
          onAdd={() => openForm()}
          onEdit={(c) => openForm(c)}
          onRemove={(c, name) => void removeRecord(c, name)}
        />
      </>
    );
  }

  return (
    <>
      <PageHeader title={t('contacts.title')} lede={t('contacts.lede')} />
      {list.isError ? <LoadError onRetry={() => void list.refetch()} /> : null}
      <Card className="solo">
        <SectionHeader
          title={t('contacts.list')}
          {...(canCreate
            ? {
                action: {
                  label: t('ui.add'),
                  ariaLabel: t('contacts.addLabel'),
                  onClick: () => openForm(),
                },
              }
            : {})}
        />
        {list.isPending ? <EmptyState busy>{t('ui.loading')}</EmptyState> : null}
        {list.isSuccess && presence.rows.length === 0 ? (
          <EmptyState icon="vet">{t('empty.contacts')}</EmptyState>
        ) : null}
        {presence.rows.length > 0 ? (
          <ul aria-label={t('contacts.list')} {...presence.listProps}>
            {presence.rows.map(({ item: c }) => {
              const name = String(c.data.name);
              const phone = c.data.phone ? String(c.data.phone) : '';
              const email = c.data.email ? String(c.data.email) : '';
              const site = c.data.website ? String(c.data.website) : '';
              return (
                <Line
                  titleProps={canEdit ? tap(name, () => openForm(c)) : undefined}
                  key={c.id}
                  testId="contact-row"
                  subCopyable
                  title={name}
                  sub={
                    <>
                      {[t(`contacts.role.${String(c.data.role)}` as MessageKey), phone]
                        .filter(Boolean)
                        .join(' · ')}
                      {c.data.address ? (
                        <span className="sub2">{String(c.data.address)}</span>
                      ) : null}
                      {c.data.note ? <span className="sub2">{String(c.data.note)}</span> : null}
                    </>
                  }
                  actions={
                    <span className="acts">
                      {phone ? (
                        <a
                          className="xbtn"
                          href={`tel:${phone}`}
                          aria-label={t('contacts.call', { name })}
                        >
                          <Icon name="phone" />
                        </a>
                      ) : null}
                      {email ? (
                        <a
                          className="xbtn"
                          href={`mailto:${email}`}
                          aria-label={t('contacts.emailTo', { name })}
                        >
                          <Icon name="mail" />
                        </a>
                      ) : null}
                      {site ? (
                        <a
                          className="xbtn"
                          href={site}
                          target="_blank"
                          rel="noreferrer noopener"
                          aria-label={t('contacts.site', { name })}
                        >
                          <Icon name="globe" />
                        </a>
                      ) : null}
                      {canEdit ? <EditButton name={name} onClick={() => openForm(c)} /> : null}
                      {canDelete(c.createdBy) ? (
                        <button
                          type="button"
                          className="xbtn"
                          aria-label={t('form.deleteLabel', { name })}
                          onClick={() => void removeRecord(c, name)}
                        >
                          <Icon name="x" />
                        </button>
                      ) : null}
                    </span>
                  }
                />
              );
            })}
          </ul>
        ) : null}
      </Card>
    </>
  );
}
