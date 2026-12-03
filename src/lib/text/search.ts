/** Lower case, accents removed, letters and digits only, so "Nampijja-Kato" and "nampijja kato" match. */
export function nameWords(name: string): string[] {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

const maxPrefix = 20;

/** Every prefix of each word, from two letters (one for single-letter words), for array-contains lookups. */
export function wordPrefixes(name: string): string[] {
  const keys = new Set<string>();
  for (const word of nameWords(name)) {
    for (let length = Math.min(2, word.length); length <= Math.min(word.length, maxPrefix); length++) keys.add(word.slice(0, length));
  }
  return [...keys];
}

export interface WordQuery {
  /** One stored key for the indexed lookup: the longest typed word. */
  key: string;
  /** Every typed word must start one of the record's name words. */
  words: string[];
}

/** Null when no word has at least two letters. */
export function wordQuery(text: string): WordQuery | null {
  const words = nameWords(text).slice(0, 5);
  if (!words.length || words.every(w => w.length < 2)) return null;
  const longest = words.reduce((a, b) => b.length > a.length ? b : a);
  return { key: longest.slice(0, maxPrefix), words };
}

export function matchesWords(name: string, words: string[]): boolean {
  const own = nameWords(name);
  return words.every(word => own.some(part => part.startsWith(word)));
}
