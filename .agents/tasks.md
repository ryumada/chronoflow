---
title: Odoo Timesheet Sync Tasks
description: Execution checklist for the Odoo timesheet sync feature
context: Application Layer; references .agents/implementation_plan.md
---

# Tasks — Odoo Timesheet Sync

Implementation plan: [.agents/implementation_plan.md](implementation_plan.md). Execute phase by phase. Checkpoint with the user after each phase.

Baseline before starting: `node --test tests/` gives 63 passed, 0 failed.

---

## Phase 1 — Core logic (no UI)

### Odoo RPC client
File: `src/js/odoo.js` (new)

- [x] **1.1** Add the 5-line file signature (`@file`, `@description`, `@requires state`).
- [x] **1.2** Add `getOdooConfig()`, `saveOdooConfig(cfg)` and `clearOdooConfig()` on `localStorage['chrono_odoo_config']`. Add `getRoundSubMinute()` and `setRoundSubMinute(bool)` on `localStorage['chrono_odoo_round_sub_minute']` (default `true`).
- [x] **1.3** Add `rpc(url, service, method, args)`.
  - POST `${url.replace(/\/+$/,'')}/jsonrpc` with `Content-Type: application/json` and `credentials: 'omit'`.
  - Use an incrementing `id`.
  - Throw `OdooError(message, data)` on `json.error`, using `error.data.message`.
  - Map `TypeError` (network/CORS) to `OdooError('Cannot reach Odoo. Check URL and nginx CORS for /jsonrpc')`.
- [x] **1.4** Add `executeKw(model, method, args, kwargs = {})`. It reads the config and calls `rpc(..., 'object', 'execute_kw', [db, uid, apiKey, model, method, args, kwargs])`.
- [x] **1.5** Add `connect({url, db, login, apiKey})`.
  - Call `common.version`, then `common.authenticate(db, login, apiKey, {})`.
  - If uid is `false`, throw "Invalid login or API key".
  - Read `res.users` `name` for the uid.
  - Save the config with `uid` and `serverVersion`.
  - Return `{uid, name, serverVersion, versionWarning: !serverVersion.startsWith('16')}`.
- [x] **1.6** Add `getServerFingerprint()`, which returns `` `${url}|${db}` `` or `null`.
- [x] **1.7** Add `searchTasks(q, myTasks)`.
  - Domain: `allow_timesheets=True`, `is_closed=False`, `'|'` name ilike / `project_id.name` ilike, plus `user_ids in [uid]` when `myTasks`.
  - Fields `['id','name','project_id']`, `limit: 20`, `order: 'project_id, name'`.
- [x] **1.8** Add `createLine(vals)`, which returns an id. With `create([vals])`, the result may be a list; return `ids[0]`.
- [x] **1.9** Add `writeLine(id, vals)`, `unlinkLine(id)`, and `existingLineIds(ids)` (`search_read` id-in, returns a `Set`).

### Sync engine
File: `src/js/odooSync.js` (new)

- [x] **1.10** Add the 5-line file signature (`@requires odoo, state, persistence`).
- [x] **1.11** Add `localDateKey(date)` → `YYYY-MM-DD` in local time.
- [x] **1.12** Add `splitByLocalDay(timeLog, nowMs)`.
  - Split each `{start,end}` at local midnight.
  - An open `end` uses `nowMs`.
  - Return `{ [dateKey]: ms }`.
- [x] **1.13** Add `computeDayLines(task, roundSubMinute)`.
  - `minutes = Math.round(ms/60000)`. If 0 and ms>0, use 1 when `roundSubMinute`, otherwise skip.
  - Return `{ [dateKey]: { minutes, name: task.title } }`.
- [x] **1.14** Add `getSyncStatus(task, fingerprint, roundSubMinute)`, which returns `'unlinked'|'linked'|'synced'|'changed'`. Follow plan §2.5. A fingerprint mismatch returns `'unlinked'`.
- [x] **1.15** Add `buildSyncPlan(tasks, fingerprint, roundSubMinute, existingIds)`.
  - Return rows `{taskId, date, op: 'create'|'write'|'skip'|'unlink'|'missing'|'unlinked', minutes, name, lineId}`.
  - `unlink` and `missing` rows get `confirmed: false`.
- [x] **1.16** Add `applySyncPlan(rows, tasksById, onProgress)`.
  - Run rows sequentially. Execute `create`/`write`, plus `unlink` only if `confirmed`, plus `missing` only if `resolution === 'recreate'` (create) or `'forget'` (drop the stored entry).
  - `unit_amount = minutes / 60` (no rounding).
  - Vals: `{date, name, unit_amount, project_id, task_id}`.
  - After each success, update `task.odoo.lines[date]` = `{id, minutes, name, syncedAt}` (or delete it on unlink/forget) and call `saveData()`.
  - Call `onProgress(row, 'ok'|'error', message)`.
  - Continue past errors.

### Tests
- [x] **1.17** `tests/odoo.test.mjs`. Mock `fetch` via `tests/helpers/mockEnv.mjs`. Cover:
  - envelope shape and URL trailing-slash normalization;
  - `credentials: 'omit'`;
  - auth false → error;
  - `error.data.message` surfacing;
  - network TypeError → CORS hint;
  - config save/clear;
  - `searchTasks` domain with and without `myTasks`.
- [x] **1.18** `tests/odooSync.test.mjs`. Cover:
  - midnight split (23:30–00:30 gives 30+30);
  - 1h37m gives 97 min;
  - 20 s with toggle ON gives 1 min, and OFF skips;
  - each status state;
  - fingerprint mismatch gives unlinked;
  - plan ops create/write/skip/unlink/missing;
  - the apply order;
  - partial failure keeps earlier stored IDs;
  - an unconfirmed unlink is not executed.
