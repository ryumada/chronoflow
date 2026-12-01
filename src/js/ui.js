/**
 * @file ui.js
 * @description UI rendering and DOM manipulation
 * @requires state, utils, audio, persistence, tasks, journal, odoo, odooSync, dialog
 */
import { state } from './state.js';
import { formatTime, formatDate, getTaskDuration, escapeHtml, escapeJsArg } from './utils.js';
import { getServerFingerprint, getRoundSubMinute, isOdooEnabled } from './odoo.js';
import { getSyncStatus } from './odooSync.js';
import { sounds } from './audio.js';
import { saveData } from './persistence.js';
import { playTask, pauseTask, stopTask, deleteTask, changeTaskPriority, chunkTimeFromTask } from './tasks.js';
import { openJournalModal, addJournal } from './journal.js';
import { showAlert } from './dialog.js';

const ODOO_STATUS_LABELS = { linked: 'Linked', synced: 'Synced', changed: 'Changed' };

/** Link and sync state of a task. Empty while Odoo is off or not connected. */
export function renderOdooBadge(task) {
    const fingerprint = getServerFingerprint();
    if (!fingerprint || !isOdooEnabled()) return '';

    const status = getSyncStatus(task, fingerprint, getRoundSubMinute());
    const unlinked = status === 'unlinked';
    const text = unlinked
        ? 'Not linked'
        : `${escapeHtml(task.odoo.label)} · ${ODOO_STATUS_LABELS[status]}`;
    // A linked badge edits the Odoo task; relinking stays in the task menu
    const action = unlinked
        ? `openOdooPicker('${escapeJsArg(task.id)}')`
        : `openOdooEditor('${escapeJsArg(task.odoo.taskId)}')`;
    return `<button type="button" class="odoo-badge is-${status}" onclick="${action}" title="${unlinked ? 'Link' : 'Edit'} Odoo task">🔗 ${text}</button>`;
}

export function renderOdooMenuItem(task) {
    const fingerprint = getServerFingerprint();
    if (!fingerprint || !isOdooEnabled()) return '';

    const linked = task.odoo?.taskId && task.odoo.server === fingerprint;
    const edit = linked
        ? `<button onclick="openOdooEditor('${escapeJsArg(task.odoo.taskId)}')" class="task-menu-item">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="M8 12h8M8 8h8M8 16h5"></path></svg>
                            Edit Odoo task
                        </button>`
        : '';
    return `${edit}<button onclick="openOdooPicker('${escapeJsArg(task.id)}')" class="task-menu-item">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
                            Link Odoo task
                        </button>`;
}

