# Appearance profiles

ani matches the chat site it runs on. Theme is automatic: the
popup, the in-page status toast, and the attachment arc follow the site's
current light or dark appearance. There is **no theme mode selector** and no
stored theme preference. Legacy `themeMode` / `themeModeBySite` values are
ignored and stripped when settings load.

## Resolution rules

| Context | Palette | Theme |
|---|---|---|
| ChatGPT (`chatgpt.com`, `chat.openai.com`) | ChatGPT | The site's current theme |
| Gemini (`gemini.google.com`) | Gemini | The site's current theme |
| Claude (`claude.ai`) | Claude | The site's current theme |
| Unsupported page | Default (ChatGPT dark surfaces + green accent) | Always dark |

The popup resolves the active tab's hostname. The content script resolves the
registered platform adapter, falling back to the hostname. ChatGPT's own
highlight is `#3566F0`; unsupported pages always get the dark ChatGPT surfaces
with the ani green brand accent (`#10A37F`).

## Theme detection

The content script checks, in order:

1. Theme markers on `<html>` or `<body>`: `data-theme`, `data-mode`,
   `data-color-mode`, or a `dark` / `light` class.
2. The computed `color-scheme` on `<html>`.
3. The background luminance of `<body>`, then `<html>` (below `0.4` is dark,
   above `0.6` is light).
4. `prefers-color-scheme`.

The popup asks the content script for its current theme (`ATC_GET_THEME`).
When no content script is available it falls back to `prefers-color-scheme`;
on unsupported pages it always uses dark.

## Palette values

