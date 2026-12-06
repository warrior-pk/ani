/**
 * In-page attach menu: the five-category radial arc anchored to the chat's
 * native attach control, inside shadow DOM so platform styles cannot leak
 * either way. Contributes `positionButton` / `setBusy` / `visible` to the
 * shared `window.__ATC.ui` interface; the status toast owns the rest.
 *
 * Loads after appearance.js (theming) and before picker.js. The picker is
 * resolved lazily at click time, so load order past appearance is flexible.
 */
(() => {
  const atc = (window.__ATC = window.__ATC || {}) as any;
  if (atc.ui && atc.ui.positionButton) return;

  const appearance = window.__ATC.appearance;

  // Pointer must leave this radius before a dismissed arc may reopen.
  const DISMISS_RADIUS = 140;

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
    trackedAnchor: HTMLElement | null;
    anchorX: number;
    anchorY: number;
    hasAnchor: boolean;
  } = {
    busy: false,
    hovered: false,
    dismissed: false,
    hideTimer: undefined,
    trackedAnchor: null,
    anchorX: 0,
    anchorY: 0,
    hasAnchor: false,
  };

  /* Radial attach menu */

  const host = document.createElement('div');
  host.id = 'atc-attach-host';
  host.style.cssText = `position:fixed;left:0;top:0;width:0;height:0;z-index:${appearance.topZ};pointer-events:none;`;
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      ${appearance.profileCss}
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
  appearance.registerSurface(arcEl);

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
      appearance.applyTheme();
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
    appearance.applyTheme();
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

  const uiNs = ((window.__ATC as any).ui = (window.__ATC as any).ui || {}) as any;
  uiNs.positionButton = positionButton;
  uiNs.setBusy = function (on: boolean, kind?: string) {
    state.busy = !!on;
    for (const b of btns) {
      b.innerHTML = defaultBtnHtml.get(b.getAttribute('data-kind') || 'doc') || '';
    }
    if (state.busy) {
      const target = btns.find((b) => b.getAttribute('data-kind') === kind) || btn0;
      target.innerHTML = '<span class="spin"></span>';
    }
    syncVisibility();
  };
  if (!Object.getOwnPropertyDescriptor(uiNs, 'visible')) {
    Object.defineProperty(uiNs, 'visible', {
      get: () => arcEl.classList.contains('visible'),
      configurable: true,
    });
  }
})();
