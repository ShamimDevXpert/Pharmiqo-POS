import { en, type MessageKey } from "./en";

export type { MessageKey };

/** Translate a key, filling {placeholders}. English only until the Bangla dictionary is approved. */
export function t(key: MessageKey, vars?: Record<string, string>): string {
  let text: string = en[key];
  if (vars) for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, v);
  return text;
}
