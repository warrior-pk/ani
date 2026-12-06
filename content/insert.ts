/**
 * DOM insertion into chat composers. Tries simulated paste, then execCommand,
 * then a direct DOM/value write, and verifies the editable actually grew.
 * Exposes `window.__ATC.dom`; must load before bridge.js.
 */
(() => {
  const dom: any = {};

  const isVisible = (el: HTMLElement | null, minW = 40, minH = 14) => {
    if (!el) return false;
    const rects = el.getClientRects();
    if (!rects.length) return false;
    const r = rects[0];
    if (r.width < minW || r.height < minH) return false;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    return r.left > -r.width && r.top > -r.height && r.left < vw && r.top < vh;
  };

  const deepQuery = (root: Document | Element | ShadowRoot, selector: string): HTMLElement | null => {
    // Some platforms wrap the composer in custom elements with shadow DOM.
    let hit = root.querySelector(selector) as HTMLElement | null;
    if (hit) return hit;
    const walker: Array<Document | Element | ShadowRoot> = [root];
    while (walker.length) {
      const node = walker.shift() as Element;
      if (node && node.shadowRoot) {
        hit = node.shadowRoot.querySelector(selector) as HTMLElement | null;
        if (hit) return hit;
        walker.push(...Array.from(node.shadowRoot.querySelectorAll('*')));
      }
    }
    return null;
  };

  const focusEnd = (el: any) => {
    el.focus({ preventScroll: true });
    try {
      if (typeof el.setSelectionRange === 'function') {
        const len = (el.value || '').length;
        el.setSelectionRange(len, len);
      } else {
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false); // caret to end
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
    } catch {
      /* focus best-effort */
    }
  };

  const readText = (el: any) =>
    (typeof el.value === 'string' ? el.value : el.innerText || el.textContent || '').trim();

  const dispatchChangeSignals = (el: HTMLElement) => {
    for (const type of ['input', 'keyup']) {
      const ev =
        type === 'keyup'
          ? new KeyboardEvent('keyup', { bubbles: true, cancelable: true })
          : new InputEvent('input', { bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
    }
  };

  /* Input discovery */

  /**
   * Order: adapter-declared selectors → generic composer heuristics.
   */
  dom.findInput = (adapter: any) => {
    for (const selector of adapter.inputSelectors || []) {
      const el = deepQuery(document, selector);
      if (el && isVisible(el)) return el;
    }
    if (adapter.allowGenericFallback !== false) return dom.findGenericComposer();
    return null;
  };

  // Native attachment / "+" button, so the radial arc can anchor to it.
  dom.findAttachButton = (adapter: any, composer?: HTMLElement | null) => {
    const comp = composer || dom.findInput(adapter);
    const compRect = comp ? comp.getBoundingClientRect() : null;

    for (const selector of adapter.attachSelectors || []) {
      const el = deepQuery(document, selector);
      if (el && isVisible(el, 18, 18)) return el;
    }

    if (comp && compRect) {
      const scope =
        comp.closest('form') ||
        comp.parentElement?.parentElement?.parentElement?.parentElement ||
        document;
      const buttons = Array.from(scope.querySelectorAll('button, [role="button"]')) as HTMLElement[];
      let bestLeft: HTMLElement | null = null;
      let bestLeftX = Infinity;

      for (const b of buttons) {
        if (!isVisible(b, 18, 18)) continue;
        const r = b.getBoundingClientRect();
        if (Math.abs(r.top - compRect.top) > 120 && Math.abs(r.bottom - compRect.bottom) > 120) continue;

        const label = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('data-testid') || ''} ${b.getAttribute('title') || ''} ${b.textContent || ''}`.toLowerCase();
        if (/send|submit|voice|dictat|mic|stop|search|reason|research/.test(label)) continue;
        if (/attach|add files|upload|plus|file|media|more/.test(label)) {
          return b;
        }
        // Leftmost icon-sized button inside the composer pill is usually "+".
        if (r.width <= 56 && r.height <= 56 && r.left <= compRect.left + 80 && r.left < bestLeftX) {
          bestLeftX = r.left;
          bestLeft = b;
        }
      }
      if (bestLeft) return bestLeft;
    }
    return null;
  };

  /**
   * Generic fallback: accept only large editables in the lower part of the
   * page, never anything that looks like a search box.
   */
  dom.findGenericComposer = () => {
    const candidates = [
      ...document.querySelectorAll(
        'textarea, [contenteditable="true"], [contenteditable="plaintext-only"]'
      ),
    ];
    let best = null;
    let bestBottom = -1;
    const vh = window.innerHeight;
    for (const el of candidates as HTMLElement[]) {
      if (!isVisible(el) || (el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly) continue;
      if (el.getAttribute('aria-hidden') === 'true') continue;
      const label = `${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''} ${el.id || ''}`.toLowerCase();
      if (/search|query|filter/.test(label)) continue;
      const rect = el.getBoundingClientRect();
      // Single-line pill composers start around 20px tall.
      if (rect.top < vh * 0.35) continue;
      if (rect.height < 20) continue;
      if (rect.bottom > bestBottom) {
        bestBottom = rect.bottom;
        best = el;
      }
    }
    return best;
  };

  /* Insertion strategies */

  const viaPaste = (el: HTMLElement, text: string) => {
    let dt;
    try {
      dt = new DataTransfer();
    } catch {
      return false;
    }
    dt.setData('text/plain', text);
    // Non-bubbling: the editor itself is the target, so its own paste handler
    // still runs — but ancestor wrappers (framework shells around editors like
    // Quill) never see the synthetic event. With a bubbling event both layers
    // can consume the same paste and append a second copy. If a site only
    // listens for paste on an ancestor, this reports unhandled and the caller
    // falls back to execCommand, which inserts exactly once.
    const ev = new ClipboardEvent('paste', {
      clipboardData: dt,
      bubbles: false,
      cancelable: true,
    });
    el.dispatchEvent(ev);
    return ev.defaultPrevented; // the editor consumed it
  };

  const viaExecCommand = (_el: HTMLElement, text: string) => {
    try {
      return document.execCommand('insertText', false, text);
    } catch {
      return false;
    }
  };

  const viaDirectSet = (el: any, text: string) => {
    try {
      if (typeof el.value === 'string') {
        el.value = el.value ? `${el.value}\n\n${text}` : text;
      } else {
        const frag = document.createDocumentFragment();
        const parts = text.split('\n');
        parts.forEach((line: string, i: number) => {
          if (i) frag.appendChild(document.createElement('br'));
          frag.appendChild(document.createTextNode(line));
        });
        if ((el.textContent || '').trim()) el.appendChild(document.createElement('br'));
        el.appendChild(frag);
      }
      dispatchChangeSignals(el);
      return true;
    } catch {
      return false;
    }
  };

  // Inserts `text` and reports whether the editable actually grew.
  dom.insertInto = (el: any, text: string) => {
    const before = readText(el).length;
    const isPlainField = typeof el.value === 'string';
    const separator = before > 0 ? '\n\n' : '';

    focusEnd(el);

    const methods: Array<[string, (el: any, text: string) => boolean]> = [];
    if (isPlainField) {
      methods.push(['paste', viaPaste], ['execcommand', viaExecCommand]);
    } else {
      methods.push(['paste', viaPaste], ['execcommand', viaExecCommand], ['direct', viaDirectSet]);
    }

    for (const [name, fn] of methods) {
      let handled = false;
      try {
        handled = fn(el, separator + text);
      } catch {
        handled = false;
      }
      if (!handled) continue;

      const after = readText(el).length;
      if (!isInsertionComplete(before, after, text.length)) continue;

      dispatchChangeSignals(el);
      return { ok: true, method: name, insertedChars: after - before };
    }

    return {
      ok: false,
      method: 'none',
      insertedChars: readText(el).length - before,
      note: 'The composer did not accept programmatic insertion.',
    };
  };

  /**
   * Verification predicate: tolerate whitespace normalisation, but treat a
   * silent no-op as failure. Exposed for the harness; the bridge relies on
   * it to report failure instead of success.
   */
  const isInsertionComplete = (beforeLen: number, afterLen: number, textLen: number) =>
    afterLen >= beforeLen + Math.max(1, Math.round(textLen * 0.9));
  dom.verifyGrowth = isInsertionComplete;

  window.__ATC = (window.__ATC || {}) as any;
  // Instance token: the worker generates a fresh one on every extension load.
  // The service worker compares it to tell a live content script from one
  // orphaned by an extension reload, so it can safely re-inject this build.
  // Worker-injected scripts get the token synchronously; normally injected
  // scripts ask for it once.
  const injectedGen = (window as any).__ATC_GEN__;
  window.__ATC.gen = typeof injectedGen === 'string' ? injectedGen : null;
  if (!window.__ATC.gen) {
    try {
      chrome.runtime.sendMessage({ type: 'ATC_GEN' }, (res: any) => {
        if (chrome.runtime.lastError) return;
        if (res && res.ok && typeof res.token === 'string') window.__ATC.gen = res.token;
      });
    } catch {
      /* extension context may be gone; the worker will re-inject on reload */
    }
  }
  window.__ATC.dom = dom;
})();
