/**
 * Offscreen conversion engine. The content script streams files here as base64
 * chunks; this document runs the batch pipeline, reports progress, inserts the
 * bundle into the chat tab, and returns the result.
 *
 * Readiness is answered by this document's own listener, never by the worker:
 * MV3 may kill the worker mid-work, but not this document's idle timer.
 */
import { convertBatch } from '../popup/converters/index.js';
import { createChunkStore, encodeBatchChunks } from '../popup/chunk-codec.js';
import { DEFAULT_SETTINGS, resolveSettingsForSite } from '../popup/settings.js';
import { siteIdFromUrl, type SiteId } from '../popup/history.js';

const TOAST_CAP = 1.5 * 1024 * 1024; // max markdown size handed to the toast

const chunkStore = createChunkStore();
let queue = Promise.resolve();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;

  if (msg.type === 'ATC_OFFSCREEN_ENSURE') {
    sendResponse({ ok: true, offscreen: true });
    return;
  }

  if (msg.type === 'ATC_CHUNK') {
    try {
      chunkStore.storeChunk(msg);
      sendResponse({ ok: true });
    } catch (err: any) {
      sendResponse({ ok: false, error: String((err && err.message) || err) });
    }
    return;
  }

  if (msg.type === 'ATC_RUN') {
    const batchId = msg.batchId;
    const tabId = sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : null;
    // MessageSender.tab is not consistently populated for extension runtime
    // messages. The content script supplies its page URL so successful runs
    // can still be attributed to the active chat site and recorded in history.
    const siteId = siteIdFromUrl(msg.pageUrl || sender.tab?.url || sender.url);
    // Serialise batches; resolve the sender when THIS batch finishes.
    queue = queue
      .then(() => withKeepAlive(() => runBatch(batchId, tabId, siteId)))
      .then(
        (result) => sendResponse(result),
        (err) => sendResponse({ ok: false, error: String((err && err.message) || err) })
      )
      .catch(() => {});
    return true; // async response
  }

  if (msg.type === 'ATC_PING') {
    sendResponse({ ok: true, offscreen: true });
    return;
  }
});

/* No chrome.tabs here: tab messages relay through the worker. */

/**
 * Offscreen documents may only use chrome.runtime (not chrome.storage), so
 * settings reads and history writes are forwarded to the background worker.
 */
function requestWorker<T = any>(message: any, timeoutMs = 15000): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('the background worker did not answer the storage request'));
    }, timeoutMs);

    try {
      chrome.runtime.sendMessage(message, (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const lastError = chrome.runtime.lastError;
        if (lastError) reject(new Error(lastError.message));
        else if (!res || res.ok !== true) {
          reject(new Error((res && res.error) || 'the storage request failed'));
        } else resolve(res as T);
      });
    } catch (err: any) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(String((err && err.message) || err)));
    }
  });
}

/**
 * The worker closes an idle offscreen document after five minutes. A long OCR
 * or PDF pass can stay silent that whole time, so keep the document alive for
 * as long as a batch is running.
 */
const KEEPALIVE_MS = 60 * 1000;

async function withKeepAlive<T>(task: () => Promise<T>): Promise<T> {
  const timer = setInterval(() => {
    try {
      chrome.runtime.sendMessage({ type: 'ATC_KEEPALIVE' }, () => {
        // Reading lastError keeps a worker restart from surfacing as an
        // unchecked runtime error; the next tick retries.
        void chrome.runtime.lastError;
      });
    } catch {
      /* worker unavailable; the next tick retries */
    }
  }, KEEPALIVE_MS);

  try {
    return await task();
  } finally {
    clearInterval(timer);
  }
}

/**
 * Retries briefly because the worker may have idled out between batches.
 */
async function sendToTab(tabId: number, payload: any) {
  let lastError = 'relay failed';
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await new Promise<{ ok?: boolean; res?: any; error?: string }>((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'ATC_TAB_RELAY', tabId, payload }, (r) => {
          const le = chrome.runtime.lastError;
          resolve(le ? { ok: false, error: le.message } : r);
        });
      } catch (err: any) {
        resolve({ ok: false, error: String((err && err.message) || err) });
      }
    });
    if (res && res.ok) return res.res;
    lastError = (res && res.error) || lastError;
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(lastError);
}

/* Batch pipeline */

