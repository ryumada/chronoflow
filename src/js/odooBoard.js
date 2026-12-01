/**
 * @file odooBoard.js
 * @description Odoo task board (drag between stages) and task edit window
 * @requires state, odoo, odooBoardData, odooSync, odooChatterUI, persistence, audio, dialog, loader
 */
import { state } from './state.js';
import {
    BOARD_LIMIT, getOdooConfig, getServerFingerprint, getUserLang, listProjects, listStages,
    listBoardTasks, readTask, listTags, listUsers
} from './odoo.js';
import { groupByStage, diffTask, saveChanges, htmlToText } from './odooBoardData.js';
import { localDateKey } from './odooSync.js';
import { openChatter, resetChatter, isChatterBusy, isChatterDirty, initOdooChatter } from './odooChatterUI.js';
import { saveData } from './persistence.js';
import { sounds } from './audio.js';
import { showConfirm } from './dialog.js';
import { showLoading } from './loader.js';

const PROJECT_KEY = 'chrono_odoo_board_project';

const $ = (id) => document.getElementById(id);

function el(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

const isOpen = (id) => Boolean($(id) && !$(id).classList.contains('hidden'));
const stageIdOf = (task) => (task.stage_id ? task.stage_id[0] : false);
const names = (ids, lookup) => ids.map(id => lookup.get(id)).filter(Boolean);
const toNameMap = (records) => new Map(records.map(r => [r.id, r.name]));

/* ---------- Board ---------- */

const board = {
    projectId: null,
    mine: true,
    lang: null,
    stages: [],
    tasks: [],
    tags: new Map(),
    users: new Map()
};
let pending = new Map(); // Odoo task id -> unsaved stage id
let failures = new Map(); // Odoo task id -> why its last save failed
let expanded = new Set(); // folded stages the user opened
let draggedId = null;
let boardSeq = 0;
let saving = false;

function setNotice(message, isError = false) {
    const notice = $('odooBoardNotice');
    notice.textContent = message;
    notice.className = isError ? 'odoo-note is-error' : 'odoo-note';
}

/** Call only when moves are pending: with nothing to lose, callers carry on at once. */
const confirmDiscard = () => showConfirm(`Discard ${pending.size} unsaved change(s)?`,
    { title: 'Unsaved moves', confirmLabel: 'Discard' });

export async function openOdooBoard() {
    if (!getOdooConfig()) return;
    const seq = ++boardSeq;
    pending = new Map();
    failures = new Map();
    board.stages = [];
    board.tasks = [];
    board.mine = true;
    $('odooBoardMine').checked = true;
    $('odooBoardModal').classList.remove('hidden');
    renderBoard();
    setNotice('');
    showLoading($('odooBoardNotice'), 'Loading...', '2rem');

    try {
        const lang = await getUserLang();
        const [projects, tags, users] = await Promise.all([listProjects(), listTags(lang), listUsers()]);
        if (seq !== boardSeq) return;

        board.lang = lang;
        board.tags = toNameMap(tags);
        board.users = toNameMap(users);

        const select = $('odooBoardProject');
        select.innerHTML = '';
        for (const project of [{ id: '', name: 'Choose a project' }, ...projects]) {
            const option = el('option', '', project.name);
            option.value = String(project.id);
            select.appendChild(option);
        }
        const remembered = localStorage.getItem(PROJECT_KEY);
        board.projectId = projects.some(p => String(p.id) === remembered) ? Number(remembered) : null;
        select.value = board.projectId ? String(board.projectId) : '';
        await loadBoard();
    } catch (err) {
        if (seq === boardSeq) setNotice(err.message, true);
    }
}

/** Reloads from Odoo. Unsaved moves are dropped: callers confirm that first. */
export async function loadBoard() {
    const seq = ++boardSeq;
    pending = new Map();
    failures = new Map();
    board.stages = [];
    board.tasks = [];
    renderBoard();
    if (!board.projectId) {
        setNotice('Choose a project.');
        return;
    }
    setNotice('');
    showLoading($('odooBoardNotice'), 'Loading...', '2rem');

    try {
        const [stages, tasks] = await Promise.all([
            listStages(board.projectId, board.lang),
            listBoardTasks(board.projectId, board.mine, board.lang)
        ]);
        if (seq !== boardSeq) return;

        board.stages = stages;
        board.tasks = tasks.slice(0, BOARD_LIMIT);
        expanded = new Set();
        renderBoard();
        if (tasks.length > BOARD_LIMIT) setNotice(`Showing the first ${BOARD_LIMIT} tasks only.`);
        else if (tasks.length === 0) setNotice(board.mine ? 'No tasks assigned to you. Try turning off "My tasks".' : 'No tasks.');
        else setNotice('');
    } catch (err) {
        if (seq === boardSeq) setNotice(err.message, true);
    }
}

function renderCard(task) {
    const card = el('div', 'odoo-task-card');
    if (task.pending) card.classList.add('is-pending');
    card.draggable = true;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');

    card.appendChild(el('span', 'odoo-task-name', task.priority > '0' ? `★ ${task.name}` : task.name));

    const meta = el('div', 'odoo-task-meta');
    if (task.date_deadline) {
        const overdue = task.date_deadline < localDateKey(new Date());
        meta.appendChild(el('span', overdue ? 'odoo-deadline is-overdue' : 'odoo-deadline', task.date_deadline));
    }
    for (const tag of names(task.tag_ids, board.tags)) meta.appendChild(el('span', 'odoo-tag', tag));
    const assignees = names(task.user_ids, board.users).join(', ');
    if (assignees) meta.appendChild(el('span', '', assignees));
    meta.appendChild(el('span', 'odoo-seq', `#${task.sequence}`));
    card.appendChild(meta);

    if (failures.has(task.id)) card.appendChild(el('span', 'odoo-note is-error', failures.get(task.id)));

    card.addEventListener('click', () => openOdooEditor(task.id));
    card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openOdooEditor(task.id);
        }
    });
    card.addEventListener('dragstart', (e) => {
        draggedId = task.id;
        e.dataTransfer?.setData('text/plain', String(task.id)); // Firefox needs data to start a drag
    });
    card.addEventListener('dragend', () => { draggedId = null; });
    return card;
}

