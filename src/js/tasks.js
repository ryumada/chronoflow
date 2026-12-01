/**
 * @file tasks.js
 * @description Core business logic for tasks
 * @requires state, audio, persistence, ui, history, utils, odoo, dialog
 */
import { state } from './state.js';
import { sounds } from './audio.js';
import { saveData } from './persistence.js';
import { renderTasks, updateGlobalUI, updateTaskDOM, closeErrorModal, closeConfirmModal } from './ui.js';
import { renderHistory } from './history.js';
import { getTaskDuration, formatTime } from './utils.js';
import { getServerFingerprint } from './odoo.js';
import { showAlert } from './dialog.js';

export function addTask(title, priority = 'medium') {
    if (!title.trim()) return;
    const newTask = {
        id: crypto.randomUUID(),
        title: title,
        priority: priority,
        timeLog: [],
        journal: [],
        createdAt: new Date().toISOString()
    };
    state.tasks.unshift(newTask); // Add to top
    saveData();
    document.getElementById('newTaskInput').value = '';
    renderTasks(newTask.id);
}

export function startTask(id) {
    if (state.activeTaskId === id) return;

    if (state.activeTaskId) {
        pauseTask(state.activeTaskId);
    }

    state.activeTaskId = id;
    const task = state.tasks.find(t => t.id === id);
    if (!task) return;

    task.timeLog.push({ start: new Date().toISOString(), end: null });

    sounds.playStart();
    updateGlobalUI(task, 'running');
    saveData();
    renderTasks();
}

export function playTask(id) {
    if (state.activeTaskId && state.activeTaskId !== id) {
        pauseTask(state.activeTaskId);
    }

    const task = state.tasks.find(t => t.id === id);
    if (!task) return;

    task.timeLog.push({
        id: crypto.randomUUID(),
        start: new Date().toISOString(),
        end: null
    });

    state.activeTaskId = id;
    sounds.playStart();
    saveData();
    updateGlobalUI(task, 'running');
    updateTaskDOM(id);
}

export function pauseTask(id) {
    const task = state.tasks.find(t => t.id === id);
    if (!task) return;

    const activeLog = task.timeLog.find(l => l.end === null);
    if (activeLog) {
        activeLog.end = new Date().toISOString();
    }

    sounds.playStop();
    saveData();
    updateGlobalUI(task, 'paused');
    updateTaskDOM(id);
}

const completingTaskIds = new Set();

export function stopTask(id) {
    if (completingTaskIds.has(id)) return;

    const taskIndex = state.tasks.findIndex(t => t.id === id);
    if (taskIndex === -1) return;

    const task = state.tasks[taskIndex];

    if (!task.timeLog || task.timeLog.length === 0) {
        document.getElementById('errorMessage').textContent = "This task hasn't been started. You should start tracking time before completing it.";
        document.getElementById('errorModal').classList.remove('hidden');
        sounds.playError();
        return;
    }

    completingTaskIds.add(id);

    const menu = document.getElementById(`menu-${id}`);
    if (menu) menu.classList.remove('show');

    const activeLog = task.timeLog.find(l => l.end === null);
    if (activeLog) {
        activeLog.end = new Date().toISOString();
    }

    task.completedAt = new Date().toISOString();

    const taskEl = document.querySelector(`.todo-item button[onclick="stopTask('${id}')"]`);
    if (taskEl) {
        taskEl.disabled = true;
    }
    const parentTaskEl = taskEl ? taskEl.closest('.todo-item') : null;

    if (parentTaskEl) {
        parentTaskEl.classList.add('animate-slide-out');
        sounds.playComplete();
        setTimeout(() => {
            try {
                state.tasks = state.tasks.filter(t => t.id !== id);
                if (!state.history.some(t => t.id === id)) {
                    state.history.unshift(task);
                }

                if (state.activeTaskId === id) {
                    state.activeTaskId = null;
                    updateGlobalUI(null, 'idle');
                }

                saveData();
            } finally {
                completingTaskIds.delete(id);
            }
        }, 300);
    } else {
        try {
            state.tasks.splice(taskIndex, 1);
            if (!state.history.some(t => t.id === id)) {
                state.history.unshift(task);
            }

            if (state.activeTaskId === id) {
                state.activeTaskId = null;
                updateGlobalUI(null, 'idle');
            }

            saveData();
        } finally {
            completingTaskIds.delete(id);
        }
    }
}

