/** One screen text in English (default), Hinglish and Hindi. */
export type Entry = { english: string; hinglish: string; hindi: string };

/** Keeps each message file a plain object literal (scripts/export-te-messages.mjs reads it). */
export const m = <T extends Record<string, Entry>>(t: T) => t;
