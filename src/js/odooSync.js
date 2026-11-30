/**
 * @file odooSync.js
 * @description Turns tracked time into per-day Odoo timesheet lines, diffs and applies them
 * @requires odoo, persistence
 */
import { createLine, writeLine, unlinkLine } from './odoo.js';
import { saveData } from './persistence.js';

export function localDateKey(date) {
    const d = new Date(date);
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${month}-${day}`;
}

/** Sums tracked milliseconds per local calendar day, splitting segments at midnight. */
export function splitByLocalDay(timeLog, nowMs = Date.now()) {
    const days = {};
    for (const log of timeLog || []) {
        let cursor = new Date(log.start).getTime();
        const end = log.end ? new Date(log.end).getTime() : nowMs;

        while (cursor < end) {
            const d = new Date(cursor);
            const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
            const sliceEnd = Math.min(end, midnight);
            const key = localDateKey(cursor);
            days[key] = (days[key] || 0) + (sliceEnd - cursor);
            cursor = sliceEnd;
        }
    }
    return days;
}

export function computeDayLines(task, roundSubMinute) {
    const lines = {};
    for (const [date, ms] of Object.entries(splitByLocalDay(task.timeLog))) {
        let minutes = Math.round(ms / 60000);
        if (minutes === 0) {
            if (!roundSubMinute) continue;
            minutes = 1;
        }
        lines[date] = { minutes, name: task.title };
    }
    return lines;
}

const isLinked = (task, fingerprint) =>
    Boolean(fingerprint && task.odoo?.taskId && task.odoo.server === fingerprint);

const lineMatches = (stored, computed, odooTaskId) =>
    stored.minutes === computed.minutes &&
    stored.name === computed.name &&
    stored.taskId === odooTaskId;

export function getSyncStatus(task, fingerprint, roundSubMinute) {
    if (!isLinked(task, fingerprint)) return 'unlinked';

    const stored = task.odoo.lines || {};
    const storedDates = Object.keys(stored);
    if (storedDates.length === 0) return 'linked';

    const computed = computeDayLines(task, roundSubMinute);
    const same = storedDates.length === Object.keys(computed).length &&
        storedDates.every(date => computed[date] && lineMatches(stored[date], computed[date], task.odoo.taskId));
    return same ? 'synced' : 'changed';
}

/** Stored Odoo line IDs of linked tasks, for the existence check before planning. */
export function collectStoredLineIds(tasks, fingerprint) {
    return tasks
        .filter(task => isLinked(task, fingerprint))
        .flatMap(task => Object.values(task.odoo.lines || {}).map(line => line.id));
}

export function buildSyncPlan(tasks, fingerprint, roundSubMinute, existingIds) {
    const rows = [];

    for (const task of tasks) {
        const computed = computeDayLines(task, roundSubMinute);

        if (!isLinked(task, fingerprint)) {
            for (const date of Object.keys(computed).sort()) {
                rows.push({ taskId: task.id, date, op: 'unlinked', ...computed[date], lineId: null });
            }
            continue;
        }

        const stored = task.odoo.lines || {};
        const dates = [...new Set([...Object.keys(computed), ...Object.keys(stored)])].sort();

        for (const date of dates) {
            const next = computed[date];
            const prev = stored[date];
            const row = {
                taskId: task.id,
                date,
                minutes: next ? next.minutes : 0,
                name: next ? next.name : prev.name,
                lineId: prev ? prev.id : null
            };

            if (!prev) {
                row.op = 'create';
            } else if (!existingIds.has(prev.id)) {
                // resolution: 'recreate' | 'forget', chosen by the user
                row.op = 'missing';
                row.confirmed = false;
                row.resolution = null;
            } else if (!next) {
                row.op = 'unlink';
                row.confirmed = false;
            } else {
                row.op = lineMatches(prev, next, task.odoo.taskId) ? 'skip' : 'write';
            }
            rows.push(row);
        }
    }
    return rows;
}

/** The RPC action a row needs, or null when nothing may happen (not confirmed). */
function resolveAction(row) {
    if (row.op === 'create' || row.op === 'write') return row.op;
    if (row.op === 'unlink') return row.confirmed ? 'unlink' : null;
    if (row.op === 'missing') {
        if (row.resolution === 'forget') return 'forget';
        // A day with no tracked time left has nothing to recreate.
        if (row.resolution === 'recreate' && row.minutes > 0) return 'create';
    }
    return null;
}

/**
 * Runs the plan one line at a time and persists after every success,
 * so a failure midway never loses the IDs already written to Odoo.
 */
export async function applySyncPlan(rows, tasksById, onProgress = () => {}) {
    for (const row of rows) {
        const action = resolveAction(row);
        if (!action) continue;

        try {
            const task = tasksById.get(row.taskId);
            const { projectId, taskId } = task.odoo;
            const lines = task.odoo.lines || (task.odoo.lines = {});
            const vals = {
                name: row.name,
                unit_amount: row.minutes / 60,
                project_id: projectId,
                task_id: taskId
            };
            let id = row.lineId;

            if (action === 'create') {
                id = await createLine({ date: row.date, ...vals });
            } else if (action === 'write') {
                await writeLine(id, { date: row.date, ...vals });
            } else if (action === 'unlink') {
                await unlinkLine(id);
            }

            if (action === 'create' || action === 'write') {
                lines[row.date] = {
                    id,
                    taskId,
                    minutes: row.minutes,
                    name: row.name,
                    syncedAt: new Date().toISOString()
                };
            } else {
                delete lines[row.date];
            }

            saveData();
            onProgress(row, 'ok');
        } catch (err) {
            onProgress(row, 'error', err.message);
        }
    }
}
