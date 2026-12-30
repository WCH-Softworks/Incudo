/**
 * The mobile implementations of the injected ports — ADR 0083.
 *
 * The ONLY file in the mobile app allowed to know it is running in Expo. Everything else receives these through
 * injection (docs/CODE-REUSE-POLICY.md, rule 1), exactly as the desktop's `platform.ts` hands out its own.
 *
 * | port             | phone                                                     |
 * |------------------|-----------------------------------------------------------|
 * | `Fetcher`        | Expo's `fetch` (no CORS, so conditional), and only whole files (`whole-file.ts`) |
 * | `Storage`        | one SQLite table, through `expo-sqlite`                   |
 * | `CharacterStore` | a `library` folder in the app's own documents, `expo-file-system` |
 * | `FilePicker`     | the system's document picker, through `expo-file-system`  |
 * | (inbox)          | a file shared to the app or opened with it (`MobileShareInbox`) |
 * | (connection)     | whether the connection is metered, through NetInfo (`MobileConnection`) |
 * | `FileSaver`      | two: a folder the user picks, or the share sheet (`expo-sharing`) |
 * | `ZipCodec`       | fflate (`zip.ts`): Hermes has no `CompressionStream`      |
 *
 * Not here, and said so rather than stubbed: `FileDrop`, `PdfWriter` and `CommandHost`, which a phone has no use for in
 * a read-only sheet.
 *
 * **Why SQLite for `Storage`, measured** (`tools/verify`'s `mobile-runtime.test.ts`): a full AuroraLegacy download is
 * 800 values and 14.75 MB of text, the largest 585 KB, and twenty of its keys are longer than 255 bytes. A file per key
 * would need its key hashed into a name (and `list(prefix)` then reads every file's real key back); AsyncStorage on
 * Android is SQLite with a default cap of 6 MB. One table keyed on the string, scanned by range like the desktop's
 * IndexedDB, holds all of it with nothing invented.
 *
 * **Why the library is the app's own folder** (the maintainer's choice, ADR 0083): it is always there and needs no
 * permission. A file arrives through the picker and is copied in (`CharacterLibrary.add`); one leaves through the
 * export, to a folder the user picks or through the share sheet (`exportEntry`, the two savers below). Keeping the
 * library itself in a folder the user picks (Android's Storage Access Framework) is ADR 0027's library more literally,
 * and is left for later rather than ruled out.
 */

import { Linking } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as SQLite from 'expo-sqlite';

import type {
  CharacterStore,
  Fetcher,
  FetchOptions,
  FetchResult,
  FilePickOptions,
  FilePicker,
  FileSaveOptions,
  FileSaver,
  LibraryEntryRef,
  PickedFile,
  SavedFile,
  SourceFiles,
  Storage,
  ZipCodec,
} from '@incudo/core';
import { assertPlainFileName } from '@incudo/core';
import type { ConnectionState, ReceivedFile } from '@incudo/ui';

import { fetchWhole } from './whole-file.ts';

/**
 * A phone's `fetch` is not a web page's: no origin, no CORS preflight, so `If-None-Match` may be sent and a 304
 * read (ADR 0050).
 */
export class MobileFetcher implements Fetcher {
  readonly conditional = true;

  /** A file cut off on the way is asked for again, and never handed on as if it were all there (`whole-file.ts`). */
  fetchText(url: string, opts?: FetchOptions): Promise<FetchResult> {
    return fetchWhole(() => this.ask(url, opts));
  }

  private async ask(url: string, opts?: FetchOptions): Promise<FetchResult> {
    const headers: Record<string, string> = {};
    if (opts?.etag) headers['If-None-Match'] = opts.etag;
    const response = await fetch(url, { headers, ...(opts?.signal ? { signal: opts.signal } : {}) });
    const etag = response.headers.get('etag') ?? undefined;
    if (response.status === 304 && opts?.etag) return { url, text: '', notModified: true, etag: opts.etag };
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    return { url, text: await response.text(), ...(etag ? { etag } : {}) };
  }
}

/** The app's own key/value space: one SQLite table. Never the user's files. */
export class MobileStorage implements Storage {
  private database: Promise<SQLite.SQLiteDatabase> | undefined;

  private open(): Promise<SQLite.SQLiteDatabase> {
    this.database ??= SQLite.openDatabaseAsync('incudo.db').then(async (db) => {
      await db.execAsync('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) WITHOUT ROWID;');
      return db;
    });
    return this.database;
  }