Only semantic colors are mapped into the UI. Brand colors that do not map to a
token are intentionally unused (for example Gemini's sparkle colors, Claude's
`clay_accent`, and ChatGPT's `secondary_accent`). ChatGPT's original
`primary_accent` green (`#10A37F`) is retained as the default fallback accent,
not as ChatGPT's own highlight.

### ChatGPT

| Token | Light | Dark |
|---|---|---|
| `--atc-bg-main` | `#FFFFFF` | `#212121` |
| `--atc-bg-sidebar` | `#F9F9F9` | `#171717` |
| `--atc-bg-elevated` | `#F4F4F4` | `#2F2F2F` |
| `--atc-bg-code` | `#F7F7F8` | `#0D0D0D` |
| `--atc-text-primary` | `#0D0D0D` | `#ECECEC` |
| `--atc-text-secondary` | `#5D5D5D` | `#B4B4B4` |
| `--atc-text-muted` | `#8E8EA0` | `#8E8EA0` |
| `--atc-border-subtle` | `#E5E5E5` | `#2F2F2F` |
| `--atc-border-default` | `#D9D9E3` | `#424242` |
| `--atc-accent-button` | `#0D0D0D` | `#FFFFFF` |
| `--atc-accent-button-text` | `#FFFFFF` | `#0D0D0D` |
| `--atc-highlight` | `#3566F0` | `#3566F0` |
| `--atc-neutral-dark` | `#0F0F0F` | `#0F0F0F` |
| `--atc-neutral-light` | `#FAFAFA` | `#FAFAFA` |

### Gemini

| Token | Light | Dark |
|---|---|---|
| `--atc-bg-main` | `#FFFFFF` | `#131314` |
| `--atc-bg-sidebar` | `#F0F4F9` | `#1E1F20` |
| `--atc-bg-elevated` | `#E9EEF6` | `#282A2C` |
| `--atc-bg-code` | `#F8FAFD` | `#1E1F20` |
| `--atc-text-primary` | `#1F1F1F` | `#E3E3E3` |
| `--atc-text-secondary` | `#444746` | `#C4C7C5` |
| `--atc-text-muted` | `#747775` | `#8E918F` |
| `--atc-border-subtle` | `#E3E3E3` | `#282A2C` |
| `--atc-border-default` | `#C4C7C5` | `#444746` |
| `--atc-accent-button` | `#0B57D0` | `#A8C7FA` |
| `--atc-accent-button-text` | `#FFFFFF` | `#062E6F` |
| `--atc-highlight` | `#1A73E8` | `#8AB4F8` |
| `--atc-neutral-dark` | `#131314` | `#131314` |
| `--atc-neutral-light` | `#FFFFFF` | `#FFFFFF` |

### Claude

| Token | Light | Dark |
|---|---|---|
| `--atc-bg-main` | `#F5F4EF` | `#262624` |
| `--atc-bg-sidebar` | `#ECEAE3` | `#1F1E1D` |
| `--atc-bg-elevated` | `#FFFFFF` | `#30302E` |
| `--atc-bg-code` | `#EEEDE7` | `#191918` |
| `--atc-text-primary` | `#141413` | `#ECEBE4` |
| `--atc-text-secondary` | `#5E5D59` | `#B5B3AB` |
| `--atc-text-muted` | `#87867F` | `#87867F` |
| `--atc-border-subtle` | `#E2E0D8` | `#333330` |
| `--atc-border-default` | `#D1CFC5` | `#454440` |
| `--atc-accent-button` | `#D97757` | `#D97757` |
| `--atc-accent-button-text` | `#FFFFFF` | `#FFFFFF` |
| `--atc-highlight` | `#C6613F` | `#E0876A` |
| `--atc-neutral-dark` | `#262624` | `#262624` |
| `--atc-neutral-light` | `#F4F3EE` | `#F4F3EE` |

### Default (unsupported pages)

Unsupported pages reuse the ChatGPT dark surfaces, text, border, and button
tokens, but keep the ani green accent. They are always dark.

| Token | Value |
|---|---|
| `--atc-highlight` | `#10A37F` |

## Derived tokens

These are computed from the palette so a site block only needs the base values:

| Token | Light | Dark |
|---|---|---|
| `--atc-bg-hover` | `color-mix(in srgb, var(--atc-text-primary) 6%, var(--atc-bg-main))` | `color-mix(in srgb, var(--atc-text-primary) 8%, var(--atc-bg-main))` |
| `--atc-highlight-soft` | `color-mix(in srgb, var(--atc-highlight) 12%, transparent)` | `color-mix(in srgb, var(--atc-highlight) 16%, transparent)` |
| `--atc-shadow` | `0 1px 2px rgba(0,0,0,.04), 0 8px 24px rgba(0,0,0,.08)` | `0 1px 2px rgba(0,0,0,.20), 0 8px 24px rgba(0,0,0,.30)` |

Shape and typography tokens are shared across every profile:
`--atc-radius-lg`, `--atc-radius-md`, `--atc-radius-sm`, `--atc-font`, and
`--atc-font-display`.

## Translucency

Solid palette colors stay the fallback everywhere. Where `color-mix` is
supported, surfaces go frosted so the site behind tints them:

- **Popup** (`popup/popup.css`) — solid `var(--bg)` full-bleed background.
  The popup is its own browser window and does not composite page content
  behind it, so translucency there only blends with the window itself and a
  transparent gutter renders as a gray frame; cohesion comes from the
  per-site solid palette, not transparency.
- **In-page toast, attach buttons, tips, and action buttons**
  (`content/appearance.ts` for the palette, `content/attach.ts` and
  `content/toast.ts` for the surfaces) — solid `background` declarations are
  kept first, then overridden with 80–90% opaque `color-mix` versions so the
  pre-existing `backdrop-filter` blur actually picks up the site behind them.

## CSS token contract

| Token | Meaning |
|---|---|
| `--atc-bg-main` | Main surface |
| `--atc-bg-sidebar` | Secondary surface |
| `--atc-bg-elevated` | Elevated controls and cards |
| `--atc-bg-code` | Code surface, available to UI components |
| `--atc-text-primary` | Primary text |
| `--atc-text-secondary` | Secondary text |
| `--atc-text-muted` | Muted text |
| `--atc-border-subtle` | Subtle separators |
| `--atc-border-default` | Control and card borders |
| `--atc-accent-button` | Primary action background |
| `--atc-accent-button-text` | Text on primary actions |
| `--atc-highlight` | Brand highlight and progress accent |
| `--atc-neutral-dark`, `--atc-neutral-light` | Brand neutral colors where supplied |
| `--atc-bg-hover`, `--atc-highlight-soft` | Derived interaction colors |
| `--atc-radius-*`, `--atc-shadow`, `--atc-font*` | Shared shape, elevation, and typography |

## Where the tokens live

- **`popup/popup.css`** — `:root` and `:root[data-site="chatgpt"]` are the
  ChatGPT light palette, `:root[data-theme="dark"]` and
  `:root[data-site="chatgpt"][data-theme="dark"]` are ChatGPT dark;
  `:root[data-site="gemini"]` / `[data-theme="dark"]` and
  `:root[data-site="claude"]` / `[data-theme="dark"]` are the Gemini and
  Claude palettes, and `:root[data-site="default"]` is the unsupported-page
  fallback (always dark).
- **`content/appearance.ts`** (`PROFILE_CSS`) — the same tokens scoped to
  `[data-site]` and `.toast` inside the two shadow roots. `applyTheme()` sets
  `data-site` (`default` on unsupported pages) and `data-theme` on each
  registered surface.

Both definitions use the same token names and values. Keep them aligned when
changing a palette; the browser harness checks the popup values and the
unsupported-site fallback.

## Adding a supported site

1. Add the platform adapter in `content/platforms/`.
2. Add its host permission and content-script match in `manifest.json`.
3. Add the site id to `content/appearance.ts` (`SiteId`, `siteId()`), `popup/settings.ts`
   (`SITE_IDS`), and `popup/popup.ts` (`activeSite()`).
4. Add a light and dark palette block to both `popup/popup.css` and
   `PROFILE_CSS` in `content/appearance.ts`, using the token names above.
5. Extend the browser harness with the new site's popup palette and history
   partition checks.
