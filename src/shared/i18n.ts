export const languages = {
  en: 'English',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  es: 'Español',
  fr: 'Français',
  ja: '日本語',
  de: 'Deutsch',
  'pt-BR': 'Português (Brasil)',
  ko: '한국어',
  ru: 'Русский',
} as const;
export type Language = keyof typeof languages;
export type LanguagePreference = Language | 'auto';
export const languageKey = 'twigdesk_language';
let dictionary: Record<string, string> = {};

// Entry points load the selected catalog before the first render.
export let language: Language = 'zh-CN';
export let languagePreference: LanguagePreference = 'auto';

function resolvePreference(value: unknown): LanguagePreference {
  return typeof value === 'string' && Object.hasOwn(languages, value) ? value as Language : 'auto';
}

export function matchLocale(tag: string): Language | undefined {
  try {
    const locale = new Intl.Locale(tag.replaceAll('_', '-'));
    if (locale.language === 'zh') {
      // Explicit script takes precedence over the region, e.g. zh-Hans-HK.
      return locale.maximize().script === 'Hant' ? 'zh-TW' : 'zh-CN';
    }
    if (locale.language === 'pt') return 'pt-BR';
    if (Object.hasOwn(languages, locale.language)) return locale.language as Language;
  } catch {
    // Skip malformed tags and continue with the next browser preference.
  }
}

async function browserLanguage(web: boolean): Promise<Language> {
  const i18n = web ? undefined : globalThis.chrome?.i18n;
  const ui = i18n?.getUILanguage?.();
  const match = ui && matchLocale(ui);
  if (match) return match;

  const browser = globalThis.navigator;
  const preferred = await i18n?.getAcceptLanguages?.().catch(() => undefined);
  const fallback = browser?.languages?.length ? browser.languages : [browser?.language];
  for (const tag of preferred?.length ? preferred : fallback) {
    const code = matchLocale(tag);
    if (code) return code;
  }
  return 'en';
}

export function tr(source: string, ...values: (string | number | null | undefined | boolean)[]): string {
  const text = Object.hasOwn(dictionary, source) ? dictionary[source] : source;
  // Substitute once. A title containing "{1}" must stay exactly as entered.
  return values.length ? text.replace(/\{(\d+)\}/g, (_, i) => String(values[i] ?? '')) : text;
}

type CatalogLoader = (code: Exclude<Language, 'zh-CN'>) => Promise<Record<string, string>>;
let applyWebLanguage: ((value: unknown) => Promise<void>) | undefined;

export async function saveLanguage(value: string) {
  const next = resolvePreference(value);
  if (applyWebLanguage) {
    localStorage.setItem(languageKey, next);
    await applyWebLanguage(next);
  } else {
    await chrome.storage.local.set({ [languageKey]: next });
  }
}

export async function startLanguage(render?: () => void, webCatalog?: CatalogLoader) {
  const load = async (code: Language): Promise<Record<string, string>> => {
    if (code === 'zh-CN') return {};
    if (webCatalog) return webCatalog(code);
    const response = await fetch(chrome.runtime.getURL('locales/' + code + '.json'));
    if (!response.ok) throw new Error('Missing language catalog');
    return response.json();
  };
  let revision = 0;
  async function apply(value: unknown) {
    const current = ++revision;
    languagePreference = resolvePreference(value);
    let next = languagePreference === 'auto' ? await browserLanguage(!!webCatalog) : languagePreference;
    if (current !== revision) return;
    let messages: Record<string, string> = {};
    try {
      messages = await load(next);
    } catch {
      next = 'en';
      messages = await load(next).catch(() => ({}));
    }
    // A newer choice may arrive while a packaged catalog is still loading.
    if (current !== revision) return;
    dictionary = messages;
    language = next;
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language;
      if (location.pathname.endsWith('/options.html')) document.title = tr('设置 · TwigDesk');
    }
    render?.();
  }
  globalThis.addEventListener?.('languagechange', () => {
    if (revision && languagePreference === 'auto') void apply('auto');
  });
  if (webCatalog) {
    applyWebLanguage = apply;
    window.addEventListener('storage', event => {
      if (event.key === languageKey || event.key === null) void apply(event.newValue);
    });
    let saved: string | null = null;
    try { saved = localStorage.getItem(languageKey); } catch { /* Storage disabled. */ }
    await apply(saved);
    return;
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[languageKey]) void apply(changes[languageKey].newValue);
  });
  const saved = await chrome.storage.local.get(languageKey).catch(() => ({} as Record<string, unknown>));
  if (!revision) await apply(saved[languageKey]);
}

export function localizedPrompt(prompt: string) {
  if (language === 'zh-CN') return prompt;
  return prompt.replace(/简体中文|中文/g, languages[language]).replace(/汉字/g, '字符') +
    '\nWrite all user-visible output in ' + languages[language] + '. Keep JSON keys, identifiers and URLs unchanged.';
}

export function monthTitle(year: number, month: number) {
  return new Date(year, month, 1).toLocaleDateString(language, { year: 'numeric', month: 'long' });
}

export function weekdays(mondayFirst = false) {
  const format = new Intl.DateTimeFormat(language, { weekday: language.startsWith('zh') ? 'narrow' : 'short' });
  return Array.from({ length: 7 }, (_, index) => format.format(new Date(2024, 0, index + (mondayFirst ? 1 : 7))));
}
