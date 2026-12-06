/**
 * File intake from the chat page. A hidden <input type="file"> gives the picker
 * a real user gesture; picked files stream to the offscreen engine as base64
 * chunks (chrome.runtime messaging is JSON-only). Exposes `__ATC.picker`.
 */
(() => {
  window.__ATC = (window.__ATC || {}) as any;
  if (window.__ATC.picker) return;

  const CHUNK_BYTES = 1.5 * 1024 * 1024;
  const SEND_TIMEOUT = 60000;
  const ENSURE_BUDGET = 30000; // cold service-worker wake + engine boot
  const ENSURE_RETRY_MS = 500;
  const RELOAD_MESSAGE =
    'The extension was updated or reloaded. Refresh this page to reconnect, then try again.';

  let hiddenInput: HTMLInputElement | null = null;
  let running = false;
  let pendingKind = 'doc';

  /** An orphaned content script keeps its UI but loses chrome.runtime.id. */
  function extensionInvalidated() {
    try {
      return !chrome.runtime || !chrome.runtime.id;
    } catch {
      return true;
    }
  }

  function ensureInput(): HTMLInputElement {
    const parent = () => document.body || document.documentElement;
    if (hiddenInput && hiddenInput.isConnected) return hiddenInput;
    if (hiddenInput) {
      // A detached file input silently refuses to open the native picker.
      parent().appendChild(hiddenInput);
      return hiddenInput;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.id = 'atc-file-input';
    input.multiple = true;
    // Visually hidden but still rendered: display:none inputs are blocked
    // from opening the picker by some browser versions.
    input.style.cssText =
      'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    input.tabIndex = -1;
    input.setAttribute('aria-hidden', 'true');
    input.addEventListener('change', () => {
      const files = Array.from(input.files || []);
      input.value = '';
      if (files.length) runBatch(files).catch(reportFatal);
    });
    parent().appendChild(input);
    hiddenInput = input;
    return input;
  }

  function openPicker(accept = '', kind = 'doc') {
    if (running) return;
    pendingKind = kind || 'doc';
    const input = ensureInput();
    input.accept = accept || '';
    try {
      // showPicker() works while visually hidden; click() is the fallback.
      if (typeof input.showPicker === 'function') input.showPicker();
      else input.click();
    } catch {
      try {
        input.click();
      } catch {
        /* no user activation or picker blocked */
      }
    }
  }

  async function runBatch(files: File[]) {
    if (running) return;
    const ui = window.__ATC && window.__ATC.ui;
    if (extensionInvalidated()) {
      if (ui) ui.toast({ phase: 'error', files: [], message: RELOAD_MESSAGE });
      return;
    }
    running = true;
    if (ui) ui.setBusy(true, pendingKind);

    const batchId = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
    if (ui) {
      ui.toast({
        id: batchId,
        phase: 'converting',
        files: files.map((f: File) => ({ name: f.name, state: 'pending' })),
        message: 'Preparing local conversion…',
      });
    }

    try {
      // Retries wake the worker, which creates the engine; stop when it answers.
      const ready = await ensureEngine(ENSURE_BUDGET);
      if (!ready) {
        throw new Error('the conversion engine did not become ready in time — please try again');
      }

      for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
        const file = files[fileIndex];
        const total = Math.max(1, Math.ceil(file.size / CHUNK_BYTES));
        for (let i = 0; i < total; i++) {
          const buf = await file.slice(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES).arrayBuffer();
          const ack = await send({
            type: 'ATC_CHUNK',
            batchId,
            fileIndex,
            name: file.name,
            mime: file.type || '',
            size: file.size,
            index: i,
            total,
            b64: bytesToBase64(buf),
          });
          if (!ack || !ack.ok) {
            throw new Error(`transfer of ${file.name} failed (${(ack && ack.error) || 'no ack'})`);
          }
        }
      }

      // The engine converts, reports progress to this tab, auto-inserts, and
      // resolves when the batch completes.
      const result = await send({ type: 'ATC_RUN', batchId, pageUrl: location.href });
      if (!result || result.ok !== true) {
        throw new Error((result && result.error) || 'conversion failed');
      }
    } catch (err: any) {
      if (ui) {
        ui.toast({
          id: batchId,
          phase: 'error',
          files: [],
          message: String((err && err.message) || err),
        });
      }
    } finally {
      running = false;
      if (ui) ui.setBusy(false, pendingKind);
    }
  }

  const reportFatal = (err: any) => {
    const ui = window.__ATC && window.__ATC.ui;
    if (ui) ui.toast({ phase: 'error', files: [], message: String((err && err.message) || err) });
  };

  /**
   * Retry until the offscreen engine answers. Unanswered attempts are not
   * errors: they wake the worker, whose startup creates the engine.
   */
  async function ensureEngine(budgetMs: number) {
    const deadline = Date.now() + budgetMs;
    while (Date.now() < deadline) {
      if (extensionInvalidated()) throw new Error(RELOAD_MESSAGE);
      const res = await send({ type: 'ATC_OFFSCREEN_ENSURE' }, ENSURE_RETRY_MS * 6);
      if (res && res.ok) return true;
      // Retrying cannot revive an orphaned content script.
      if (res && res.error === RELOAD_MESSAGE) throw new Error(RELOAD_MESSAGE);
      await new Promise((r) => setTimeout(r, ENSURE_RETRY_MS));
    }
    return false;
  }

  // Watchdog: a dead engine must not hang the batch.
  function send(message: any, timeoutMs = SEND_TIMEOUT): Promise<{ ok?: boolean; error?: string; [k: string]: any }> {
    if (extensionInvalidated()) {
      return Promise.resolve({ ok: false, error: RELOAD_MESSAGE });
    }
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve({ ok: false, error: 'extension engine did not respond in time' });
        }
      }, timeoutMs);

      try {
        chrome.runtime.sendMessage(message, (res) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const le = chrome.runtime.lastError;
          resolve(le ? { ok: false, error: le.message } : res);
        });
      } catch (err: any) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, error: String((err && err.message) || err) });
      }
    });
  }

  function bytesToBase64(buffer: ArrayBuffer | Uint8Array) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    let binary = '';
    const STEP = 0x8000;
    for (let i = 0; i < bytes.length; i += STEP) {
      binary += String.fromCharCode(...Array.from(bytes.subarray(i, i + STEP)));
    }
    return btoa(binary);
  }

  window.__ATC.picker = { openPicker, runBatch, bytesToBase64 };
  // Create the input eagerly so the first click cannot race the browser's
  // "input must already be rendered" check for showPicker().
  ensureInput();
  if (window.__ATC.ui && window.__ATC.ui.positionButton) {
    window.__ATC.ui.positionButton();
  }
})();
