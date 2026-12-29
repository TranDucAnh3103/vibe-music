import { createSignal } from 'solid-js';
import en from './en.json';
import vi from './vi.json';

type Language = 'en' | 'vi';
export type Message = keyof typeof en;
const messages: Record<Language, Record<Message, string>> = { en, vi };
const storageKey = 'vibe-language';

function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === 'en' || saved === 'vi') return saved;
  } catch {
    // Storage can be unavailable when the browser restricts access.
  }
  return typeof navigator !== 'undefined' && /^vi\b/i.test(navigator.language) ? 'vi' : 'en';
}

const [language, updateLanguage] = createSignal<Language>(initialLanguage());
export { language };

function updateDocumentLanguage() {
  if (typeof document !== 'undefined') document.documentElement.lang = language();
}

updateDocumentLanguage();

export function setLanguage(value: Language) {
  updateLanguage(value);
  updateDocumentLanguage();
  try {
    localStorage.setItem(storageKey, value);
  } catch {
    // The selection stays active for this session.
  }
}

export function t(message: Message, values: readonly (string | number)[] = []): string {
  const template = messages[language()][message];
  return values.length === 0
    ? template
    : template.replace(/\{(\d+)\}/g, (token, index: string) => {
        const value = values[Number(index)];
        return value === undefined ? token : String(value);
      });
}

export function locale(): string {
  return language() === 'vi' ? 'vi-VN' : 'en-US';
}

const messageByEnglish = new Map(Object.entries(en).map(([key, text]) => [text, key as Message]));

export function translateText(text: string): string {
  const key = messageByEnglish.get(text);
  return key ? t(key) : text;
}

const knownVietnameseMessages = new Set(Object.values(vi));

export function localizeError(text: string, fallback: Message = 'errorDetailUnavailable'): string {
  if (!text || language() === 'en') return text;
  const key = messageByEnglish.get(text);
  return key ? t(key) : knownVietnameseMessages.has(text) ? text : t(fallback);
}
