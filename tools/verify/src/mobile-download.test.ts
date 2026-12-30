/**
 * A file the phone downloads arrived whole, or the download is an error (`apps/mobile/src/whole-file.ts`).
 *
 * Expo's `fetch` hands on a body cut off by a dropped connection as if it were all there, and a refresh then lost a
 * whole file of elements without a word.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { TRIES, fetchWhole, isWhole } from '@incudo/mobile/whole-file';

import { repoRoot } from './node-system.ts';

const FILE = '<?xml version="1.0" encoding="utf-8" ?>\n<!-- <elements> -->\n<elements>\n<element name="A > B" id="ID_A"/>\n</elements>\n';

test('a file cut off anywhere before its last tag closes is not whole', () => {
  assert.ok(isWhole(FILE));
  const end = FILE.lastIndexOf('>');
  for (let at = 0; at <= end; at++) assert.equal(isWhole(FILE.slice(0, at)), false, JSON.stringify(FILE.slice(0, at)));
  assert.ok(isWhole(`\uFEFF${FILE}<!-- after -->`), 'a byte order mark, and a comment after the root');
  assert.ok(isWhole('<index/>'), 'a root that closes itself');
  assert.ok(isWhole('<index a=">" />'), 'and has an attribute');
  assert.ok(isWhole('1.2.3'), 'text that is not XML');
});

test('a file cut off is asked for again, and is an error when it stays cut off', async () => {
  const answers = ['', FILE.slice(0, 60), FILE];
  let asked = 0;
  const got = await fetchWhole(async () => ({ url: 'u', text: answers[asked++]!, etag: 'e' }));
  assert.equal(got.text, FILE);
  assert.equal(asked, 3);

  asked = 0;
  await assert.rejects(fetchWhole(async () => (asked++, { url: 'https://x/a.xml', text: '' })), /https:\/\/x\/a\.xml was cut off/);
  assert.equal(asked, TRIES);

  asked = 0;
  await fetchWhole(async () => (asked++, { url: 'u', text: '', notModified: true }));
  assert.equal(asked, 1, 'a 304 has nothing to read');
});

test("the phone's downloads all go through it", () => {
  const platform = readFileSync(join(repoRoot(), 'apps', 'mobile', 'src', 'platform.ts'), 'utf8');
  assert.match(platform, /return fetchWhole\(\(\) => this\.ask\(url, opts\)\)/);
  assert.equal(platform.match(/ fetch\(/g)?.length, 1, 'one place asks the network');
});
