# Conversion history and site appearance

## Purpose

Let users revisit Markdown conversions and make Anything to AI's interface fit each supported chat site, while keeping conversion local and preserving clear status feedback.

## Agreed user-facing scope

### Conversion history

- Save the full Markdown output of each conversion batch, including partial results and warnings, when the batch produces Markdown. Save nothing for a batch with no Markdown output.
- Keep history on the user's device only. Do not retain original file bytes or sync history across devices.
- Partition history by supported chat site: ChatGPT, Gemini, and Claude.
- Keep 10 entries per site by default. Provide a global default limit with optional per-site overrides; remove the oldest entry when the site's limit is reached.
- The popup defaults to the current supported site when opened there and allows switching site. On unsupported sites, show an unsupported-site notice and default history to All Sites while keeping history and settings accessible.
- Clicking a history entry copies its Markdown and displays the `md` value in the text area. Show a Copy Markdown icon on hover.
- Provide one history deletion action: clear the selected site's history. Do not provide per-entry deletion or a global clear-all action.
- Represent each entry internally with a versioned JSON object containing `schemaVersion`, `createdAt`, `siteId`, and `md`. Keep the JSON representation internal for now; do not expose a JSON copy action until its name and payload are decided.

### Per-site appearance and settings

- Use code-defined appearance profiles for the supported platforms; users do not write or edit CSS.
- A profile defines the popup, in-page toast, and attachment selector styles for that platform, including light and dark variants.
- Settings have global defaults and optional per-site overrides for insert size limit and history limit.
- Theme appearance is automatic per site: each supported site follows its active light or dark theme. Users do not choose a theme mode.
- On unsupported sites, the popup uses the dark ChatGPT palette with its green brand accent.

### Toast behavior

- Redesign the toast as a compact, restrained status panel with clear progress, concise errors, and relevant actions.
- Success toasts dismiss after a short delay. Errors and partial-conversion notices remain until dismissed or replaced by a new batch.

## Constraints

- Conversion and history remain local; there are no runtime network calls or cross-device sync.
- History stores generated Markdown only, not original file data.
- The existing converter pipeline continues to produce the Markdown placed in the `md` field and shown to the user.

## Deferred decisions

- Storage mechanism, storage quota handling, and behavior for a single Markdown record that exceeds available storage.
- Code architecture for adding future site adapters and their appearance profiles.
- The user-facing name and exact payload for any future JSON export action.
- Exact toast success timeout and detailed visual design.
