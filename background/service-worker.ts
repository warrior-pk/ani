/**
 * Background service worker: keeps the offscreen conversion document alive and
 * relays engine → tab messages (offscreen documents have no chrome.tabs).
 *
 * It also owns chrome.storage access for the engine: offscreen documents may
 * only use chrome.runtime, so settings reads and history writes are forwarded
 * here.
 */
import { loadSettings } from '../popup/settings.js';
import { loadHistory, saveHistoryEntry, type HistorySite, type SiteId } from '../popup/history.js';

let offscreenIdleTimer: ReturnType<typeof setTimeout> | undefined;

// A fresh token on every extension load (and every worker restart). Content
// scripts echo it back so reinjection can distinguish the current build from
// a copy orphaned by an extension reload.
const INSTANCE_TOKEN =
  (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`);

// Test hook: the extension-load smoke test uses this to force a reinjection
// without a real browser restart (headless Chromium disables a command-line
// extension when it is reloaded).
const TEST_HOOK = ((globalThis as any).__atcTest = {
  token: INSTANCE_TOKEN,
  reinject: () => reinjectIntoOpenTabs(),
  stats: { installs: 0, runs: 0, tabs: 0, injected: 0, errors: [] as string[] },
});

ensureOffscreen().catch(() => {});

// Chrome does not re-inject declared content scripts into tabs that are already
// open when the extension is reloaded or updated. Those tabs keep the previous
// build (which then fails to reach the new worker). Re-inject the current files
// ourselves so a reload takes effect without a manual page refresh. Reloading
// an unpacked extension is treated as an update, so onInstalled fires.
chrome.runtime.onInstalled.addListener(() => {
  TEST_HOOK.stats.installs++;
  reinjectIntoOpenTabs().catch((err) => TEST_HOOK.stats.errors.push(String(err)));
});
chrome.runtime.onStartup.addListener(() => {
  reinjectIntoOpenTabs().catch((err) => TEST_HOOK.stats.errors.push(String(err)));
});

/**
 * Runs inside the page's isolated world. Returns true when the page still has
 * an orphaned copy from a previous extension instance (or no copy at all), and
 * clears its leftovers so the current files can initialise cleanly.
 */
function probeStaleContentScript(token: string) {
  const w = window as any;
  if (w.__ATC && w.__ATC.gen === token) return false;
  w.__ATC = undefined;
  w.__ATC_GEN__ = token;
  for (const id of ['atc-attach-host', 'atc-toast-host', 'atc-file-input']) {
    const el = document.getElementById(id);
    if (el) el.remove();
  }
  return true;
}

function matchesContentPattern(pattern: string, url: URL): boolean {
  const m = /^(\*|https?|file|ftp):\/\/([^/]+)(\/.*)$/.exec(pattern);
  if (!m) return false;
  const [, scheme, host, path] = m;
  if (scheme !== '*' && scheme !== url.protocol.replace(':', '')) return false;
  if (host !== '*' && host !== url.hostname) return false;
  if (path === '/*') return true;
  return url.pathname.startsWith(path.replace(/\*$/, ''));
}

function contentScriptFilesFor(url: string): string[] | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  for (const group of chrome.runtime.getManifest().content_scripts || []) {
    if ((group.matches || []).some((p) => matchesContentPattern(p, parsed))) {
      return group.js || [];
    }
  }
  return null;
}

async function reinjectIntoOpenTabs() {
  TEST_HOOK.stats.runs++;
  const patterns = Array.from(
    new Set((chrome.runtime.getManifest().content_scripts || []).flatMap((g) => g.matches || []))
  );
  if (!patterns.length) return;

  let tabs: chrome.tabs.Tab[] = [];
  try {
    tabs = await chrome.tabs.query({ url: patterns });
  } catch (err) {
    TEST_HOOK.stats.errors.push('query: ' + String(err));
    return;
  }
  TEST_HOOK.stats.tabs += tabs.length;

  await Promise.all(
    tabs.map(async (tab) => {
      if (typeof tab.id !== 'number' || !tab.url) return;
      const files = contentScriptFilesFor(tab.url);
      if (!files || !files.length) return;
      try {
        const [probe] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: probeStaleContentScript,
          args: [INSTANCE_TOKEN],
        });
        if (!probe || probe.result !== true) return;
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files });
        TEST_HOOK.stats.injected++;
      } catch (err) {
        TEST_HOOK.stats.errors.push('inject: ' + String((err && (err as any).message) || err));
        // Last resort: a normal page load re-runs the declared content scripts.
        // Only reached when the tab cannot be injected in place.
        try {
          await chrome.tabs.reload(tab.id);
        } catch {
          /* tab already closing */
        }
      }
    })
  );
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;

  switch (msg.type) {
    // The engine answers readiness itself. Responding here would race a worker
    // that MV3 can kill mid-work, which upstream reads as "port closed".
    case 'ATC_OFFSCREEN_ENSURE':
    case 'ATC_HELLO':
    case 'ATC_KEEPALIVE': {
      ensureOffscreen().catch(() => {});
      break;
    }

    // A content script echoes the current instance token so a later reload can
    // tell whether it is still running the build this worker belongs to.
    case 'ATC_GEN': {
      sendResponse({ ok: true, token: INSTANCE_TOKEN });
      break;
    }

    case 'ATC_TAB_RELAY': {
      if (typeof msg.tabId !== 'number' || !msg.payload) {
        sendResponse({ ok: false, error: 'bad relay request' });
        break;
      }
      chrome.tabs
        .sendMessage(msg.tabId, msg.payload)
        .then((res) => sendResponse({ ok: true, res }))
        .catch((err) =>
          sendResponse({ ok: false, error: String((err && err.message) || err) })
        );
      return true; // async response
    }

    // The offscreen engine has no chrome.storage; these messages run storage
    // operations in this worker instead.
    case 'ATC_SETTINGS_GET': {
      loadSettings()
        .then((settings) => sendResponse({ ok: true, settings }))
        .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
      return true;
    }

    case 'ATC_HISTORY_SAVE': {
      if (typeof msg.siteId !== 'string' || typeof msg.md !== 'string') {
        sendResponse({ ok: false, error: 'bad history save request' });
        break;
      }
      const files = Array.isArray(msg.files)
        ? msg.files.filter((n: unknown): n is string => typeof n === 'string').slice(0, 50)
        : [];
      saveHistoryEntry(msg.siteId as SiteId, msg.md, Date.now(), files)
        .then((entry) => sendResponse({ ok: true, entry }))
        .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
      return true;
    }

    case 'ATC_HISTORY_GET': {
      const site = (msg.siteId || 'all') as HistorySite;
      loadHistory(site)
        .then((entries) => sendResponse({ ok: true, entries }))
        .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
      return true;
    }

    default:
      break;
  }
});

// Always call createDocument rather than trusting an in-memory flag: Chrome
// treats a duplicate creation as a no-op in under a millisecond.
async function ensureOffscreen() {
  clearTimeout(offscreenIdleTimer);
  offscreenIdleTimer = setTimeout(() => {
    chrome.offscreen.closeDocument().catch(() => {});
  }, 5 * 60 * 1000);
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen/offscreen.html',
      reasons: [chrome.offscreen.Reason.DOM_PARSER],
      justification:
        'Converts locally-picked files to Markdown using DOM-dependent engines (pdf.js, Tesseract OCR) inside the browser.',
    });
  } catch (err: any) {
    // "Only a single offscreen document" means it already exists.
    if (!/single offscreen/i.test(String((err && err.message) || err))) throw err;
  }
  return true;
}
