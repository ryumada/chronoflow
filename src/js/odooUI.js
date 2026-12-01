/**
 * @file odooUI.js
 * @description Odoo settings section, task picker with task creation, and sync review modal
 * @requires state, odoo, odooSync, odooMatch, odooBoard, tasks, history, ui, audio, loader
 */
import { state } from './state.js';
import {
    connect, getOdooConfig, clearOdooConfig, getServerFingerprint, getRoundSubMinute,
    setRoundSubMinute, searchTasks, existingLineIds, listProjects, createTask, listMyOpenTasks,
    listTimesheetStages, isOdooEnabled, setOdooEnabled
} from './odoo.js';
import { buildSyncPlan, collectStoredLineIds, applySyncPlan } from './odooSync.js';
import { suggestTask } from './odooMatch.js';
import { openOdooEditor } from './odooBoard.js';
import { linkOdooTask, unlinkOdooTask } from './tasks.js';
import { getVisibleHistory, renderHistory } from './history.js';
import { renderTasks } from './ui.js';
import { sounds } from './audio.js';
import { createM3Loader, showLoading } from './loader.js';

const SEARCH_DEBOUNCE_MS = 300;
const HIDDEN_STAGE = /\bdelivered\b/i; // unticked in the picker until you tick it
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

function loadingNote(label) {
    const note = el('p', 'odoo-note is-loading');
    note.appendChild(createM3Loader({ label, size: '2rem' }));
    return note;
}

const activeView = () => document.querySelector('.tab-btn.active')?.dataset.view || 'day';
const findTask = (id) =>
    state.tasks.find(t => t.id === id) || state.history.find(t => t.id === id);

