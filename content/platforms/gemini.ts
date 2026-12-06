/**
 * Google Gemini adapter (gemini.google.com).
 *
 * The composer is a Quill-style editable (`.ql-editor` inside
 * `<rich-textarea>`). Paste simulation is handled by Quill's clipboard module.
 */
window.__ATC.register({
  id: 'gemini',
  name: 'Gemini',
  inputSelectors: [
    'rich-textarea div.ql-editor[contenteditable="true"]',
    'div.ql-editor[contenteditable="true"]',
    'div.ql-editor',
  ],
  attachSelectors: [
    'button[aria-label*="Add" i]',
    'button[aria-label*="Upload" i]',
    'button[aria-label*="Attach" i]',
    'uploader button',
  ],
});
