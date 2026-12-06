/** Full-tab viewer for one conversion history entry: rendered Markdown. */
import { historyFilename, historyFiles, historyTitle, loadHistoryEntryById, type ConversionHistoryEntry } from './history.js';
import { renderMarkdown } from './markdown.js';

const titleEl = document.getElementById('viewerTitle') as HTMLHeadingElement;
const metaEl = document.getElementById('viewerMeta') as HTMLParagraphElement;
const statusEl = document.getElementById('viewerStatus') as HTMLParagraphElement;
const mainEl = document.getElementById('viewerMain') as HTMLElement;
const renderedEl = document.getElementById('renderedView') as HTMLElement;
const rawEl = document.getElementById('rawView') as HTMLPreElement;
const expiredEl = document.getElementById('expiredView') as HTMLElement;
const toggleButton = document.getElementById('toggleViewButton') as HTMLButtonElement;
const themeButton = document.getElementById('themeButton') as HTMLButtonElement;
const copyButton = document.getElementById('copyButton') as HTMLButtonElement;
const downloadButton = document.getElementById('downloadButton') as HTMLButtonElement;

let entry: ConversionHistoryEntry | null = null;
let showingRaw = false;

init();

async function init() {
  applyTheme(readTheme());
  const id = new URLSearchParams(location.search).get('id');
  if (!id) {
    showExpired();
    return;
  }
  try {
    entry = await loadHistoryEntryById(id);
  } catch {
    entry = null;
  }
  if (!entry) {
    showExpired();
    return;
  }
  document.title = `${historyTitle(entry)} — ani`;
  titleEl.textContent = historyTitle(entry);
  const files = historyFiles(entry);
  metaEl.textContent = files.length > 1
    ? `${files.length} files · ${formatDate(entry.createdAt)}`
    : `${entry.siteId} · ${formatDate(entry.createdAt)}`;
  renderedEl.innerHTML = renderMarkdown(entry.md);
  rawEl.textContent = entry.md;

  toggleButton.addEventListener('click', () => {
    showingRaw = !showingRaw;
    renderedEl.hidden = showingRaw;
    rawEl.hidden = !showingRaw;
    toggleButton.textContent = showingRaw ? 'Rendered' : 'Raw';
    toggleButton.setAttribute('aria-pressed', String(showingRaw));
  });
  themeButton.addEventListener('click', () => {
    const next = readTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try {
      localStorage.setItem('viewerTheme', next);
    } catch { /* private mode: keep in-memory theme only */ }
  });
  copyButton.addEventListener('click', async () => {
    if (!entry) return;
    try {
      await navigator.clipboard.writeText(entry.md);
      statusEl.textContent = 'Copied';
    } catch {
      statusEl.textContent = 'Copy failed — select the raw text manually';
    }
  });
  downloadButton.addEventListener('click', () => {
    if (!entry) return;
    const blob = new Blob([entry.md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = historyFilename(entry);
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    statusEl.textContent = `Downloaded ${anchor.download}`;
  });
}

function showExpired() {
  document.title = 'No longer available — ani';
  titleEl.textContent = 'No longer available';
  metaEl.textContent = '';
  mainEl.hidden = true;
  expiredEl.hidden = false;
  toggleButton.disabled = true;
  copyButton.disabled = true;
  downloadButton.disabled = true;
}

function readTheme(): 'light' | 'dark' {
  try {
    const stored = localStorage.getItem('viewerTheme');
    if (stored === 'light' || stored === 'dark') return stored;
  } catch { /* ignore */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme: 'light' | 'dark') {
  document.documentElement.dataset.theme = theme;
}

function formatDate(createdAt: number) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(createdAt);
}