function renderColumn({ stage, tasks }) {
    const collapsed = stage.fold && !expanded.has(stage.id);
    const column = el('section', collapsed ? 'odoo-column is-folded' : 'odoo-column');

    const header = el('button', 'odoo-column-header');
    header.type = 'button';
    header.appendChild(el('span', '', stage.name));
    header.appendChild(el('span', 'badge', String(tasks.length)));
    if (stage.fold) {
        header.addEventListener('click', () => {
            if (expanded.has(stage.id)) expanded.delete(stage.id);
            else expanded.add(stage.id);
            renderBoard();
        });
    }
    column.appendChild(header);
    if (!collapsed) tasks.forEach(task => column.appendChild(renderCard(task)));

    // "No stage" is not a place to drop a task.
    if (stage.id !== false) {
        column.addEventListener('dragover', (e) => {
            if (draggedId !== null) e.preventDefault();
        });
        column.addEventListener('drop', (e) => {
            e.preventDefault();
            if (draggedId !== null) moveTask(draggedId, stage.id);
            draggedId = null;
        });
    }
    return column;
}

function renderBoard() {
    const columns = $('odooBoardColumns');
    columns.innerHTML = '';
    for (const column of groupByStage(board.stages, board.tasks, pending)) {
        columns.appendChild(renderColumn(column));
    }
    $('odooBoardPending').classList.toggle('hidden', pending.size === 0);
    $('odooBoardPendingText').textContent = `${pending.size} unsaved change(s)`;
}

/** A move stays local until Save. */
export function moveTask(taskId, stageId) {
    const task = board.tasks.find(t => t.id === taskId);
    if (!task || saving) return;

    if (stageId === stageIdOf(task)) pending.delete(taskId);
    else pending.set(taskId, stageId);
    failures.delete(taskId);
    renderBoard();
}

export function discardPending() {
    if (saving) return;
    pending = new Map();
    failures = new Map();
    renderBoard();
}

