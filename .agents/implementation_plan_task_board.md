---
title: Odoo Task Board Implementation Plan
description: Plan for a ChronoFlow board that moves and edits Odoo 16 tasks over stock JSON-RPC
context: Application Layer (vanilla JS); extends .agents/implementation_plan.md
---

# Odoo Task Board — Implementation Plan

Status: **awaiting approval**. No app code has been changed for this feature.

## 1. Problem Summary / Objective

ChronoFlow can link, create and log time on Odoo tasks, but managing a task still means opening Odoo. Add a **task board** inside ChronoFlow: stage columns, drag and drop between stages, and an edit window for task details.

Editable: name, stage, deadline, tags, assignees, sequence.
Read-only: **description**.

Non-goals: description editing, creating tags or stages, deleting tasks, personal stages, subtask management, the `sequence_name` auto code.

## 2. Architectural Strategy

Same transport as the timesheet sync: stock `/jsonrpc` with the API key. No Odoo module, no nginx change.

### 2.1 Board contents

- One project at a time, because stages belong to projects. The last chosen project is remembered (`localStorage['chrono_odoo_board_project']`).
- Columns: `project.task.type` where `project_ids = project`, ordered `sequence, id` (the stage flow).
- Folded stages start collapsed, showing only their name and count.
- Cards: `project.task` where `display_project_id = project` (same domain as Odoo's own project kanban), with a "My tasks" toggle, default on.
- Card order: `priority desc, sequence, id desc` (Odoo's own order).
- Limit 200 tasks. A notice appears if more exist.
- Card shows: name, deadline (marked when overdue), tags, assignee names, sequence number.

### 2.2 Nothing is written until Save

- Dragging a card to another column creates a **pending move**. The card is highlighted and a bar shows "N unsaved changes" with **Save** and **Discard**.
- The edit window has its own **Save**, which writes only the fields you changed.
- Closing with unsaved changes asks for confirmation.
- HTML5 drag and drop does not work on most touch screens. There, change the stage in the edit window.

### 2.3 Conflict protection

Each loaded task keeps its `write_date`. Before writing, ChronoFlow reads `write_date` again. If someone changed the task in Odoo meanwhile, that task is **not** written: it shows "Changed in Odoo, reload" and the others continue.

### 2.4 Fields

| Field | Odoo field | Control | Write value |
|---|---|---|---|
| Name | `name` | text input, required | string |
| Description | `description` (HTML) | **read-only** plain text + "Open in Odoo" link | never written |
| Stage | `stage_id` | clickable step flow in stage order | id |
| Deadline | `date_deadline` | native `<input type="date">` | `YYYY-MM-DD` or `false` |
| Tags | `tag_ids` | filterable checkbox list of existing tags | `[[6, 0, ids]]` |
| Assignees | `user_ids` | filterable checkbox list of internal users (`share = False`) | `[[6, 0, ids]]` |
| Sequence | `sequence` | integer input | int |

Description is converted from HTML to text and inserted with `textContent` only. Odoo HTML is never rendered in ChronoFlow. Images and formatting are not shown.

**Sequence note:** Odoo sorts by priority first, so a lower sequence only moves a task above others of the **same priority**.

### 2.5 Link to ChronoFlow

- Renaming a task in the editor updates the Odoo task and the link label of ChronoFlow tasks linked to it. The ChronoFlow title (the timesheet description) does not change.
- Changing a label does not change the sync status.
- Moving a task to a folded stage removes it from the picker (it filters closed tasks). Existing links and sync keep working.

### 2.6 Queries

| Purpose | Call |
|---|---|
| User language | `res.users.read([uid], ['lang'])`, passed as `context.lang` so stage names are translated |
| Projects | existing `listProjects()` |
| Stages | `project.task.type.search_read([['project_ids','=',p]], ['id','name','fold','sequence'], order='sequence, id')` |
| Tasks | `project.task.search_read(domain, ['id','name','stage_id','date_deadline','tag_ids','user_ids','sequence','priority','write_date'], limit=201)` |
| One task | `project.task.read([id], [all editable fields, 'project_id', 'description'])`, loaded when the editor opens |
| Tags | `project.tags.search_read([], ['id','name','color'])` |
| Users | `res.users.search_read([['share','=',False]], ['id','name'])` |
| Save | `project.task.write([id], changedFields)` |

### 2.7 Permissions and server rules

- Writing tasks needs the Odoo "Project / User" group.
- Custom modules can reject a write, for example `project_hr` limits assignees by employee category. Odoo's message is shown on that task and nothing else is rolled back.

## 3. Proposed Changes

0. **Escaping fix (security).** Older code inserts task titles, task IDs and journal title/content into HTML unescaped (`ui.js`, `history.js`, `journal.js`). Escape them before adding more Odoo features.
1. **Client** (`odoo.js`): board queries and `writeTask()`.
2. **Board logic** (`odooBoardData.js`, new, pure): group by stage, sort, pending changes, field diff, conflict check, `htmlToText()`.
3. **Board UI** (`odooBoard.js`, new): board, drag and drop, editor window. DOM built with `createElement` and `textContent`.
4. **Markup and styles**: header button (visible when connected), board overlay, editor modal.
5. **Entry points**: header button; "Edit Odoo task" in the menu of linked tasks.

## 4. Files to Modify

| File | Change |
|---|---|
| `src/js/ui.js` | Escape titles and IDs; "Edit Odoo task" menu item |
| `src/js/history.js` | Escape titles and IDs |
| `src/js/journal.js` | Escape journal title and content |
| `src/js/odoo.js` | Board queries, `writeTask()` |
| `src/js/odooBoardData.js` | **New.** Pure board logic |
| `src/js/odooBoard.js` | **New.** Board and editor UI |
| `index.html` | Header button, board, editor |
| `script.js` | Init board, Escape key handling |
| `src/css/style.css` | Board and editor styles |
| `README.md` | Board documentation |
| `tests/odooBoardData.test.mjs`, `tests/odooBoard.test.mjs` | **New** |
| `tests/odoo.test.mjs`, `tests/ui.test.mjs`, `tests/history.test.mjs`, `tests/journal.test.mjs` | New cases |

## 5. User Flows

**Move tasks**
1. Click **Odoo board** in the header and choose a project.
2. Drag cards between stage columns.
3. Click **Save** (or **Discard**).

**Edit a task**
1. Click a card, or choose **Edit Odoo task** in a linked ChronoFlow task's menu.
2. Change name, stage, deadline, tags, assignees or sequence. Read the description.
3. Click **Save**.

## 6. Open Questions & Decisions

Decided: separate board; edit the `sequence` number; description read-only; ChronoFlow title stays separate; nothing written before Save.

Planner defaults (object before approving):
1. One project per board view, "My tasks" on by default.
2. Drag changes the **stage only**. Order inside a column is set with the sequence number.
3. The escaping fix (phase 0) is included.
4. No "create task" or "start timer" button on the board.
