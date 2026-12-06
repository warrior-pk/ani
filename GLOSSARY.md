# File-to-chat conversion

This context covers turning files a user selects into text they can provide to an AI chat, especially when that chat limits file attachments.

## Language

**File-to-chat bundle**:
Markdown containing the converted content of one or more selected files, with each source file kept identifiable.

**Local conversion**:
Processing selected file contents on the user's device before the user chooses to put the resulting text into a chat.

**Platform appearance profile**:
The visual language used by ani on one supported chat platform, including its colors, typography, spacing, and light and dark appearances.

**Conversion history entry**:
The full Markdown output of one conversion batch, retained locally in
`chrome.storage.local` and partitioned by chat platform (`chatgpt` /
`gemini` / `claude`). Each entry is a versioned object (`schemaVersion`,
`id`, `createdAt`, `siteId`, `md`, `files`), newest-first, bounded by the
effective site limit (default 10). Batches with no Markdown save nothing.
Clear is per selected site only.
