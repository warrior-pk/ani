/** Compact popup for the active chat site's local conversion history. */
import { HISTORY_LIMIT_OPTIONS, INSERT_LIMIT_OPTIONS, loadSettings, saveSettings, type SiteId } from './settings.js';
import { clearHistory, historyFiles, loadHistory, pruneHistoryToLimits, siteIdFromUrl, type ConversionHistoryEntry } from './history.js';

const settingsButton = document.getElementById('settingsButton') as HTMLButtonElement;
const settingsPanel = document.getElementById('settingsPanel') as HTMLDivElement;
const insertLimitRange = document.getElementById('insertLimitRange') as HTMLInputElement;
const insertLimitValue = document.getElementById('insertLimitValue') as HTMLOutputElement;
const historyLimitRange = document.getElementById('historyLimitRange') as HTMLInputElement;
const historyLimitValue = document.getElementById('historyLimitValue') as HTMLOutputElement;
const historyTopbar = document.getElementById('historyTopbar') as HTMLElement;
const historyMain = document.getElementById('historyMain') as HTMLElement;
const popupFooter = document.getElementById('popupFooter') as HTMLElement;
const unsupportedPanel = document.getElementById('unsupportedPanel') as HTMLElement;
const historyEntries = document.getElementById('historyEntries') as HTMLDivElement;
const emptyState = document.getElementById('emptyState') as HTMLDivElement;
const historyStatus = document.getElementById('historyStatus') as HTMLParagraphElement;
const clearHistoryButton = document.getElementById('clearHistoryButton') as HTMLButtonElement;
const siteLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>('.unsupported-link'));

init();

async function init() {
  const settings = await loadSettings();
  const currentSite = await activeSite();
  document.documentElement.dataset.site = currentSite || 'default';
  await applyAppearance(currentSite);

  insertLimitRange.value = String(Math.max(0, INSERT_LIMIT_OPTIONS.indexOf(settings.insertLimit as typeof INSERT_LIMIT_OPTIONS[number])));
  historyLimitRange.value = String(Math.max(0, HISTORY_LIMIT_OPTIONS.indexOf(settings.historyLimit as typeof HISTORY_LIMIT_OPTIONS[number])));
  updateRangeLabels();
  clearHistoryButton.disabled = currentSite === null;
  const supported = currentSite !== null;
  historyTopbar.hidden = !supported;
  historyMain.hidden = !supported;
  popupFooter.hidden = !supported;
  unsupportedPanel.hidden = supported;
  if (!supported) settingsPanel.hidden = true;

  settingsButton.addEventListener('click', () => {
    const open = settingsPanel.hidden;
    settingsPanel.hidden = !open;
    settingsButton.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', (event) => {
    if (!settingsPanel.hidden && !settingsPanel.contains(event.target as Node) && !settingsButton.contains(event.target as Node)) {
      settingsPanel.hidden = true;
      settingsButton.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      settingsPanel.hidden = true;
      settingsButton.setAttribute('aria-expanded', 'false');
    }
  });
  for (const link of siteLinks) {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      const url = link.dataset.url || link.href;
      if (!url) return;
      try {
        void chrome.tabs.create({ url });
        window.close();
      } catch { /* restricted context: leave the popup open */ }
    });
  }

  insertLimitRange.addEventListener('input', updateRangeLabels);
  insertLimitRange.addEventListener('change', async () => {
    settings.insertLimit = INSERT_LIMIT_OPTIONS[Number(insertLimitRange.value)];
    await saveSettings(settings);
  });
  historyLimitRange.addEventListener('input', updateRangeLabels);
  historyLimitRange.addEventListener('change', async () => {
    settings.historyLimit = HISTORY_LIMIT_OPTIONS[Number(historyLimitRange.value)];
    await saveSettings(settings);
    await pruneHistoryToLimits();
    if (currentSite) await renderHistory(currentSite);
  });
  clearHistoryButton.addEventListener('click', async () => {
    if (!currentSite) return;
    await clearHistory(currentSite);
    historyStatus.textContent = '';
    await renderHistory(currentSite);
  });
  if (currentSite) await renderHistory(currentSite);
}

function updateRangeLabels() {
  const insertLimit = INSERT_LIMIT_OPTIONS[Number(insertLimitRange.value)];
  insertLimitValue.textContent = insertLimit === 0 ? 'No limit' : `${insertLimit / 1000}k characters`;
  historyLimitValue.textContent = `${HISTORY_LIMIT_OPTIONS[Number(historyLimitRange.value)]} items`;
}

async function applyAppearance(siteId: SiteId | null) {
  let dark = siteId === null;
  if (siteId) {
    dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id !== undefined) {
        const response = await chrome.tabs.sendMessage(tab.id, { type: 'ATC_GET_THEME' });
        if (typeof response?.dark === 'boolean') dark = response.dark;
      }
    } catch { /* Use the browser's current theme if the content script is not ready. */ }
  }
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

async function activeSite(): Promise<SiteId | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return siteIdFromUrl(tab?.url);
  } catch { return null; }
}

async function renderHistory(siteId: SiteId) {
  const entries = await loadHistory(siteId);
  const empty = entries.length === 0;
  document.body.classList.toggle('is-empty', empty);
  emptyState.hidden = !empty;
  historyEntries.replaceChildren();
  if (empty) return;
  entries.forEach((entry) => {
    const row = document.createElement('div');
    row.className = 'history-row';
    const files = historyFiles(entry);
    const entryButton = document.createElement('button');
    entryButton.type = 'button';
    entryButton.className = 'history-entry';
    entryButton.setAttribute('aria-label', files.length ? `Open Markdown for ${files.join(', ')} converted ${formatDate(entry.createdAt)} in a new tab` : `Open Markdown converted ${formatDate(entry.createdAt)} in a new tab`);
    const date = document.createElement('span');
    date.className = 'history-date';
    date.textContent = formatDate(entry.createdAt);
    const preview = document.createElement('span');
    preview.className = 'history-preview';
    preview.textContent = files.length ? files.join(' · ') : previewText(entry.md);
    entryButton.append(date, preview);
    entryButton.addEventListener('click', () => void openViewer(entry));

    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.className = 'copy-entry';
    copyButton.setAttribute('aria-label', 'Copy Markdown');
    copyButton.title = 'Copy Markdown';
    copyButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
    copyButton.addEventListener('click', () => void copyEntry(entry));
    row.append(entryButton, copyButton);
    historyEntries.appendChild(row);
  });
}

async function openViewer(entry: ConversionHistoryEntry) {
  try {
    await chrome.tabs.create({ url: chrome.runtime.getURL(`popup/viewer.html?id=${encodeURIComponent(entry.id)}`) });
    window.close();
  } catch {
    historyStatus.textContent = 'Could not open the viewer tab';
  }
}

async function copyEntry(entry: ConversionHistoryEntry) {
  historyStatus.textContent = '';
  try {
    await navigator.clipboard.writeText(entry.md);
    historyStatus.textContent = 'Copied';
  } catch {
    historyStatus.textContent = 'Copy failed in this context';
  }
}

function previewText(md: string) { return md.trim().replace(/\s+/g, ' ').slice(0, 100) || 'Empty Markdown'; }
function formatDate(createdAt: number) { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(createdAt); }
