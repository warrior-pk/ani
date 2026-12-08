const demos = {
  pdf: {
    source: 'quarterly-report.pdf',
    output: 'quarterly-report.md',
    preview: `# quarterly-report.pdf

## Executive summary
Revenue increased 18% in Q3,
with growth across all regions.

## Next steps
• Expand the partner program
• Finalize the Q4 forecast`
  },
  xlsx: {
    source: 'team-budget.xlsx',
    output: 'team-budget.md',
    preview: `# team-budget.xlsx

## Sheet: Q4 budget

| Team     | Planned | Actual |
|----------|--------:|-------:|
| Research | $24,000 | $22,800 |
| Design   | $18,500 | $18,100 |`
  },
  png: {
    source: 'whiteboard-notes.png',
    output: 'whiteboard-notes.md',
    preview: `# whiteboard-notes.png
OCR confidence: 94%

Launch checklist
• Confirm onboarding flow
• Publish format guide
• Share release notes

Recognized locally with OCR.`
  }
};

const buttons = document.querySelectorAll('[data-demo]');
const preview = document.querySelector('#demo-preview');
const composerName = document.querySelector('#composer-name');
const status = document.querySelector('#demo-status');

const copyrightYear = document.querySelector('#copyright-year');
if (copyrightYear) {
  copyrightYear.textContent = String(new Date().getFullYear());
}

buttons.forEach((button) => {
  button.addEventListener('click', () => {
    const demo = demos[button.dataset.demo];
    if (!demo || !preview || !composerName || !status) return;

    buttons.forEach((item) => {
      const selected = item === button;
      item.classList.toggle('is-active', selected);
      item.setAttribute('aria-pressed', String(selected));
    });

    preview.textContent = demo.preview;
    preview.scrollTop = 0;
    composerName.textContent = demo.output;
    status.textContent = `Previewing ${demo.source}`;
  });
});
