/**
 * Platform appearance profile: the visual language the in-page surfaces adopt
 * on each supported chat site, plus light/dark detection. Both in-page
 * surfaces (the attach menu and the status toast) register here so a new chat
 * site touches one module, not one file per surface.
 *
 * Must load before attach.js and toast.js. Exposes `window.__ATC.appearance`.
 */
(() => {
  window.__ATC = (window.__ATC || {}) as any;
  if (window.__ATC.appearance) return;

  /** Fixed top-layer z-index shared by every in-page surface. */
  const TOP_Z = '2147483000';

  type SiteId = 'chatgpt' | 'gemini' | 'claude';

  /** Page-side host match. Extension-side twin: history.ts `siteIdFromUrl`. */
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

  const surfaces = new Set<HTMLElement>();
  let dark = false;

  /** Supported sites follow their own light/dark appearance; anything else uses the dark fallback. */
  function applyTheme() {
    const activeSite = siteId();
    dark = activeSite ? detectDark() : true;
    for (const surface of surfaces) {
      surface.dataset.site = activeSite || 'default';
      surface.dataset.theme = dark ? 'dark' : 'light';
      surface.classList.toggle('dark', dark);
    }
  }

  try {
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) mq.addEventListener('change', applyTheme);
      else if ((mq as any).addListener) (mq as any).addListener(applyTheme);
    }
  } catch {}
  try {
    const obs = new MutationObserver(() => applyTheme());
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    if (document.body) obs.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
  } catch {}

  try {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type !== 'ATC_GET_THEME') return;
      sendResponse({ dark });
    });
  } catch {}

  window.__ATC.appearance = {
    topZ: TOP_Z,
    profileCss: PROFILE_CSS,
    siteId,
    isDark: () => dark,
    registerSurface(el: HTMLElement) {
      surfaces.add(el);
      applyTheme();
    },
    applyTheme,
  } as any;
})();