export async function savePending() {
    if (saving || pending.size === 0) return;
    saving = true;
    $('odooBoardSaveBtn').disabled = true;

    const changes = [...pending].map(([id, stageId]) => {
        const task = board.tasks.find(t => t.id === id);
        return { id, name: task.name, writeDate: task.write_date, vals: { stage_id: stageId } };
    });
    const failed = [];
    try {
        await saveChanges(changes, (change, result, message) => {
            if (result !== 'ok') failed.push({ ...change, message });
        });
        // Show what Odoo really holds now, then say which moves did not happen.
        await loadBoard();
    } finally {
        saving = false;
        $('odooBoardSaveBtn').disabled = false;
    }

    if (failed.length) {
        failures = new Map(failed.map(f => [f.id, f.message]));
        renderBoard();
        setNotice(`Not saved: ${failed.map(f => `${f.name} (${f.message})`).join('; ')}`, true);
        sounds.playError();
    } else {
        sounds.playSuccess();
    }
}

export async function closeOdooBoard() {
    if (saving || (pending.size && !(await confirmDiscard()))) return;
    boardSeq += 1;
    pending = new Map();
    $('odooBoardModal')?.classList.add('hidden');
}

async function changeProject() {
    const select = $('odooBoardProject');
    const chosen = select.value;
    if (saving || (pending.size && !(await confirmDiscard()))) {
        select.value = board.projectId ? String(board.projectId) : '';
        return;
    }
    board.projectId = Number(chosen) || null;
    if (board.projectId) localStorage.setItem(PROJECT_KEY, String(board.projectId));
    loadBoard();
}

async function changeMine() {
    const box = $('odooBoardMine');
    const mine = box.checked;
    if (saving || (pending.size && !(await confirmDiscard()))) {
        box.checked = board.mine;
        return;
    }
    board.mine = mine;
    loadBoard();
}

async function refreshBoard() {
    if (saving || (pending.size && !(await confirmDiscard()))) return;
    loadBoard();
}

/* ---------- Edit window ---------- */

let editor = null; // { task, stageId, tagIds, userIds }
let editorSeq = 0;
let editorSaving = false;

export async function openOdooEditor(taskId) {
    if (!getOdooConfig() || editorSaving || saving) return;
    document.querySelectorAll('.task-menu-dropdown.show').forEach(menu => menu.classList.remove('show'));

    const id = Number(taskId);
    const seq = ++editorSeq;
    editor = null;
    resetChatter();
    $('odooEditorForm').classList.add('hidden');
    showLoading($('odooEditError'), 'Loading...', '2rem');
    $('odooEditSaveBtn').disabled = true;
    $('odooEditorModal').classList.remove('hidden');

    try {
        const lang = await getUserLang();
        const [task, tags, users] = await Promise.all([readTask(id, lang), listTags(lang), listUsers()]);
        if (!task) throw new Error('This task no longer exists in Odoo.');
        const stages = task.project_id ? await listStages(task.project_id[0], lang) : [];
        if (seq !== editorSeq) return;

        editor = {
            task,
            // An unsaved move on the board is part of what the user is editing.
            stageId: pending.has(id) ? pending.get(id) : stageIdOf(task),
            tagIds: new Set(task.tag_ids),
            userIds: new Set(task.user_ids)
        };
        fillEditor(stages, tags, users);
        $('odooEditorForm').classList.remove('hidden');
        $('odooEditError').textContent = '';
        $('odooEditSaveBtn').disabled = false;
        await openChatter(id, lang); // reports its own errors
    } catch (err) {
        if (seq === editorSeq) $('odooEditError').textContent = err.message;
    }
}

function fillStages(stages) {
    const flow = $('odooEditStages');
    flow.innerHTML = '';
    for (const stage of stages) {
        const step = el('button', stage.id === editor.stageId ? 'odoo-step is-current' : 'odoo-step', stage.name);
        step.type = 'button';
        step.setAttribute('aria-pressed', String(stage.id === editor.stageId));
        step.addEventListener('click', () => {
            editor.stageId = stage.id;
            fillStages(stages);
        });
        flow.appendChild(step);
    }
}