  async read(key: string): Promise<string | null> {
    const row = await (await this.open()).getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', key);
    return row ? row.value : null;
  }

  async write(key: string, value: string): Promise<void> {
    await (await this.open()).runAsync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', key, value);
  }

  async remove(key: string): Promise<void> {
    await (await this.open()).runAsync('DELETE FROM kv WHERE key = ?', key);
  }

  /** One transaction: a conversion's hundreds of values in one commit instead of one each (ADR 0085). */
  async apply(changes: ReadonlyArray<readonly [key: string, value: string | null]>): Promise<void> {
    const db = await this.open();
    await db.withTransactionAsync(async () => {
      for (const [key, value] of changes) {
        if (value === null) await db.runAsync('DELETE FROM kv WHERE key = ?', key);
        else await db.runAsync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', key, value);
      }
    });
  }

  async list(prefix: string): Promise<string[]> {
    const db = await this.open();
    // The prefix as a range, as the desktop's IndexedDB reads it: `￿` sorts above every character a key holds, and
    // SQLite compares TEXT by its bytes, so no LIKE pattern (whose `%` and `_` a key may contain) is involved.
    const rows = prefix
      ? await db.getAllAsync<{ key: string }>('SELECT key FROM kv WHERE key >= ? AND key < ? ORDER BY key', prefix, `${prefix}￿`)
      : await db.getAllAsync<{ key: string }>('SELECT key FROM kv ORDER BY key');
    return rows.map((row) => row.key);
  }
}

/** A container is a `.incu` file, or a folder holding a `manifest.json` (ADR 0027). */
const CONTAINER_FILE = /\.incu$/i;

/**
 * The library as the `library` folder in the app's own documents.
 *
 * There is nothing to choose, so `location` always answers and `choose` answers the same. The words are for the user,
 * who sees them on the library screen.
 */
export class MobileCharacterStore implements CharacterStore {
  readonly available = true;
  private readonly zip: ZipCodec;

  constructor(zip: ZipCodec) {
    this.zip = zip;
  }

  private root(): Directory {
    const root = new Directory(Paths.document, 'library');
    if (!root.exists) root.create({ intermediates: true });
    return root;
  }

  async location(): Promise<string | null> {
    this.root();
    return "Incudo's own folder on this device";
  }

  async choose(): Promise<string | null> {
    return this.location();
  }

  async list(): Promise<LibraryEntryRef[]> {
    const entries: LibraryEntryRef[] = [];
    for (const item of this.root().list()) {
      if (item instanceof Directory) {
        if (new File(item, 'manifest.json').exists) entries.push({ name: item.name, form: 'folder' });
      } else if (CONTAINER_FILE.test(item.name)) {
        entries.push({ name: item.name, form: 'zip' });
      }
    }
    return entries;
  }

  async read(entry: LibraryEntryRef): Promise<Map<string, Uint8Array>> {
    if (entry.form === 'zip') return this.zip.unzip(await new File(this.root(), entry.name).bytes());
    const files = new Map<string, Uint8Array>();
    const walk = async (dir: Directory, prefix: string): Promise<void> => {
      for (const item of dir.list()) {
        if (item instanceof Directory) await walk(item, `${prefix}${item.name}/`);
        else files.set(`${prefix}${item.name}`, await item.bytes());
      }
    };
    await walk(new Directory(this.root(), entry.name), '');
    return files;
  }

  async write(entry: LibraryEntryRef, files: Map<string, Uint8Array>): Promise<void> {
    if (entry.form !== 'zip') throw new Error('A phone library keeps characters as .incu files.');
    const file = new File(this.root(), entry.name);
    if (!file.exists) file.create();
    await file.write(await this.zip.zip(files));
  }

  async remove(entry: LibraryEntryRef): Promise<void> {
    const target = entry.form === 'zip' ? new File(this.root(), entry.name) : new Directory(this.root(), entry.name);
    if (target.exists) target.delete();
  }

  async readFile(name: string): Promise<Uint8Array | null> {
    assertPlainFileName(name);
    const file = new File(this.root(), name);
    return file.exists ? file.bytes() : null;
  }

  async writeFile(name: string, bytes: Uint8Array): Promise<void> {
    assertPlainFileName(name);
    const file = new File(this.root(), name);
    if (!file.exists) file.create();
    await file.write(bytes);
  }
}

/**
 * Converted content sources, as files in a `sources` folder of the app's own documents (ADR 0119), beside its library
 * folder. A file, not a value in the SQLite table: a source's conversion is about 20 MB, and ADR 0085 measured 20 s for
 * the table to read one value that size back.
 */
