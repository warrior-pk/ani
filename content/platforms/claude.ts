/**
 * Anthropic Claude adapter (claude.ai).
 *
 * The composer is a ProseMirror contenteditable (`.ProseMirror`), which
 * handles the synthetic paste event and re-renders markdown into its
 * document model.
 */
window.__ATC.register({
  id: 'claude',
  name: 'Claude',
  inputSelectors: [
    'div.ProseMirror[contenteditable="true"]',
    'fieldset .ProseMirror[contenteditable="true"]',
    'div[contenteditable="true"][aria-label]', // composer variants
  ],
  attachSelectors: [
    'button[aria-label*="Add" i]',
    'button[aria-label*="Attach" i]',
    'button[data-testid*="file" i]',
  ],
});