export function deleteTask(id) {
    const task = state.tasks.find(t => t.id === id) || state.history.find(t => t.id === id);
    if (!task) return;

    const hasJournal = task.journal && task.journal.length > 0;
    const hasTimeLogs = task.timeLog && task.timeLog.length > 0;

    const odooLines = Object.keys(task.odoo?.lines || {}).length;

    if (hasJournal || hasTimeLogs || odooLines) {
        sounds.playWarning();
        state.pendingDeleteId = id;

        const modalBody = document.querySelector('#confirmModal .modal-body p');
        if (hasJournal && hasTimeLogs) {
            modalBody.textContent = "This task has journal entries and time logs associated with it.";
        } else if (hasJournal) {
            modalBody.textContent = "This task has journal entries associated with it.";
        } else if (hasTimeLogs) {
            modalBody.textContent = "This task has time logs recorded.";
        } else {
            modalBody.textContent = "This task was synced to Odoo.";
        }
        if (odooLines) {
            modalBody.textContent += ` ${odooLines} Odoo timesheet line(s) will remain in Odoo.`;
        }

        document.getElementById('confirmModal').classList.remove('hidden');
        return;
    }

    performDelete(id);
}

export function changeTaskPriority(id, priority) {
    const task = state.tasks.find(t => t.id === id);
    if (!task) return;
    task.priority = priority;
    saveData();
    renderTasks();
}

const findAnyTask = (id) =>
    state.tasks.find(t => t.id === id) || state.history.find(t => t.id === id);

export function linkOdooTask(id, { projectId, taskId, label }) {
    const task = findAnyTask(id);
    const server = getServerFingerprint();
    if (!task || !server) return false;

    // Line IDs are only meaningful in the database that issued them.
    const lines = task.odoo?.server === server ? task.odoo.lines || {} : {};
    task.odoo = { server, projectId, taskId, label, lines };
    saveData();
    return true;
}

/** Drops the link but keeps line IDs, so relinking updates them instead of duplicating. */
export function unlinkOdooTask(id) {
    const task = findAnyTask(id);
    if (!task?.odoo) return false;

    const { server, lines } = task.odoo;
    task.odoo = { server, lines };
    saveData();
    return true;
}

/**
 * Carves `chunkMs` milliseconds from the end of `timeLog` while preserving
 * an active running log if the task was running.
 */
export function splitTimeLogs(timeLog, chunkMs, nowMs = Date.now()) {
    const wasRunning = timeLog.some(l => l.end === null);
    let remainingToCarve = chunkMs;
    const chunkedLogs = [];
    const remainingReversed = [];

    for (let i = timeLog.length - 1; i >= 0; i--) {
        const log = timeLog[i];
        if (remainingToCarve <= 0) {
            remainingReversed.push(log);
            continue;
        }

        const logStart = new Date(log.start).getTime();
        const logEnd = log.end ? new Date(log.end).getTime() : nowMs;
        const logDur = Math.max(0, logEnd - logStart);

        if (logDur <= 0) continue;

        if (remainingToCarve >= logDur) {
            chunkedLogs.push({
                id: crypto.randomUUID(),
                start: new Date(logStart).toISOString(),
                end: new Date(logEnd).toISOString(),
                ...(log.manual ? { manual: true } : {})
            });
            remainingToCarve -= logDur;
        } else {
            const splitPoint = logEnd - remainingToCarve;
            chunkedLogs.push({
                id: crypto.randomUUID(),
                start: new Date(splitPoint).toISOString(),
                end: new Date(logEnd).toISOString(),
                ...(log.manual ? { manual: true } : {})
            });
            remainingReversed.push({
                ...log,
                start: new Date(logStart).toISOString(),
                end: new Date(splitPoint).toISOString()
            });
            remainingToCarve = 0;
        }
    }

    const remainingLogs = remainingReversed.reverse();
    if (wasRunning) {
        remainingLogs.push({
            id: crypto.randomUUID(),
            start: new Date(nowMs).toISOString(),
            end: null
        });
    }

    return {
        remainingLogs,
        chunkedLogs: chunkedLogs.reverse(),
        wasRunning
    };
}

