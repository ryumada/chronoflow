/**
 * @file odooSync.test.mjs
 * @description Unit tests for day splitting, rounding, sync status, planning and applying
 * @requires node:test, node:assert/strict, ./helpers/mockEnv.mjs, ../src/js/odooSync.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installMockEnv, resetMockEnv, mockEnv } from './helpers/mockEnv.mjs';

installMockEnv();

const sync = await import('../src/js/odooSync.js');
const { saveOdooConfig } = await import('../src/js/odoo.js');
const { state } = await import('../src/js/state.js');

const SERVER = 'https://erp.example.com|prod';
const CFG = { url: 'https://erp.example.com', db: 'prod', login: 'me', apiKey: 'k3y', uid: 7 };

// Local-time constructor keeps these tests independent of the machine timezone.
const at = (day, h, m = 0, s = 0) => new Date(2026, 10, day, h, m, s).toISOString();
const seg = (start, end) => ({ start, end });

const makeTask = (id, timeLog, lines, extra = {}) => ({
    id,
    title: `Task ${id}`,
    timeLog,
    odoo: { server: SERVER, projectId: 1, taskId: 10, label: 'P / T', lines: lines || {} },
    ...extra
});
const line = (id, minutes, name, taskId = 10) => ({ id, minutes, name, taskId });

test.beforeEach(() => {
    resetMockEnv();
    state.tasks = [];
    state.history = [];
});

test('splitByLocalDay splits a segment at local midnight', () => {
    const days = sync.splitByLocalDay([seg(at(29, 23, 30), at(30, 0, 30))]);
    assert.deepEqual(days, { '2026-11-29': 30 * 60000, '2026-11-30': 30 * 60000 });
});

test('computeDayLines sums segments and rounds to whole minutes', () => {
    const task = makeTask('a', [seg(at(30, 9), at(30, 10)), seg(at(30, 11), at(30, 11, 37))]);
    assert.deepEqual(sync.computeDayLines(task, true), { '2026-11-30': { minutes: 97, name: 'Task a' } });
});

test('computeDayLines handles sub-minute days according to the setting', () => {
    const task = makeTask('a', [seg(at(30, 9), at(30, 9, 0, 20))]);
    assert.equal(sync.computeDayLines(task, true)['2026-11-30'].minutes, 1);
    assert.deepEqual(sync.computeDayLines(task, false), {});
});

test('getSyncStatus reports each state', () => {
    const log = [seg(at(30, 9), at(30, 10))];
    const status = (task, server = SERVER) => sync.getSyncStatus(task, server, true);

    assert.equal(status({ id: 'x', title: 'x', timeLog: log }), 'unlinked');
    assert.equal(status(makeTask('a', log)), 'linked');
    assert.equal(status(makeTask('a', log, { '2026-11-30': line(1, 60, 'Task a') })), 'synced');
    assert.equal(status(makeTask('a', log, { '2026-11-30': line(1, 30, 'Task a') })), 'changed');
    assert.equal(status(makeTask('a', log, { '2026-11-30': line(1, 60, 'Old title') })), 'changed');
    assert.equal(status(makeTask('a', log, { '2026-11-30': line(1, 60, 'Task a', 99) })), 'changed');
    assert.equal(status(makeTask('a', log), 'https://other|db'), 'unlinked');
});

test('buildSyncPlan emits create, write, skip, unlink, missing and unlinked rows', () => {
    const log = [27, 28, 29].map(d => seg(at(d, 9), at(d, 10)));
    const task = makeTask('a', log, {
        '2026-11-26': line(1, 60, 'Task a'),
        '2026-11-27': line(2, 60, 'Task a'),
        '2026-11-28': line(3, 15, 'Task a'),
        '2026-11-30': line(4, 60, 'Task a')
    });
    const loose = { id: 'b', title: 'Loose', timeLog: [seg(at(30, 9), at(30, 10))] };

    const rows = sync.buildSyncPlan([task, loose], SERVER, true, new Set([1, 2, 3]));

    assert.deepEqual(rows.map(r => [r.taskId, r.date, r.op]), [
        ['a', '2026-11-26', 'unlink'],
        ['a', '2026-11-27', 'skip'],
        ['a', '2026-11-28', 'write'],
        ['a', '2026-11-29', 'create'],
        ['a', '2026-11-30', 'missing'],
        ['b', '2026-11-30', 'unlinked']
    ]);
    assert.equal(rows[0].confirmed, false);
    assert.equal(rows[4].confirmed, false);
    assert.deepEqual(sync.collectStoredLineIds([task, loose], SERVER), [1, 2, 3, 4]);
});

function mockRpc(handler) {
    const calls = [];
    saveOdooConfig(CFG);
    mockEnv.fetchHandler = (url, options) => {
        const [, , , , method, args] = JSON.parse(options.body).params.args;
        calls.push({ method, args });
        const payload = handler(method, args, calls.length);
        return { ok: true, status: 200, json: async () => payload };
    };
    return calls;
}

test('applySyncPlan runs in order, sends full-precision hours and stores ids', async () => {
    const task = makeTask('a', [seg(at(29, 9), at(29, 9, 1)), seg(at(30, 9), at(30, 10))], {
        '2026-11-30': line(5, 30, 'Task a')
    });
    state.history = [task];
    const calls = mockRpc(method => ({ result: method === 'create' ? [42] : true }));

    const rows = sync.buildSyncPlan([task], SERVER, true, new Set([5]));
    await sync.applySyncPlan(rows, new Map([['a', task]]));

    assert.deepEqual(calls.map(c => c.method), ['create', 'write']);
    assert.deepEqual(calls[0].args[0][0], {
        date: '2026-11-29', name: 'Task a', unit_amount: 1 / 60, project_id: 1, task_id: 10
    });
    assert.deepEqual(calls[1].args[0], [5]);
    assert.equal(task.odoo.lines['2026-11-29'].id, 42);
    assert.equal(task.odoo.lines['2026-11-30'].minutes, 60);
    assert.equal(sync.getSyncStatus(task, SERVER, true), 'synced');
});

test('applySyncPlan keeps earlier ids when a later line fails, and carries on', async () => {
    const task = makeTask('a', [28, 29, 30].map(d => seg(at(d, 9), at(d, 10))));
    state.history = [task];
    mockRpc((method, args, n) => n === 2
        ? { error: { data: { message: 'boom' } } }
        : { result: [100 + n] });

    const progress = [];
    const rows = sync.buildSyncPlan([task], SERVER, true, new Set());
    await sync.applySyncPlan(rows, new Map([['a', task]]), (row, result, msg) => progress.push([result, msg]));

    assert.deepEqual(progress, [['ok', undefined], ['error', 'boom'], ['ok', undefined]]);
    const saved = JSON.parse(localStorage.getItem('chrono_history'))[0].odoo.lines;
    assert.deepEqual(Object.keys(saved), ['2026-11-28', '2026-11-30']);
});

test('applySyncPlan only deletes or resolves rows the user confirmed', async () => {
    const task = makeTask('a', [seg(at(30, 9), at(30, 10))], {
        '2026-11-28': line(1, 60, 'Task a'),
        '2026-11-29': line(2, 60, 'Task a'),
        '2026-11-30': line(3, 60, 'Task a')
    });
    state.history = [task];
    const calls = mockRpc(method => ({ result: method === 'create' ? [9] : true }));
    const byId = new Map([['a', task]]);
    const rows = sync.buildSyncPlan([task], SERVER, true, new Set([1]));

    await sync.applySyncPlan(rows, byId);
    assert.equal(calls.length, 0);

    rows[0].confirmed = true;          // unlink day 28
    rows[1].resolution = 'forget';     // day 29 has no time left
    rows[2].resolution = 'recreate';   // day 30
    await sync.applySyncPlan(rows, byId);

    assert.deepEqual(calls.map(c => c.method), ['unlink', 'create']);
    assert.deepEqual(Object.keys(task.odoo.lines), ['2026-11-30']);
    assert.equal(task.odoo.lines['2026-11-30'].id, 9);
});
