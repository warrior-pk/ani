/**
 * ChatGPT adapter (chatgpt.com, chat.openai.com).
 *
 * The composer is a ProseMirror contenteditable (`#prompt-textarea`). It
 * consumes synthetic paste events natively, which keeps ChatGPT's own editor
 * state in charge — headings/lists/tables arrive as real markdown text.
 */
window.__ATC.register({
  id: 'chatgpt',
  name: 'ChatGPT',
  inputSelectors: [
    '#prompt-textarea', // current composer (contenteditable)
    '#mobile-composer-prompt', // compact / unauth composer textarea
    'form textarea', // legacy / fallback composer
  ],
  attachSelectors: [
    'button[aria-label="Add files and more"]',
    'button[data-testid="composer-plus-btn"]',
    'button[aria-label*="Attach" i]',
    'button[aria-label*="Add files" i]',
  ],
});