- [x] **1.19** Preserve the 5-line file signature at the top of both new test files.

---

## Phase 2 — State integration

### History
File: `src/js/history.js`

- [x] **2.1** Extract `export function getVisibleHistory(view, refDate)`, moving the filter at lines 78-83 unchanged. `renderHistory` calls it.
- [x] **2.2** Preserve the 5-line file signature at the top of the file.

### Tasks
File: `src/js/tasks.js`

- [x] **2.3** Add `linkOdooTask(id, {projectId, taskId, label})`.
  - Set `task.odoo = {server: getServerFingerprint(), projectId, taskId, label, lines: task.odoo?.lines || {}}`, then `saveData()`.
  - If `server` differs from the old one, reset `lines` to `{}`.
- [x] **2.4** Add `unlinkOdooTask(id)`, which removes `projectId/taskId/label` and keeps `lines`, so a relink can reuse them.
- [x] **2.5** In `chunkTimeFromTask`, copy `projectId/taskId/label/server` from the source into the new task. Do **not** copy `lines`.
- [x] **2.6** Preserve the 5-line file signature at the top of the file.

### Tests
- [x] **2.7** `tests/history.test.mjs`: `getVisibleHistory` returns the same items the old inline filter did, for day/week/month/year.
- [x] **2.8** `tests/chunkTime.test.mjs`: the chunked task inherits the link, and `lines` is empty.
- [x] **2.9** `tests/sync.test.mjs`: with `chrono_odoo_config` set, the `uploadBackup` payload contains no `apiKey` and no `chrono_odoo_config`.

---

## Phase 3 — UI

Follow `.agent/skills/frontend-design/SKILL.md`. Reuse the existing modal and button classes.

### Markup
File: `index.html`

- [x] **3.1** Settings modal (after the Google Drive section): an "Odoo Timesheet" section.
  - Inputs: URL, Database, Login, API Key (`type=password`, `autocomplete=off`).
  - Checkbox: "Round sub-minute lines up to 1 min".
  - Buttons: **Test & Connect** and **Disconnect**.
  - A status line.
- [x] **3.2** A "Sync to Odoo" icon button next to `#copyReportBtn` (line 168). Hide it when not connected.
- [x] **3.3** `#odooPickerModal`:
  - search input;
  - "My tasks" checkbox (checked);
  - result list;
  - empty and error states.
- [x] **3.4** `#odooSyncModal`:
  - header with the current history range label;
  - rows grouped by date: task title, Odoo label, minutes as `h:mm`, and an op chip;
  - a "Link…" button on unlinked rows;
  - a confirm checkbox on unlink rows;
  - a Recreate/Forget select on missing rows;
  - **Push** and **Close** buttons;
  - per-row ✓/✗ with the message.
- [x] **3.5** Preserve the 5-line file signature (HTML comment) at the top.

### Render
File: `src/js/ui.js`

- [x] **3.6** Task menu (around line 84-106): add a "Link Odoo task" item → `openOdooPicker('${task.id}')`.
- [x] **3.7** Badge render helper `renderOdooBadge(task)`, showing `🔗 label · <Status>` with a status class. Use it on task items, and export it for history.
- [x] **3.8** Escape `label`/`title` with the existing escape util, if one exists. If none exists, use `textContent`.
- [x] **3.9** Preserve the 5-line file signature at the top of the file.

File: `src/js/history.js`
- [x] **3.10** Render `renderOdooBadge(task)` on history items.

### Wiring
File: `script.js`

- [x] **3.11** Settings: connect, disconnect, toggle → odoo.js. Show a `versionWarning` notice if set.
- [x] **3.12** Picker: input debounced at 300 ms → `searchTasks`. On select → `linkOdooTask` → re-render. The picker can also be opened from a sync modal row.
- [x] **3.13** Sync button:
  - Get the active view and `state.currentViewDate`, then call `getVisibleHistory()`.
  - Collect the stored IDs → `existingLineIds` → `buildSyncPlan` → render the modal.
  - Push → `applySyncPlan` with progress → re-render history and badges.
- [x] **3.14** Delete dialog: if the task has `odoo.lines`, append "N Odoo timesheet lines will remain in Odoo".
- [x] **3.15** Expose handlers on `window` in the existing pattern. Play sounds from the existing `sounds` helpers on success/error.
- [x] **3.16** Preserve the 5-line file signature at the top of the file.

### Styles
File: `src/css/style.css`

- [x] **3.17** Badge classes `.odoo-badge.is-unlinked|is-linked|is-synced|is-changed`; picker list; sync table; op chips. Dark and light theme variables only, with no hardcoded colors.

---

## Phase 4 — Docs

File: `README.md`

- [x] **4.1** Feature bullet: "Odoo Timesheet Sync".
- [x] **4.2** Setup section:
  - API key steps (avatar → My Profile → Account Security → New API Key);
  - the nginx snippet from plan §2.1;
  - security note (key in localStorage, shared github.io origin, revoke in Odoo);
  - how the sync follows the History view.
- [x] **4.3** Preserve the frontmatter signature.

---

## Verification

```bash
node --test tests/
node --check src/js/odoo.js
node --check src/js/odooSync.js
```

- All tests pass: the 63 baseline tests plus the new ones.
- No browser testing (AGENTS.md). Manual end-to-end check by the user against a staging Odoo with nginx CORS applied:
  - connect;
  - link;
  - push one 2-day task → 2 lines in Odoo;
  - edit time → Changed → push → lines updated, no duplicates.
