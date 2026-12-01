/**
 * @file odoo.test.mjs
 * @description Unit tests for the Odoo JSON-RPC client and connection storage
 * @requires node:test, node:assert/strict, ./helpers/mockEnv.mjs, ../src/js/odoo.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installMockEnv, resetMockEnv, mockEnv } from './helpers/mockEnv.mjs';

installMockEnv();

const odoo = await import('../src/js/odoo.js');

const CFG = { url: 'https://erp.example.com', db: 'prod', login: 'me', apiKey: 'k3y', uid: 7 };

const reply = (payload) => ({ ok: true, status: 200, json: async () => payload });
const sentParams = (i) => JSON.parse(mockEnv.fetchCalls[i].options.body).params;

test.beforeEach(() => resetMockEnv());

test('rpc sends the JSON-RPC envelope without cookies and normalizes the URL', async () => {
    mockEnv.fetchHandler = () => reply({ result: 'ok' });

    assert.equal(await odoo.rpc('https://erp.example.com///', 'common', 'version', []), 'ok');

    const { url, options } = mockEnv.fetchCalls[0];
    assert.equal(url, 'https://erp.example.com/jsonrpc');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers['Content-Type'], 'application/json');
    const body = JSON.parse(options.body);
    assert.equal(body.jsonrpc, '2.0');
    assert.equal(body.method, 'call');
    assert.deepEqual(body.params, { service: 'common', method: 'version', args: [] });
});

test('rpc surfaces error.data.message from Odoo', async () => {
    mockEnv.fetchHandler = () => reply({ error: { message: 'Odoo Server Error', data: { message: 'No employee' } } });
    await assert.rejects(odoo.rpc('https://x', 'object', 'execute_kw', []), { name: 'OdooError', message: 'No employee' });
});

test('rpc maps network failure to a CORS hint and HTTP failure to its status', async () => {
    mockEnv.fetchHandler = () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(odoo.rpc('https://x', 'common', 'version', []), /nginx CORS/);

    mockEnv.fetchHandler = () => ({ ok: false, status: 404 });
    await assert.rejects(odoo.rpc('https://x', 'common', 'version', []), /HTTP 404/);
});

test('connect saves the config and returns the user name', async () => {
    const results = [{ server_version: '16.0' }, 7, [{ id: 7, name: 'Tester' }]];
    mockEnv.fetchHandler = () => reply({ result: results.shift() });

    const info = await odoo.connect({ url: 'https://erp.example.com/', db: 'prod', login: 'me', apiKey: 'k3y' });

    assert.deepEqual(info, { uid: 7, name: 'Tester', serverVersion: '16.0', versionWarning: false });
    assert.equal(odoo.getOdooConfig().url, 'https://erp.example.com');
    assert.equal(odoo.getOdooConfig().uid, 7);
    assert.equal(odoo.getServerFingerprint(), 'https://erp.example.com|prod');
});

test('connect warns on a non-16 server', async () => {
    const results = [{ server_version: '17.0' }, 7, [{ id: 7, name: 'Tester' }]];
    mockEnv.fetchHandler = () => reply({ result: results.shift() });

    const info = await odoo.connect({ ...CFG });
    assert.equal(info.versionWarning, true);
});

test('connect rejects bad credentials and stores nothing', async () => {
    const results = [{ server_version: '16.0' }, false];
    mockEnv.fetchHandler = () => reply({ result: results.shift() });

    await assert.rejects(odoo.connect({ ...CFG }), /Invalid login or API key/);
    assert.equal(odoo.getOdooConfig(), null);
});

test('config can be cleared, and sub-minute rounding defaults to on', () => {
    odoo.saveOdooConfig(CFG);
    odoo.clearOdooConfig();
    assert.equal(odoo.getOdooConfig(), null);
    assert.equal(odoo.getServerFingerprint(), null);

    assert.equal(odoo.getRoundSubMinute(), true);
    odoo.setRoundSubMinute(false);
    assert.equal(odoo.getRoundSubMinute(), false);
});

test('searchTasks filters open timesheet tasks, optionally only mine', async () => {
    odoo.saveOdooConfig(CFG);
    mockEnv.fetchHandler = () => reply({ result: [] });

    await odoo.searchTasks('login', true);
    await odoo.searchTasks('login', false);

    const [, uid, key, model, method, args, kwargs] = sentParams(0).args;
    assert.deepEqual([uid, key, model, method], [7, 'k3y', 'project.task', 'search_read']);
    assert.equal(kwargs.limit, 20);
    const base = [
        ['allow_timesheets', '=', true],
        ['is_closed', '=', false],
        '|', ['name', 'ilike', 'login'], ['project_id.name', 'ilike', 'login']
    ];
    assert.deepEqual(args[0], [...base, ['user_ids', 'in', [7]]]);
    assert.deepEqual(sentParams(1).args[5][0], base);
});

test('line helpers return the created id and the set of surviving ids', async () => {
    odoo.saveOdooConfig(CFG);

    mockEnv.fetchHandler = () => reply({ result: [55] });
    assert.equal(await odoo.createLine({ name: 'a' }), 55);

    mockEnv.fetchHandler = () => reply({ result: [{ id: 1 }] });
    assert.deepEqual(await odoo.existingLineIds([1, 2]), new Set([1]));

    mockEnv.fetchCalls.length = 0;
    assert.deepEqual(await odoo.existingLineIds([]), new Set());
    assert.equal(mockEnv.fetchCalls.length, 0);
});

test('listProjects asks for timesheet projects and createTask assigns the task to me', async () => {
    odoo.saveOdooConfig(CFG);

    mockEnv.fetchHandler = () => reply({ result: [] });
    await odoo.listProjects();
    assert.deepEqual(sentParams(0).args[5], [[['allow_timesheets', '=', true]]]);

    mockEnv.fetchCalls.length = 0;
    mockEnv.fetchHandler = () => reply({ result: [31] });
    assert.equal(await odoo.createTask({ name: 'New', projectId: 4 }), 31);
    assert.deepEqual(sentParams(0).args.slice(3, 6),
        ['project.task', 'create', [[{ name: 'New', project_id: 4, user_ids: [[6, 0, [7]]] }]]]);
});

test('board queries use the project kanban domain, stage order and the user language', async () => {
    odoo.saveOdooConfig(CFG);
    mockEnv.fetchHandler = () => reply({ result: [] });
    const call = (i) => sentParams(i).args.slice(3);

    await odoo.listStages(4, 'id_ID');
    await odoo.listBoardTasks(4, true, 'id_ID');
    await odoo.listBoardTasks(4, false);
    await odoo.listTags();
    await odoo.listUsers();
    await odoo.writeTask(9, { sequence: 1 });

    assert.deepEqual(call(0).slice(0, 3), ['project.task.type', 'search_read', [[['project_ids', '=', 4]]]]);
    assert.equal(call(0)[3].order, 'sequence, id');
    assert.deepEqual(call(0)[3].context, { lang: 'id_ID' });
    assert.deepEqual(call(1)[2], [[['display_project_id', '=', 4], ['user_ids', 'in', [7]]]]);
    assert.equal(call(1)[3].limit, odoo.BOARD_LIMIT + 1);
    assert.deepEqual(call(2)[2], [[['display_project_id', '=', 4]]]);
    assert.equal(call(2)[3].context, undefined);
    assert.equal(call(3)[0], 'project.tags');
    assert.deepEqual(call(4)[2], [[['share', '=', false]]]);
    assert.deepEqual(call(5).slice(0, 3), ['project.task', 'write', [[9], { sequence: 1 }]]);
});

test('getUserLang, readTask and getTaskWriteDate unwrap single records', async () => {
    odoo.saveOdooConfig(CFG);

    mockEnv.fetchHandler = () => reply({ result: [{ lang: 'id_ID' }] });
    assert.equal(await odoo.getUserLang(), 'id_ID');

    mockEnv.fetchCalls.length = 0;
    mockEnv.fetchHandler = () => reply({ result: [{ id: 9, write_date: 'then' }] });
    assert.equal((await odoo.readTask(9)).id, 9);
    assert.ok(sentParams(0).args[5][1].includes('description'));
    assert.equal(await odoo.getTaskWriteDate(9), 'then');

    mockEnv.fetchHandler = () => reply({ result: [] });
    assert.equal(await odoo.readTask(9), null);
    assert.equal(await odoo.getTaskWriteDate(9), null);
});

test('listMessages pages the task chatter newest first and merges write dates', async () => {
    odoo.saveOdooConfig(CFG);
    const found = Array.from({ length: odoo.CHATTER_PAGE + 1 }, (_, i) => 100 - i);
    mockEnv.fetchHandler = (url, options) => {
        const [, , , , method, args] = JSON.parse(options.body).params.args;
        if (method === 'search') return reply({ result: found });
        if (method === 'read') return reply({ result: args[0].map(id => ({ id, write_date: `w${id}` })) });
        return reply({ result: [...args[0]].reverse().map(id => ({ id })) });
    };

    const page = await odoo.listMessages(9, 200, 'id_ID');

    assert.equal(page.hasMore, true);
    assert.equal(page.messages.length, odoo.CHATTER_PAGE);
    assert.deepEqual(page.messages[0], { id: 100, write_date: 'w100' });
    const [, , , model, method, args, kwargs] = sentParams(0).args;
    assert.deepEqual([model, method], ['mail.message', 'search']);
    assert.deepEqual(args[0], [['model', '=', 'project.task'], ['res_id', '=', 9],
        ['message_type', '!=', 'user_notification'], ['id', '<', 200]]);
    assert.deepEqual(kwargs, { order: 'id desc', limit: odoo.CHATTER_PAGE + 1 });

    mockEnv.fetchCalls.length = 0;
    mockEnv.fetchHandler = () => reply({ result: [] });
    assert.deepEqual(await odoo.listMessages(9), { messages: [], hasMore: false });
    assert.equal(mockEnv.fetchCalls.length, 1);
});

test('postNote logs a note without recipients, and my partner id is unwrapped', async () => {
    odoo.saveOdooConfig(CFG);

    mockEnv.fetchHandler = () => reply({ result: 'mail.message(3,)' });
    await odoo.postNote(9, '<p>x</p>');
    assert.deepEqual(sentParams(0).args.slice(3), ['project.task', 'message_post', [[9]],
        { body: '<p>x</p>', message_type: 'comment', subtype_xmlid: 'mail.mt_note' }]);

    mockEnv.fetchHandler = () => reply({ result: [{ id: 7, partner_id: [3, 'Me'] }] });
    assert.equal(await odoo.getMyPartnerId(), 3);
});

test('listMyOpenTasks asks only for my open timesheet tasks', async () => {
    odoo.saveOdooConfig(CFG);
    mockEnv.fetchHandler = () => reply({ result: [] });

    await odoo.listMyOpenTasks();

    assert.deepEqual(sentParams(0).args[5], [[
        ['allow_timesheets', '=', true], ['is_closed', '=', false], ['user_ids', 'in', [7]]
    ]]);
});
