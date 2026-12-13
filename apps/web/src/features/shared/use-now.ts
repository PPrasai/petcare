import { useEffect, useState } from 'react';

/**
 * The current time, refreshed every minute so "overdue" and "today" stay right on an open page,
 * and again (before paint) whenever `refreshOn` changes: a record just saved is stamped with the
 * clock, so a `now` read a few seconds earlier would still count it as "later than now".
 */
export function useNow(intervalMs = 60_000, refreshOn?: unknown): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  const [seen, setSeen] = useState(refreshOn);
  if (seen !== refreshOn) {
    // Adjusting state while rendering (not in an effect): React re-renders at once, before paint.
    setSeen(refreshOn);
    setNow(new Date());
  }
  return now;
}
