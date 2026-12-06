import { DEFAULT_SETTINGS, HISTORY_LIMIT_OPTIONS, SITE_IDS, loadSettings, type SiteId } from './settings.js';

/** Local, bounded history of generated Markdown bundles. */

export type { SiteId };
export type HistorySite = SiteId | 'all';

/** Map a chat tab URL to its supported platform id. */
export function siteIdFromUrl(url?: string | null): SiteId | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    if (host === 'chatgpt.com' || host === 'chat.openai.com') return 'chatgpt';
    if (host === 'gemini.google.com') return 'gemini';
    if (host === 'claude.ai') return 'claude';
  } catch {
    return null;
  }
  return null;
}

export type ConversionHistoryEntry = {
  schemaVersion: 1;
  /** Stable id for deep-linking the viewer tab. Backfilled for legacy entries. */
  id: string;
  createdAt: number;
  siteId: SiteId;
  md: string;
  /** Source file names in bundle order; shown in the popup history list. */
  files?: string[];
};

const HISTORY_KEY = 'conversionHistory';
const MAX_HISTORY_LIMIT = Math.max(...HISTORY_LIMIT_OPTIONS);

type HistorySettings = {
  historyLimit?: unknown;
  historyLimitBySite?: Partial<Record<SiteId, unknown>>;
};

function makeEntryId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch { /* fall through to timestamp-based id */ }
  return `${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffffffff).toString(36)}`;
}

function isHistoryLimit(value: unknown): value is typeof HISTORY_LIMIT_OPTIONS[number] {
  return HISTORY_LIMIT_OPTIONS.some((limit) => limit === value);
}

export function historyLimitForSite(
  siteId: SiteId,
  settings: HistorySettings
): number {
  const siteLimit = settings.historyLimitBySite?.[siteId];
  if (isHistoryLimit(siteLimit)) return siteLimit;
  return isHistoryLimit(settings.historyLimit)
    ? settings.historyLimit
    : DEFAULT_SETTINGS.historyLimit;
}

function isSiteId(value: unknown): value is SiteId {
  return typeof value === 'string' && SITE_IDS.includes(value as SiteId);
}

function isEntry(value: unknown, siteId: SiteId): value is ConversionHistoryEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<ConversionHistoryEntry>;
  const idOk = entry.id === undefined || (typeof entry.id === 'string' && entry.id.length > 0 && entry.id.length <= 128);
  return entry.schemaVersion === 1 && entry.siteId === siteId && idOk &&
    typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt) &&
    typeof entry.md === 'string' && entry.md.trim().length > 0;
}

/** Keep stored file lists small, clean, and always string arrays. */
function cleanFiles(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const names = value
    .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
    .map((n) => n.trim().slice(0, 200))
    .slice(0, 50);
  return names.length ? names : undefined;
}

/**
 * Source file names for a history entry: the stored list for new entries,
 * the `## File N of M` headings for entries saved before filenames were
 * recorded, and no names for pre-section bundles or plain text.
 */
export function historyFiles(entry: Pick<ConversionHistoryEntry, 'md' | 'files'>): string[] {
  if (entry.files?.length) return entry.files;
  const names: string[] = [];
  const heading = /^## File \d+ of \d+: `([^`]+)`/gm;
  let match: RegExpExecArray | null;
  while ((match = heading.exec(entry.md)) && names.length < 50) names.push(match[1]);
  return names;
}