function fillChecklist(listId, filterId, records, selected) {
    const list = $(listId);
    list.innerHTML = '';

    // Keep ids we have no name for (archived or external users) visible, so nothing is dropped silently.
    const known = new Set(records.map(r => r.id));
    const unknown = [...selected].filter(id => !known.has(id)).map(id => ({ id, name: `Unknown (#${id})` }));
    const ordered = [...records, ...unknown].sort((a, b) => selected.has(b.id) - selected.has(a.id));

    const rows = ordered.map(record => {
        const row = el('label', 'odoo-check');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = selected.has(record.id);
        box.addEventListener('change', () => {
            if (box.checked) selected.add(record.id);
            else selected.delete(record.id);
        });
        row.appendChild(box);
        row.appendChild(el('span', '', record.name));
        list.appendChild(row);
        return [row, record.name.toLowerCase()];
    });

    const filter = $(filterId);
    filter.value = '';
    filter.oninput = () => {
        const query = filter.value.trim().toLowerCase();
        rows.forEach(([row, name]) => row.classList.toggle('hidden', !name.includes(query)));
    };
}

function fillEditor(stages, tags, users) {
    const { task } = editor;
    $('odooEditName').value = task.name;
    $('odooEditPriority').checked = task.priority > '0';
    $('odooEditDeadline').value = task.date_deadline || '';
    $('odooEditSequence').value = String(task.sequence);
    fillStages(stages);
    fillChecklist('odooEditTags', 'odooEditTagFilter', tags, editor.tagIds);
    fillChecklist('odooEditUsers', 'odooEditUserFilter', users, editor.userIds);

    // Odoo HTML is never rendered here, only its text.
    $('odooEditDescription').textContent = htmlToText(task.description) || 'No description.';
    $('odooEditOpenLink').href = `${getOdooConfig().url}/web#id=${task.id}&model=project.task&view_type=form`;
}

export function setDeadlineToday() {
    $('odooEditDeadline').value = localDateKey(new Date());
}

// Some Odoo modules add higher levels: a toggle left on keeps the task's own level.
function priorityFromToggle() {
    if (!$('odooEditPriority').checked) return '0';
    return editor.task.priority > '0' ? editor.task.priority : '1';
}

/** The changed fields, or throws with a message for the user. */
function editorChanges() {
    // A half-typed date or number reads as empty, which would silently clear the field.
    if ($('odooEditDeadline').validity?.badInput) throw new Error('Enter a complete deadline date.');
    if ($('odooEditSequence').validity?.badInput) throw new Error('Sequence must be a whole number.');

    return diffTask(editor.task, {
        name: $('odooEditName').value,
        stageId: editor.stageId,
        deadline: $('odooEditDeadline').value,
        tagIds: [...editor.tagIds],
        userIds: [...editor.userIds],
        sequence: $('odooEditSequence').value,
        priority: priorityFromToggle()
    });
}

function hideEditor() {
    editorSeq += 1;
    editor = null;
    resetChatter();
    $('odooEditorModal')?.classList.add('hidden');
}

export async function closeOdooEditor() {
    if (editorSaving || isChatterBusy()) return;
    if (editor) {
        let dirty = true;
        try {
            dirty = Object.keys(editorChanges()).length > 0 || isChatterDirty();
        } catch {
            // invalid input is still unsaved input
        }
        if (dirty) {
            const seq = editorSeq;
            const discard = await showConfirm('Discard unsaved changes to this task?',
                { title: 'Unsaved changes', confirmLabel: 'Discard' });
            // The window may have been saved, closed or reused while the question was open.
            if (!discard || seq !== editorSeq || editorSaving || isChatterBusy()) return;
        }
    }
    hideEditor();
}

/** Renames show in the link label. The ChronoFlow title (timesheet description) is left alone. */
function updateLinkLabels(task, name) {
    const server = getServerFingerprint();
    const label = task.project_id ? `${task.project_id[1]} / ${name}` : name;
    const linked = [...state.tasks, ...state.history]
        .filter(t => t.odoo?.server === server && t.odoo.taskId === task.id);
    if (linked.length === 0) return;

    linked.forEach(t => { t.odoo.label = label; });
    saveData();
}

