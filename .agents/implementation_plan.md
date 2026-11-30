---
title: Odoo Timesheet Sync Implementation Plan
description: Plan for pushing ChronoFlow history into Odoo 16 timesheets via stock JSON-RPC and API key
context: Application Layer (vanilla JS) + Infrastructure note (nginx CORS)
---

# Odoo Timesheet Sync — Implementation Plan

## 1. Problem Summary / Objective

ChronoFlow tracks time locally (`localStorage`, `timeLog[{start,end}]` per task). Time must be logged into the company Odoo 16 instance (`tilabs_odoo16_com`, Community fork) as timesheets, without retyping.

Goal: a manual, reviewable **one-way push** from ChronoFlow History to Odoo `account.analytic.line`. ChronoFlow tasks are linked to **existing** Odoo tasks through a live picker.

Non-goals:
- No custom Odoo module.
- No creation of Odoo projects. (Task creation from the picker was added after the first release, at the user's request.)
- No pull of Odoo timesheets back into ChronoFlow.
- No auto-sync.

## 2. Architectural Strategy

### 2.1 Transport: stock `/jsonrpc` + API key

- Odoo route `/jsonrpc` (`odoo/addons/base/controllers/rpc.py:155`) is `type='json', auth="none"`. It has **no `cors`**, so a browser on `https://ryumada.github.io` cannot read its responses.
- Authentication uses a per-user **API key**. In Odoo, open avatar → My Profile → Account Security → New API Key. The key is global (scope NULL, `res_users.py:1980`), so it is accepted as the password in `common.authenticate` and `object.execute_kw`.
- CORS is solved **outside Odoo**: nginx adds CORS headers on `/jsonrpc` only, for an origin allowlist, and answers the `OPTIONS` preflight. Requests send no cookies (`credentials: 'omit'`), so a session cookie can never ride along.

nginx snippet (documented in README; applied by the server owner):

```nginx
map $http_origin $chrono_cors_origin {
    default "";
    "https://ryumada.github.io" $http_origin;
    "http://localhost:8098"     $http_origin;
}

location = /jsonrpc {
    if ($request_method = OPTIONS) {
        add_header Access-Control-Allow-Origin  $chrono_cors_origin always;
        add_header Access-Control-Allow-Methods "POST, OPTIONS" always;
        add_header Access-Control-Allow-Headers "Content-Type" always;
        add_header Access-Control-Max-Age       86400 always;
        add_header Vary Origin always;
        return 204;
    }
    add_header Access-Control-Allow-Origin $chrono_cors_origin always;
    add_header Vary Origin always;
    proxy_pass http://odoo;   # reuse the existing upstream + proxy headers
}
```

RPC envelope:

```json
POST {url}/jsonrpc
{"jsonrpc":"2.0","method":"call","id":1,
 "params":{"service":"object","method":"execute_kw",
           "args":[db, uid, apiKey, model, method, args, kwargs]}}
```

### 2.2 Credentials

- Stored in `localStorage['chrono_odoo_config']` = `{ url, db, login, apiKey, uid, serverVersion }`.
- **Never** included in the Google Drive backup. The `uploadBackup()` payload only serializes `tasks`/`history`/settings, so it needs no change. A test asserts this.
- A "Disconnect" action removes the key.
- Security trade-off, accepted by the user: any page on the `ryumada.github.io` origin can read this key. The key has the user's full Odoo rights and no expiry in v16. Revoke it in Odoo if it leaks.

### 2.3 Data model (on each task, in `tasks` and `history`)

```js
task.odoo = {
  server: "https://erp.example.com|dbname",      // fingerprint; mismatch => treated as unlinked
  projectId: 12, taskId: 345,
  label: "Project Name / Task Name",
  lines: {                                         // one Odoo line per local calendar day
    "2026-11-30": { id: 9876, minutes: 97, name: "Fix login", syncedAt: "ISO" }
  }
}
```

- The data travels with the Drive backup. A restore keeps the line IDs, so re-sync stays idempotent.
- The `server` fingerprint stops a restored backup from writing IDs into a different Odoo database.

### 2.4 Line computation (pure functions)

1. Split each `timeLog` segment at **local midnight**. Sum ms per `YYYY-MM-DD` (local date).
2. `minutes = Math.round(ms / 60000)`.
3. If `minutes === 0` and `ms > 0`:
   - With setting `chrono_odoo_round_sub_minute` (default **ON**), use `minutes = 1`.
   - Otherwise skip the day.
4. Send `unit_amount = minutes / 60` at **full float precision**. Do not round to 2 decimals: that drifts (1 min would become 0.02h, 1m12s).
5. `name = task.title`. Description is the title only. Journals are never sent.

### 2.5 Sync status (badge)

| State | Condition |
|---|---|
| Unlinked | no `odoo.taskId`, or `server` mismatch |
| Linked | linked, no `lines` yet |
| Synced | computed day lines == stored `lines` (minutes + name, same date set) |
| Changed | any diff (minutes/name changed, new day, day dropped to 0) |

### 2.6 Diff → operation plan

For each eligible task, compare computed days with stored `lines`:

| Case | Operation | Needs explicit confirm |
|---|---|---|
| New day | `create` | no |
| Minutes/name/task changed | `write` | no |
| Unchanged | skip | — |
| Stored day now 0 / gone | `unlink` | **yes** (checkbox, default unchecked) |
| Stored id missing in Odoo | "Missing in Odoo" → Recreate / Forget | **yes** |

Missing-line detection: one `search_read([['id','in',allStoredIds]], ['id'])` before building the plan.

### 2.7 Eligibility (follows History view)

- Only **History** (completed) tasks are eligible. Active and paused tasks are excluded.
- The Sync button uses exactly the items the History panel shows for the current tab (Day/Week/Month/Year) and `currentViewDate`.
- The filter logic in `renderHistory` (`history.js:78-83`) is extracted into `getVisibleHistory(view, refDate)`, used by both the list and the sync.
- A visible task syncs **all** its day lines, including days outside the view range. A task worked over two days has two Odoo lines and two stored IDs.

### 2.8 Odoo queries

| Purpose | Call |
|---|---|
| Login | `common.authenticate(db, login, apiKey, {})` → uid (false = bad creds) |
| Version | `common.version()` → check `server_version` starts with `16` (warn otherwise) |
| Picker | `project.task.search_read(domain, ['id','name','project_id'], limit=20, order='project_id, name')` |
| Create | `account.analytic.line.create([{date, name, unit_amount, project_id, task_id}])` |
| Update | `account.analytic.line.write([id], {unit_amount, name, project_id, task_id})` |
| Delete | `account.analytic.line.unlink([id])` |
| Exists | `account.analytic.line.search_read([['id','in',ids]], ['id'])` |

Picker domain:

```
[['allow_timesheets','=',True], ['is_closed','=',False],
 '|', ['name','ilike',q], ['project_id.name','ilike',q]]
 + (myTasks ? [['user_ids','in',[uid]]] : [])
```

- A "My tasks" toggle defaults to ON.
- Search is debounced (300 ms).

`employee_id` is omitted. Odoo fills it from the user's employee (`hr_timesheet.py:17`). If the user has no employee record, Odoo returns a ValidationError, and the modal shows that message.

### 2.9 Error handling

- Operations run **sequentially, one RPC per line**. After each success, `task.odoo.lines` is updated and `saveData()` is called, so a mid-run failure loses nothing and re-running continues safely.
- Per-line status in the modal: ✓ / ✗ with the Odoo `error.data.message`.
- Network or CORS failure (`TypeError: Failed to fetch`) shows a hint: "Check URL and nginx CORS for /jsonrpc".
- `authenticate` returning `false` means a bad login or API key. Prompt to reconnect.

## 3. Proposed Changes (by component)

1. **Odoo RPC client** (`src/js/odoo.js`, new): config storage, `rpc()`, `connect()`, `testConnection()`, `searchTasks()`, `createLine()`, `writeLine()`, `unlinkLine()`, `existingLineIds()`, `disconnect()`.
2. **Sync engine** (`src/js/odooSync.js`, new, pure where possible): `splitByLocalDay()`, `computeDayLines()`, `getSyncStatus()`, `buildSyncPlan()`, `applySyncPlan()`.
3. **History** (`src/js/history.js`): extract `getVisibleHistory()`; render the Odoo badge on history items.
4. **Tasks** (`src/js/tasks.js`): `linkOdooTask(id, link)` / `unlinkOdooTask(id)`. `chunkTimeFromTask` copies the parent's link (`projectId/taskId/label/server`) to the new task, **without** `lines`.
5. **UI** (`src/js/ui.js`): "Link Odoo task" item in the task menu; badge on active tasks.
6. **Markup** (`index.html`):
   - "Odoo Timesheet" section in the Settings modal: URL, DB, Login, API Key, sub-minute toggle, Test/Connect, Disconnect.
   - "Sync to Odoo" button next to `copyReportBtn`.
   - Picker modal.
   - Review modal.
7. **Wiring** (`script.js`): event listeners and `window.*` exports in the existing style.
8. **Styles** (`src/css/style.css`): badge states, picker list, review table. Follow `.agent/skills/frontend-design/SKILL.md`.
9. **Docs** (`README.md`): feature bullet; setup section (API key steps, nginx snippet, security note).
10. **Tests** (`tests/`): new `odoo.test.mjs`, `odooSync.test.mjs`; update `history.test.mjs`, `tasks.test.mjs`/`chunkTime.test.mjs`, `sync.test.mjs`.

## 4. Files to Modify

| File | Change |
|---|---|
| `src/js/odoo.js` | **New.** JSON-RPC client + `chrono_odoo_config` storage |
| `src/js/odooSync.js` | **New.** Day split, rounding, status, diff plan, sequential apply |
| `src/js/history.js` | Extract `getVisibleHistory()`; render badge |
| `src/js/tasks.js` | Link/unlink helpers; chunk inherits link without lines |
| `src/js/ui.js` | Task menu "Link Odoo task"; badge on task items |
| `index.html` | Settings section, Sync button, picker modal, review modal |
| `script.js` | Wire events, exports |
| `src/css/style.css` | Badge, picker, review modal styles |
| `README.md` | Feature + setup docs (API key, nginx CORS, security) |
| `tests/odoo.test.mjs` | **New.** RPC envelope, auth, errors, config storage |
| `tests/odooSync.test.mjs` | **New.** Midnight split, rounding, status, plan, partial failure |
| `tests/history.test.mjs` | `getVisibleHistory` parity with old filter |
| `tests/chunkTime.test.mjs` | Chunk inherits link, not lines |
| `tests/sync.test.mjs` | Drive payload never contains `chrono_odoo_config` / apiKey |

`src/js/sync.js` needs no code change. Its backup already excludes the Odoo config.

## 5. User Flows

**Setup (once)**
1. In Odoo: avatar → My Profile → Account Security → New API Key → copy it.
2. The server owner applies the nginx CORS snippet.
3. In ChronoFlow: Settings → Odoo Timesheet. Enter URL, DB, Login, API Key → **Test & Connect**. ChronoFlow shows "Connected as <name> (Odoo 16.x)".

**Linking**
1. Task menu → **Link Odoo task** → picker opens ("My tasks" ON).
2. Type to search task or project → choose one.
3. The badge shows `🔗 Project / Task · Linked`.

**Sync**
1. Complete tasks as usual (Stop → History).
2. In History, pick a view (for example Week) and a period.
3. Click **Sync to Odoo**. The review modal lists the visible tasks, grouped by date:
   - Unlinked rows show a "Link…" button that opens the picker inline. They are excluded until linked.
   - Each row shows Create / Update / Skip / Delete (unchecked) / Missing (Recreate/Forget).
4. Click **Push**. Operations run one by one, each row shows ✓/✗, and stored IDs update live.
5. Badges switch to `Synced`. Later edits (manual time, chunk, retitle) flip them to `Changed`.

## 6. Open Questions & Decisions

Decided in the design interview:
- One-way push plus a pull picker. Existing Odoo tasks only; no task creation.
- Stock `/jsonrpc` with an API key, no Odoo module. CORS through scoped nginx.
- API key in `localStorage`, excluded from the Drive backup.
- Link at any time, plus a review modal as the final gate.
- One line per task per local day; IDs stored per day.
- Update automatically; deletes and missing lines need confirmation.
- Manual trigger only, History items only, following the current History view; the whole task syncs.
- Round to the nearest minute; sub-minute rounds up to 1 min (toggle, default ON).
- Description = task title only.
- Picker: open tasks in timesheet projects, "My tasks" toggle default ON.

Defaults chosen by the planner (object before approval if wrong):
1. **Chunk split** copies the Odoo link to the new task, but not its line IDs.
2. **Deleting a synced history task** in ChronoFlow leaves its Odoo lines in place. The delete dialog says "N Odoo timesheet lines will remain".
3. **Retitle** of a synced task counts as Changed and updates `name` on all its lines.
4. **Server fingerprint mismatch** (other URL/DB): the task is treated as Unlinked. Stored lines are ignored, not deleted.
5. **Version check**: warn but allow when the server is not 16.x.
6. **Timezone**: day boundaries use the browser's local timezone. `date` is sent as `YYYY-MM-DD`.
7. **Test runner**: no `package.json` and no `scripts/bootstraping/run.sh` exist. Verification uses `node --test tests/` directly.
