/**
 * Opening hours in IST (Asia/Kolkata), including ranges that pass midnight
 * such as "18:00-02:00". ENFORCE_HOURS is off by default: see README for why.
 */

function istMinutesNow(now: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(now));
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  // Intl can report hour 24 for midnight in some locales.
  return ((hour % 24) * 60) + minute;
}

function parseClock(value: string): number | undefined {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return undefined;
  return hour * 60 + minute;
}

export function isWithinOpenHours(openHours: string, now: number): boolean {
  const [startText, endText] = openHours.split('-');
  const start = startText ? parseClock(startText) : undefined;
  const end = endText ? parseClock(endText) : undefined;
  if (start === undefined || end === undefined) return false;

  const current = istMinutesNow(now);
  if (end > start) {
    return current >= start && current < end;
  }
  // Range crosses midnight: e.g. 18:00-02:00
  return current >= start || current < end;
}