export function renderTasks(newTaskId = null) {
    const taskCountBadge = document.getElementById('taskCount');
    const todoList = document.getElementById('todoList');
    taskCountBadge.textContent = state.tasks.length;
    todoList.innerHTML = '';

    if (state.tasks.length === 0) {
        todoList.innerHTML = `<div class="empty-state"><p>No active tasks.</p></div>`;
        return;
    }

    // Sort tasks: high priority first, then medium, then low. Preserve original order within same priority.
    const originalIndex = new Map();
    state.tasks.forEach((task, index) => originalIndex.set(task.id, index));

    const priorityOrder = { high: 0, medium: 1, low: 2 };
    const sortedTasks = [...state.tasks].sort((a, b) => {
        const aPriority = priorityOrder[a.priority || 'medium'] ?? 1;
        const bPriority = priorityOrder[b.priority || 'medium'] ?? 1;
        if (aPriority !== bPriority) return aPriority - bPriority;
        // Preserve original order for same priority
        return originalIndex.get(a.id) - originalIndex.get(b.id);
    });

    sortedTasks.forEach(task => {
        const el = document.createElement('div');
        el.className = `todo-item animate-slide-up`;

        el.addEventListener('animationend', () => {
            el.classList.remove('animate-slide-up');
        });

        const isRunning = task.id === state.activeTaskId && task.timeLog.some(l => l.end === null);
        if (isRunning) el.classList.add('active-running');
        else if (task.id === state.activeTaskId) el.classList.add('active-paused');

        const priority = task.priority || 'medium';
        const jsId = escapeJsArg(task.id);
        const htmlId = escapeHtml(task.id);

        el.innerHTML = `
            <div style="flex:1;">
                <div class="todo-title" data-task-id="${htmlId}" style="white-space: pre-wrap;">${escapeHtml(task.title)}</div>
                 <div class="todo-meta" style="margin-top:4px;">
                    <select class="priority-select" onchange="changeTaskPriority('${jsId}', this.value)">
                        <option value="high" ${priority === 'high' ? 'selected' : ''}>High</option>
                        <option value="medium" ${priority === 'medium' ? 'selected' : ''}>Medium</option>
                        <option value="low" ${priority === 'low' ? 'selected' : ''}>Low</option>
                    </select>
                    <span class="todo-duration" data-task-id="${htmlId}" style="font-family:monospace; color:var(--text-secondary); margin-right:10px;">
                        ${formatTime(getTaskDuration(task), state.timerRefreshRate === 1000)}
                    </span>
                    ${task.createdAt ? `<span style="font-size:0.75rem; color:var(--text-muted); display:inline-block;">Created: ${formatDate(task.createdAt)}</span>` : ''}
                </div>
                ${renderOdooBadge(task)}
            </div>
            <div class="todo-actions" style="align-self: flex-start; margin-top:2px;">
                ${isRunning
                ? `<button onclick="pauseTask('${jsId}')" class="btn btn-icon btn-action-pause" title="Pause"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg></button>`
                : `<button onclick="playTask('${jsId}')" class="btn btn-icon btn-action-play" title="Play"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg></button>`
            }
                <button onclick="openJournalModal('${jsId}')" class="btn btn-icon btn-action-journal" title="Journal" style="position: relative;">
                   <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path></svg>
                   ${task.journal && task.journal.length > 0 ? `<span class="journal-badge">${task.journal.length}</span>` : ''}
                </button>

                 <div class="task-menu-container">
                    <button onclick="toggleTaskMenu(event, '${jsId}')" class="btn btn-icon btn-action-menu" title="More Options">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <circle cx="12" cy="12" r="1"></circle>
                            <circle cx="12" cy="5" r="1"></circle>
                            <circle cx="12" cy="19" r="1"></circle>
                        </svg>
                    </button>
                    <div id="menu-${htmlId}" class="task-menu-dropdown">
                        <button onclick="openManualTimeModal('${jsId}')" class="task-menu-item">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <circle cx="12" cy="12" r="10"></circle>
                                <polyline points="12 8 12 12 16 16"></polyline>
                            </svg>
                            Add Manual Time
                        </button>
                        <button onclick="editTaskTitle('${jsId}')" class="task-menu-item">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                            Edit Name
                        </button>
                        <button onclick="stopTask('${jsId}')" class="task-menu-item">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"></polyline></svg>
                            Complete
                        </button>
                        <details class="task-menu-more">
                            <summary class="task-menu-item">
                                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 6 15 12 9 18"></polyline></svg>
                                More options
                            </summary>
                            <button onclick="openChunkTimeModal('${jsId}')" class="task-menu-item">
                                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <circle cx="6" cy="6" r="3"></circle>
                                    <circle cx="6" cy="18" r="3"></circle>
                                    <line x1="20" y1="4" x2="8.12" y2="15.88"></line>
                                    <line x1="14.47" y1="14.48" x2="20" y2="20"></line>
                                    <line x1="8.12" y1="8.12" x2="12" y2="12"></line>
                                </svg>
                                Chunk Time
                            </button>
                            ${renderOdooMenuItem(task)}
                            <button onclick="deleteTask('${jsId}')" class="task-menu-item danger">
                                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                                Delete
                            </button>
                        </details>
                    </div>
                </div>
            </div>
        `;
        todoList.appendChild(el);
    });

    window.playTask = playTask;
    window.pauseTask = pauseTask;
    window.stopTask = stopTask;
    window.deleteTask = deleteTask;
    window.openJournalModal = openJournalModal;
    window.openManualTimeModal = openManualTimeModal;
    window.openChunkTimeModal = openChunkTimeModal;
    window.closeChunkTimeModal = closeChunkTimeModal;
    window.chunkTaskTime = chunkTaskTime;
    window.toggleTaskMenu = toggleTaskMenu;
    window.editTaskTitle = editTaskTitle;
    window.changeTaskPriority = changeTaskPriority;
}

export function updateTaskDOM(taskId) {
    const task = state.tasks.find(t => t.id === taskId);
    if (!task) return;

    const durationEl = document.querySelector(`.todo-duration[data-task-id="${taskId}"]`);
    if (!durationEl) return;
    const taskEl = durationEl.closest('.todo-item');
    if (!taskEl) return;

    const isRunning = task.id === state.activeTaskId && task.timeLog.some(l => l.end === null);

    if (isRunning) {
        taskEl.classList.add('active-running');
        taskEl.classList.remove('active-paused');
    } else if (task.id === state.activeTaskId) {
        taskEl.classList.add('active-paused');
        taskEl.classList.remove('active-running');
    } else {
        taskEl.classList.remove('active-running');
        taskEl.classList.remove('active-paused');
    }

    const actionContainer = taskEl.querySelector('.todo-actions');
    const jsId = escapeJsArg(task.id);
    const btnHtml = isRunning
        ? `<button onclick="pauseTask('${jsId}')" class="btn btn-icon btn-action-pause" title="Pause"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg></button>`
        : `<button onclick="playTask('${jsId}')" class="btn btn-icon btn-action-play" title="Play"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg></button>`;

    const oldBtn = actionContainer.querySelector('.btn-action-play, .btn-action-pause');
    if (oldBtn) {
        oldBtn.outerHTML = btnHtml;
    }
}

