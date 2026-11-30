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
const { renderOdooBadge } = await import('../src/js/ui.js');
const { deleteTask } = await import('../src/js/tasks.js');
const { state } = await import('../src/js/state.js');

const SERVER = 'https://erp.example.com|prod';
const CFG = { url: 'https://erp.example.com', db: 'prod', login: 'me', apiKey: 'k3y', uid: 7, serverVersion: '16.0' };
const IDS = [
    'odooUrlInput', 'odooDbInput', 'odooLoginInput', 'odooApiKeyInput', 'odooRoundInput',
    'odooConnectBtn', 'odooDisconnectBtn', 'odooStatus', 'odooSyncBtn',
    'odooPickerModal', 'odooPickerTitle', 'odooPickerSearch', 'odooPickerMine',
    'odooPickerResults', 'odooPickerUnlinkBtn',
    'odooCreateToggleBtn', 'odooCreateForm', 'odooNewTaskName', 'odooNewTaskProject',
    'odooCreateTaskBtn', 'odooCreateError',
    'odooSyncModal', 'odooSyncRange', 'odooSyncRows', 'odooSyncSummary', 'odooPushBtn',
    'closeOdooSyncBtn', 'cancelOdooSyncBtn'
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
    assert.match(renderOdooBadge(doneTask(linked())), /P \/ &lt;T&gt; · Linked/);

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