export class MobileSourceFiles implements SourceFiles {
  private folder(): Directory {
    const folder = new Directory(Paths.document, 'sources');
    if (!folder.exists) folder.create();
    return folder;
  }

  async read(name: string): Promise<string | null> {
    assertPlainFileName(name);
    const file = new File(this.folder(), name);
    return file.exists ? file.text() : null;
  }

  async write(name: string, text: string): Promise<void> {
    assertPlainFileName(name);
    const file = new File(this.folder(), name);
    if (!file.exists) file.create();
    await file.write(text);
  }

  async remove(name: string): Promise<void> {
    assertPlainFileName(name);
    const file = new File(this.folder(), name);
    if (file.exists) file.delete();
  }
}

/**
 * What both savers hand the platform. Not `application/zip`: Android's document provider appends ".zip" to a name whose
 * extension does not match its type, and nothing on a phone knows `.incu`.
 */
const INCU_MIME = 'application/octet-stream';

/** The picker's cancel, which `expo-file-system` throws rather than returns. */
function isCancel(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return /cancel/i.test(String(code ?? '')) || /cancel/i.test(String(message ?? ''));
}

/**
 * "Save to a folder…": a folder the user picks through the system's own picker, and a new file in it.
 *
 * The provider never replaces a file: a name already taken comes back as "name (1).incu", and what is returned is the
 * name it really wrote, as the port asks. The folder is remembered for the session only, so the picker opens there next
 * time; nothing about it is stored.
 */
export class MobileFolderSaver implements FileSaver {
  readonly available = true;
  private lastFolder: string | undefined;

  async save(bytes: Uint8Array, options: FileSaveOptions): Promise<SavedFile | null> {
    let folder: Directory;
    try {
      folder = await Directory.pickDirectoryAsync(this.lastFolder);
    } catch (error) {
      if (isCancel(error)) return null;
      throw error;
    }
    this.lastFolder = folder.uri;
    const file = folder.createFile(options.suggestedName, INCU_MIME);
    await file.write(bytes);
    return { name: file.name };
  }
}

/**
 * "Share…": the system's share sheet, offering the file to whatever the user has installed (a chat, a mail, a cloud
 * drive, "Save to Files" on iOS).
 *
 * The sheet says neither what was chosen nor whether anything was, so this returns the name it offered, as the port
 * allows. The file is written to the app's cache first and left there until the next share replaces it: an app the user
 * picked may read it after the sheet has closed.
 */
export class MobileShareSaver implements FileSaver {
  readonly available = true;

  async save(bytes: Uint8Array, options: FileSaveOptions): Promise<SavedFile | null> {
    const outbox = new Directory(Paths.cache, 'share');
    if (outbox.exists) outbox.delete();
    outbox.create({ intermediates: true });
    const file = new File(outbox, options.suggestedName);
    file.create();
    await file.write(bytes);
    await Sharing.shareAsync(file.uri, {
      mimeType: INCU_MIME,
      UTI: 'public.data',
      ...(options.title ? { dialogTitle: options.title } : {}),
    });
    return { name: options.suggestedName };
  }
}

/** One file from anywhere the system's document picker reaches, read once and forgotten. */
export class MobileFilePicker implements FilePicker {
  readonly available = true;

  async pick(options: FilePickOptions = {}): Promise<PickedFile[]> {
    // Android does not know a `.incu` or a `.dnd5e` by type, so the picker offers every file and the extension is
    // checked by whoever reads it.
    const picked = options.multiple
      ? await File.pickFileAsync({ multipleFiles: true })
      : await File.pickFileAsync({ multipleFiles: false });
    if (picked.canceled) return [];
    const files = Array.isArray(picked.result) ? picked.result : [picked.result];
    return Promise.all(files.map(async (file) => ({ name: file.name, bytes: await file.bytes() })));
  }
}

/** The URL `expo-sharing` opens the app with for a share: the app's scheme (`app.json`) and its own host. */
const SHARE_URL = 'incudo://expo-sharing';

/** Whether a share is waiting; false where the module cannot say (Expo Go, or a module without the function). */
function hasSharedPayloads(): boolean {
  try {
    return Sharing.getSharedPayloads().length > 0;
  } catch {
    return false;
  }
}

