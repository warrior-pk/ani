/**
 * Markdown → sanitized HTML for the viewer tab.
 * Vendored UMD globals (window.marked, window.DOMPurify) keep rendering
 * fully local: no CDN, no network.
 */

type MarkedGlobal = {
  parse?: (md: string, options?: Record<string, unknown>) => string;
  (md: string, options?: Record<string, unknown>): string;
};

type PurifyGlobal = {
  sanitize?: (html: string, options?: Record<string, unknown>) => string;
  (html: string, options?: Record<string, unknown>): string;
};

const registered: { marked?: unknown; purify?: unknown } = {};

/** Register or override vendor adapters (used by the Node test runner). */
export function registerMarkdownEngines(overrides: { marked?: unknown; purify?: unknown } = {}) {
  Object.assign(registered, overrides);
}

function getMarked(): MarkedGlobal | null {
  const globalScope = globalThis as Record<string, unknown>;
  const candidate =
    registered.marked ??
    (typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>).marked : undefined) ??
    globalScope.marked;
  if (!candidate) return null;
  if (typeof candidate === 'function') return candidate as MarkedGlobal;
  if (typeof candidate === 'object' && typeof (candidate as MarkedGlobal).parse === 'function') {
    return candidate as MarkedGlobal;
  }
  return null;
}

function getPurify(): PurifyGlobal | null {
  const globalScope = globalThis as Record<string, unknown>;
  const candidate =
    registered.purify ??
    (typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>).DOMPurify : undefined) ??
    globalScope.DOMPurify;
  if (!candidate) return null;
  if (typeof candidate === 'function') return candidate as PurifyGlobal;
  if (typeof candidate === 'object' && typeof (candidate as PurifyGlobal).sanitize === 'function') {
    return candidate as PurifyGlobal;
  }
  return null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Render Markdown to sanitized HTML. Falls back to escaped preformatted text
 * when the vendored engines are unavailable (never throws for display).
 */
export function renderMarkdown(md: string): string {
  const source = typeof md === 'string' ? md : '';
  const marked = getMarked();
  if (!marked) return `<pre>${escapeHtml(source)}</pre>`;
  let html: string;
  try {
    html = typeof marked.parse === 'function'
      ? marked.parse(source, { breaks: true })
      : marked(source, { breaks: true });
  } catch {
    return `<pre>${escapeHtml(source)}</pre>`;
  }
  const purify = getPurify();
  if (!purify) return `<pre>${escapeHtml(source)}</pre>`;
  try {
    const clean = typeof purify.sanitize === 'function'
      ? purify.sanitize(html, { USE_PROFILES: { html: true } })
      : purify(html, { USE_PROFILES: { html: true } });
    return typeof clean === 'string' && clean.length ? clean : `<pre>${escapeHtml(source)}</pre>`;
  } catch {
    return `<pre>${escapeHtml(source)}</pre>`;
  }
}