export function formatMinutes(minutes) {
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

function showConnectedButtons() {
    const shown = isOdooEnabled() && Boolean(getOdooConfig());
    for (const id of ['odooSyncBtn', 'odooBoardBtn']) $(id)?.classList.toggle('hidden', !shown);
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
    $('odooEnabledInput').checked = isOdooEnabled();
    $('odooSettingsBody').classList.toggle('hidden', !isOdooEnabled());
    $('odooDisconnectBtn').classList.toggle('hidden', !cfg);
    if (cfg) setStatus(`Connected as ${cfg.login} (Odoo ${cfg.serverVersion})`, 'ok');
    else setStatus('Not connected.');
}

export function toggleOdoo(enabled) {
    setOdooEnabled(enabled);
    // Only show or hide: refilling the form would drop what is typed but not yet saved.
    $('odooSettingsBody').classList.toggle('hidden', !enabled);
    refreshViews();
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
    setStatus('');
    showLoading($('odooStatus'), 'Connecting...');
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

let pickerTaskIds = []; // ChronoFlow tasks that will share the chosen Odoo task
let pickerOnLinked = null;
let searchTimer = null;
let searchSeq = 0;
let pickerSeq = 0; // changes on every open and close, to spot stale responses
let projectNames = new Map();
let creating = false;
let pickerStages = new Map(); // stage name in lower case -> { name, ids, shown }
let stagesReady = Promise.resolve();

/** Opens the picker for one ChronoFlow task id, or for several that get the same Odoo task. */
export function openOdooPicker(taskIds, onLinked = null) {
    const tasks = [].concat(taskIds).map(findTask).filter(Boolean);
    if (tasks.length === 0 || !getOdooConfig()) return;
    const [task] = tasks;
    const single = tasks.length === 1;

    tasks.forEach(t => $(`menu-${t.id}`)?.classList.remove('show'));
    pickerTaskIds = tasks.map(t => t.id);
    pickerOnLinked = onLinked;
    $('odooPickerTitle').textContent = `Link Odoo task: ${single ? task.title : `${tasks.length} ChronoFlow tasks`}`;
    $('odooPickerSearch').value = '';
    $('odooPickerMine').checked = true;
    const isLinked = single && task.odoo?.taskId && task.odoo.server === getServerFingerprint();
    $('odooPickerUnlinkBtn').classList.toggle('hidden', !isLinked);
    $('odooPickerEditBtn').classList.toggle('hidden', !isLinked);
    pickerSeq += 1;
    $('odooCreateForm').classList.add('hidden');
    $('odooCreateToggleBtn').classList.remove('hidden');
    $('odooCreateError').textContent = '';
    $('odooPickerModal').classList.remove('hidden');
    $('odooPickerSearch').focus();
    $('odooPickerStages').open = false;
    stagesReady = loadPickerStages();
    runSearch();
}

export function closeOdooPicker() {
    clearTimeout(searchTimer);
    searchSeq += 1; // drop any in-flight response
    pickerSeq += 1;
    $('odooPickerModal')?.classList.add('hidden');
    pickerTaskIds = [];
    pickerOnLinked = null;
}

const excludedStageIds = () =>
    [...pickerStages.values()].filter(stage => !stage.shown).flatMap(stage => stage.ids);

function showStageSummary() {
    const hidden = [...pickerStages.values()].filter(stage => !stage.shown).length;
    $('odooPickerStagesSummary').textContent = hidden ? `Stages (${hidden} hidden)` : 'Stages';
}

function renderStageFilter() {
    const list = $('odooPickerStageList');
    list.innerHTML = '';
    for (const stage of pickerStages.values()) {
        const row = el('label', 'odoo-check');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = stage.shown;
        box.onchange = () => {
            stage.shown = box.checked;
            showStageSummary();
            runSearch();
        };
        row.appendChild(box);
        row.appendChild(el('span', '', stage.name));
        list.appendChild(row);
    }
    showStageSummary();
}

/** Stages belong to projects: the same name in several projects is one choice. */
async function loadPickerStages() {
    const seq = pickerSeq;
    pickerStages = new Map();
    renderStageFilter();
    try {
        const stages = await listTimesheetStages();
        if (seq !== pickerSeq) return;
        for (const { id, name } of stages) {
            const key = name.trim().toLowerCase();
            if (!pickerStages.has(key)) {
                pickerStages.set(key, { name, ids: [], shown: !HIDDEN_STAGE.test(name) });
            }
            pickerStages.get(key).ids.push(id);
        }
        renderStageFilter();
    } catch (err) {
        // The search still works, without the stage filter.
        if (seq === pickerSeq) $('odooPickerStagesSummary').textContent = `Stages not loaded: ${err.message}`;
    }
}

export async function runSearch() {
    const list = $('odooPickerResults');
    const seq = ++searchSeq;
    list.innerHTML = '';
    list.appendChild(loadingNote('Searching...'));

    try {
        await stagesReady;
        if (seq !== searchSeq) return;
        const excluded = excludedStageIds();
        const results = await searchTasks($('odooPickerSearch').value, $('odooPickerMine').checked, excluded);
        if (seq !== searchSeq) return;
        list.innerHTML = '';
        if (results.length === 0) {
            const hint = excluded.length ? ' or showing more stages' : '';
            list.appendChild(el('p', 'odoo-note', `No open tasks found. Try turning off "My tasks"${hint}.`));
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

/** True when at least one task was linked. */
const linkAll = (taskIds, link) => taskIds.map(id => linkOdooTask(id, link)).some(Boolean);

function selectOdooTask(link) {
    const taskIds = pickerTaskIds;
    const onLinked = pickerOnLinked;
    closeOdooPicker();
    if (linkAll(taskIds, link) && onLinked) onLinked();
}

function handleUnlink() {
    const [taskId] = pickerTaskIds;
    const onLinked = pickerOnLinked;
    closeOdooPicker();
    if (unlinkOdooTask(taskId) && onLinked) onLinked();
}

/** Opens the edit window of the Odoo task that is linked now. */
export function editPickerTask() {
    const taskId = findTask(pickerTaskIds[0])?.odoo?.taskId;
    if (!taskId) return;
    closeOdooPicker();
    openOdooEditor(taskId);
}

/* ---------- Create task ---------- */

export async function showCreateForm() {
    const task = findTask(pickerTaskIds[0]);
    if (!task) return;

    const seq = pickerSeq;
    const select = $('odooNewTaskProject');
    $('odooCreateToggleBtn').classList.add('hidden');
    $('odooCreateForm').classList.remove('hidden');
    // A group has no single title to borrow: let the user name the new task.
    $('odooNewTaskName').value = pickerTaskIds.length === 1 ? task.title : '';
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
    const chronoTaskIds = pickerTaskIds;
    const onLinked = pickerOnLinked;
    const projectId = Number(projectValue);

    creating = true;
    $('odooCreateTaskBtn').disabled = true;
    $('odooCreateError').textContent = '';
    try {
        const taskId = await createTask({ name, projectId });
        const linked = linkAll(chronoTaskIds, { projectId, taskId, label: `${projectName} / ${name}` });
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
let selected = new Set(); // unlinked ChronoFlow task ids ticked for bulk linking
let selectBoxes = new Map(); // ChronoFlow task id -> its checkboxes (one per day)
let suggestions = new Map(); // unlinked ChronoFlow task id -> suggested Odoo link

export async function openOdooSync() {
    // Rebuilding the plan while lines are being written would create duplicates.
    if (pushing || !getOdooConfig()) return;

    $('odooSyncRange').textContent = $('historyRangeLabel').textContent;
    $('odooSyncModal').classList.remove('hidden');
    selected = new Set();
    await loadPlan();
}

export function closeOdooSync() {
    if (pushing) return;
    loadSeq += 1;
    $('odooSyncModal')?.classList.add('hidden');
}

async function loadPlan() {
    // A new plan during a push would offer lines that are still being written.
    if (pushing) return;
    const seq = ++loadSeq;
    const list = $('odooSyncRows');
    syncRows = [];
    list.innerHTML = '';
    list.appendChild(loadingNote('Checking Odoo...'));
    $('odooBulkBar').classList.add('hidden');
    $('odooSyncSummary').textContent = '';
    $('odooPushBtn').disabled = true;

    const tasks = getVisibleHistory(activeView(), state.currentViewDate);
    const fingerprint = getServerFingerprint();
    try {
        const existing = await existingLineIds(collectStoredLineIds(tasks, fingerprint));
        if (seq !== loadSeq) return;
        syncTasks = new Map(tasks.map(t => [t.id, t]));
        syncRows = buildSyncPlan(tasks, fingerprint, getRoundSubMinute(), existing);
        const found = await findSuggestions(syncRows);
        if (seq !== loadSeq) return;
        suggestions = found;
        renderPlan();
    } catch (err) {
        if (seq !== loadSeq) return;
        list.innerHTML = '';
        list.appendChild(el('p', 'odoo-note is-error', err.message));
    }
}

/** Suggested links for unlinked tasks. A failure only means there are no suggestions. */
async function findSuggestions(rows) {
    const found = new Map();
    const unlinked = new Set(rows.filter(r => r.op === 'unlinked').map(r => r.taskId));
    if (unlinked.size === 0) return found;

    try {
        const candidates = await listMyOpenTasks();
        for (const id of unlinked) {
            const match = suggestTask(syncTasks.get(id).title, candidates);
            if (!match) continue;
            const [projectId, projectName] = match.project_id;
            found.set(id, { projectId, taskId: match.id, label: `${projectName} / ${match.name}` });
        }
    } catch (err) {
        console.warn('Could not load Odoo task suggestions:', err);
    }
    return found;
}

function renderSuggestion(taskId, link) {
    const line = el('div', 'odoo-suggestion');
    line.appendChild(el('span', 'odoo-row-label', `Suggested: ${link.label}`));
    const accept = el('button', 'btn btn-outline btn-sm', 'Accept');
    accept.type = 'button';
    accept.onclick = () => {
        if (!pushing && linkOdooTask(taskId, link)) loadPlan();
    };
    line.appendChild(accept);
    return line;
}

function renderPlan() {
    const list = $('odooSyncRows');
    list.innerHTML = '';
    statusCells = new Map();
    selectBoxes = new Map();
    const unlinkedIds = new Set(syncRows.filter(r => r.op === 'unlinked').map(r => r.taskId));
    selected = new Set([...selected].filter(id => unlinkedIds.has(id)));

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
    const unlinked = unlinkedIds.size;
    $('odooBulkBar').classList.toggle('hidden', unlinked === 0);
    updateBulkBar();
    $('odooSyncSummary').textContent =
        `${actionable} line(s) to review` + (unlinked ? `, ${unlinked} task(s) not linked` : '');
    $('odooPushBtn').disabled = actionable === 0;
}

function renderRow(row) {
    const task = syncTasks.get(row.taskId);
    const node = el('div', `odoo-row is-${row.op}`);

    const info = el('div', 'odoo-row-info');
    const title = el('span', 'odoo-row-title', row.name);
    info.appendChild(row.op === 'unlinked' ? selectableTitle(row.taskId, title) : title);
    if (row.op !== 'unlinked') info.appendChild(el('span', 'odoo-row-label', task.odoo.label));
    else if (suggestions.has(row.taskId)) info.appendChild(renderSuggestion(row.taskId, suggestions.get(row.taskId)));
    node.appendChild(info);

    node.appendChild(el('span', 'odoo-row-hours', formatMinutes(row.minutes)));
    node.appendChild(el('span', `odoo-chip is-${row.op}`, OP_LABELS[row.op]));

    const action = el('div', 'odoo-row-action');
    if (row.op === 'unlinked') {
        const link = el('button', 'btn btn-outline btn-sm', 'Link...');
        link.type = 'button';
        link.onclick = () => {
            if (!pushing) openOdooPicker(row.taskId, loadPlan);
        };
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

/* Bulk linking */

function selectableTitle(taskId, title) {
    const label = el('label', 'odoo-check');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = selected.has(taskId);
    box.disabled = pushing;
    box.setAttribute('aria-label', 'Select for bulk linking');
    box.onchange = () => setSelected([taskId], box.checked);
    label.appendChild(box);
    label.appendChild(title);

    if (!selectBoxes.has(taskId)) selectBoxes.set(taskId, []);
    selectBoxes.get(taskId).push(box);
    return label;
}

/** Selection is per task, so every day row of a task follows. */
function setSelected(taskIds, on) {
    for (const id of taskIds) {
        if (on) selected.add(id);
        else selected.delete(id);
        (selectBoxes.get(id) || []).forEach(box => { box.checked = on; });
    }
    updateBulkBar();
}

function updateBulkBar() {
    const total = selectBoxes.size;
    $('odooBulkCount').textContent = `${selected.size} of ${total} task(s) selected`;
    $('odooBulkAll').checked = total > 0 && selected.size === total;
    $('odooBulkLinkBtn').disabled = pushing || selected.size === 0;
}

function selectAll() {
    setSelected([...selectBoxes.keys()], $('odooBulkAll').checked);
}

export function linkSelected() {
    if (pushing || selected.size === 0) return;
    openOdooPicker([...selected], loadPlan);
}

export async function pushPlan() {
    if (pushing) return;
    pushing = true;
    $('odooPushBtn').disabled = true;
    $('closeOdooSyncBtn').disabled = true;
    $('cancelOdooSyncBtn').disabled = true;
    updateBulkBar();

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
        updateBulkBar();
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

    on('odooEnabledInput', 'change', (e) => toggleOdoo(e.target.checked));
    on('odooConnectBtn', 'click', handleConnect);
    on('odooDisconnectBtn', 'click', handleDisconnect);
    on('odooRoundInput', 'change', (e) => {
        setRoundSubMinute(e.target.checked);
        refreshViews();
    });

    on('closeOdooPickerBtn', 'click', closeOdooPicker);
    on('odooPickerUnlinkBtn', 'click', handleUnlink);
    on('odooPickerEditBtn', 'click', editPickerTask);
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
    on('odooBulkAll', 'change', selectAll);
    on('odooBulkLinkBtn', 'click', linkSelected);
    onBackdrop('odooSyncModal', closeOdooSync);

    showConnectedButtons();
}