export function chunkTimeFromTask(sourceTaskId, newTitle, priority = 'medium', durationMs) {
    const task = state.tasks.find(t => t.id === sourceTaskId);
    if (!task) return { ok: false, error: 'Source task not found.' };

    const trimmedTitle = (newTitle || '').trim();
    if (!trimmedTitle) {
        return { ok: false, error: 'Please enter a name for the new task.' };
    }

    if (!durationMs || durationMs <= 0) {
        return { ok: false, error: 'Please enter a valid duration.' };
    }

    const nowMs = Date.now();
    const totalDuration = task.timeLog.reduce((total, log) => {
        const start = new Date(log.start).getTime();
        const end = log.end ? new Date(log.end).getTime() : nowMs;
        return total + Math.max(0, end - start);
    }, 0);

    if (durationMs > totalDuration) {
        return { ok: false, error: 'Chunk duration cannot exceed the task\'s total tracked time.' };
    }

    const { remainingLogs, chunkedLogs, wasRunning } = splitTimeLogs(task.timeLog, durationMs, nowMs);
    task.timeLog = remainingLogs;

    const newTask = {
        id: crypto.randomUUID(),
        title: trimmedTitle,
        priority: priority || 'medium',
        timeLog: chunkedLogs,
        journal: [],
        createdAt: new Date(nowMs).toISOString()
    };

    if (task.odoo?.taskId) {
        const { server, projectId, taskId, label } = task.odoo;
        newTask.odoo = { server, projectId, taskId, label, lines: {} };
    }

    state.tasks.unshift(newTask);

    if (wasRunning && state.activeTaskId === task.id) {
        updateGlobalUI(task, 'running');
    }

    saveData();
    return { ok: true, newTask };
}

export function performDelete(id) {
    if (state.activeTaskId === id) {
        state.activeTaskId = null;
        updateGlobalUI(null, 'idle');
    }

    let isTodo = false;
    if (state.tasks.find(t => t.id === id)) {
        isTodo = true;
        state.tasks = state.tasks.filter(t => t.id !== id);
    } else {
        state.history = state.history.filter(t => t.id !== id);
    }

    if (isTodo) {
        saveData(false);
    } else {
        saveData(true);
        const activeTab = document.querySelector('.tab-btn.active');
        if (activeTab) renderHistory(activeTab.dataset.view);
    }

    sounds.playCleanup();
    closeConfirmModal();
}

export function createTasksReportString() {
    let report = `# ChronoFlow Tasks List\nGenerated: ${new Date().toLocaleString()}\n\n`;

    if (state.tasks.length === 0) {
        return report + "No active tasks.";
    }

    report += `## Tasks (${state.tasks.length} active)\n\n`;

    state.tasks.forEach(task => {
        const priorityStr = task.priority ? `[${task.priority.charAt(0).toUpperCase() + task.priority.slice(1)}] ` : '';
        const duration = getTaskDuration(task);
        const durationStr = formatTime(duration, state.timerRefreshRate === 1000);

        report += `- **${priorityStr}${task.title}**: ${durationStr}\n`;
        if (task.journal && task.journal.length > 0) {
            task.journal.forEach(entry => {
                report += `  - *${entry.title || 'Note'}*: ${entry.content}\n`;
            });
        }
    });

    return report;
}

export function generateTasksReport() {
    const report = createTasksReportString();
    const blob = new Blob([report], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ChronoFlow_Tasks_${new Date().toISOString().split('T')[0]}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

export function copyTasksToClipboard() {
    const report = createTasksReportString();
    navigator.clipboard.writeText(report).then(() => {
        const btn = document.getElementById('copyTasksBtn');
        if (!btn) return;
        const originalHtml = btn.innerHTML;
        // Show Checkmark
        btn.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
        setTimeout(() => {
            btn.innerHTML = originalHtml;
        }, 2000);
    }).catch(err => {
        console.error('Failed to copy tasks: ', err);
        showAlert('Failed to copy tasks to clipboard', { type: 'error', title: 'Copy failed' });
    });
}
