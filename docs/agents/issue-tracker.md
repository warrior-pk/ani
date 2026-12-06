# Issue tracker: Local Markdown

Issues and specs for this repo live in `.scratch/`.

## Conventions

- Keep one feature per directory: `.scratch/<feature-slug>/`.
- Store the feature spec at `.scratch/<feature-slug>/spec.md`.
- Store implementation tickets in `.scratch/<feature-slug>/issues/`, one file per ticket named `NN-<slug>.md`, numbered from `01`.
- Put a `Status:` line near the top of each ticket. Use the role names in `docs/agents/triage-labels.md`.
- Append discussion under `## Comments`.

When a skill says to publish an issue, create a file in the relevant feature directory. When it asks to fetch an issue, read the path the user provides. For wayfinding, use `.scratch/<effort>/map.md` and one child ticket per issue; record blockers as `Blocked by: NN, NN`.
