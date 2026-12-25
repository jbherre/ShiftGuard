import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

const DAY = 86_400_000;

export interface Formats {
  number: (n: number) => string;
  /** 21 Dec 2026 */
  date: (iso: string) => string;
  /** 21 Dec */
  short: (iso: string) => string;
  /** 21 Dec, 16:12 */
  time: (iso: string) => string;
  /** 21 Dec 2026, 16:12 */
  stamp: (iso: string) => string;
  /** Monday, 21 December */
  long: (iso: string) => string;
  /** 3 hours ago */
  ago: (iso: string, now?: Date) => string;
  list: (items: readonly string[]) => string;
}

/** A day without time ("2026-12-21") is that day everywhere, not midnight UTC. */
const parse = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);

export function formats(language: string, minutesAgo: string): Formats {
  const make = (options: Intl.DateTimeFormatOptions) => {
    const format = new Intl.DateTimeFormat(language, options);
    // Dates come from scanner reports: an invalid one must not break the page.
    return (iso: string) => {
      const date = parse(iso);
      return Number.isNaN(date.getTime()) ? iso : format.format(date);
    };
  };
  const number = new Intl.NumberFormat(language);
  const relative = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  const list = new Intl.ListFormat(language, { type: 'conjunction' });
  return {
    number: (n) => number.format(n),
    date: make({ day: 'numeric', month: 'short', year: 'numeric' }),
    short: make({ day: 'numeric', month: 'short' }),
    time: make({ day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }),
    stamp: make({
      ...{ day: 'numeric', month: 'short', year: 'numeric' },
      ...{ hour: 'numeric', minute: '2-digit' },
    }),
    long: make({ weekday: 'long', day: 'numeric', month: 'long' }),
    ago: (iso, now = new Date()) => {
      const hours = Math.round((now.getTime() - parse(iso).getTime()) / 3_600_000);
      if (Number.isNaN(hours)) return iso;
      if (hours < 1) return minutesAgo;
      return hours < 24
        ? relative.format(-hours, 'hour')
        : relative.format(-Math.round(hours / 24), 'day');
    },
    list: (items) => list.format(items),
  };
}

export function useFormat(): Formats {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  return useMemo(() => formats(language, t('pipe.minutes')), [language, t]);
}

/** Whole days from today to a date: negative when it already passed. */
export function daysUntil(iso: string, now: Date): number {
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((midnight(parse(iso)) - midnight(now)) / DAY);
}