/**
 * Files another app hands to Incudo — ADR 0099: a share ("Share" in a chat, a mail, a cloud drive) or an "Open with" from
 * a file manager. Only the app's own build receives either: its manifest carries the intent filters (`app.json`), which
 * Expo Go's cannot, so in Expo Go nothing ever arrives here and nothing is said about it.
 *
 * Both arrive as a URL. An "Open with" is Android's `VIEW`, whose URL is the file's own `content://` one. A share is
 * `SEND`, which `expo-sharing` turns into its `incudo://expo-sharing` URL, keeping the files for
 * `getResolvedSharedPayloadsAsync`; they are cleared once read, so a share is received once. The app's start and every
 * later arrival go through the same listener. Each file's bytes are read here and handed on; a file that cannot be read
 * is handed on with why, so the sentence names it.
 */
export class MobileShareInbox {
  listen(receive: (files: ReceivedFile[]) => void): () => void {
    const take = async (url: string | null): Promise<void> => {
      if (!url) return;
      const files = await this.read(url);
      if (files.length) receive(files);
    };
    // At the start, payloads `expo-sharing` is holding are read whatever the first URL is: in a development build the
    // first URL is the dev launcher's, and a share that started the app would otherwise wait unread. Then the first URL,
    // when it is a file's. One after the other, so a share is not read twice before it is cleared.
    void (async () => {
      if (hasSharedPayloads()) await take(SHARE_URL);
      const initial = await Linking.getInitialURL();
      if (initial && !initial.toLowerCase().startsWith(SHARE_URL)) await take(initial);
    })();
    const subscription = Linking.addEventListener('url', ({ url }) => void take(url));
    return () => subscription.remove();
  }

  private async read(url: string): Promise<ReceivedFile[]> {
    if (/^(content|file):/i.test(url)) return [await readUri(url)];
    if (!url.toLowerCase().startsWith(SHARE_URL)) return [];
    // Resolving reads every file at once and rejects as a whole when one cannot be opened (a grant that did not reach
    // this activity); then each raw payload is read on its own, so the sentence names the one that failed.
    const raw = Sharing.getSharedPayloads();
    let resolved: Sharing.ResolvedSharePayload[] | undefined;
    try {
      resolved = await Sharing.getResolvedSharedPayloadsAsync();
    } catch {
      resolved = undefined;
    } finally {
      Sharing.clearSharedPayloads();
    }
    const files = (payload: Sharing.SharePayload): boolean => payload.shareType !== 'text' && payload.shareType !== 'url';
    if (!resolved) return Promise.all(raw.filter(files).map((payload) => readUri(payload.value)));
    // `expo-sharing` copies each file into the app's cache and says where (`contentUri`); a copy it could not make it
    // reports nowhere, so the sender's own URI (`value`) is read when the copy is not there.
    return Promise.all(
      resolved
        .filter((payload) => payload.contentUri && payload.contentType !== 'website' && payload.contentType !== 'text')
        .map((payload) => readUri([payload.contentUri!, payload.value], payload.originalName ?? undefined)),
    );
  }
}

async function readUri(uris: string | string[], name?: string): Promise<ReceivedFile> {
  const candidates = (Array.isArray(uris) ? uris : [uris]).filter(Boolean);
  let shownName = name;
  let failure = '';
  for (const uri of candidates) {
    const file = new File(uri);
    try {
      shownName ??= file.name || undefined;
    } catch {
      // A provider that answers no name: the sentence says "the file".
    }
    try {
      return { ...(shownName ? { name: shownName } : {}), bytes: await file.bytes() };
    } catch (error) {
      failure ||= error instanceof Error ? error.message : String(error);
    }
  }
  return { ...(shownName ? { name: shownName } : {}), bytes: new Uint8Array(), unreadable: failure };
}

/**
 * Whether the connection is metered — ADR 0100. NetInfo's `isConnectionExpensive` is Android's metered flag for the
 * active network and iOS's expensive one. With no connection there are no details, and nothing is said: a fetch then
 * fails as it would anyway.
 *
 * NetInfo is told never to judge reachability itself (ADR 0132, decision 6): its own check fetches a Google address,
 * and the privacy policy says the app requests only the sources the user adds. Android takes the answer from the
 * operating system anyway; this makes it hold everywhere, and nothing here asks whether the internet is reachable.
 */
NetInfo.configure({ reachabilityShouldRun: () => false });

export class MobileConnection {
  async current(): Promise<ConnectionState> {
    try {
      const state = await NetInfo.fetch();
      const expensive = (state.details as { isConnectionExpensive?: unknown } | null)?.isConnectionExpensive;
      return typeof expensive === 'boolean' ? { metered: expensive } : {};
    } catch {
      return {};
    }
  }
}