export function updateGlobalUI(task, status) {
    const activeTaskTitleEl = document.getElementById('activeTaskTitle');
    const globalTimerEl = document.getElementById('globalTimer');
    const activeControls = document.getElementById('activeControls');

    if (!task) {
        activeTaskTitleEl.textContent = "No Task Active";
        activeTaskTitleEl.style.color = "var(--text-primary)";
        globalTimerEl.textContent = "00:00:00";
        activeControls.classList.add('hidden');
        document.title = "ChronoFlow";
        return;
    }

    activeTaskTitleEl.textContent = task.title;
    activeControls.classList.remove('hidden');

    const globalActionBtn = document.getElementById('globalActionBtn');

    if (status === 'running') {
        activeTaskTitleEl.style.color = "var(--accent-primary)";
        globalActionBtn.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>`;
        globalActionBtn.title = "Pause";
        globalActionBtn.className = "btn btn-warning btn-icon";
        globalActionBtn.onclick = () => pauseTask(task.id);
        const timeStr = formatTime(getTaskDuration(task), state.timerRefreshRate === 1000);
        document.title = `▶ ${timeStr} - ${task.title}`;
        globalTimerEl.textContent = timeStr;
    } else {
        activeTaskTitleEl.style.color = "var(--accent-warning)";
        globalActionBtn.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`;
        globalActionBtn.title = "Resume";
        globalActionBtn.className = "btn btn-primary btn-icon";
        globalActionBtn.onclick = () => playTask(task.id);
        document.title = `❚❚ ${task.title}`;
        globalTimerEl.textContent = formatTime(getTaskDuration(task), state.timerRefreshRate === 1000);
    }
}

export function startGlobalTicker() {
    if (state.timerInterval) clearInterval(state.timerInterval);

    state.timerInterval = setInterval(() => {
        if (state.activeTaskId) {
            const task = state.tasks.find(t => t.id === state.activeTaskId);
            if (task) {
                const isRunning = task.timeLog.some(l => l.end === null);
                if (isRunning) {
                    const durationMs = getTaskDuration(task);
                    const showSeconds = state.timerRefreshRate === 1000;
                    const timeStr = formatTime(durationMs, showSeconds);

                    document.getElementById('globalTimer').textContent = timeStr;
                    document.title = `▶ ${timeStr} - ${task.title}`;

                    const taskDurationEl = document.querySelector(`.todo-duration[data-task-id="${state.activeTaskId}"]`);
                    if (taskDurationEl) {
                        taskDurationEl.textContent = timeStr;
                    }
                }
            }
        }
    }, state.timerRefreshRate || 60000);
}

export function closeErrorModal() {
    document.getElementById('errorModal').classList.add('hidden');
}

export function closeConfirmModal() {
    document.getElementById('confirmModal').classList.add('hidden');
    state.pendingDeleteId = null;
}

export function toggleTaskMenu(event, taskId) {
    event.stopPropagation();
    document.querySelectorAll('.task-menu-dropdown.show').forEach(el => {
        if (el.id !== `menu-${taskId}`) {
            el.classList.remove('show');
        }
    });

    const menu = document.getElementById(`menu-${taskId}`);
    if (menu) {
        // Reopen with "More options" collapsed
        const more = menu.querySelector('.task-menu-more');
        if (more) more.open = false;
        menu.classList.toggle('show');
    }
}

export function editTaskTitle(taskId) {
    const menu = document.getElementById(`menu-${taskId}`);
    if (menu) menu.classList.remove('show');

    const titleEl = document.querySelector(`.todo-title[data-task-id="${taskId}"]`);
    if (!titleEl) return;

    const currentTitle = titleEl.innerText;
    titleEl.innerHTML = '';

    const textarea = document.createElement('textarea');
    textarea.className = 'task-title-input';
    textarea.value = currentTitle;
    textarea.onblur = () => saveTaskTitle(taskId, textarea.value);
    textarea.onkeydown = (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            textarea.blur();
        }
    };

    titleEl.appendChild(textarea);
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}

function saveTaskTitle(taskId, newTitle) {
    const task = state.tasks.find(t => t.id === taskId);
    if (!task) return;

    const trimmed = newTitle.trim();
    if (!trimmed) {
        const titleEl = document.querySelector(`.todo-title[data-task-id="${taskId}"]`);
        if (titleEl) titleEl.textContent = task.title;
        return;
    }

    task.title = trimmed;
    saveData(true);

    const titleEl = document.querySelector(`.todo-title[data-task-id="${taskId}"]`);
    if (titleEl) {
        titleEl.innerText = trimmed;
        titleEl.style.whiteSpace = 'pre-wrap';
    }

    if (state.activeTaskId === taskId) {
        updateGlobalUI(task, 'running');
    }
}

