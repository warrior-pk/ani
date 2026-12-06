# Brand guide — ani

Visual identity and voice for ani: turn any local file into clean
Markdown and drop it straight into your AI chat (ChatGPT, Gemini, Claude).

This guide is shared by the app icon, the settings popup, the in-chat UI, the
README, and the docs. Formerly "Anything to AI"; the product name is now
**ani**, always lowercase in prose and UI.

## Wordmark

The wordmark is lowercase `ani`, set in the surrounding UI typeface — no
custom font, no logo image. The outer letters carry a subtle highlight:

- `a` and `i` render in the active surface accent (`var(--accent)` /
  `--atc-highlight`, which follows the chat site palette).
- `n` renders in the surrounding text color.
- Weight, size, and spacing match the surrounding text; color alone carries
  the distinction.

HTML pattern (popup, docs, any HTML surface):

```html
<span class="brand" aria-label="ani"><span class="brand-hl">a</span>n<span class="brand-hl">i</span></span>
```

```css
.brand { font: inherit; letter-spacing: -0.01em; }
.brand-hl { color: var(--accent); }
```

In-shadow-DOM surfaces (`content/appearance.ts`, `content/attach.ts`, `content/toast.ts`) use `--atc-highlight` instead of
`--accent` — same effect, same tokens as the site palette.

Plain-text fallback (bundle header, aria labels, titles, Markdown, commit
messages): always plain lowercase `ani` with no markup.

```text
converted to Markdown by the **ani** browser extension
```

Do not capitalize ("Ani"), uppercase ("ANI"), or reintroduce the old name
except in this migration note.

## Logo / icon

The mark is a custom-drawn monoline lowercase `ani` on a near-black
squircle — drawn, not typed. One idea: the product turns files into text,
so the tittle of the `i` is a filled square (the file) rather than a dot.

- Single 9-unit stroke with round caps and joins on a 128 grid.
- `a` = off-white (`#f2f5f8`) ring + ice-blue (`#5ac8fa`) stem; `n` =
  off-white arch; `i` = ice-blue stem + filled-square tittle. The `a`/`i`
  highlight is baked in, matching the wordmark rule.
- Tile: `#1f1f27` → `#0a0a0d` vertical gradient, a faint top sheen, a 1px
  `rgba(255, 255, 255, 0.16)` hairline edge, 30-unit corner radius. Near-black
  so it reads on light and dark browser chrome alike.
- The tile never adopts the chat site palette; only the HTML wordmark's
  `a`/`i` follow each surface's own accent.

Rules:

- `icons/icon.svg` is the source of truth. The PNGs
  (`icon16/32/48/128.png`) are rasterized from it — never redraw them by hand.
- Don't retype the letters in a font, don't recolor the lettering, don't add
  shadows or background scenes, don't place the tile on busy imagery.
- Minimum digital size is 16px; the geometry holds there (verified at every
  shipped size). Clearspace is half the tile's corner radius on all sides.

The popup carries the tile alone, top-center, inlined as SVG
(`.brandmark` in `popup/popup.html`) — no separate wordmark, no `<img>`,
so the brand appears exactly once and there is no raster-matte risk. No other
surface repeats the logo — the in-chat arc and toast stay chrome-free.

## Colors

The product brand uses the blue accent below (README, docs, hero CTA,
brand illustrations). The app icon is its own surface: near-black tile with
off-white lettering and an ice-blue (`#5ac8fa`) `a`/`i` highlight.

| Role | Light | Dark |
|------|-------|------|
| Accent | `#007aff` | `#0a84ff` |
| Text (primary) | `#1d1d1f` | `#f5f5f7` |
| Text (secondary) | `#6e6e73` | `#98989d` |
| Text (tertiary) | `#8e8e93` | `#636366` |
| Destructive (errors) | `#ff3b30` (standard red) | `#ff453a` (darker) |
| Green (success/done) | `#34c759` | `#30d158` |

Neutral grays and whites around the accent are the base layer for product
material. The product accent is used for the icon, hero CTA in README/docs,
and brand illustrations. It is never the background, and it is never a hard
requirement for information — state always keeps a non-accent representation
too (icons carry meaning, not just color).

**In-product surfaces do not impose the product accent.** The settings popup,
in-page toast, and attachment arc adopt the active chat site's palette and
follow its light or dark appearance automatically. The wordmark's `a`/`i`
highlight uses each surface's own `--accent` / `--atc-highlight`, so it stays
subtle on every site. ChatGPT uses `#3566F0` as
its UI highlight. On unsupported pages the surfaces fall back to the dark
ChatGPT palette with the ani green accent (`#10A37F`). The full
token values and mapping live in
[Appearance profiles](appearance-profiles.md).

## Typography

The extension is browser chrome, so it uses the system stack:

```css
font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text",
             "Helvetica Neue", "Segoe UI", system-ui, sans-serif;
```

Rules:

- Headings: medium weight, tight letter-spacing where the type is large.
- Body text: default weight, comfortable line height (1.4–1.5).
- Wordmark: same font/weight as surrounding text; the `a`/`i` highlight is
  color-only, never bold/italic/underline.
- No Google Fonts imports in runtime pages — the extension promises no network
  calls; `docs/hld-architecture.html` is the exception.

## Voice

- Tone: clear, calm, modern, no-nonsense. Trusted, not pushy.
- Plain words: "Turn any local file into clean Markdown and drop it straight
  into your chat."
- Avoid jargon ("bundle", "LLM") unless the audience is technical; then it is
  fine.
- Product name is always lowercase "ani". There is no short form — "ani" is
  already the short name (the former "Anything to AI" / "A2A" is retired).

## Where it lives

- `manifest.json` — extension name, description, icons (`ani — Files to Chat
  Context`, short name `ani`)
- `popup/popup.css`, `popup/popup.html` — settings popup (`.brandmark`:
  tile alone, top-center, inline SVG; shown once, never repeated in headings)
- `content/attach.js` + `content/toast.js` — the in-chat category arc + toasts (shadow DOM, site palette
  and automatic light/dark appearance; see
  [Appearance profiles](appearance-profiles.md))
- `docs/ICONS.md` — the Lucide icon set, usage, and license
- `icons/icon.svg` + `icons/icon*.png`
- `README.md` and `docs/*.md`
