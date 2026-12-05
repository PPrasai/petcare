import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { EmergencyError } from '../../application/ports/emergency-api';
import type { FinderReply } from '../../application/ports/emergency-api';
import { t } from '../../i18n/t';
import { Banner, Button, Icon, TextField } from '../../ui';
import { useServices } from '../shared/services-context';

type Location = NonNullable<FinderReply['location']>;
type LocationState = { kind: 'none' } | { kind: 'denied' } | { kind: 'added'; at: Location };

const MESSAGE_MAX = 500;
const CONTACT_MAX = 100;
/** The counter shows from this many characters (SPEC-petcare-003 5.6.3). */
const COUNTER_FROM = 400;

/**
 * "Help {name} get home" on the public page (SPEC-petcare-003 5.6.3). Nothing is read from the
 * finder's device until they press a button: the location only on "Share my location".
 */
export function FinderForm({
  token,
  name,
  onGone,
  onSent,
  onDirtyChange,
  closed = false,
}: {
  token: string;
  name: string | undefined;
  onGone: () => void;
  /**
   * Called after the server accepted the reply (204); the page fetches the board again. `message`
   * is the trimmed text that was sent, undefined for a contact-only or location-only reply.
   */
  onSent?: (message: string | undefined) => void;
  /** Reports whether the form holds typed text that was not sent (message or contact). */
  onDirtyChange?: (dirty: boolean) => void;
  /** The link is gone but the finder had typed text: keep the form, say so, and disable Send. */
  closed?: boolean;
}) {
  const { emergency } = useServices();
  const id = useId();
  const [message, setMessage] = useState('');
  const [contact, setContact] = useState('');
  const [location, setLocation] = useState<LocationState>({ kind: 'none' });
  const [locating, setLocating] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const errorId = `${id}-error`;
  const messageBox = useRef<HTMLTextAreaElement>(null);
  const focusMessage = useRef(false);
  const sentLine = useRef<HTMLParagraphElement>(null);
  const goneId = `${id}-gone`;
  const dirty = !sent && (message.trim() !== '' || contact.trim() !== '');
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  // The form is replaced by the Sent view (focus would fall to the page) and back: focus follows,
  // to the Sent line after a send, to the message box after "Send another message".
  useEffect(() => {
    if (sent) sentLine.current?.focus();
    else if (focusMessage.current) {
      focusMessage.current = false;
      messageBox.current?.focus();
    }
  }, [sent]);
  // The link went away: an older send error (a 429) no longer applies under the Gone banner.
  useEffect(() => {
    if (closed) setError(null);
  }, [closed]);
  const title = name ? t('public.helpTitle', { name }) : t('public.helpTitleNoName');

  function shareLocation() {
    if (!('geolocation' in navigator)) {
      setLocation({ kind: 'denied' });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        setError(null);
        setLocation({
          kind: 'added',
          at: {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracyM: Math.round(position.coords.accuracy),
          },
        });
      },
      () => {
        setLocating(false);
        setLocation({ kind: 'denied' });
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  }

  function sendAnother() {
    setMessage('');
    setContact('');
    setLocation({ kind: 'none' });
    setError(null);
    setSent(false);
    focusMessage.current = true;
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (closed) return;
    const reply: FinderReply = {};
    if (message.trim()) reply.message = message.trim();
    if (contact.trim()) reply.contact = contact.trim();
    if (location.kind === 'added') reply.location = location.at;
    if (Object.keys(reply).length === 0) {
      setError(t('public.needSomething'));
      return;
    }
    setError(null);
    setSending(true);
    try {
      await emergency.sendReply(token, reply);
      setSent(true);
      onSent?.(reply.message);
    } catch (failure) {
      const kind = failure instanceof EmergencyError ? failure.kind : 'other';
      if (kind === 'notFound') onGone();
      else setError(t(kind === 'rateLimited' ? 'public.rateLimited' : 'public.sendError'));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="card pad finder" data-area="help">
      <div className="sech">
        <h2>{title}</h2>
      </div>
      <p className="muted">{t('public.notice')}</p>
      {closed ? (
        <Banner id={goneId} tone="warn">
          {t('public.gone')}
        </Banner>
      ) : null}
      {sent ? (
        <>
          <p role="status" className="sent" ref={sentLine} tabIndex={-1}>
            {t('public.sent')}
          </p>
          <p className="muted">{t('public.checkBack')}</p>
          <Button type="button" variant="secondary" onClick={sendAnother}>
            {t('public.sendAnother')}
          </Button>
        </>
      ) : (
        <form className="stack" onSubmit={(e) => void send(e)} noValidate>
          {location.kind === 'added' ? (
            <div className="located">
              <Icon name="pin" />
              <span>{t('public.locationAdded', { m: location.at.accuracyM ?? 0 })}</span>
              <button
                type="button"
                className="linkbtn"
                onClick={() => setLocation({ kind: 'none' })}
              >
                {t('public.locationRemove')}
              </button>
            </div>
          ) : (
            <div className="stack">
              <Button
                type="button"
                variant="secondary"
                onClick={shareLocation}
                disabled={locating || closed}
                aria-busy={locating || undefined}
              >
                <Icon name="pin" />
                {t('public.shareLocation')}
              </Button>
              {location.kind === 'denied' ? (
                <p className="muted" role="status">
                  {t('public.locationDenied')}
                </p>
              ) : null}
            </div>
          )}
          <div className="fld">
            <label className="label" htmlFor={`${id}-message`}>
              {t('public.message')}
            </label>
            <textarea
              id={`${id}-message`}
              ref={messageBox}
              rows={3}
              maxLength={MESSAGE_MAX}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              aria-describedby={
                [error ? errorId : '', message.length >= COUNTER_FROM ? `${id}-count` : '']
                  .filter(Boolean)
                  .join(' ') || undefined
              }
            />
            {message.length >= COUNTER_FROM ? (
              <span id={`${id}-count`} className="muted count">
                {message.length}/{MESSAGE_MAX}
              </span>
            ) : null}
          </div>
          <TextField
            label={t('public.contact')}
            maxLength={CONTACT_MAX}
            autoComplete="tel"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            aria-describedby={error ? errorId : undefined}
          />
          {error ? (
            <p id={errorId} className="err" role="alert">
              {error}
            </p>
          ) : null}
          <Button
            type="submit"
            disabled={sending || closed}
            aria-busy={sending || undefined}
            aria-describedby={closed ? goneId : undefined}
          >
            {t('public.send')}
          </Button>
        </form>
      )}
    </div>
  );
}
