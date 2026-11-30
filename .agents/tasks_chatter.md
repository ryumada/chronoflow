---
title: Odoo Task Chatter Tasks
description: Execution checklist for the chatter section of the Odoo task edit window
context: Application Layer; references .agents/implementation_plan_chatter.md
---

# Tasks — Odoo Task Chatter

Implementation plan: [implementation_plan_chatter.md](implementation_plan_chatter.md). Execute phase by phase. Checkpoint with the user after each phase.

Baseline before starting: `node --test tests/` gives 115 passed, 0 failed.

## Phase 1 — Client and logic

File: `src/js/odoo.js`

- [x] **1.1** Add `getMyPartnerId`, `listMessages(taskId, beforeId)`, `postNote(taskId, html)`, `getMessageWriteDate(id)`, `writeMessageBody(id, html)` per plan §2.1 to §2.3.
- [x] **1.2** Preserve the 5-line file signature.

File: `src/js/odooChatter.js` (new)

- [x] **1.3** Add the 5-line file signature.
- [x] **1.4** `textToHtml(text)`: escape everything; blank lines split `<p>`; single newlines become `<br>`; empty or whitespace-only text throws.
- [x] **1.5** `isPlainNoteBody(html)`: true only for `<p>`, `<br>` and text without attributes.
- [x] **1.6** `canEditMessage(message, myPartnerId)` per plan §2.3, returning `{ editable, reason }`.
- [x] **1.7** `formatTracking(values)` gives `Field: old → new` lines.
- [x] **1.8** `saveNoteEdit(message, text)`: conflict check on `write_date`, then write. Results `ok`, `conflict` or `error`.
- [x] **1.9** Tests for 1.1 to 1.8, including hostile text (`<img onerror>`, quotes, `&`) round-tripping as text.

## Phase 2 — UI

File: `index.html`, `src/js/odooBoard.js`, `src/css/style.css`

- [x] **2.1** Chatter section below the description: "Log a note" box with **Log note**, message list, "Load older". Preserve the HTML file signature.
- [x] **2.2** Load the chatter when the edit window opens; ignore stale responses when another task is opened.
- [x] **2.3** Render each message with `createElement`/`textContent`: author, date, type label, body text, change records, attachment names.
- [x] **2.4** **Edit** only where `canEditMessage` allows; otherwise show the reason ("Edit in Odoo" for formatted notes). Inline editor with **Save**/**Cancel**; block double submit.
- [x] **2.5** Closing the edit window with an unsent note or unsaved note edit asks first.
- [x] **2.6** Theme variables only.
- [x] **2.7** Tests in `tests/odooBoard.test.mjs`.

## Phase 3 — Docs

- [x] **3.1** README: chatter section, rules for editing, no delete, plain text only.

## Verification

```bash
node --test tests/
node --check src/js/odoo.js
node --check src/js/odooChatter.js
node --check src/js/odooBoard.js
```

- Run the chatter client against a throwaway Odoo built from `tilabs_odoo16_com` with `sudoerp`'s `mail_post_defer`: post a note, read it back, edit own note, refuse a formatted note, refuse another user's note, refuse after a concurrent change, check hostile text is stored escaped.
- No browser testing (AGENTS.md). The user checks layout by hand.
