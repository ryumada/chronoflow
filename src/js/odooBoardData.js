/**
 * @file odooBoardData.js
 * @description Board grouping, field diffs, conflict-safe saving and description-to-text
 * @requires odoo
 */
import { writeTask, getTaskWriteDate } from './odoo.js';

const stageIdOf = (task) => (task.stage_id ? task.stage_id[0] : false);

const compareCards = (a, b) =>
    String(b.priority || '0').localeCompare(String(a.priority || '0')) ||
    a.sequence - b.sequence ||
    b.id - a.id;

/**
 * Columns in stage order. `pending` maps a task id to its unsaved stage id.
 * Tasks whose stage is not part of the project get a trailing "No stage" column.
 */
export function groupByStage(stages, tasks, pending = new Map()) {
    const columns = stages.map(stage => ({ stage, tasks: [] }));
    const byId = new Map(columns.map(column => [column.stage.id, column]));
    const orphans = { stage: { id: false, name: 'No stage', fold: false }, tasks: [] };

    for (const task of tasks) {
        const moved = pending.has(task.id);
        const stageId = moved ? pending.get(task.id) : stageIdOf(task);
        (byId.get(stageId) || orphans).tasks.push({ ...task, pending: moved });
    }
    for (const column of [...columns, orphans]) column.tasks.sort(compareCards);

    return orphans.tasks.length ? [...columns, orphans] : columns;
}

const sameIds = (a, b) => {
    const left = new Set(a);
    const right = new Set(b);
    return left.size === right.size && [...left].every(id => right.has(id));
};

/**
 * Only the fields that changed, in Odoo write format. `edited` may hold
 * name, stageId, deadline, tagIds, userIds, sequence and priority. The description is never written.
 */
export function diffTask(original, edited) {
    const vals = {};

    if (edited.name !== undefined) {
        const name = String(edited.name).trim();
        if (!name) throw new Error('Task name is required.');
        if (name !== original.name) vals.name = name;
    }
    if (edited.stageId !== undefined && edited.stageId !== stageIdOf(original)) {
        vals.stage_id = edited.stageId;
    }
    if (edited.deadline !== undefined && (edited.deadline || false) !== (original.date_deadline || false)) {
        vals.date_deadline = edited.deadline || false;
    }
    if (edited.tagIds !== undefined && !sameIds(edited.tagIds, original.tag_ids)) {
        vals.tag_ids = [[6, 0, [...edited.tagIds]]];
    }
    if (edited.userIds !== undefined && !sameIds(edited.userIds, original.user_ids)) {
        vals.user_ids = [[6, 0, [...edited.userIds]]];
    }
    if (edited.priority !== undefined && edited.priority !== (original.priority || '0')) {
        vals.priority = edited.priority;
    }
    if (edited.sequence !== undefined) {
        const text = String(edited.sequence).trim();
        if (!/^-?\d+$/.test(text)) throw new Error('Sequence must be a whole number.');
        if (Number(text) !== original.sequence) vals.sequence = Number(text);
    }
    return vals;
}

/**
 * Writes `[{ id, writeDate, vals }]` one task at a time. A task changed in Odoo since it
 * was loaded is left alone. Reports 'ok', 'conflict' or 'error' per task and carries on.
 */
export async function saveChanges(changes, onResult = () => {}) {
    for (const change of changes) {
        try {
            if (await getTaskWriteDate(change.id) !== change.writeDate) {
                onResult(change, 'conflict', 'Changed in Odoo, reload');
                continue;
            }
            await writeTask(change.id, change.vals);
            onResult(change, 'ok');
        } catch (err) {
            onResult(change, 'error', err.message);
        }
    }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntity(match, entity) {
    if (entity[0] !== '#') return ENTITIES[entity.toLowerCase()] ?? match;
    const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code <= 0x10FFFF ? String.fromCodePoint(code) : match;
}

export const decodeEntities = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, decodeEntity);

/** Plain text of an Odoo HTML description. Insert the result with textContent only. */
export function htmlToText(html) {
    const stripped = String(html || '')
        // Source line breaks mean nothing in HTML, except inside <pre>.
        .split(/(<pre[\s\S]*?<\/pre>)/i)
        .map((part, i) => (i % 2 ? part : part.replace(/\s+/g, ' ')))
        .join('')
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<li[^>]*>/gi, '• ')
        .replace(/<\/(p|div|li|ul|ol|h[1-6]|tr|table|blockquote|pre)>/gi, '\n')
        .replace(/<[^>]*>/g, '');

    return decodeEntities(stripped)
        .replace(/[ \t]*\n[ \t]*/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}
