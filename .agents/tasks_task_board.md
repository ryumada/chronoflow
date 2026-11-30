---
title: Odoo Task Board Tasks
description: Execution checklist for the Odoo task board
context: Application Layer; references .agents/implementation_plan_task_board.md
---

# Tasks — Odoo Task Board

Implementation plan: [implementation_plan_task_board.md](implementation_plan_task_board.md). Execute phase by phase. Checkpoint with the user after each phase.

Baseline before starting: `node --test tests/` gives 93 passed, 0 failed.

## Phase 0 — Escaping fix

File: `src/js/ui.js`, `src/js/history.js`, `src/js/journal.js`

- [x] **0.1** Wrap every task title, task ID, journal title and journal content placed in `innerHTML` with `escapeHtml()`. IDs inside inline `onclick` strings must not be able to break out of the quotes.
- [x] **0.2** Check priority and date values from imported data in the same templates.
- [x] **0.3** Tests: a title, ID and journal entry containing `<img onerror>` and quotes render inert; existing behaviour unchanged.
- [x] **0.4** Preserve the 5-line file signature at the top of each file.

## Phase 1 — Client and board logic

File: `src/js/odoo.js`

- [x] **1.1** Add `getUserLang`, `listStages(projectId)`, `listBoardTasks(projectId, myTasks)`, `readTask(id)`, `listTags`, `listUsers`, `writeTask(id, vals)` per plan §2.6, passing `context.lang`.
- [x] **1.2** Preserve the 5-line file signature.

File: `src/js/odooBoardData.js` (new)

- [x] **1.3** Add the 5-line file signature.
- [x] **1.4** `groupByStage(stages, tasks, pending)`, sorted `priority desc, sequence, id desc`, applying pending stage moves.
- [x] **1.5** `diffTask(original, edited)` returns only changed fields in Odoo write format (`[[6,0,ids]]`, `false` for an empty deadline). Never includes `description`.
- [x] **1.6** `saveChanges(changes, onResult)`: per task, re-read `write_date`; skip with a conflict result if it differs; otherwise write. Continue past errors.
- [x] **1.7** `htmlToText(html)`: block tags become newlines, tags removed, entities decoded.
- [x] **1.8** Tests for 1.1 to 1.7.

## Phase 2 — Board UI

File: `index.html`

- [ ] **2.1** Header button (hidden until connected), board overlay (project select, "My tasks", columns, pending-changes bar), editor modal.
- [ ] **2.2** Preserve the 5-line file signature.

File: `src/js/odooBoard.js` (new)

- [ ] **2.3** Add the 5-line file signature. Build all DOM with `createElement` and `textContent`.
- [ ] **2.4** Load board; remember project; ignore stale responses; collapse folded stages; 200-task notice.
- [ ] **2.5** Drag and drop creates pending moves; Save and Discard; confirm before closing with pending changes; block double Save.
- [ ] **2.6** Editor per plan §2.4: stage flow, date input, filterable tag and assignee lists, sequence input, read-only description with "Open in Odoo" link (`rel="noopener"`).
- [ ] **2.7** After a rename, update the link label on ChronoFlow tasks with that Odoo task id and server.

File: `src/js/ui.js`, `script.js`

- [ ] **2.8** "Edit Odoo task" menu item on linked tasks (active and history).
- [ ] **2.9** Init the board; Escape closes the editor, then the board.

File: `src/css/style.css`

- [ ] **2.10** Columns, cards, pending highlight, stage flow, overdue mark. Theme variables only.
- [ ] **2.11** Tests in `tests/odooBoard.test.mjs`.

## Phase 3 — Docs

File: `README.md`

- [ ] **3.1** Board usage, read-only description, conflict message, sequence and priority note, touch limitation.
- [ ] **3.2** Preserve the frontmatter.

## Verification

```bash
node --test tests/
node --check src/js/odoo.js
node --check src/js/odooBoardData.js
node --check src/js/odooBoard.js
```

- All tests pass.
- Run the board client against a throwaway Odoo built from `tilabs_odoo16_com`: load stages and tasks, move a stage, write each editable field, trigger a conflict, confirm `description` is unchanged.
- No browser testing (AGENTS.md). The user checks layout and drag and drop by hand.
