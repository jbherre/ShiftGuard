import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en } from './messages/en.js';
import { es } from './messages/es.js';

/** The shape of the English texts; Spanish must match it key by key. */
export type Messages = Texts<typeof en>;
type Texts<T> = { [K in keyof T]: T[K] extends string ? string : Texts<T[K]> };

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: typeof en };
  }
}

export const LANGUAGES = ['en', 'es'] as const;
export type Language = (typeof LANGUAGES)[number];
const STORAGE_KEY = 'sg-lang';

const isLanguage = (v: unknown): v is Language => LANGUAGES.some((l) => l === v);

/** What the person chose, or the first supported language of the browser, or English. */
export function preferredLanguage(
  saved: string | null,
  browser: readonly string[] = navigator.languages,
): Language {
  if (isLanguage(saved)) return saved;
  return browser.map((l) => l.slice(0, 2)).find(isLanguage) ?? 'en';
}

/** Storage can be blocked (private windows, embedded frames): the choice then lasts one visit. */
export function readSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function saveSetting(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not saved; nothing else depends on it.
  }
}

export async function startI18n(
  language: Language = preferredLanguage(readSetting(STORAGE_KEY)),
): Promise<void> {
  i18next.on('languageChanged', (l) => {
    document.documentElement.lang = l;
  });
  await i18next.use(initReactI18next).init({
    lng: language,
    fallbackLng: 'en',
    resources: { en: { translation: en }, es: { translation: es } },
    // React escapes every text; escaping here too would show &amp; on the page.
    interpolation: { escapeValue: false },
  });
}

export async function setLanguage(language: Language): Promise<void> {
  saveSetting(STORAGE_KEY, language);
  await i18next.changeLanguage(language);
}
