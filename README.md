---
title: ChronoFlow README
description: Main documentation and feature overview for ChronoFlow
context: Project Root
---

<div align="center">
  <img src="src/img/favicon.png" alt="ChronoFlow Logo" width="64" height="64">
  <h1>ChronoFlow | Premium Time Tracker</h1>
</div>

A modern, offline-first time tracking application designed for focus and productivity. Built with vanilla HTML, CSS, and JavaScript for maximum performance and privacy.

You can open the app by visiting this URL: [https://ryumada.github.io/chronoflow/](https://ryumada.github.io/chronoflow/).

![ChronoFlow Screenshot](screenshot.png)

## Features

-   **🧘 Zen Mode**: A distraction-free "Cinema Mode" that hides everything except your active task.
-   **⚡ Real-time Tracking**: Start, pause, and stop tasks with millisecond precision.
-   **📓 Integrated Journaling**: Add notes and context to every task. Supports clean formatting and one-click copying.
-   **📅 Comprehensive History**: View your productivity by Day, Week, Month, or Year. with visual charts.
-   **🌗 Dark & Light Themes**: A stunning UI that adapts to your environment.
-   **🔊 Auditory Feedback**: Distinct sounds for actions, warnings, and errors. Includes a satisfying "tactile" click for UI interactions.
-   **☁️ Google Drive Cloud Sync**: Back up and restore tasks and history directly to your private Google Drive (AppData folder). 100% private with no external servers.
-   **🧾 Odoo Timesheet Sync**: Optionally push completed tasks to Odoo 16 timesheets, with a review step before anything is written.
-   **📋 Odoo Task Board**: Move Odoo tasks between stages, edit their details and log notes without leaving ChronoFlow.
-   **🎚️ Master Volume**: Adjustable global volume controls with persistent settings.
-   **🔒 Privacy First**: All data is stored locally in your browser. Offline-capable with local font hosting.
-   **🧹 Cleanup Tools**: Manage your data with granular deletion options.

## How to Use

1.  **Start a Task**: Type a task name in the input field and press `Enter` or click "Add".
2.  **Track Time**: Click the **Play** (▶) button on a task to start the global timer.
3.  **Journal**: Click the **Journal** icon to add notes or copy task details to your clipboard.
4.  **Complete**: Click the **Stop** (square/check) button to archive the task to History.
5.  **Review**: Switch tabs in the History panel to see your progress over time.
6.  **Zen Mode**: Click the **Eye** icon in the header to focus.
7.  **Cloud Sync**: Open **Settings** (⚙️) to connect your Google account and back up or restore data anytime.
8.  **Shortcuts**: Press `Shift + ?` to view keyboard shortcuts.

> **Fun Fact**: Try clicking the **ChronoFlow** logo in the top-left corner! 🦔

## Installation & Running Locally

Because ChronoFlow uses modern ES6 modules, it must be served over `http://` or `https://` (opening the `index.html` file directly as `file://` will cause CORS errors).

You can use the provided startup scripts to easily launch a local development server:

**Using Python:**
```bash
./scripts/start_http_server-python3.sh # Or python3 -m http.server 8098 from the root directory
```

**Using Node.js:**
```bash
./scripts/start_http_server-npm.sh # Or npx http-server -p 8098 from the root directory
```

Then, open your browser and navigate to `http://localhost:8098`.

*Note: ChronoFlow can be deployed natively to GitHub Pages or any standard static hosting provider with no build steps.*

## Google Drive Cloud Sync Setup

ChronoFlow uses **Google Identity Services (GIS)** to securely store backups in the user's private Google Drive `appDataFolder`. To configure your own Google OAuth 2.0 Client ID:

### 1. Create a Project in Google Cloud Console
1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Create a new project (e.g. `ChronoFlow Time Tracker`) or select an existing one.

### 2. Enable the Google Drive API
1. Navigate to **APIs & Services > Library**.
2. Search for **Google Drive API** and click **Enable**.

### 3. Configure OAuth Consent Screen
1. Navigate to **APIs & Services > OAuth consent screen**.
2. Select user type **External** and click **Create**.
3. Fill in basic app information:
   - **App name**: `ChronoFlow`
   - **User support email**: Your email address
   - **Developer contact information**: Your email address
4. Under **Scopes**, click **Add or Remove Scopes** and add:
   - `https://www.googleapis.com/auth/drive.appdata` (*View and manage its own configuration data in your Google Drive*)
   - `https://www.googleapis.com/auth/userinfo.profile` (*See your personal info*)
   - `https://www.googleapis.com/auth/userinfo.email` (*See your primary Google Account email address*)
5. Under **Test users**, add your Google email address (required while in testing status).

### 4. Create OAuth 2.0 Web Client ID
1. Navigate to **APIs & Services > Credentials**.
2. Click **+ Create Credentials > OAuth client ID**.
3. Set **Application type** to **Web application**.
4. Set **Name** to `ChronoFlow Web Client`.
5. Under **Authorized JavaScript origins**, add your local origin(s) and any production URL:
   - `http://localhost:8098`
   - `http://127.0.0.1:8098`
   - `https://ryumada.github.io` *(if deploying to GitHub Pages)*
6. Click **Create** and copy your generated **Client ID**.

### 5. Configure in ChronoFlow
1. Open ChronoFlow in your browser.
2. Click the ⚙️ **Settings** button in the header.
3. Under **Google Cloud Sync**, expand **Custom OAuth Client ID (Advanced)**.
4. Paste your Client ID and click **Save**.
5. Click **Sign in with Google** to connect your account. You can now use **Backup (Upload)** and **Restore (Download)** at any time!

## Odoo Timesheet Sync Setup

ChronoFlow can push completed tasks to **Odoo 16** timesheets and manage Odoo tasks. It uses Odoo's standard `/jsonrpc` endpoint, so no Odoo module is needed. Timesheets are a one-way push, and your Odoo user must be linked to an employee to push them.

### 1. Create an Odoo API Key
1. In Odoo, click your avatar and open **My Profile** (or **Preferences**).
2. Open the **Account Security** tab and click **New API Key**.
3. Copy the key. Odoo shows it only once. (The developer API keys under General Settings are not this.)

### 2. Allow CORS on `/jsonrpc` (server administrator)
Odoo does not send CORS headers on `/jsonrpc`, so the reverse proxy in front of it must. This nginx example allows only the listed origins. Replace `http://odoo` with your existing upstream.

```nginx
# In the http {} context
map $http_origin $chrono_cors_origin {
    default "";
    "https://ryumada.github.io" $http_origin;
    "http://localhost:8098"     $http_origin;
}

# In the server {} block of your Odoo site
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
    proxy_pass http://odoo;   # keep the same proxy_set_header lines as your other locations
}
```

Do not add `Access-Control-Allow-Credentials`. ChronoFlow never sends Odoo cookies.

### 3. Connect ChronoFlow
1. Open ⚙️ **Settings > Odoo Timesheet**.
2. Enter the Odoo URL, database name, login and API key.
3. Click **Test & Connect**.

The **Odoo Integration** switch in Settings turns it off: task badges, **Link Odoo task** and **Edit Odoo task**, **Sync to Odoo** and the task board button are hidden. Your connection and task links are kept, and return when you switch it on.

### 4. Link and Sync
1. Link a task with **Link Odoo task** in its menu, or by clicking its **Not linked** badge. Clicking the badge of a linked task opens **Edit Odoo task** instead. The picker lists open tasks in timesheet-enabled projects; turn off **My tasks** to see more.
   - Open **Stages** in the picker to choose which stages are listed. Stages whose name contains `Delivered` are hidden each time you open the picker; tick them to show their tasks. The same stage name in several projects is one choice.
   - No suitable task? Click **+ Create new task** in the picker, choose a project and click **Create in Odoo & link**. The task is assigned to you. Your Odoo user needs permission to create tasks.
2. Complete the task so it moves to History.
3. In History, choose Day, Week/Sprint, Month or Year, then click the **Sync to Odoo** button.
4. Review the lines and click **Push**.

**Link several tasks at once:** in the review window, tick the entries marked **Not linked** that belong to the same Odoo task, then click **Link selected...** and choose an existing task or create a new one. Repeat for the next group. A task worked on several days is ticked as one.

**Suggestions:** an entry that is not linked may show **Suggested: project / task** with an **Accept** button. ChronoFlow compares the title with your open Odoo tasks and suggests one only when the names are the same, or at least two words match and they are more than half of the title's words. Very short and common words are ignored, and two equally good tasks give no suggestion. Nothing is linked until you click **Accept**.

How lines are built:
- The sync covers the tasks shown in History. Each shown task syncs **all** its days, including days outside the selected period.
- One timesheet line per task per day (your browser's timezone). The description is the task title; journals are never sent.
- Time is rounded to the nearest minute. Under a minute counts as 1 minute unless you turn that off in Settings.
- Syncing again updates the same lines. Deleting a line, or recreating one removed in Odoo, needs your confirmation.
- Deleting a task or history in ChronoFlow does **not** delete its Odoo timesheet lines.

Badges: **Not linked**, **Linked** (nothing pushed yet), **Synced**, **Changed** (differs from what was pushed).

### 5. Task Board
Once connected, click the **Odoo task board** button in the header and choose a project. Columns are the project's stages in Odoo's order. **My tasks** (on by default) shows only tasks assigned to you.

**Move tasks**
- Drag a card to another column. Nothing is written yet: the card is highlighted until you click **Save** (or **Discard**).
- Folded stages start collapsed. Click one to open it.
- Dragging does not work on most touch screens. Change the stage in the edit window instead.

**Edit a task**
- Click a card, or choose **Edit Odoo task** in the menu of a linked ChronoFlow task. The **Link Odoo task** window of a linked task also has an **Edit Odoo task** button.
- You can change the name, stage, priority, deadline, tags, assignees and sequence, then click **Save**. Only the fields you changed are written. **Now** beside the deadline fills in today's date.
- The **★ Priority** toggle switches priority on or off. If your Odoo has extra levels such as **Very High**, a task keeps its level while the toggle stays on; turning it off and saving removes it, and turning it on again later sets the normal high priority.
- The description is **read-only** and shown as plain text, without images or formatting. Use **Open in Odoo** to edit it.
- Renaming an Odoo task updates the link label in ChronoFlow. Your ChronoFlow title, which is the timesheet description, stays the same.
- Only existing tags can be selected.
- Odoo orders cards by priority first, so a lower sequence number only moves a task above others with the **same priority**.

**If someone else changed the task**
ChronoFlow does not overwrite a task that changed in Odoo after it was loaded. It tells you which one; click **Refresh** (board) or reopen the task (edit window). Odoo records changes only to the second, so a change made within the same second as the load is not detected.

**Limits and permissions**
- The board shows at most 200 tasks per project.
- Editing tasks needs permission in Odoo (usually the **Project / User** group). Rules from your Odoo modules still apply, and their error messages are shown.
- **Refresh** reloads the board from Odoo.

### 6. Task Chatter
The task edit window has a **Chatter** section below the description. It shows the task's log notes, messages and change records (for example `Stage: To Do → Done`), newest first. The 30 newest are loaded; **Load older** fetches more.

- **Log a note**: type it and click **Log note**, or press `Ctrl+Enter` (`Cmd+Enter` on macOS). `Enter` alone adds a new line. It is saved immediately, separately from the window's **Save** button.
- A note notifies nobody. `@name` is plain text, not a mention.
- **Edit** appears only on your own log notes that are plain text. A note with formatting, links, mentions, images or change records shows **Edit in Odoo** instead.
- Notes cannot be deleted, and messages cannot be sent from ChronoFlow.
- Everything is shown as plain text. Attachments are listed by name and cannot be downloaded here.
- A note changed in Odoo after it was loaded is not overwritten (to the nearest second, as for tasks).
- Your Odoo user needs an **email address** to log notes, and write access to the task. Otherwise Odoo's error message is shown.

Odoo does not apply its chatter edit rules to API calls, so ChronoFlow applies the "own plain notes only" rule itself. The API key itself can change more than ChronoFlow offers.

### Security Notes
- The API key is stored **unencrypted** in your browser's `localStorage`. Any page served from the same origin (for example any `ryumada.github.io` project) can read it.
- The key has the same access as your Odoo user and does not expire. If it may have leaked, delete it in **Account Security**.
- Use an `https://` Odoo URL. Over `http://` the key travels in plain text.
- Only import or restore data files you trust.
- The key is never included in the Google Drive backup. **Disconnect** removes it from the browser.

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

---

**Copyright © 2026 ryumada**

**Developed with [Google Antigravity](https://antigravity.google/)**
