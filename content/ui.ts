/**
 * In-page UI: the radial attach menu and the batch status toast, both inside
 * shadow DOM so platform styles cannot leak either way. Each surface adopts the
 * host site's palette and light/dark appearance; see docs/appearance-profiles.md.
 */
(() => {
  window.__ATC = (window.__ATC || {}) as any;
  if (window.__ATC.ui) return;

  const Z = '2147483000';
  // Pointer must leave this radius before a dismissed arc may reopen.
  const DISMISS_RADIUS = 140;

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

  const ACCEPT_BY_KIND: Record<string, string> = {
    doc: '.pdf,.docx,.doc,.rtf,.txt,.md,.markdown,.log,.srt,.vtt,.rst',
    slides: '.pptx,.ppt,.epub,.html,.htm,.xhtml',
    sheet: '.xlsx,.xls,.xlsm,.xlsb,.ods,.csv,.tsv',
    image: '.png,.jpg,.jpeg,.webp,.gif,.bmp,.svg,.tif,.tiff,image/*',
    data: '.json,.xml,.yaml,.yml,.toml,.ini,.cfg,.conf,.env,.properties,.zip',
  };

  const state: {
    busy: boolean;
    hovered: boolean;
    /** Set when the user acted on the arc: stay closed until the pointer leaves. */
    dismissed: boolean;
    hideTimer: ReturnType<typeof setTimeout> | undefined;
    toastTimer: ReturnType<typeof setTimeout> | undefined;
    currentBatchId: string | null;
    currentBatch: any;
    trackedAnchor: HTMLElement | null;
    anchorX: number;
    anchorY: number;
    hasAnchor: boolean;
  } = {
    busy: false,
    hovered: false,
    dismissed: false,
    hideTimer: undefined,
    toastTimer: undefined,
    currentBatchId: null,
    currentBatch: null,
    trackedAnchor: null,
    anchorX: 0,
    anchorY: 0,
    hasAnchor: false,
  };

  type SiteId = 'chatgpt' | 'gemini' | 'claude';
  const siteId = (): SiteId | null => {
    const id = window.__ATC && window.__ATC.active && window.__ATC.active()?.id;
    if (id === 'chatgpt' || id === 'gemini' || id === 'claude') return id;
    const host = location.hostname;
    if (host === 'chatgpt.com' || host === 'chat.openai.com') return 'chatgpt';
    if (host === 'gemini.google.com') return 'gemini';
    if (host === 'claude.ai') return 'claude';
    return null;
  };

  function detectDark(): boolean {
    try {
      const root = document.documentElement;
      const body = document.body;
      // Sites signal theme via attributes or a class on <html>/<body>.
      const theme = [
        root.getAttribute('data-theme'),
        root.getAttribute('data-mode'),
        root.getAttribute('data-color-mode'),
        root.className,
        body?.getAttribute('data-theme'),
        body?.getAttribute('data-mode'),
        body?.getAttribute('data-color-mode'),
        body?.className,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (/\bdark\b|\btheme-dark\b/.test(theme)) return true;
      if (/\blight\b|\btheme-light\b/.test(theme)) return false;
    } catch {}
    try {
      const colorScheme = window.getComputedStyle(document.documentElement).colorScheme.trim().toLowerCase();
      if (colorScheme === 'dark') return true;
      if (colorScheme === 'light') return false;
    } catch {}
    try {
      for (const element of [document.body, document.documentElement]) {
        if (!element) continue;
        const color = window.getComputedStyle(element).backgroundColor;
        const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        if (m && (m[4] === undefined || Number(m[4]) > 0)) {
          const lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
          if (lum < 0.4) return true;
          if (lum > 0.6) return false;
        }
      }
    } catch {}
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  }

  /* Radial attach menu */

  const host = document.createElement('div');
  host.id = 'atc-attach-host';
  host.style.cssText = `position:fixed;left:0;top:0;width:0;height:0;z-index:${Z};pointer-events:none;`;
  const root = host.attachShadow({ mode: 'open' });
  const PROFILE_CSS = `
    [data-site], .toast {
      --atc-neutral-dark:#0F0F0F; --atc-neutral-light:#FAFAFA;
      --atc-bg-hover: color-mix(in srgb, var(--atc-text-primary) 6%, var(--atc-bg-main));
      --atc-highlight-soft: color-mix(in srgb, var(--atc-highlight) 12%, transparent);
      --atc-radius-lg:14px; --atc-radius-md:10px; --atc-radius-sm:8px;
      --atc-font:-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue","Segoe UI",system-ui,sans-serif;
      --atc-font-display:-apple-system,BlinkMacSystemFont,"SF Pro Display","Helvetica Neue","Segoe UI",system-ui,sans-serif;
      --atc-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 24px rgba(0,0,0,.08);
    }
    [data-site][data-theme="dark"], .toast[data-theme="dark"] {
      --atc-bg-hover: color-mix(in srgb, var(--atc-text-primary) 8%, var(--atc-bg-main));
      --atc-highlight-soft: color-mix(in srgb, var(--atc-highlight) 16%, transparent);
      --atc-shadow:0 1px 2px rgba(0,0,0,.20),0 8px 24px rgba(0,0,0,.30);
    }
    [data-site="chatgpt"] {
      --atc-bg-main:#FFFFFF; --atc-bg-sidebar:#F9F9F9; --atc-bg-elevated:#F4F4F4; --atc-bg-code:#F7F7F8;
      --atc-text-primary:#0D0D0D; --atc-text-secondary:#5D5D5D; --atc-text-muted:#8E8EA0;
      --atc-border-subtle:#E5E5E5; --atc-border-default:#D9D9E3;
      --atc-accent-button:#0D0D0D; --atc-accent-button-text:#FFFFFF; --atc-highlight:#3566F0;
      --atc-neutral-dark:#0F0F0F; --atc-neutral-light:#FAFAFA;
    }
    [data-site="chatgpt"][data-theme="dark"] {
      --atc-bg-main:#212121; --atc-bg-sidebar:#171717; --atc-bg-elevated:#2F2F2F; --atc-bg-code:#0D0D0D;
      --atc-text-primary:#ECECEC; --atc-text-secondary:#B4B4B4; --atc-text-muted:#8E8EA0;
      --atc-border-subtle:#2F2F2F; --atc-border-default:#424242;
      --atc-accent-button:#FFFFFF; --atc-accent-button-text:#0D0D0D; --atc-highlight:#3566F0;
    }
    [data-site="gemini"] {
      --atc-bg-main:#FFFFFF; --atc-bg-sidebar:#F0F4F9; --atc-bg-elevated:#E9EEF6; --atc-bg-code:#F8FAFD;
      --atc-text-primary:#1F1F1F; --atc-text-secondary:#444746; --atc-text-muted:#747775;
      --atc-border-subtle:#E3E3E3; --atc-border-default:#C4C7C5;
      --atc-accent-button:#0B57D0; --atc-accent-button-text:#FFFFFF; --atc-highlight:#1A73E8;
      --atc-neutral-dark:#131314; --atc-neutral-light:#FFFFFF;
    }
    [data-site="gemini"][data-theme="dark"] {
      --atc-bg-main:#131314; --atc-bg-sidebar:#1E1F20; --atc-bg-elevated:#282A2C; --atc-bg-code:#1E1F20;
      --atc-text-primary:#E3E3E3; --atc-text-secondary:#C4C7C5; --atc-text-muted:#8E918F;
      --atc-border-subtle:#282A2C; --atc-border-default:#444746;
      --atc-accent-button:#A8C7FA; --atc-accent-button-text:#062E6F; --atc-highlight:#8AB4F8;
    }
    [data-site="claude"] {
      --atc-bg-main:#F5F4EF; --atc-bg-sidebar:#ECEAE3; --atc-bg-elevated:#FFFFFF; --atc-bg-code:#EEEDE7;
      --atc-text-primary:#141413; --atc-text-secondary:#5E5D59; --atc-text-muted:#87867F;
      --atc-border-subtle:#E2E0D8; --atc-border-default:#D1CFC5;
      --atc-accent-button:#D97757; --atc-accent-button-text:#FFFFFF; --atc-highlight:#C6613F;
      --atc-neutral-dark:#262624; --atc-neutral-light:#F4F3EE;
    }
    [data-site="claude"][data-theme="dark"] {
      --atc-bg-main:#262624; --atc-bg-sidebar:#1F1E1D; --atc-bg-elevated:#30302E; --atc-bg-code:#191918;
      --atc-text-primary:#ECEBE4; --atc-text-secondary:#B5B3AB; --atc-text-muted:#87867F;
      --atc-border-subtle:#333330; --atc-border-default:#454440;
      --atc-accent-button:#D97757; --atc-accent-button-text:#FFFFFF; --atc-highlight:#E0876A;
    }
    /* Unsupported pages: dark ChatGPT surfaces with the ani green accent. */
    [data-site="default"] {
      --atc-bg-main:#212121; --atc-bg-sidebar:#171717; --atc-bg-elevated:#2F2F2F; --atc-bg-code:#0D0D0D;
      --atc-text-primary:#ECECEC; --atc-text-secondary:#B4B4B4; --atc-text-muted:#8E8EA0;
      --atc-border-subtle:#2F2F2F; --atc-border-default:#424242;
      --atc-accent-button:#FFFFFF; --atc-accent-button-text:#0D0D0D; --atc-highlight:#10A37F;
      --atc-neutral-dark:#0F0F0F; --atc-neutral-light:#FAFAFA;
    }
  `;
  root.innerHTML = `
    <style>
      ${PROFILE_CSS}
      :host { all: initial; }
      .arc {
        position: fixed;
        left: 0; top: 0;
        width: 0; height: 0;
        pointer-events: none;
      }
      .btn {
        position: absolute;
        left: -22px; top: -22px;
        width: 44px; height: 44px;
        display: flex;
        align-items: center; justify-content: center;
        border-radius: 50%;
        background: var(--atc-bg-elevated);
        background: color-mix(in srgb, var(--atc-bg-elevated) 80%, transparent);
        backdrop-filter: blur(24px) saturate(200%);
        -webkit-backdrop-filter: blur(24px) saturate(200%);
        border: 1px solid var(--atc-border-default);
        box-shadow: var(--atc-shadow);
        color: var(--atc-text-primary);
        cursor: pointer;
        opacity: 0;
        pointer-events: none;
        transform: translate(0px, 0px) scale(0.6);
        transition:
          transform 0.32s cubic-bezier(0.25, 1.05, 0.35, 1.0),
          opacity 0.18s ease,
          background 0.18s ease,
          color 0.18s ease,
          box-shadow 0.18s ease;
        user-select: none;
        -webkit-tap-highlight-color: transparent;
      }
      .arc.visible .btn {
        opacity: 1;
        pointer-events: auto;
      }
      /* 5-node radial arc: R = 72px, ~28° steps. Adjacent 44px buttons keep a
         ~3.3px gap (chord ~37.3px = 2 * 72 * sin(14°)). */
      .arc.visible .btn[data-idx="0"] {
        transform: translate(var(--tx0, -58px), var(--ty0, -43px)) scale(1);
        transition-delay: 0ms;
      }
      .arc.visible .btn[data-idx="1"] {
        transform: translate(var(--tx1, -30px), var(--ty1, -64px)) scale(1);
        transition-delay: 24ms;
      }
      .arc.visible .btn[data-idx="2"] {
        transform: translate(var(--tx2, 6px), var(--ty2, -70px)) scale(1);
        transition-delay: 48ms;
      }
      .arc.visible .btn[data-idx="3"] {
        transform: translate(var(--tx3, 38px), var(--ty3, -56px)) scale(1);
        transition-delay: 72ms;
      }
      .arc.visible .btn[data-idx="4"] {
        transform: translate(var(--tx4, 54px), var(--ty4, -30px)) scale(1);
        transition-delay: 96ms;
      }
      .arc.visible .btn[data-idx="0"]:hover {
        transform: translate(var(--tx0, -58px), var(--ty0, -43px)) scale(1.08);
      }
      .arc.visible .btn[data-idx="1"]:hover {
        transform: translate(var(--tx1, -30px), var(--ty1, -64px)) scale(1.08);
      }
      .arc.visible .btn[data-idx="2"]:hover {
        transform: translate(var(--tx2, 6px), var(--ty2, -70px)) scale(1.08);
      }
      .arc.visible .btn[data-idx="3"]:hover {
        transform: translate(var(--tx3, 38px), var(--ty3, -56px)) scale(1.08);
      }
      .arc.visible .btn[data-idx="4"]:hover {
        transform: translate(var(--tx4, 54px), var(--ty4, -30px)) scale(1.08);
      }
      .btn:hover {
        background: var(--atc-bg-main);
        background: color-mix(in srgb, var(--atc-bg-main) 90%, transparent);
        color: var(--atc-text-primary);
      }
      .btn:active {
        /* Never override "transform" here: it carries the fanned position.
           Overriding it slides the button away mid-press and the click is
           delivered to the page instead. Scale the icon for the press feel. */
        background: var(--atc-accent-button);
        color: var(--atc-accent-button-text);
        transition: background 0.1s ease;
      }
      .btn:active svg {
        transform: scale(0.88);
      }
      .btn svg { width: 20px; height: 20px; pointer-events: none; stroke-width: 1.5; transition: transform 0.12s ease; }
      .btn .tip {
        position: absolute;
        bottom: calc(100% + 8px);
        left: 50%;
        transform: translateX(-50%) translateY(3px);
        background: var(--atc-bg-sidebar);
        background: color-mix(in srgb, var(--atc-bg-sidebar) 85%, transparent);
        backdrop-filter: blur(20px) saturate(180%);
        -webkit-backdrop-filter: blur(20px) saturate(180%);
        border: 1px solid var(--atc-border-subtle);
        color: var(--atc-text-primary);
        font: 500 11px/1.2 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", "Segoe UI", system-ui, sans-serif;
        padding: 5px 9px;
        border-radius: 7px;
        white-space: nowrap;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.14s ease, transform 0.14s ease;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
        letter-spacing: 0.1px;
      }
      .btn:hover .tip {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
      }
      .btn .spin {
        width: 16px; height: 16px; border-radius: 50%;
        border: 2px solid var(--atc-border-default); border-top-color: var(--atc-highlight);
        animation: atc-rot .7s linear infinite;
      }
      @keyframes atc-rot { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) {
        /* Keep the translated (fanned) positions — only tame motion. */
        .btn, .arc.visible .btn, .btn svg {
          transition: opacity 0.12s ease;
        }
        .btn .spin { animation: none; }
      }
    </style>
    <div class="arc" part="arc">
      <div class="btn" data-idx="0" data-kind="doc" part="attach" title="Docs &amp; PDF (PDF, Word, RTF, Markdown, Text) — ani" aria-label="Convert Docs &amp; PDF (ani)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/>
          <path d="M14 2v4a2 2 0 0 0 2 2h4"/>
          <path d="M10 9H8"/>
          <path d="M16 13H8"/>
          <path d="M16 17H8"/>
        </svg>
        <span class="tip">Docs &amp; PDF</span>
      </div>
      <div class="btn" data-idx="1" data-kind="slides" part="attach-slides" title="Slides, E-Books &amp; Web Pages (PPTX, PPT, EPUB, HTML) — ani" aria-label="Convert Slides, EPUB &amp; HTML (ani)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M2 3h20"/>
          <path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3"/>
          <path d="m7 21 5-5 5 5"/>
        </svg>
        <span class="tip">Slides &amp; EPUB</span>
      </div>
      <div class="btn" data-idx="2" data-kind="sheet" part="attach-sheet" title="Spreadsheets &amp; Tables (XLSX, XLS, ODS, CSV, TSV) — ani" aria-label="Convert Spreadsheets &amp; CSV (ani)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 3v18"/>
          <rect width="18" height="18" x="3" y="3" rx="2"/>
          <path d="M3 9h18"/>
          <path d="M3 15h18"/>
        </svg>
        <span class="tip">Sheets &amp; CSV</span>
      </div>
      <div class="btn" data-idx="3" data-kind="image" part="attach-image" title="Images &amp; Scans (Local OCR: PNG, JPG, WEBP, SVG) — ani" aria-label="Convert Images with OCR (ani)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>
          <circle cx="9" cy="9" r="2"/>
          <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>
        </svg>
        <span class="tip">Image OCR</span>
      </div>
      <div class="btn" data-idx="4" data-kind="data" part="attach-data" title="Data, Config &amp; Archives (JSON, XML, YAML, TOML, ZIP) — ani" aria-label="Convert JSON, YAML, XML &amp; ZIP (ani)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="16 18 22 12 16 6"/>
          <polyline points="8 6 2 12 8 18"/>
        </svg>
        <span class="tip">Data &amp; ZIP</span>
      </div>
    </div>`;

  const arcEl = root.querySelector('.arc') as HTMLElement;
  const btns = Array.from(root.querySelectorAll('.btn')) as HTMLElement[];
  const btn0 = btns[0];
  const defaultBtnHtml = new Map(btns.map((b) => [b.getAttribute('data-kind') || 'doc', b.innerHTML]));
  document.documentElement.appendChild(host);

  const openForKind = (kind: string) => {
    const picker = window.__ATC && window.__ATC.picker;
    if (!picker) return;
    picker.openPicker(ACCEPT_BY_KIND[kind] || '', kind);
  };

  for (const b of btns) {
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const kind = b.getAttribute('data-kind') || 'doc';
      dismissArc();
      openForKind(kind);
    });
    b.addEventListener('mouseenter', () => {
      if (state.dismissed) return;
      clearTimeout(state.hideTimer);
      setArcHovered(true);
    });
    b.addEventListener('mouseleave', () => {
      scheduleHide(280);
    });
  }

  function setArcHovered(on: boolean) {
    state.hovered = on;
    syncVisibility();
  }

  /**
   * Close the arc because the user acted on it — clicked a category or the
   * native attach button. It stays closed until the pointer leaves the
   * attach area, so the platform's own menu can open without our buttons
   * sitting on top of it (the menu opens in the exact same space).
   */
  function dismissArc() {
    clearTimeout(state.hideTimer);
    state.hovered = false;
    state.dismissed = true;
    syncVisibility();
  }

  function scheduleHide(delayMs = 260) {
    clearTimeout(state.hideTimer);
    state.hideTimer = setTimeout(() => {
      state.hovered = false;
      syncVisibility();
    }, delayMs);
  }

  function syncVisibility() {
    // `dismissed` wins over `busy`: after a click the arc must not reappear
    // while a conversion runs (the toast already reports progress). An open
    // platform menu owns this space, so never draw over it.
    const menuOpen =
      !!state.trackedAnchor && state.trackedAnchor.getAttribute('aria-expanded') === 'true';
    const show =
      state.hasAnchor && !state.dismissed && !menuOpen && (state.hovered || state.busy);
    if (show) {
      arcEl.classList.add('visible');
      for (const b of btns) b.classList.add('visible');
      applyTheme();
    } else {
      arcEl.classList.remove('visible');
      for (const b of btns) b.classList.remove('visible');
    }
  }

  const onAnchorEnter = () => {
    if (state.dismissed) return;
    clearTimeout(state.hideTimer);
    positionButton();
    setArcHovered(true);
  };

  const onAnchorLeave = () => {
    scheduleHide(300);
  };

  function bindAnchorHover(anchor: HTMLElement | null) {
    if (state.trackedAnchor === anchor) return;
    if (state.trackedAnchor) {
      state.trackedAnchor.removeEventListener('mouseenter', onAnchorEnter);
      state.trackedAnchor.removeEventListener('mouseleave', onAnchorLeave);
      state.trackedAnchor.removeEventListener('focus', onAnchorEnter);
    }
    state.trackedAnchor = anchor;
    if (anchor) {
      anchor.addEventListener('mouseenter', onAnchorEnter);
      anchor.addEventListener('mouseleave', onAnchorLeave);
      anchor.addEventListener('focus', onAnchorEnter);
    }
  }

  // Track proximity so moving between the native "+" and the arc stays seamless.
  window.addEventListener(
    'mousemove',
    (e) => {
      if (!state.hasAnchor) return;
      const dx = e.clientX - state.anchorX;
      const dy = e.clientY - state.anchorY;
      const dist = Math.hypot(dx, dy);

      // Re-arm hovering only after the pointer has genuinely left the
      // attach area. Without this, the native file dialog's mouseleave /
      // mouseenter cycle would immediately reopen the arc after a click.
      if (state.dismissed) {
        if (dist > DISMISS_RADIUS) state.dismissed = false;
        return;
      }

      if (dist <= 26) {
        clearTimeout(state.hideTimer);
        if (!state.hovered) setArcHovered(true);
      } else if (state.hovered && dist <= 112 && dy <= 30) {
        clearTimeout(state.hideTimer);
      } else if (state.hovered && dist > 120) {
        scheduleHide(200);
      }
    },
    { passive: true }
  );

  // Clicking the platform's own attach button opens its menu in the same
  // space the arc occupies. Close the arc first so the two never overlap.
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (!state.hasAnchor || !state.trackedAnchor) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      if (path.includes(host)) return;
      const anchor = state.trackedAnchor;
      const target = e.target as Node | null;
      if (target && (target === anchor || anchor.contains(target))) dismissArc();
    },
    { capture: true, passive: true }
  );

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.hasAnchor && !state.dismissed) dismissArc();
  });

  function positionButton() {
    applyTheme();
    const api = window.__ATC;
    const composer = api && api.getComposer ? api.getComposer() : null;
    if (!composer || !composer.isConnected) {
      state.hasAnchor = false;
      bindAnchorHover(null);
      syncVisibility();
      return;
    }

    const cRect = composer.getBoundingClientRect();
    if (cRect.width < 40 || cRect.height < 14) {
      state.hasAnchor = false;
      bindAnchorHover(null);
      syncVisibility();
      return;
    }

    const attachBtn = api && api.getAttachButton ? api.getAttachButton() : null;
    bindAnchorHover(attachBtn);

    let cx: number;
    let cy: number;
    if (attachBtn && attachBtn.isConnected) {
      const aRect = attachBtn.getBoundingClientRect();
      cx = aRect.left + aRect.width / 2;
      cy = aRect.top + aRect.height / 2;
    } else {
      cx = Math.max(24, cRect.left + 20);
      cy = cRect.top + Math.min(24, cRect.height / 2);
    }

    state.anchorX = cx;
    state.anchorY = cy;
    state.hasAnchor = true;

    arcEl.style.left = `${Math.round(cx)}px`;
    arcEl.style.top = `${Math.round(cy)}px`;

    // 5-node radial arc: R = 72px, ~28° steps.
    const R = 72;
    const nearLeft = cx < 78;
    const nearTop = cy < 92;
    const degs = nearTop
      ? [30, 58, 86, 114, 142]
      : nearLeft
        ? [-96, -70, -44, -18, 8]
        : [-136, -108, -80, -52, -24];

    degs.forEach((deg, i) => {
      const rad = (deg * Math.PI) / 180;
      const tx = Math.round(R * Math.cos(rad));
      const ty = Math.round(R * Math.sin(rad));
      arcEl.style.setProperty(`--tx${i}`, `${tx}px`);
      arcEl.style.setProperty(`--ty${i}`, `${ty}px`);
    });

    syncVisibility();
  }

  const tick = () => positionButton();
  window.addEventListener('scroll', tick, { passive: true, capture: true });
  window.addEventListener('resize', tick, { passive: true });
  setInterval(tick, 700);

  /* Status toast */

  const toastHost = document.createElement('div');
  toastHost.id = 'atc-toast-host';
  toastHost.style.cssText = `position:fixed;left:0;top:0;width:0;height:0;z-index:${Z};`;
  const toastRoot = toastHost.attachShadow({ mode: 'open' });
  toastRoot.innerHTML = `
    <style>
      ${PROFILE_CSS}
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

  // Supported sites follow their own light/dark appearance; anything else uses
  // the dark ChatGPT brand fallback.
  function applyTheme() {
    const activeSite = siteId();
    const dark = activeSite ? detectDark() : true;
    for (const surface of [arcEl, toastEl]) {
      surface.dataset.site = activeSite || 'default';
      surface.dataset.theme = dark ? 'dark' : 'light';
    }
    if (dark) {
      arcEl.classList.add('dark');
      toastEl.classList.add('dark');
    } else {
      arcEl.classList.remove('dark');
      toastEl.classList.remove('dark');
    }
  }
  try {
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) mq.addEventListener('change', applyTheme);
      else if (mq.addListener) mq.addListener(applyTheme);
    }
  } catch {}
  try {
    const obs = new MutationObserver(() => applyTheme());
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    obs.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
  } catch {}

  applyTheme();
  try {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type !== 'ATC_GET_THEME') return;
      sendResponse({ dark: arcEl.classList.contains('dark') });
    });
  } catch {}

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
    applyTheme();
    toastEl.classList.toggle('dark', arcEl.classList.contains('dark'));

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

  window.__ATC.ui = {
    positionButton,
    setBusy(on: boolean, kind?: string) {
      state.busy = !!on;
      for (const b of btns) {
        b.innerHTML = defaultBtnHtml.get(b.getAttribute('data-kind') || 'doc') || '';
      }
      if (state.busy) {
        const target = btns.find((b) => b.getAttribute('data-kind') === kind) || btn0;
        target.innerHTML = '<span class="spin"></span>';
      }
      syncVisibility();
    },
    toast: showBatchToast,
    hideToast,
    get visible() {
      return arcEl.classList.contains('visible');
    },
  };
})();
