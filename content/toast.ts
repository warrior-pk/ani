/**
 * In-page status toast: compact batch progress, persistent failures, and the
 * Copy Markdown / .md download actions, inside shadow DOM so platform styles
 * cannot leak either way. Contributes `toast` / `hideToast` to the shared
 * `window.__ATC.ui` interface; the attach menu owns the rest.
 *
 * Loads after appearance.js (theming). The bridge delivers engine batches
 * here via `ATC_UI`; the toast never talks to the engine directly.
 */
(() => {
  const atc = (window.__ATC = window.__ATC || {}) as any;
  if (atc.ui && atc.ui.toast) return;

  const appearance = window.__ATC.appearance;

  // Lucide icons (ISC): one open, light-stroke icon set for every in-page surface.
  const svgIcon = (paths: string) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const ICONS = {
    check: svgIcon('<path d="M20 6 9 17l-5-5"/>'),
    x: svgIcon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
    download: svgIcon(
      '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>'
    ),
    lock: svgIcon(
      '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'
    ),
  };

  const state: {
    toastTimer: ReturnType<typeof setTimeout> | undefined;
    currentBatchId: string | null;
    currentBatch: any;
  } = {
    toastTimer: undefined,
    currentBatchId: null,
    currentBatch: null,
  };

  const toastHost = document.createElement('div');
  toastHost.id = 'atc-toast-host';
  toastHost.style.cssText = `position:fixed;left:0;top:0;width:0;height:0;z-index:${appearance.topZ};`;
  const toastRoot = toastHost.attachShadow({ mode: 'open' });
  toastRoot.innerHTML = `
    <style>
      ${appearance.profileCss}
      .toast {
        position: fixed;
        right: 18px; bottom: 18px;
        width: 330px; max-width: calc(100vw - 36px);
        display: none;
        flex-direction: column;
        border-radius: var(--atc-radius-md);
        background: var(--atc-bg-main);
        background: color-mix(in srgb, var(--atc-bg-main) 82%, transparent);
        backdrop-filter: blur(24px) saturate(180%);
        -webkit-backdrop-filter: blur(24px) saturate(180%);
        border: 1px solid var(--atc-border-default);
        box-shadow: var(--atc-shadow);
        color: var(--atc-text-primary);
        font: 12.5px/1.45 var(--atc-font);
        overflow: hidden;
      }
      .toast.visible { display: flex; }
      .head { display: flex; align-items: center; gap: 7px; padding: 10px 12px 6px; min-width: 0; }
      .head .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--atc-highlight); flex: none; }
      .toast.success .head .dot { background: #34c759; }
      .toast.partial .head .dot { background: #f5a623; }
      .toast.error .head .dot { background: #ff3b30; }
      .head b {
        font-size: 12.5px; font-weight: 600; flex: 1; min-width: 0;
        color: var(--atc-text-primary);
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .head .count { flex: none; font-size: 11px; color: var(--atc-text-muted); font-variant-numeric: tabular-nums; }
      .head .x {
        display: inline-flex; align-items: center; justify-content: center;
        flex: none;
        border: 0; background: transparent; cursor: pointer;
        color: var(--atc-text-secondary);
        padding: 4px; margin: -2px -4px -2px 0;
        border-radius: 6px;
      }
      .head .x svg { width: 14px; height: 14px; }
      .head .x:hover { color: var(--atc-text-primary); background: var(--atc-bg-hover); }
      .bar { height: 2px; margin: 0 12px 6px; border-radius: 2px; background: var(--atc-border-subtle); overflow: hidden; }
      .bar span { display: block; height: 100%; border-radius: 2px; background: var(--atc-highlight); transition: width 0.25s ease; }
      .body { display: flex; flex-direction: column; gap: 6px; padding: 0 12px 10px; min-width: 0; }
      .summary {
        color: var(--atc-text-secondary); font-size: 11.5px;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
        overflow: hidden;
      }
      .toast.error .summary { color: var(--atc-text-primary); }
      .files { display: flex; flex-direction: column; gap: 3px; max-height: 88px; overflow: auto; }
      .file { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11.5px; color: var(--atc-text-secondary); }
      .file .st { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 13px; font-weight: 500; }
      .file .st svg { width: 12px; height: 12px; }
      .file .st.ok { color: #34c759; }
      .file .st.err { color: #ff3b30; }
      .file .st.run::before { content: ''; width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
      .file .nm { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .file .note { flex: none; max-width: 58%; color: var(--atc-text-muted); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .file.more { color: var(--atc-text-muted); }
      .actions { display: flex; gap: 6px; margin-top: 2px; }
      .actions button {
        display: inline-flex; align-items: center; gap: 5px;
        padding: 5px 10px;
        border-radius: 7px;
        border: 1px solid var(--atc-border-default);
        background: var(--atc-bg-elevated);
        background: color-mix(in srgb, var(--atc-bg-elevated) 80%, transparent);
        color: var(--atc-text-primary);
        font: 500 11.5px/1.2 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", "Segoe UI", system-ui, sans-serif;
        cursor: pointer;
        transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
      }
      .actions button:hover {
        background: var(--atc-highlight-soft);
        border-color: var(--atc-highlight);
        color: var(--atc-highlight);
      }
      .actions button svg { width: 12px; height: 12px; }
      .actions-note, .local { font-size: 11px; color: var(--atc-text-muted); }
      .local { display: flex; align-items: center; gap: 5px; }
      .local svg { width: 11px; height: 11px; }
    </style>
    <div class="toast"></div>`;
  const toastEl = toastRoot.querySelector('.toast') as HTMLElement;
  document.documentElement.appendChild(toastHost);
  appearance.registerSurface(toastEl);

  toastEl.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest && target.closest('.x')) {
      hideToast();
      return;
    }
    const actionButton = target.closest ? (target.closest('[data-act]') as HTMLElement | null) : null;
    const act = actionButton && actionButton.getAttribute('data-act');
    if (!act || !actionButton || !state.currentBatch || !state.currentBatch.full) return;
    if (act === 'copy') {
      const text = state.currentBatch.full;
      navigator.clipboard
        .writeText(text)
        .then(() => {
          actionButton.textContent = 'Copied — never truncated';
          setTimeout(() => (actionButton.textContent = 'Copy Markdown'), 2500);
        })
        .catch(() => {
          actionButton.textContent = 'Copy blocked by the page';
          setTimeout(() => (actionButton.textContent = 'Copy Markdown'), 2500);
        });
    } else if (act === 'dl') {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([state.currentBatch.full], { type: 'text/markdown' }));
      a.download = `ani-${(state.currentBatch.files || []).length || 1}-files.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
  });

  const ESC_MAP: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  const esc = (s: unknown) =>
    String(s).replace(/[&<>"']/g, (c) => ESC_MAP[c] || c);

  // Compact by design: four file rows, a two-line summary, short success TTL.
  // Failures and partial batches stay until dismissed or replaced.
  const SUCCESS_TTL_MS = 8000;
  const MAX_FILE_ROWS = 4;

  const concise = (value: unknown, max = 180) => {
    const text = String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
  };

  function showBatchToast(batch: any) {
    if (!batch) return;
    if (batch.id && batch.id !== state.currentBatchId) state.currentBatchId = batch.id;
    state.currentBatch = batch;
    appearance.applyTheme();

    const phase = batch.phase || 'converting';
    const allFiles: any[] = Array.isArray(batch.files) ? batch.files : [];
    const total = allFiles.length;
    const doneCount = allFiles.filter((f: any) => f.state === 'done').length;
    const failedCount =
      allFiles.filter((f: any) => f.state === 'error').length ||
      (batch.stats && batch.stats.failed) ||
      0;
    const processedCount = allFiles.filter(
      (f: any) => f.state === 'done' || f.state === 'error'
    ).length;

    const inProgress = phase === 'converting' || phase === 'inserting' || phase === 'pending';
    const kind: 'progress' | 'success' | 'partial' | 'error' =
      phase === 'error'
        ? 'error'
        : inProgress
          ? 'progress'
          : failedCount > 0
            ? 'partial'
            : 'success';

    const title =
      kind === 'error'
        ? "Couldn't finish"
        : kind === 'partial'
          ? phase === 'done'
            ? 'Inserted with issues'
            : 'Partly converted'
          : phase === 'done'
            ? 'Inserted'
            : phase === 'ready'
              ? 'Converted'
              : phase === 'inserting'
                ? 'Inserting'
                : 'Converting';

    const countLabel = total ? `${inProgress ? processedCount : doneCount}/${total}` : '';

    const defaultSummary =
      phase === 'done'
        ? 'Review the message box and press Enter to send.'
        : phase === 'ready'
          ? 'Converted — grab it below.'
          : phase === 'error'
            ? 'Conversion failed.'
            : phase === 'inserting'
              ? 'Inserting into the chat…'
              : 'Converting locally — files never leave this device.';

    const summary =
      kind === 'partial' && total
        ? `${doneCount} of ${total} file${total === 1 ? '' : 's'} converted · ${failedCount} failed.`
        : concise(batch.message || defaultSummary);

    // Failed rows first so a partial batch's reason stays visible.
    const ordered = allFiles
      .map((f: any, i: number) => ({ f, i }))
      .sort((a: any, b: any) => {
        const rank = (s: string) => (s === 'error' ? 0 : s === 'done' ? 1 : 2);
        return rank(a.f.state) - rank(b.f.state) || a.i - b.i;
      })
      .map((entry: any) => entry.f);
    const shown = ordered.slice(0, MAX_FILE_ROWS);
    const more = total - shown.length;

    const rows = shown
      .map((f: any) => {
        const st =
          f.state === 'done'
            ? `<span class="st ok">${ICONS.check}</span>`
            : f.state === 'error'
              ? `<span class="st err">${ICONS.x}</span>`
              : '<span class="st run"></span>';
        const note =
          f.state === 'error'
            ? `<span class="note">${esc(concise(f.note || f.error || 'Failed', 72))}</span>`
            : f.state === 'done'
              ? `<span class="note">~${Number(f.words || 0).toLocaleString()} words</span>`
              : '';
        return `<div class="file">${st}<span class="nm">${esc(f.name)}</span>${note}</div>`;
      })
      .join('');

    const pct = total ? Math.round((processedCount / total) * 100) : 0;
    const bar =
      kind === 'progress'
        ? `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total || 1}" aria-valuenow="${processedCount}"><span style="width:${pct}%"></span></div>`
        : '';

    const actions = batch.full
      ? `<div class="actions"><button data-act="copy">Copy Markdown</button><button data-act="dl">${ICONS.download}<span>.md</span></button></div>`
      : batch.oversize
        ? `<div class="actions-note">Bundle too large to keep a copy — it went into the chat.</div>`
        : '';

    const local = kind === 'progress' ? `<div class="local">${ICONS.lock}<span>Processed 100% locally</span></div>` : '';

    const head = `<div class="head"><span class="dot"></span><b>${esc(title)}</b>${
      countLabel ? `<span class="count">${esc(countLabel)}</span>` : ''
    }<button class="x" type="button" aria-label="Dismiss">${ICONS.x}</button></div>`;

    toastEl.classList.remove('progress', 'success', 'partial', 'error');
    toastEl.classList.add(kind);
    toastEl.dataset.kind = kind;
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    toastEl.innerHTML = `${head}${bar}<div class="body"><div class="summary">${esc(summary)}</div>${
      rows
        ? `<div class="files">${rows}${more > 0 ? `<div class="file more">+${more} more…</div>` : ''}</div>`
        : ''
    }${actions}${local}</div>`;
    toastEl.classList.add('visible');

    clearTimeout(state.toastTimer);
    state.toastTimer = undefined;
    if (kind === 'success') {
      state.toastTimer = setTimeout(hideToast, SUCCESS_TTL_MS);
    }
  }

  function hideToast() {
    toastEl.classList.remove('visible');
    clearTimeout(state.toastTimer);
  }

  const uiNs = ((window.__ATC as any).ui = (window.__ATC as any).ui || {}) as any;
  uiNs.toast = showBatchToast;
  uiNs.hideToast = hideToast;
})();
