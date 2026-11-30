/**
 * @file odooBoard.test.mjs
 * @description Unit tests for the Odoo task board, pending moves, the edit window and menu entry
 * @requires node:test, node:assert/strict, ./helpers/mockEnv.mjs, ../src/js/odooBoard.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installMockEnv, resetMockEnv, registerElement, createMockElement, mockEnv } from './helpers/mockEnv.mjs';

installMockEnv();

const ui = await import('../src/js/odooBoard.js');
const { renderOdooMenuItem } = await import('../src/js/ui.js');
const { state } = await import('../src/js/state.js');

const SERVER = 'https://erp|prod';
const IDS = [
    'odooBoardBtn', 'odooBoardModal', 'odooBoardProject', 'odooBoardMine', 'odooBoardNotice',
    'odooBoardColumns', 'odooBoardPending', 'odooBoardPendingText', 'odooBoardSaveBtn',
    'odooEditorModal', 'odooEditorForm', 'odooEditError', 'odooEditSaveBtn', 'odooEditName',
    'odooEditStages', 'odooEditDeadline', 'odooEditSequence', 'odooEditTagFilter', 'odooEditTags',
    'odooEditUserFilter', 'odooEditUsers', 'odooEditDescription', 'odooEditOpenLink'
];
const $ = id => document.getElementById(id);
const hidden = id => $(id).classList.contains('hidden');

let odooTasks;
let writes;
let beforeAnswer;

const record = (id, extra = {}) => ({
    id, name: `Task ${id}`, stage_id: [1, 'To Do'], date_deadline: false, tag_ids: [], user_ids: [7],
    sequence: 10, priority: '0', write_date: 'v1', project_id: [4, 'Proj'],
    description: '<p>Hello <img src=x onerror=alert(1)></p>', ...extra
});

function answer(model, method, args) {
    if (model === 'res.users' && method === 'read') return [{ lang: 'en_US' }];
    if (model === 'res.users') return [{ id: 7, name: 'Me' }, { id: 8, name: 'Other' }];
    if (model === 'project.project') return [{ id: 4, name: 'Proj' }];
    if (model === 'project.tags') return [{ id: 2, name: 'urgent' }];
    if (model === 'project.task.type') return [{ id: 1, name: 'To Do', fold: false }, { id: 2, name: 'Doing', fold: false }, { id: 3, name: 'Done', fold: true }];
    if (method === 'search_read') return Object.values(odooTasks).map(t => ({ ...t }));
    if (method === 'read') return odooTasks[args[0][0]] ? [{ ...odooTasks[args[0][0]] }] : [];
    const [[id], vals] = args;
    writes.push([id, vals]);
    const t = odooTasks[id];
    if (vals.name) t.name = vals.name;
    if (vals.stage_id) t.stage_id = [vals.stage_id, 's'];
    t.write_date = 'v2';
    return true;
}

test.beforeEach(() => {
    resetMockEnv();
    IDS.forEach(id => registerElement(createMockElement('div', { id })));
    ['odooBoardModal', 'odooEditorModal'].forEach(id => $(id).classList.add('hidden'));
    localStorage.setItem('chrono_odoo_config', JSON.stringify({ url: 'https://erp', db: 'prod', apiKey: 'k', uid: 7 }));
    localStorage.setItem('chrono_odoo_board_project', '4');
    odooTasks = { 11: record(11), 12: record(12) };
    writes = [];
    beforeAnswer = null;
    mockEnv.fetchHandler = async (url, options) => {
        const [, , , model, method, args] = JSON.parse(options.body).params.args;
        await beforeAnswer?.(model, method);
        const result = answer(model, method, args);
        return { ok: true, status: 200, json: async () => ({ result }) };
    };
    state.tasks = [];
    state.history = [];
});

// Leave no window open or pending move behind for the next test.
test.afterEach(() => {
    mockEnv.confirmResult = true;
    ui.handleOdooBoardEscape();
    ui.handleOdooBoardEscape();
});

const columns = () => $('odooBoardColumns').children;
const cardIds = column => column.children.slice(1).map(c => c.children[0].textContent);

test('board shows the remembered project in stage columns with folded stages collapsed', async () => {
    odooTasks[13] = record(13, { stage_id: [3, 'Done'] });

    await ui.openOdooBoard();

    assert.deepEqual(columns().map(c => c.children[0].children[0].textContent), ['To Do', 'Doing', 'Done']);
    assert.deepEqual(cardIds(columns()[0]), ['Task 12', 'Task 11']);
    assert.deepEqual(cardIds(columns()[2]), []);
    assert.equal(columns()[2].children[0].children[1].textContent, '1');

    columns()[2].children[0].click();
    assert.deepEqual(cardIds(columns()[2]), ['Task 13']);
});

test('a drag stays pending until Save, which writes only the stage', async () => {
    await ui.openOdooBoard();
    const card = columns()[0].children[1];

    card.dispatchEvent({ type: 'dragstart' });
    columns()[1].dispatchEvent({ type: 'drop' });

    assert.equal(writes.length, 0);
    assert.equal(hidden('odooBoardPending'), false);
    assert.deepEqual(cardIds(columns()[1]), ['Task 12']);

    await Promise.all([ui.savePending(), ui.savePending()]);

    assert.deepEqual(writes, [[12, { stage_id: 2 }]]);
    assert.equal(hidden('odooBoardPending'), true);
    assert.deepEqual(cardIds(columns()[1]), ['Task 12']);
});

test('moving back or discarding drops the move, and closing asks first', async () => {
    await ui.openOdooBoard();

    ui.moveTask(11, 2);
    ui.moveTask(11, 1);
    assert.equal(hidden('odooBoardPending'), true);

    ui.moveTask(11, 2);
    mockEnv.confirmResult = false;
    ui.closeOdooBoard();
    assert.equal(hidden('odooBoardModal'), false);
    assert.match(mockEnv.confirms.at(-1), /Discard 1 unsaved/);

    ui.discardPending();
    assert.equal(hidden('odooBoardPending'), true);
    assert.equal(writes.length, 0);
});

test('a task changed in Odoo is not overwritten and is named in the notice', async () => {
    await ui.openOdooBoard();
    ui.moveTask(11, 2);
    ui.moveTask(12, 2);
    odooTasks[11].write_date = 'changed';

    await ui.savePending();

    assert.deepEqual(writes, [[12, { stage_id: 2 }]]);
    assert.match($('odooBoardNotice').textContent, /Not saved: Task 11 \(Changed in Odoo, reload\)/);
    assert.deepEqual(cardIds(columns()[0]), ['Task 11']);
});

test('editor shows the description as text and saves only what changed, once', async () => {
    state.history = [{ id: 'h1', title: 'My own title', timeLog: [], odoo: { server: SERVER, taskId: 11, label: 'Proj / Task 11' } }];

    await ui.openOdooEditor('11');

    assert.equal($('odooEditName').value, 'Task 11');
    assert.equal($('odooEditDescription').textContent, 'Hello');
    assert.equal($('odooEditDescription').children.length, 0);
    assert.equal($('odooEditOpenLink').href, 'https://erp/web#id=11&model=project.task&view_type=form');

    $('odooEditName').value = 'Renamed';
    $('odooEditStages').children[1].click();
    await Promise.all([ui.saveEditor(), ui.saveEditor()]);

    assert.deepEqual(writes, [[11, { name: 'Renamed', stage_id: 2 }]]);
    assert.equal(hidden('odooEditorModal'), true);
    assert.equal(state.history[0].odoo.label, 'Proj / Renamed');
    assert.equal(state.history[0].title, 'My own title');
});

test('editor ticks tags and assignees, filters them and keeps unknown assignees', async () => {
    odooTasks[11].user_ids = [7, 99];

    await ui.openOdooEditor(11);
    const users = $('odooEditUsers').children;
    assert.deepEqual(users.map(r => r.children[1].textContent), ['Me', 'Unknown (#99)', 'Other']);

    const tick = (row) => {
        row.children[0].checked = true;
        row.children[0].dispatchEvent({ type: 'change' });
    };
    tick($('odooEditTags').children[0]);
    tick(users[2]);
    $('odooEditUserFilter').value = 'oth';
    $('odooEditUserFilter').oninput();
    assert.deepEqual(users.map(r => r.classList.contains('hidden')), [true, true, false]);

    await ui.saveEditor();
    assert.deepEqual(writes, [[11, { tag_ids: [[6, 0, [2]]], user_ids: [[6, 0, [7, 99, 8]]] }]]);
});

test('editor refuses to overwrite a task changed since it was opened', async () => {
    await ui.openOdooEditor(11);
    $('odooEditSequence').value = '1';
    odooTasks[11].write_date = 'changed';

    await ui.saveEditor();

    assert.equal(writes.length, 0);
    assert.equal($('odooEditSaveBtn').disabled, true);
    assert.match($('odooEditError').textContent, /Changed in Odoo/);
    assert.equal(hidden('odooEditorModal'), false);
});

test('editor validates input, asks before discarding and closes silently when unchanged', async () => {
    await ui.openOdooEditor(11);
    ui.closeOdooEditor();
    assert.equal(mockEnv.confirms.length, 0);

    await ui.openOdooEditor(11);
    $('odooEditName').value = '';
    await ui.saveEditor();
    assert.match($('odooEditError').textContent, /name is required/);

    $('odooEditName').value = 'Task 11';
    $('odooEditDeadline').validity = { badInput: true };
    await ui.saveEditor();
    assert.match($('odooEditError').textContent, /complete deadline/);

    mockEnv.confirmResult = false;
    ui.closeOdooEditor();
    assert.equal(hidden('odooEditorModal'), false);
    assert.equal(writes.length, 0);
});

test('editing one card keeps the other unsaved moves', async () => {
    await ui.openOdooBoard();
    ui.moveTask(12, 2);

    await ui.openOdooEditor(11);
    $('odooEditName').value = 'Renamed';
    await ui.saveEditor();

    assert.equal(hidden('odooBoardPending'), false);
    assert.deepEqual(cardIds(columns()[0]), ['Renamed']);
    assert.deepEqual(cardIds(columns()[1]), ['Task 12']);
});

test('a missing task shows an error in the editor', async () => {
    await ui.openOdooEditor(404);
    assert.match($('odooEditError').textContent, /no longer exists/);
    assert.equal(hidden('odooEditorForm'), true);
});

test('only linked tasks get the Edit Odoo task menu item', () => {
    const task = odoo => ({ id: 't', odoo });
    assert.match(renderOdooMenuItem(task({ server: SERVER, taskId: 11 })), /openOdooEditor\('11'\)/);
    assert.doesNotMatch(renderOdooMenuItem(task({ server: 'other', taskId: 11 })), /openOdooEditor/);
    assert.doesNotMatch(renderOdooMenuItem(task()), /openOdooEditor/);
    assert.doesNotMatch(renderOdooMenuItem(task({ server: SERVER, taskId: `1');alert(1);//` })), /'\);alert/);
});