/** Refreshes one card only: other unsaved moves keep the write_date they were loaded with. */
async function refreshCard(id) {
    if (!isOpen('odooBoardModal') || !board.tasks.some(t => t.id === id)) return;
    const seq = boardSeq;
    const fresh = await readTask(id, board.lang);
    if (seq !== boardSeq) return;

    const keep = fresh && (!board.mine || fresh.user_ids.includes(getOdooConfig().uid));
    board.tasks = board.tasks.flatMap(t => (t.id !== id ? [t] : keep ? [fresh] : []));
    pending.delete(id);
    failures.delete(id);
    renderBoard();
}

export async function saveEditor() {
    if (!editor || editorSaving || isChatterBusy()) return;
    const { task } = editor;
    let vals;
    try {
        vals = editorChanges();
    } catch (err) {
        $('odooEditError').textContent = err.message;
        return;
    }
    // Saving closes the window, which would lose a note that was typed but not logged.
    if (isChatterDirty()) {
        const seq = editorSeq;
        const save = await showConfirm('Your note is not saved and will be lost. Save the task anyway?',
            { title: 'Unsaved note', confirmLabel: 'Save task' });
        if (!save || seq !== editorSeq || editorSaving || isChatterBusy()) return;
    }
    if (Object.keys(vals).length === 0) {
        hideEditor();
        return;
    }

    editorSaving = true;
    $('odooEditSaveBtn').disabled = true;
    showLoading($('odooEditError'), 'Saving...', '1.5rem');
    let outcome = null;
    try {
        await saveChanges([{ id: task.id, writeDate: task.write_date, vals }],
            (change, result, message) => { outcome = { result, message }; });
    } finally {
        editorSaving = false;
    }

    if (outcome.result !== 'ok') {
        // Save stays disabled after a conflict: these fields are based on old data.
        const conflict = outcome.result === 'conflict';
        $('odooEditSaveBtn').disabled = conflict;
        $('odooEditError').textContent = conflict
            ? 'Changed in Odoo since you opened it. Nothing was saved. Close and open the task again.'
            : outcome.message;
        sounds.playError();
        return;
    }

    hideEditor();
    sounds.playSuccess();
    if (vals.name) updateLinkLabels(task, vals.name);
    try {
        await refreshCard(task.id);
    } catch (err) {
        setNotice(`Saved, but the card could not be refreshed: ${err.message}`, true);
    }
}

/* ---------- Wiring ---------- */

export const isOdooBoardOpen = () => isOpen('odooBoardModal') || isOpen('odooEditorModal');

/** Escape closes the top window only. */
export function handleOdooBoardEscape() {
    if (isOpen('odooEditorModal')) return closeOdooEditor();
    if (isOpen('odooBoardModal')) return closeOdooBoard();
}

export function initOdooBoard() {
    window.openOdooEditor = openOdooEditor;

    const on = (id, type, handler) => $(id)?.addEventListener(type, handler);
    const onBackdrop = (id, close) => on(id, 'click', (e) => { if (e.target.id === id) close(); });

    on('odooBoardBtn', 'click', openOdooBoard);
    on('odooBoardProject', 'change', changeProject);
    on('odooBoardMine', 'change', changeMine);
    on('odooBoardRefreshBtn', 'click', refreshBoard);
    on('odooBoardSaveBtn', 'click', savePending);
    on('odooBoardDiscardBtn', 'click', discardPending);
    on('closeOdooBoardBtn', 'click', closeOdooBoard);
    onBackdrop('odooBoardModal', closeOdooBoard);

    on('odooEditSaveBtn', 'click', saveEditor);
    on('odooEditDeadlineNowBtn', 'click', setDeadlineToday);
    on('odooEditCancelBtn', 'click', closeOdooEditor);
    on('closeOdooEditorBtn', 'click', closeOdooEditor);
    onBackdrop('odooEditorModal', closeOdooEditor);
    initOdooChatter();

    window.addEventListener('beforeunload', (e) => {
        if (pending.size > 0) e.preventDefault();
    });
}
