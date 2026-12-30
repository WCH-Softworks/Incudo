/**
 * A downloaded file that arrived whole, or an error.
 *
 * Expo's `fetch` (SDK 58, `NativeResponse.kt`) sets a response to completed even when the connection drops while its body
 * is read, so `text()` resolves with what had arrived, often nothing, under a 200 and the file's own ETag. Read as Aurora
 * XML that is a file with fewer elements, and a refresh lost a whole file of them without a word (twice in 12
 * refreshes on an Android 14 emulator, 2026-12-30).
 */

/** How many times a file is asked for before it is an error. */
export const TRIES = 3;

/** Whether text is all there: XML whose root closes. Anything that is not XML only has to say something. */
export function isWhole(text: string): boolean {
  const start = text.replace(/^\uFEFF?(?:\s+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<![A-Za-z][^>]*>)*/, '');
  if (!start.startsWith('<')) return start !== '';
  const root = /^<([^\s<>/!?]+)(?:"[^"]*"|'[^']*'|[^"'>])*>/.exec(start);
  if (!root) return false;
  return root[0].endsWith('/>') || new RegExp(`</${root[1]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*>`).test(start);
}

/** Asks until the answer is whole; `ask` is one request. An answer with nothing to read (a 304) is whole. */
export async function fetchWhole<T extends { url: string; text: string; notModified?: boolean }>(ask: () => Promise<T>): Promise<T> {
  let last = await ask();
  for (let tries = 1; !last.notModified && !isWhole(last.text); tries++) {
    if (tries >= TRIES) throw new Error(`The download of ${last.url} was cut off`);
    last = await ask();
  }
  return last;
}
