/**
 * Chat platform bridge. Platform adapters (content/platforms/*) call
 * `window.__ATC.register({ id, name, inputSelectors })`; this file handles
 * composer discovery, insertion, and popup messaging for all of them.
 */
(() => {
  if (window.__ATC && typeof window.__ATC.register === 'function') return; // already injected

  const adapters = new Map<string, any>();

  // Batch ids already inserted into this page's composer (bounded: a page
  // session only needs recent ones; a fresh run always mints a new id).
  const MAX_DELIVERED_BATCHES = 50;

  /**
   * Bounded set of already-inserted batch ids: the engine retries the tab
   * relay when a response is lost, so a redelivered batch must never append
   * a second copy. Only successful inserts are recorded, so a genuinely
   * failed first attempt still retries normally. Exposed as a factory for
   * the harness; the bridge holds the single page-level instance below.
   */
  const createDeliveryCache = (limit: number) => {
    const seen = new Set<string>();
    return {
      has: (batchId: string) => seen.has(batchId),
      remember(batchId: string) {
        seen.add(batchId);
        if (seen.size > limit) {
          const oldest = seen.values().next().value;
          if (oldest !== undefined) seen.delete(oldest);
        }
      },
    };
  };
  const deliveredBatches = createDeliveryCache(MAX_DELIVERED_BATCHES);

  const api = {
    register(adapter: any) {
      if (!adapter || !adapter.id) throw new Error('[ani] adapter needs an id');
      adapters.set(adapter.id, {
        id: adapter.id,
        name: adapter.name || adapter.id,
        inputSelectors: adapter.inputSelectors || [],
        attachSelectors: adapter.attachSelectors || [],
        // Adapters may override any integration point; defaults live here.
        findInput: adapter.findInput || ((a: any) => window.__ATC.dom.findInput(a)),
        findAttachButton:
          adapter.findAttachButton ||
          ((a: any, comp: HTMLElement | null) => window.__ATC.dom.findAttachButton(a, comp)),
        insertText: adapter.insertText || ((el: HTMLElement, text: string) => window.__ATC.dom.insertInto(el, text)),
        postInsert: adapter.postInsert || null,
        allowGenericFallback: adapter.allowGenericFallback !== false,
      });
      if (window.__ATC.ui && window.__ATC.ui.positionButton) {
        window.__ATC.ui.positionButton();
      }
      api.hello();
    },

    // Wakes the worker so the offscreen engine is warm before the user clicks attach.
    hello() {
      const a = adapters.values().next().value;
      if (!a) return;
      try {
        chrome.runtime.sendMessage({ type: 'ATC_HELLO', adapter: { id: a.id, name: a.name } });
      } catch {
        /* extension context may be gone; harmless */
      }
    },

    active() {
      // Host matching guarantees one adapter per page; if several register, the first wins.
      return adapters.values().next().value || null;
    },

    getComposer() {
      const adapter = api.active();
      if (!adapter) return null;
      try {
        return adapter.findInput(adapter);
      } catch {
        return null;
      }
    },

    getAttachButton() {
      const adapter = api.active();
      if (!adapter) return null;
      try {
        const composer = adapter.findInput(adapter);
        return adapter.findAttachButton(adapter, composer);
      } catch {
        return null;
      }
    },

    createDeliveryCache,
  };

  window.__ATC = Object.assign(window.__ATC || {}, api) as any;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'ATC_PING') {
      const a = api.active();
      sendResponse({
        ok: !!a,
        adapter: a ? { id: a.id, name: a.name } : null,
      });
      return;
    }

    if (msg.type === 'ATC_UI') {
      if (window.__ATC.ui && msg.batch) window.__ATC.ui.toast(msg.batch);
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'ATC_INSERT_MARKDOWN') {
      const text = typeof msg.text === 'string' ? msg.text : '';
      if (!text) {
        sendResponse({ ok: false, reason: 'empty', error: 'Nothing to insert.' });
        return;
      }

      // At-least-once delivery: the engine retries the relay when a response
      // is lost, so the same batch can arrive twice. A redelivered batch must
      // never append a second copy — acknowledge it without touching the DOM.
      // Only successful inserts are recorded, so a genuinely failed first
      // attempt is still retried normally. A fresh user run always carries a
      // fresh batch id, so intentional re-insertion keeps working.
      const batchId = typeof msg.batchId === 'string' && msg.batchId ? msg.batchId : null;
      if (batchId && deliveredBatches.has(batchId)) {
        sendResponse({ ok: true, deduped: true });
        return;
      }

      const adapter = api.active();
      if (!adapter) {
        sendResponse({ ok: false, reason: 'no-adapter', error: 'No platform adapter on this page.' });
        return;
      }

      let input = null;
      try {
        input = adapter.findInput(adapter);
      } catch {
        input = null;
      }

      if (!input) {
        sendResponse({
          ok: false,
          reason: 'input-not-found',
          error:
            `Could not find the ${adapter.name} message box. ` +
            'Make sure a conversation is open and the composer is visible, then try again ' +
            '(or use Copy Markdown).',
        });
        return;
      }

      let result;
      try {
        result = adapter.insertText(input, text);
      } catch (err: any) {
        result = { ok: false, note: String((err && err.message) || err) };
      }

      if (result && result.ok) {
        if (batchId) deliveredBatches.remember(batchId);
        try {
          if (adapter.postInsert) adapter.postInsert(input);
        } catch {
          /* optional hook */
        }
        sendResponse({
          ok: true,
          platform: { id: adapter.id, name: adapter.name },
          method: result.method,
          insertedChars: result.insertedChars,
        });
      } else {
        sendResponse({
          ok: false,
          reason: 'insert-failed',
          error:
            `${adapter.name} did not accept the text` +
            (result && result.note ? ` (${result.note})` : '') +
            '. The composer may have changed — use Copy Markdown and paste manually.',
        });
      }
      return;
    }
  });
})();
