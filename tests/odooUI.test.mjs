/**
 * @file odooUI.test.mjs
 * @description Unit tests for the Odoo badge, delete notice, picker, settings and sync review modal
 * @requires node:test, node:assert/strict, ./helpers/mockEnv.mjs, ../src/js/odooUI.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installMockEnv, resetMockEnv, registerElement, createMockElement, mockEnv } from './helpers/mockEnv.mjs';

installMockEnv();

const ui = await import('../src/js/odooUI.js');
const { renderOdooBadge, renderOdooMenuItem } = await import('../src/js/ui.js');
const { deleteTask } = await import('../src/js/tasks.js');
const { state } = await import('../src/js/state.js');

const SERVER = 'https://erp.example.com|prod';
const CFG = { url: 'https://erp.example.com', db: 'prod', login: 'me', apiKey: 'k3y', uid: 7, serverVersion: '16.0' };
const IDS = [
    'odooUrlInput', 'odooDbInput', 'odooLoginInput', 'odooApiKeyInput', 'odooRoundInput',
    'odooConnectBtn', 'odooDisconnectBtn', 'odooStatus', 'odooSyncBtn',
    'odooEnabledInput', 'odooSettingsBody', 'odooBoardBtn',
    'odooPickerModal', 'odooPickerTitle', 'odooPickerSearch', 'odooPickerMine',
    'odooPickerResults', 'odooPickerUnlinkBtn', 'odooPickerEditBtn',
    'odooPickerStages', 'odooPickerStagesSummary', 'odooPickerStageList',
    'odooCreateToggleBtn', 'odooCreateForm', 'odooNewTaskName', 'odooNewTaskProject',
    'odooCreateTaskBtn', 'odooCreateError',
    'odooSyncModal', 'odooSyncRange', 'odooSyncRows', 'odooSyncSummary', 'odooPushBtn',
    'closeOdooSyncBtn', 'cancelOdooSyncBtn',
    'odooBulkBar', 'odooBulkAll', 'odooBulkCount', 'odooBulkLinkBtn'
];
const $ = id => document.getElementById(id);

const at = h => new Date(2026, 10, 24, h).toISOString();
const doneTask = (odoo) => ({
    id: 'h1',
    title: 'Done',
    timeLog: [{ start: at(9), end: at(10) }],
    ...(odoo ? { odoo } : {})
});
const linked = (lines = {}) => ({ server: SERVER, projectId: 1, taskId: 10, label: 'P / <T>', lines });

function mockOdoo(handler) {
    const calls = [];
    mockEnv.fetchHandler = (url, options) => {
        const { service, method, args } = JSON.parse(options.body).params;
        const call = service === 'object' ? { model: args[3], method: args[4] } : { method };
        calls.push(call);
        return { ok: true, status: 200, json: async () => ({ result: handler(call) }) };
    };
    return calls;
}

test.beforeEach(() => {
    resetMockEnv();
    IDS.forEach(id => registerElement(createMockElement('div', { id })));
    localStorage.setItem('chrono_odoo_config', JSON.stringify(CFG));
    state.tasks = [];
    state.history = [];
    state.currentViewDate = new Date(2026, 10, 24, 12);
});

test('badge shows the state, escapes Odoo names and is hidden when disconnected', () => {
    assert.match(renderOdooBadge(doneTask()), /Not linked/);
    assert.match(renderOdooBadge(doneTask()), /openOdooPicker\('h1'\)/);
    assert.match(renderOdooBadge(doneTask(linked())), /P \/ &lt;T&gt; · Linked/);
    assert.match(renderOdooBadge(doneTask(linked())), /openOdooEditor\('\d+'\)" title="Edit Odoo task"/);

    localStorage.removeItem('chrono_odoo_config');
    assert.equal(renderOdooBadge(doneTask(linked())), '');
});

test('deleting a synced task says that its Odoo lines remain', () => {
    state.history = [doneTask(linked({ '2026-11-24': { id: 1 } }))];

    deleteTask('h1');

    assert.match(document.querySelector('#confirmModal .modal-body p').textContent,
        /1 Odoo timesheet line\(s\) will remain/);
    assert.equal(state.history.length, 1);
});

test('push runs the reviewed plan once and cannot be repeated', async () => {
    state.history = [doneTask(linked())];
    const calls = mockOdoo(call => call.method === 'create' ? [77] : []);

    await ui.openOdooSync();
    assert.equal($('odooPushBtn').disabled, false);

    await Promise.all([ui.pushPlan(), ui.pushPlan()]);

    assert.equal(calls.filter(c => c.method === 'create').length, 1);
    assert.equal(state.history[0].odoo.lines['2026-11-24'].id, 77);
    assert.equal($('odooPushBtn').disabled, true);
    assert.match($('odooSyncSummary').textContent, /1 line\(s\) synced/);
});

test('review modal shows the connection error and keeps push disabled', async () => {
    state.history = [doneTask(linked({ '2026-11-24': { id: 1 } }))];
    mockEnv.fetchHandler = () => { throw new TypeError('Failed to fetch'); };

    await ui.openOdooSync();

    assert.equal($('odooPushBtn').disabled, true);
    assert.match($('odooSyncRows').children[0].textContent, /nginx CORS/);
});

test('picking a search result links the task', async () => {
    state.history = [doneTask()];
    mockOdoo(() => [{ id: 10, name: 'T', project_id: [1, 'P'] }]);

    ui.openOdooPicker('h1');
    await ui.runSearch();
    $('odooPickerResults').children[0].click();

    assert.deepEqual(state.history[0].odoo,
        { server: SERVER, projectId: 1, taskId: 10, label: 'P / T', lines: {} });
});

test('connect never sends the saved API key to a different server', async () => {
    ui.fillOdooSettings();
    $('odooUrlInput').value = 'https://evil.example.com';

    await ui.handleConnect();

    assert.equal(mockEnv.fetchCalls.length, 0);
    assert.match($('odooStatus').textContent, /Fill in/);
});

test('creating a task from the picker creates it once and links it', async () => {
    state.history = [doneTask()];
    const calls = mockOdoo(call => {
        if (call.model === 'project.project') return [{ id: 4, name: 'Proj' }];
        return call.method === 'create' ? [31] : [];
    });
    const creates = () => calls.filter(c => c.method === 'create').length;

    ui.openOdooPicker('h1');
    await ui.showCreateForm();
    assert.equal($('odooNewTaskName').value, 'Done');

    await ui.handleCreateTask(); // no project chosen yet
    assert.equal(creates(), 0);
    assert.match($('odooCreateError').textContent, /choose a project/);

    $('odooNewTaskProject').value = '4';
    await Promise.all([ui.handleCreateTask(), ui.handleCreateTask()]);

    assert.equal(creates(), 1);
    assert.deepEqual(state.history[0].odoo,
        { server: SERVER, projectId: 4, taskId: 31, label: 'Proj / Done', lines: {} });
});

test('a failed task creation shows the Odoo error and links nothing', async () => {
    state.history = [doneTask()];
    mockEnv.fetchHandler = (url, options) => {
        const { args } = JSON.parse(options.body).params;
        const payload = args[4] === 'create'
            ? { error: { data: { message: 'You are not allowed to create tasks' } } }
            : { result: args[3] === 'project.project' ? [{ id: 4, name: 'Proj' }] : [] };
        return { ok: true, status: 200, json: async () => payload };
    };

    ui.openOdooPicker('h1');
    await ui.showCreateForm();
    $('odooNewTaskProject').value = '4';
    await ui.handleCreateTask();

    assert.match($('odooCreateError').textContent, /not allowed/);
    assert.equal(state.history[0].odoo, undefined);
});

const boxes = (node = $('odooSyncRows')) =>
    node.children.flatMap(c => (c.tagName === 'INPUT' && c.type === 'checkbox' ? [c] : boxes(c)));
const tick = (box, on = true) => { box.checked = on; box.onchange(); };
const settle = () => new Promise(resolve => setTimeout(resolve, 10));
const plainTask = (id, ...days) => ({
    id,
    title: id,
    timeLog: days.map(d => ({ start: new Date(2026, 10, d, 9).toISOString(), end: new Date(2026, 10, d, 10).toISOString() }))
});
const inWeek = () => {
    document.querySelector('.tab-btn.active').classList.remove('active');
    document.querySelector('[data-view="week"]').classList.add('active');
};
const linkTo = async (name) => {
    ui.linkSelected();
    await ui.runSearch();
    $('odooPickerResults').children.find(o => o.children[0].textContent === name).click();
    await settle();
};
const odooTasks = [{ id: 10, name: 'A', project_id: [1, 'P'] }, { id: 20, name: 'B', project_id: [1, 'P'] }];

test('ticked tasks are linked as a group, then the rest as another group', async () => {
    state.history = ['t1', 't2', 't3', 't4'].map(id => plainTask(id, 24));
    inWeek();
    mockOdoo(call => (call.method === 'search_read' && call.model === 'project.task' ? odooTasks : []));
    await ui.openOdooSync();
    assert.equal($('odooBulkBar').classList.contains('hidden'), false);
    assert.equal($('odooBulkLinkBtn').disabled, true);

    tick(boxes()[0]);
    tick(boxes()[2]);
    assert.equal($('odooBulkCount').textContent, '2 of 4 task(s) selected');
    await linkTo('A');

    assert.deepEqual(state.history.map(t => t.odoo?.taskId), [10, undefined, 10, undefined]);
    assert.equal(boxes().length, 2);
    assert.equal($('odooBulkCount').textContent, '0 of 2 task(s) selected');

    $('odooBulkAll').checked = true;
    boxes().forEach(box => tick(box));
    await linkTo('B');

    assert.deepEqual(state.history.map(t => t.odoo.taskId), [10, 20, 10, 20]);
    assert.equal($('odooBulkBar').classList.contains('hidden'), true);
});

test('a task with two days is one selection', async () => {
    state.history = [plainTask('two', 23, 24), plainTask('one', 24)];
    inWeek();
    mockOdoo(() => []);
    await ui.openOdooSync();

    assert.equal(boxes().length, 3);
    tick(boxes()[0]); // the 23rd belongs to "two"

    assert.deepEqual(boxes().map(b => b.checked), [true, true, false]);
    assert.equal($('odooBulkCount').textContent, '1 of 2 task(s) selected');
});

test('a new Odoo task can be created for the whole group, once, with a name you type', async () => {
    state.history = [plainTask('t1', 24), plainTask('t2', 24)];
    const calls = mockOdoo(call => {
        if (call.model === 'project.project') return [{ id: 4, name: 'Proj' }];
        return call.method === 'create' ? [31] : [];
    });
    await ui.openOdooSync();
    boxes().forEach(box => tick(box));

    ui.linkSelected();
    assert.match($('odooPickerTitle').textContent, /2 ChronoFlow tasks/);
    assert.equal($('odooPickerUnlinkBtn').classList.contains('hidden'), true);
    await ui.showCreateForm();
    assert.equal($('odooNewTaskName').value, '');
    $('odooNewTaskName').value = 'Shared';
    $('odooNewTaskProject').value = '4';
    await ui.handleCreateTask();
    await settle();

    assert.equal(calls.filter(c => c.method === 'create').length, 1);
    assert.deepEqual(state.history.map(t => t.odoo.label), ['Proj / Shared', 'Proj / Shared']);
});

test('nothing can be linked while a push is running', async () => {
    state.history = [doneTask(linked()), plainTask('loose', 24)];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    mockEnv.fetchHandler = async (url, options) => {
        const method = JSON.parse(options.body).params.args[4];
        if (method === 'create') await gate;
        return { ok: true, status: 200, json: async () => ({ result: method === 'create' ? [7] : [] }) };
    };
    await ui.openOdooSync();
    tick(boxes()[0]);
    $('odooPickerModal').classList.add('hidden');

    const push = ui.pushPlan();
    ui.linkSelected();

    assert.equal($('odooPickerModal').classList.contains('hidden'), true);
    assert.equal($('odooBulkLinkBtn').disabled, true);
    release();
    await push;
    assert.equal($('odooBulkLinkBtn').disabled, false);
});

const find = (node, tag) => node.children.flatMap(c => (c.tagName === tag ? [c] : find(c, tag)));
const accepts = () => find($('odooSyncRows'), 'BUTTON').filter(b => b.textContent === 'Accept');

test('a suggestion is shown but links only on Accept', async () => {
    state.history = [{ ...plainTask('x', 24), title: 'Fix login token' }, plainTask('other', 24)];
    mockOdoo(call => (call.model === 'project.task'
        ? [{ id: 10, name: 'Login token expiry fix', project_id: [1, 'P'] }]
        : []));

    await ui.openOdooSync();

    assert.equal(accepts().length, 1);
    assert.equal(state.history[0].odoo, undefined);

    accepts()[0].onclick();
    await settle();

    assert.equal(state.history[0].odoo.taskId, 10);
    assert.equal(state.history[0].odoo.label, 'P / Login token expiry fix');
    assert.equal(state.history[1].odoo, undefined);
    assert.equal(accepts().length, 0);
});

test('failing to load suggestions still shows the review list', async () => {
    state.history = [plainTask('x', 24)];
    mockEnv.fetchHandler = () => { throw new TypeError('Failed to fetch'); };

    await ui.openOdooSync();

    assert.equal(boxes().length, 1);
    assert.equal(accepts().length, 0);
});

test('the picker hides delivered stages until you tick them', async () => {
    state.history = [doneTask()];
    const domains = [];
    mockEnv.fetchHandler = (url, options) => {
        const args = JSON.parse(options.body).params.args;
        if (args[3] === 'project.task') domains.push(args[5][0]);
        const result = args[3] === 'project.task.type'
            ? [{ id: 1, name: 'To Do' }, { id: 2, name: 'Delivered' }, { id: 3, name: 'delivered ' }]
            : [];
        return { ok: true, status: 200, json: async () => ({ result }) };
    };
    const excluded = () => domains.at(-1).find(term => term[0] === 'stage_id')?.[2];

    ui.openOdooPicker('h1');
    await ui.runSearch();

    assert.deepEqual(excluded(), [2, 3]);
    assert.equal($('odooPickerStagesSummary').textContent, 'Stages (1 hidden)');
    assert.match($('odooPickerResults').children[0].textContent, /showing more stages/);

    const delivered = $('odooPickerStageList').children[1].children[0];
    assert.equal(delivered.checked, false);
    tick(delivered);
    await settle();

    assert.equal(excluded(), undefined);
    assert.equal($('odooPickerStagesSummary').textContent, 'Stages');
    ui.closeOdooPicker();
});

test('a linked task can be edited from the picker', async () => {
    ['odooEditorModal', 'odooEditorForm', 'odooEditError', 'odooEditSaveBtn']
        .forEach(id => registerElement(createMockElement('div', { id })));
    $('odooEditorModal').classList.add('hidden');
    state.history = [doneTask()];
    const calls = mockOdoo(() => []);

    ui.openOdooPicker('h1');
    assert.equal($('odooPickerEditBtn').classList.contains('hidden'), true);

    state.history = [doneTask(linked())];
    ui.openOdooPicker('h1');
    assert.equal($('odooPickerEditBtn').classList.contains('hidden'), false);
    ui.editPickerTask();
    await settle();

    assert.equal($('odooPickerModal').classList.contains('hidden'), true);
    assert.equal($('odooEditorModal').classList.contains('hidden'), false);
    assert.ok(calls.some(c => c.model === 'project.task' && c.method === 'read'));
});

test('switching Odoo off removes its actions and keeps the connection and links', () => {
    state.history = [doneTask(linked())];
    ui.fillOdooSettings();
    assert.equal($('odooEnabledInput').checked, true);

    ui.toggleOdoo(false);

    assert.equal(renderOdooBadge(state.history[0]), '');
    assert.equal(renderOdooMenuItem(state.history[0]), '');
    for (const id of ['odooSyncBtn', 'odooBoardBtn', 'odooSettingsBody']) {
        assert.equal($(id).classList.contains('hidden'), true, id);
    }
    assert.equal(state.history[0].odoo.taskId, 10);
    assert.ok(localStorage.getItem('chrono_odoo_config'));
    ui.fillOdooSettings();
    assert.equal($('odooEnabledInput').checked, false);

    ui.toggleOdoo(true);

    assert.match(renderOdooBadge(state.history[0]), /Linked/);
    assert.match(renderOdooMenuItem(state.history[0]), /Edit Odoo task/);
    for (const id of ['odooSyncBtn', 'odooBoardBtn', 'odooSettingsBody']) {
        assert.equal($(id).classList.contains('hidden'), false, id);
    }
});