async function runBatch(batchId: string, tabId: number | null, siteId: SiteId | null = null) {
  const files = chunkStore.takeFiles(batchId);
  if (!files.length) {
    return { ok: false, error: 'no files were received' };
  }

  const settings = await requestWorker<{ settings: typeof DEFAULT_SETTINGS }>({
    type: 'ATC_SETTINGS_GET',
  })
    .then((res) => res.settings)
    .catch(() => DEFAULT_SETTINGS);
  const conversionSettings = siteId
    ? { ...settings, ...resolveSettingsForSite(settings, siteId) }
    : settings;
  const startedAt = Date.now();

  const { ok, results, view, bundle, error } = await convertBatch(files, conversionSettings, {
    onProgress: async (snapshot, throttled) => {
      const payload = { id: batchId, ...snapshot };
      if (throttled) uiThrottled(tabId, payload);
      else await uiProgress(tabId, payload);
    },
  });

  if (!ok || !bundle) {
    const message = error || 'no file could be converted';
    await reportStatus(batchId, tabId, 'error', results, null, { inserted: false, message });
    return { ok: false, error: message, results, bundle: null };
  }

  if (siteId) {
    try {
      await requestWorker({ type: 'ATC_HISTORY_SAVE', siteId, md: bundle.full, files: results.filter((r) => r.ok && r.markdown).map((r) => r.file.name) });
    } catch {
      // Storage failure must not interrupt conversion or insertion.
    }
  }

  let inserted = false;
  let platformName = '';
  let message;

  if (!tabId) {
    message = 'Converted, but no chat tab was reachable for insertion.';
  } else {
    await uiProgress(tabId, { id: batchId, phase: 'inserting', files: view, message: 'Inserting into the chat…' });
    try {
      const res = await sendToTab(tabId, {
        type: 'ATC_INSERT_MARKDOWN',
        batchId,
        text: bundle.insertText,
      });
      if (res && res.ok) {
        inserted = true;
        platformName = (res.platform && res.platform.name) || '';
        const tokens = Math.round(bundle.insertText.length / 4).toLocaleString();
        message = `Inserted into ${platformName} (~${tokens} tokens${bundle.truncated ? ', truncated to your size limit' : ''}) — review and press Enter to send.`;
      } else {
        message = (res && res.error) || 'The chat composer did not accept the text.';
      }
    } catch (err: any) {
      message = `Insertion failed (${(err && err.message) || err}) — the chat tab may have navigated away.`;
    }
  }

  await reportStatus(
    batchId,
    tabId,
    inserted ? 'done' : tabId ? 'error' : 'ready',
    results,
    bundle,
    { inserted, message, platform: platformName, elapsedMs: Date.now() - startedAt }
  );

  // A failed insertion is a failed batch: the picker's toast must reflect it
  // rather than stay stuck on "Preparing…".
  return inserted || !tabId
    ? { ok: true, inserted, results, bundle }
    : { ok: false, inserted: false, error: message, results, bundle };
}

/* Progress + final status → toast in the chat tab */

async function uiProgress(tabId: number | null, batchView: any) {
  if (tabId == null) return;
  try {
    await sendToTab(tabId, { type: 'ATC_UI', batch: batchView });
  } catch {
    /* tab may be gone; the final ack reports it */
  }
}

let lastThrottle = 0;
function uiThrottled(tabId: number | null, batchView: any) {
  const now = Date.now();
  if (now - lastThrottle < 250) return;
  lastThrottle = now;
  uiProgress(tabId, batchView);
}

async function reportStatus(
  batchId: string,
  tabId: number | null,
  phase: string,
  results: any[],
  bundle: any,
  extra: Record<string, any>
) {
  const files = results.map((r: any) => ({
    name: r.file.name,
    state: r.status === 'done' ? 'done' : r.status === 'error' ? 'error' : 'working',
    words: r.stats ? r.stats.words : 0,
    error: r.error ? r.error.message : null,
    hint: r.error ? r.error.hint : null,
  }));

  const batch: Record<string, any> = {
    id: batchId,
    phase,
    count: files.filter((f: any) => f.state === 'done').length,
    files,
    stats: bundle ? bundle.stats : null,
    truncated: bundle ? bundle.truncated : false,
    ...extra,
  };

  // Copy/Download payload is capped; an oversize bundle already went to the chat.
  if (bundle) {
    if (bundle.full.length <= TOAST_CAP) batch.full = bundle.full;
    else batch.oversize = true;
  }

  if (tabId != null) {
    try {
      await sendToTab(tabId, { type: 'ATC_UI', batch });
    } catch {
      /* the ack still carries the outcome */
    }
  }
}

/* Test hook: runs a synthetic batch through the real pipeline without a tab. */
window.__offscreenTest = async (filesSpec, historySiteId: SiteId | null = null) => {
  const batchId = `test-${Date.now()}`;
  const chunks = await encodeBatchChunks(batchId, filesSpec);
  for (const chunk of chunks) chunkStore.storeChunk(chunk);

  const outcome = await runBatch(batchId, null, historySiteId);
  const results: any[] = outcome.results || [];
  const bundle = outcome.bundle || null;
  const history = historySiteId
    ? await requestWorker<{ entries: Array<{ md: string }> }>({
        type: 'ATC_HISTORY_GET',
        siteId: historySiteId,
      })
        .then((res) => res.entries)
        .catch(() => [])
    : [];
  return {
    ok: outcome.ok === true,
    files: results.map((r: any) => ({ name: r.file.name, ok: r.ok, error: r.error ? r.error.message : null })),
    bundle: bundle ? bundle.full.slice(0, 500) : null,
    stats: bundle ? bundle.stats : null,
    historySaved: bundle ? history.some((entry) => entry.md === bundle.full) : false,
  };
};