export function openManualTimeModal(taskId) {
    state.currentManualTimeTaskId = taskId;
    const task = state.tasks.find(t => t.id === taskId);
    if (!task) return;

    const menu = document.getElementById(`menu-${taskId}`);
    if (menu) menu.classList.remove('show');

    document.getElementById('manualTimeModalTitle').textContent = `Add Time to: ${task.title}`;
    document.getElementById('manualHoursInput').value = 0;
    document.getElementById('manualMinutesInput').value = 0;
    document.getElementById('manualTimeModal').classList.remove('hidden');
    document.getElementById('manualHoursInput').focus();
}

export function closeManualTimeModal() {
    document.getElementById('manualTimeModal').classList.add('hidden');
    state.currentManualTimeTaskId = null;
}

export function addManualTime() {
    if (!state.currentManualTimeTaskId) return;

    const task = state.tasks.find(t => t.id === state.currentManualTimeTaskId);
    if (!task) return;

    const hours = parseInt(document.getElementById('manualHoursInput').value) || 0;
    const minutes = parseInt(document.getElementById('manualMinutesInput').value) || 0;

    if (hours === 0 && minutes === 0) {
        showAlert('Please enter a valid duration.', { type: 'warning' });
        return;
    }

    if (hours < 0 || minutes < 0) {
        showAlert('Duration cannot be negative.', { type: 'warning' });
        return;
    }

    const durationMs = (hours * 60 * 60 * 1000) + (minutes * 60 * 1000);
    const now = new Date();
    const start = new Date(now.getTime() - durationMs);

    task.timeLog.push({
        id: crypto.randomUUID(),
        start: start.toISOString(),
        end: now.toISOString(),
        manual: true
    });

    saveData();
    const durationEl = document.querySelector(`.todo-duration[data-task-id="${state.currentManualTimeTaskId}"]`);
    if (durationEl) {
        durationEl.textContent = formatTime(getTaskDuration(task), state.timerRefreshRate === 1000);
    }

    sounds.playClick();
    closeManualTimeModal();
}

export function openChunkTimeModal(taskId) {
    const task = state.tasks.find(t => t.id === taskId);
    if (!task) return;

    const menu = document.getElementById(`menu-${taskId}`);
    if (menu) menu.classList.remove('show');

    const totalMs = getTaskDuration(task);
    if (totalMs < 60000) {
        document.getElementById('errorMessage').textContent = "This task needs at least 1 minute of tracked time before you can chunk it.";
        document.getElementById('errorModal').classList.remove('hidden');
        sounds.playError();
        return;
    }

    state.currentChunkTaskId = taskId;
    document.getElementById('chunkTimeModalTitle').textContent = `Chunk Time from: ${task.title}`;
    document.getElementById('chunkAvailableTime').textContent = `(Available: ${formatTime(totalMs, state.timerRefreshRate === 1000)})`;
    document.getElementById('chunkTaskTitleInput').value = '';
    document.getElementById('chunkTaskPriority').value = task.priority || 'medium';
    document.getElementById('chunkHoursInput').value = 0;
    document.getElementById('chunkMinutesInput').value = 0;
    document.getElementById('chunkTimeModal').classList.remove('hidden');
    document.getElementById('chunkTaskTitleInput').focus();
}

export function closeChunkTimeModal() {
    document.getElementById('chunkTimeModal').classList.add('hidden');
    state.currentChunkTaskId = null;
}

export function chunkTaskTime() {
    if (!state.currentChunkTaskId) return;

    const title = document.getElementById('chunkTaskTitleInput').value;
    const priority = document.getElementById('chunkTaskPriority').value;
    const hours = parseInt(document.getElementById('chunkHoursInput').value) || 0;
    const minutes = parseInt(document.getElementById('chunkMinutesInput').value) || 0;

    if (hours < 0 || minutes < 0) {
        showAlert('Duration cannot be negative.', { type: 'warning' });
        return;
    }

    const durationMs = (hours * 60 * 60 * 1000) + (minutes * 60 * 1000);
    const result = chunkTimeFromTask(state.currentChunkTaskId, title, priority, durationMs);
    if (!result.ok) {
        showAlert(result.error, { type: 'warning', title: 'Cannot chunk time' });
        return;
    }

    sounds.playClick();
    closeChunkTimeModal();
}

// Attach outside clicks to menu closer
document.addEventListener('click', (event) => {
    if (!event.target.closest('.task-menu-container')) {
        document.querySelectorAll('.task-menu-dropdown.show').forEach(el => {
            el.classList.remove('show');
        });
    }
});
