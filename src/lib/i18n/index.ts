import { bn } from "./bn";
import { en, type MessageKey } from "./en";
import { currentLocale } from "./locale";

export type { MessageKey };

/** Translate a key into the language of the page, filling {placeholders}. */
export function t(key: MessageKey, vars?: Record<string, string>): string {
  let text: string = (currentLocale() === "bn" ? bn : en)[key];
  if (vars) for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, v);
  return text;
}
