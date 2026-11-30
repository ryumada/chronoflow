---
title: Odoo Task Chatter Implementation Plan
description: Plan for viewing a task's chatter and adding or editing own log notes in the ChronoFlow task edit window
context: Application Layer (vanilla JS); extends .agents/implementation_plan_task_board.md
---

# Odoo Task Chatter — Implementation Plan

Status: **implemented**. See [tasks_chatter.md](tasks_chatter.md).

## 1. Problem Summary / Objective

Add a **Chatter** section to the Odoo task edit window:
- Show the task's full chatter, newest first: log notes, messages and change records.
- **Add** a log note.
- **Edit** your own log notes.

Non-goals: deleting notes, sending messages to followers, mentions, attachments (listed by name only), reactions, followers, activities, rich text.

## 2. Architectural Strategy

Same transport as before: stock `/jsonrpc` with the API key. No Odoo module, no nginx change.

### 2.1 Reading

| Purpose | Call |
|---|---|
| My partner | `res.users.read([uid], ['partner_id'])` |
| Message ids | `mail.message.search([['model','=','project.task'],['res_id','=',id],['message_type','!=','user_notification']], order='id desc', limit=31)` |
| Messages | `mail.message.message_format(ids)`: author, date, body, message type, `is_note`, `trackingValues`, attachment names |

- The 30 newest are shown. A "Load older" button fetches 30 more (`id < oldest`).
- Bodies are shown as **plain text** (`htmlToText`, `textContent` only). Odoo HTML is never rendered.
- Change records are shown as `Stage: To Do → Done`.
- Labels: "Note" for log notes, "Message" for messages, nothing for automatic records.

### 2.2 Adding a note

`project.task.message_post([id], body=<html>, message_type='comment', subtype_xmlid='mail.mt_note')`.

- ChronoFlow turns the typed text into HTML itself: every character escaped, paragraphs as `<p>`, line breaks as `<br>`. Odoo sanitizes it again.
- A log note notifies nobody. ChronoFlow never passes recipients, so typing `@name` is plain text, not a mention.
- Posting needs write access on the task (Odoo's rule for notes on tasks).
- Posting also needs an email address on your Odoo user; without one Odoo refuses and ChronoFlow shows its message.

### 2.3 Editing a note

Odoo's own chatter edits through a browser-session route (`/mail/message/update_content`) that an API key cannot use. ChronoFlow uses `mail.message.write([id], {'body': html})`. Odoo enforces only "author, or someone with access", so **ChronoFlow enforces the chatter rules itself**. A message is editable only if all of these hold:

1. Its author is **you** (your user's partner). Not even admins can edit others' notes from ChronoFlow.
2. It is a log note: `message_type = 'comment'` and `is_note`.
3. It has no change records.
4. Its body is **unformatted**: only `<p>`, `<br>` and text, no attributes. Notes with links, mentions, lists, images or styling show "Edit in Odoo" instead.

On save, ChronoFlow rereads the note's `write_date` and refuses if it changed since loading (same conflict rule as tasks). An emptied note is refused: deleting is not supported.

### 2.4 Server behaviour to know

- `mail_post_defer` (in `sudoerp`) delays notifications by 30 seconds. Notes notify nobody, so it has no effect here.
- Editing through `write` skips Odoo's after-edit hooks, which only matter for messages with notifications or attachments. Neither applies to unformatted notes.

## 3. Proposed Changes

1. **Client** (`odoo.js`): `getMyPartnerId`, `listMessages(taskId, beforeId)`, `postNote(taskId, html)`, `getMessageWriteDate(id)`, `writeMessageBody(id, html)`.
2. **Logic** (`odooChatter.js`, new, pure): `textToHtml`, `isPlainNoteBody`, `canEditMessage`, `formatTracking`, `saveNoteEdit` (conflict check then write).
3. **UI** (`odooBoard.js`): chatter section below the description, built with `createElement`/`textContent`; add-note box; inline edit per editable note; "Load older".
4. **Markup and styles**: chatter container, note box, message list.
5. **Docs**: README section.

## 4. Files to Modify

| File | Change |
|---|---|
| `src/js/odoo.js` | Chatter queries and writes |
| `src/js/odooChatter.js` | **New.** Pure chatter logic |
| `src/js/odooBoard.js` | Chatter section in the edit window |
| `index.html` | Chatter markup in the edit window |
| `src/css/style.css` | Chatter styles |
| `README.md` | Chatter documentation |
| `tests/odooChatter.test.mjs` | **New** |
| `tests/odoo.test.mjs`, `tests/odooBoard.test.mjs` | New cases |

## 5. User Flows

**Read**: open a task's edit window. The chatter loads below the description.

**Add a note**: type in "Log a note", click **Log note**. It appears at the top.

**Edit a note**: click **Edit** on your own unformatted note, change the text, click **Save** (or **Cancel**).

## 6. Open Questions & Decisions

Decided: full chatter shown; add and edit own log notes; no delete; plain text only; formatted notes cannot be edited in ChronoFlow.

Planner defaults (object before approving):
1. Chatter saves are independent of the task fields' **Save** button: a note is posted or edited immediately when you click its own button.
2. 30 messages per page, with "Load older".
3. Attachments are listed by name only, without download (downloading needs an Odoo browser session).
4. An edit that leaves the note empty is refused.
