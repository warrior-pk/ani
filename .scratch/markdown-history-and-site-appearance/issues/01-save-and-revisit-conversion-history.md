# 01: Save and revisit conversion history

**What to build:** Users can revisit generated Markdown grouped by chat site, copy an entry, and clear the selected site's history. Each site keeps up to 10 entries by default; unsupported sites show All Sites. Only Markdown is stored locally, and batches with no Markdown are skipped.

**Blocked by:** None (can start immediately).

**Status:** completed

- [x] Successful and partial conversion batches with Markdown are retained locally as versioned entries with their site and creation time; batches without Markdown are not retained.
- [x] Users can browse the current site's history, switch sites, and see All Sites as the default on unsupported sites.
- [x] Selecting a history entry displays and copies its Markdown; each entry also has a Copy Markdown icon on hover.
- [x] A clear action removes the selected site's entries, without exposing JSON or a global clear-all action.
- [x] History retains no original file bytes and does not sync across devices.