async function readHistory(): Promise<Record<SiteId, ConversionHistoryEntry[]>> {
  const stored = await chrome.storage.local.get(HISTORY_KEY);
  const raw = stored?.[HISTORY_KEY] as Record<string, unknown> | undefined;
  const result: Record<SiteId, ConversionHistoryEntry[]> = {
    chatgpt: [],
    gemini: [],
    claude: [],
  };

  for (const siteId of SITE_IDS) {
    const entries = Array.isArray(raw?.[siteId]) ? raw[siteId] as unknown[] : [];
    result[siteId] = entries
      .filter((entry) => isEntry(entry, siteId))
      .map((entry) => {
        const partial = entry as Partial<ConversionHistoryEntry>;
        return { ...partial, id: partial.id && partial.id.length ? partial.id : makeEntryId(), files: cleanFiles(partial.files) } as ConversionHistoryEntry;
      })
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_HISTORY_LIMIT);
  }
  const needsBackfill = SITE_IDS.some((siteId) => {
    const entries = Array.isArray(raw?.[siteId]) ? raw[siteId] as unknown[] : [];
    return entries.some((entry) => isEntry(entry, siteId) && !(entry as Partial<ConversionHistoryEntry>).id);
  });
  if (needsBackfill) {
    try {
      await chrome.storage.local.set({ [HISTORY_KEY]: result });
    } catch { /* backfill is best-effort; in-memory ids still work for this session */ }
  }
  return result;
}

/** Return recent entries for one site, or a combined newest-first All Sites view. */
export async function loadHistory(siteId: HistorySite = 'all'): Promise<ConversionHistoryEntry[]> {
  const history = await readHistory();
  const settings = await loadSettings();
  for (const id of SITE_IDS) {
    history[id] = history[id].slice(0, historyLimitForSite(id, settings));
  }
  if (siteId !== 'all') return history[siteId];
  return SITE_IDS.flatMap((id) => history[id]).sort((a, b) => b.createdAt - a.createdAt);
}

/** Save the full generated Markdown bundle, retaining the newest entries allowed for its site. */
export async function saveHistoryEntry(
  siteId: SiteId,
  md: string,
  createdAt = Date.now(),
  files: string[] = []
): Promise<ConversionHistoryEntry | null> {
  if (!isSiteId(siteId)) throw new Error('Unsupported history site');
  if (typeof md !== 'string' || !md.trim()) return null;

  const history = await readHistory();
  const settings = await loadSettings();
  const entry: ConversionHistoryEntry = { schemaVersion: 1, id: makeEntryId(), createdAt, siteId, md, files: cleanFiles(files) };
  history[siteId] = [entry, ...history[siteId]].slice(0, historyLimitForSite(siteId, settings));
  await chrome.storage.local.set({ [HISTORY_KEY]: history });
  return entry;
}

/** Permanently remove entries that exceed the current global or site limit. */
export async function pruneHistoryToLimits(): Promise<void> {
  const history = await readHistory();
  const settings = await loadSettings();
  for (const siteId of SITE_IDS) {
    history[siteId] = history[siteId].slice(0, historyLimitForSite(siteId, settings));
  }
  await chrome.storage.local.set({ [HISTORY_KEY]: history });
}

/** Clear only the selected site's history. */
export async function clearHistory(siteId: SiteId): Promise<void> {
  if (!isSiteId(siteId)) throw new Error('Unsupported history site');
  const history = await readHistory();
  history[siteId] = [];
  await chrome.storage.local.set({ [HISTORY_KEY]: history });
}

/** Load a single entry by its stable id, searching all sites. */
export async function loadHistoryEntryById(id: string): Promise<ConversionHistoryEntry | null> {
  if (typeof id !== 'string' || !id) return null;
  const entries = await loadHistory('all');
  return entries.find((entry) => entry.id === id) ?? null;
}

function formatEntryDate(createdAt: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(createdAt);
}

/** Viewer tab title: first file plus conversion date. */
export function historyTitle(entry: Pick<ConversionHistoryEntry, 'createdAt' | 'md' | 'files'>): string {
  const files = historyFiles(entry);
  const date = formatEntryDate(entry.createdAt);
  return files.length ? `${files[0]} — ${date}` : `Markdown — ${date}`;
}

/** Download filename derived from the first file, always ending in .md. */
export function historyFilename(entry: Pick<ConversionHistoryEntry, 'createdAt' | 'md' | 'files'>): string {
  const files = historyFiles(entry);
  const base = (files[0] ?? 'markdown').split(/[\\/]/).pop() ?? 'markdown';
  const stem = base.replace(/\.[^.]{1,10}$/, '').replace(/[^\w\- ]+/g, '').trim().slice(0, 80) || 'markdown';
  return `${stem}.md`;
}
