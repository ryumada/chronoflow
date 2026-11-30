/**
 * @file odooUI.js
 * @description Odoo settings section, task picker with task creation, and sync review modal
 * @requires state, odoo, odooSync, tasks, history, ui, audio
 */
import { state } from './state.js';
import {
    connect, getOdooConfig, clearOdooConfig, getServerFingerprint, getRoundSubMinute,
    setRoundSubMinute, searchTasks, existingLineIds, listProjects, createTask
} from './odoo.js';
import { buildSyncPlan, collectStoredLineIds, applySyncPlan } from './odooSync.js';
import { linkOdooTask, unlinkOdooTask } from './tasks.js';
import { getVisibleHistory, renderHistory } from './history.js';
import { renderTasks } from './ui.js';
import { sounds } from './audio.js';

const SEARCH_DEBOUNCE_MS = 300;
const OP_LABELS = {
    create: 'Create',
    write: 'Update',
    skip: 'Up to date',
    unlink: 'Delete',
    missing: 'Missing in Odoo',
    unlinked: 'Not linked'
};

const $ = (id) => document.getElementById(id);

function el(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

const activeView = () => document.querySelector('.tab-btn.active')?.dataset.view || 'day';
const findTask = (id) =>
    state.tasks.find(t => t.id === id) || state.history.find(t => t.id === id);

export function formatMinutes(minutes) {
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

function showConnectedButtons() {
    for (const id of ['odooSyncBtn', 'odooBoardBtn']) $(id)?.classList.toggle('hidden', !getOdooConfig());
}

function refreshViews() {
    showConnectedButtons();
    renderTasks();
    renderHistory(activeView());
}

/* ---------- Settings ---------- */

function setStatus(message, kind = '') {
    const status = $('odooStatus');
    if (!status) return;
    status.textContent = message;
    status.className = kind ? `odoo-status is-${kind}` : 'odoo-status';
}

export function fillOdooSettings() {
    const cfg = getOdooConfig();
    if (!$('odooUrlInput')) return;

    $('odooUrlInput').value = cfg?.url || '';
    $('odooDbInput').value = cfg?.db || '';
    $('odooLoginInput').value = cfg?.login || '';
    $('odooApiKeyInput').value = '';
    $('odooApiKeyInput').placeholder = cfg ? 'Saved. Type to replace.' : 'API Key';
    $('odooRoundInput').checked = getRoundSubMinute();
    $('odooDisconnectBtn').classList.toggle('hidden', !cfg);
    if (cfg) setStatus(`Connected as ${cfg.login} (Odoo ${cfg.serverVersion})`, 'ok');
    else setStatus('Not connected.');
}

export async function handleConnect() {
    const saved = getOdooConfig();
    const input = {
        url: $('odooUrlInput').value.trim().replace(/\/+$/, ''),
        db: $('odooDbInput').value.trim(),
        login: $('odooLoginInput').value.trim(),
        apiKey: $('odooApiKeyInput').value.trim()
    };
    // Reuse the saved key only for the same account, never send it to another server.
    if (!input.apiKey && saved && saved.url === input.url && saved.db === input.db && saved.login === input.login) {
        input.apiKey = saved.apiKey;
    }
    if (!input.url || !input.db || !input.login || !input.apiKey) {
        setStatus('Fill in URL, database, login and API key.', 'error');
        return;
    }

    const button = $('odooConnectBtn');
    button.disabled = true;
    setStatus('Connecting...');
    try {
        const info = await connect(input);
        fillOdooSettings();
        const warning = info.versionWarning ? ' Warning: only Odoo 16 is supported.' : '';
        setStatus(`Connected as ${info.name} (Odoo ${info.serverVersion}).${warning}`,
            info.versionWarning ? 'warn' : 'ok');
        refreshViews();
        sounds.playSuccess();
    } catch (err) {
        setStatus(err.message, 'error');
        sounds.playError();
    } finally {
        button.disabled = false;
    }
}

function handleDisconnect() {
    clearOdooConfig();
    fillOdooSettings();
    refreshViews();
}

/* ---------- Task picker ---------- */

let pickerTaskId = null;
let pickerOnLinked = null;
let searchTimer = null;
let searchSeq = 0;
let pickerSeq = 0; // changes on every open and close, to spot stale responses
let projectNames = new Map();
let creating = false;

export function openOdooPicker(taskId, onLinked = null) {
    const task = findTask(taskId);
    if (!task || !getOdooConfig()) return;

    $(`menu-${taskId}`)?.classList.remove('show');
    pickerTaskId = taskId;
    pickerOnLinked = onLinked;
    $('odooPickerTitle').textContent = `Link Odoo task: ${task.title}`;
    $('odooPickerSearch').value = '';
    $('odooPickerMine').checked = true;
    const isLinked = task.odoo?.taskId && task.odoo.server === getServerFingerprint();
    $('odooPickerUnlinkBtn').classList.toggle('hidden', !isLinked);
    pickerSeq += 1;
    $('odooCreateForm').classList.add('hidden');
    $('odooCreateToggleBtn').classList.remove('hidden');
    $('odooCreateError').textContent = '';
    $('odooPickerModal').classList.remove('hidden');
    $('odooPickerSearch').focus();
    runSearch();
}

export function closeOdooPicker() {
    clearTimeout(searchTimer);
    searchSeq += 1; // drop any in-flight response
    pickerSeq += 1;
    $('odooPickerModal')?.classList.add('hidden');
    pickerTaskId = null;
    pickerOnLinked = null;
}

export async function runSearch() {
    const list = $('odooPickerResults');
    const seq = ++searchSeq;
    list.innerHTML = '';
    list.appendChild(el('p', 'odoo-note', 'Searching...'));

    try {
        const results = await searchTasks($('odooPickerSearch').value, $('odooPickerMine').checked);
        if (seq !== searchSeq) return;
        list.innerHTML = '';
        if (results.length === 0) {
            list.appendChild(el('p', 'odoo-note', 'No open tasks found. Try turning off "My tasks".'));
            return;
        }
        for (const result of results) {
            const [projectId, projectName] = result.project_id || [];
            if (!projectId) continue;

            const option = el('button', 'odoo-option');
            option.type = 'button';
            option.appendChild(el('span', 'odoo-option-task', result.name));
            option.appendChild(el('span', 'odoo-option-project', projectName));
            option.onclick = () => selectOdooTask({
                projectId,
                taskId: result.id,
                label: `${projectName} / ${result.name}`
            });
            list.appendChild(option);
        }
    } catch (err) {
        if (seq !== searchSeq) return;
        list.innerHTML = '';
        list.appendChild(el('p', 'odoo-note is-error', err.message));
    }
}

function selectOdooTask(link) {
    const taskId = pickerTaskId;
    const onLinked = pickerOnLinked;
    closeOdooPicker();
    if (linkOdooTask(taskId, link) && onLinked) onLinked();
}

function handleUnlink() {
    const taskId = pickerTaskId;
    const onLinked = pickerOnLinked;
    closeOdooPicker();
    if (unlinkOdooTask(taskId) && onLinked) onLinked();
}

/* ---------- Create task ---------- */

export async function showCreateForm() {
    const task = findTask(pickerTaskId);
    if (!task) return;

    const seq = pickerSeq;
    const select = $('odooNewTaskProject');
    $('odooCreateToggleBtn').classList.add('hidden');
    $('odooCreateForm').classList.remove('hidden');
    $('odooNewTaskName').value = task.title;
    $('odooCreateError').textContent = '';
    $('odooCreateTaskBtn').disabled = true;
    projectNames = new Map();

    const placeholder = (text) => {
        select.innerHTML = '';
        const option = el('option', '', text);
        option.value = '';
        select.appendChild(option);
        select.value = '';
    };
    placeholder('Loading projects...');

    try {
        const projects = await listProjects();
        if (seq !== pickerSeq) return;
        placeholder(projects.length ? 'Choose a project' : 'No timesheet projects found');
        for (const project of projects) {
            projectNames.set(String(project.id), project.name);
            const option = el('option', '', project.name);
            option.value = String(project.id);
            select.appendChild(option);
        }
        $('odooCreateTaskBtn').disabled = creating || projects.length === 0;
    } catch (err) {
        if (seq !== pickerSeq) return;
        placeholder('Could not load projects');
        $('odooCreateError').textContent = err.message;
    }
}

export async function handleCreateTask() {
    if (creating) return; // a second click would create a duplicate task in Odoo

    const name = $('odooNewTaskName').value.trim();
    const projectValue = $('odooNewTaskProject').value;
    const projectName = projectNames.get(projectValue);
    if (!name || !projectName) {
        $('odooCreateError').textContent = 'Enter a task name and choose a project.';
        return;
    }

    // Captured now: the picker may be closed or reused while Odoo answers.
    const seq = pickerSeq;
    const chronoTaskId = pickerTaskId;
    const onLinked = pickerOnLinked;
    const projectId = Number(projectValue);

    creating = true;
    $('odooCreateTaskBtn').disabled = true;
    $('odooCreateError').textContent = '';
    try {
        const taskId = await createTask({ name, projectId });
        const linked = linkOdooTask(chronoTaskId, { projectId, taskId, label: `${projectName} / ${name}` });
        if (seq === pickerSeq) closeOdooPicker();
        sounds.playSuccess();
        if (linked && onLinked) onLinked();
    } catch (err) {
        if (seq === pickerSeq) $('odooCreateError').textContent = err.message;
        sounds.playError();
    } finally {
        creating = false;
        $('odooCreateTaskBtn').disabled = false;
    }
}

/* ---------- Sync review ---------- */

let syncRows = [];
let syncTasks = new Map();
let statusCells = new Map();
let pushing = false;
let loadSeq = 0;

export async function openOdooSync() {
    // Rebuilding the plan while lines are being written would create duplicates.
    if (pushing || !getOdooConfig()) return;

    $('odooSyncRange').textContent = $('historyRangeLabel').textContent;
    $('odooSyncModal').classList.remove('hidden');
    await loadPlan();
}

export function closeOdooSync() {
    if (pushing) return;
    loadSeq += 1;
    $('odooSyncModal')?.classList.add('hidden');
}

async function loadPlan() {
    const seq = ++loadSeq;
    const list = $('odooSyncRows');
    syncRows = [];
    list.innerHTML = '';
    list.appendChild(el('p', 'odoo-note', 'Checking Odoo...'));
    $('odooSyncSummary').textContent = '';
    $('odooPushBtn').disabled = true;

    const tasks = getVisibleHistory(activeView(), state.currentViewDate);
    const fingerprint = getServerFingerprint();
    try {
        const existing = await existingLineIds(collectStoredLineIds(tasks, fingerprint));
        if (seq !== loadSeq) return;
        syncTasks = new Map(tasks.map(t => [t.id, t]));
        syncRows = buildSyncPlan(tasks, fingerprint, getRoundSubMinute(), existing);
        renderPlan();
    } catch (err) {
        if (seq !== loadSeq) return;
        list.innerHTML = '';
        list.appendChild(el('p', 'odoo-note is-error', err.message));
    }
}

function renderPlan() {
    const list = $('odooSyncRows');
    list.innerHTML = '';
    statusCells = new Map();

    if (syncRows.length === 0) {
        list.appendChild(el('p', 'odoo-note', 'Nothing to sync in this period.'));
    }

    let currentDate = null;
    const ordered = [...syncRows].sort((a, b) => a.date.localeCompare(b.date));
    for (const row of ordered) {
        if (row.date !== currentDate) {
            currentDate = row.date;
            list.appendChild(el('h4', 'odoo-date', row.date));
        }
        list.appendChild(renderRow(row));
    }

    const actionable = syncRows.filter(r => r.op !== 'skip' && r.op !== 'unlinked').length;
    const unlinked = new Set(syncRows.filter(r => r.op === 'unlinked').map(r => r.taskId)).size;
    $('odooSyncSummary').textContent =
        `${actionable} line(s) to review` + (unlinked ? `, ${unlinked} task(s) not linked` : '');
    $('odooPushBtn').disabled = actionable === 0;
}

function renderRow(row) {
    const task = syncTasks.get(row.taskId);
    const node = el('div', `odoo-row is-${row.op}`);

    const info = el('div', 'odoo-row-info');
    info.appendChild(el('span', 'odoo-row-title', row.name));
    if (row.op !== 'unlinked') info.appendChild(el('span', 'odoo-row-label', task.odoo.label));
    node.appendChild(info);

    node.appendChild(el('span', 'odoo-row-hours', formatMinutes(row.minutes)));
    node.appendChild(el('span', `odoo-chip is-${row.op}`, OP_LABELS[row.op]));

    const action = el('div', 'odoo-row-action');
    if (row.op === 'unlinked') {
        const link = el('button', 'btn btn-outline btn-sm', 'Link...');
        link.type = 'button';
        link.onclick = () => openOdooPicker(row.taskId, loadPlan);
        action.appendChild(link);
    } else if (row.op === 'unlink') {
        const label = el('label', 'odoo-check');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = false;
        box.onchange = () => { row.confirmed = box.checked; };
        label.appendChild(box);
        label.appendChild(el('span', '', 'Delete in Odoo'));
        action.appendChild(label);
    } else if (row.op === 'missing') {
        const select = el('select', 'input-sm');
        const choices = [['', 'Leave as is'], ['recreate', 'Recreate'], ['forget', 'Forget']];
        for (const [value, text] of choices) {
            // A day with no tracked time left has nothing to recreate.
            if (value === 'recreate' && row.minutes === 0) continue;
            const option = el('option', '', text);
            option.value = value;
            select.appendChild(option);
        }
        select.value = '';
        select.onchange = () => { row.resolution = select.value || null; };
        action.appendChild(select);
    }
    node.appendChild(action);

    const status = el('span', 'odoo-row-status');
    statusCells.set(row, status);
    node.appendChild(status);
    return node;
}

export async function pushPlan() {
    if (pushing) return;
    pushing = true;
    $('odooPushBtn').disabled = true;
    $('closeOdooSyncBtn').disabled = true;
    $('cancelOdooSyncBtn').disabled = true;

    let ok = 0;
    let failed = 0;
    try {
        await applySyncPlan(syncRows, syncTasks, (row, result, message) => {
            const cell = statusCells.get(row);
            if (result === 'ok') {
                ok += 1;
                cell.textContent = '✓';
                cell.className = 'odoo-row-status is-ok';
            } else {
                failed += 1;
                cell.textContent = `✗ ${message}`;
                cell.className = 'odoo-row-status is-error';
            }
        });
    } finally {
        pushing = false;
        $('closeOdooSyncBtn').disabled = false;
        $('cancelOdooSyncBtn').disabled = false;
    }

    if (ok + failed === 0) {
        $('odooSyncSummary').textContent = 'Nothing was pushed.';
        $('odooPushBtn').disabled = false;
        return;
    }
    // Push stays disabled: this plan is spent. Reopening builds a fresh one.
    $('odooSyncSummary').textContent = `${ok} line(s) synced` +
        (failed ? `, ${failed} failed. Close and sync again to retry.` : '.');
    if (failed) sounds.playError();
    else sounds.playSuccess();
}

/* ---------- Wiring ---------- */

export function initOdooUI() {
    window.openOdooPicker = openOdooPicker;

    const on = (id, type, handler) => $(id)?.addEventListener(type, handler);
    const onBackdrop = (id, close) => on(id, 'click', (e) => { if (e.target.id === id) close(); });

    on('odooConnectBtn', 'click', handleConnect);
    on('odooDisconnectBtn', 'click', handleDisconnect);
    on('odooRoundInput', 'change', (e) => {
        setRoundSubMinute(e.target.checked);
        refreshViews();
    });

    on('closeOdooPickerBtn', 'click', closeOdooPicker);
    on('odooPickerUnlinkBtn', 'click', handleUnlink);
    on('odooCreateToggleBtn', 'click', showCreateForm);
    on('odooCreateTaskBtn', 'click', handleCreateTask);
    on('odooPickerMine', 'change', runSearch);
    on('odooPickerSearch', 'input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(runSearch, SEARCH_DEBOUNCE_MS);
    });
    onBackdrop('odooPickerModal', closeOdooPicker);

    on('odooSyncBtn', 'click', openOdooSync);
    on('odooPushBtn', 'click', pushPlan);
    on('closeOdooSyncBtn', 'click', closeOdooSync);
    on('cancelOdooSyncBtn', 'click', closeOdooSync);
    onBackdrop('odooSyncModal', closeOdooSync);

    showConnectedButtons();
}
