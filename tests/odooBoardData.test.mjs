/**
 * @file odooBoardData.test.mjs
 * @description Unit tests for board grouping, field diffs, conflict-safe saving and htmlToText
 * @requires node:test, node:assert/strict, ./helpers/mockEnv.mjs, ../src/js/odooBoardData.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installMockEnv, resetMockEnv, mockEnv } from './helpers/mockEnv.mjs';

installMockEnv();

const board = await import('../src/js/odooBoardData.js');
const { saveOdooConfig } = await import('../src/js/odoo.js');

const card = (id, stage, sequence = 10, priority = '0') =>
    ({ id, stage_id: stage ? [stage, 's'] : false, sequence, priority });
const original = {
    name: 'Task', stage_id: [1, 'New'], date_deadline: false, tag_ids: [1, 2], user_ids: [7], sequence: 10
};

test.beforeEach(() => resetMockEnv());

test('groupByStage keeps stage order, sorts like Odoo and applies pending moves', () => {
    const stages = [{ id: 1, name: 'New' }, { id: 2, name: 'Done' }];
    const tasks = [card(1, 1, 20), card(2, 1, 5), card(3, 1, 99, '1'), card(4, 1, 5), card(5, false)];

    const columns = board.groupByStage(stages, tasks, new Map([[1, 2]]));

    assert.deepEqual(columns.map(c => [c.stage.name, c.tasks.map(t => t.id)]),
        [['New', [3, 4, 2]], ['Done', [1]], ['No stage', [5]]]);
    assert.equal(columns[1].tasks[0].pending, true);
    assert.equal(board.groupByStage(stages, [card(1, 1)]).length, 2);
});

test('diffTask returns only changed fields in Odoo format and never the description', () => {
    const unchanged = {
        name: ' Task ', stageId: 1, deadline: '', tagIds: [2, 1], userIds: [7], sequence: '10', description: 'x'
    };
    assert.deepEqual(board.diffTask(original, unchanged), {});

    assert.deepEqual(board.diffTask(original, {
        name: 'New name', stageId: 2, deadline: '2026-12-01', tagIds: [], userIds: [7, 8], sequence: '3'
    }), {
        name: 'New name', stage_id: 2, date_deadline: '2026-12-01',
        tag_ids: [[6, 0, []]], user_ids: [[6, 0, [7, 8]]], sequence: 3
    });
    assert.deepEqual(board.diffTask({ ...original, date_deadline: '2026-12-01' }, { deadline: '' }),
        { date_deadline: false });
});

test('diffTask rejects an empty name and a non-integer sequence', () => {
    assert.throws(() => board.diffTask(original, { name: '  ' }), /name is required/);
    assert.throws(() => board.diffTask(original, { sequence: '1.5' }), /whole number/);
    assert.throws(() => board.diffTask(original, { sequence: '' }), /whole number/);
});

test('saveChanges skips tasks changed in Odoo and carries on after errors', async () => {
    saveOdooConfig({ url: 'https://erp', db: 'prod', apiKey: 'k', uid: 7 });
    const written = [];
    mockEnv.fetchHandler = (url, options) => {
        const [, , , , method, args] = JSON.parse(options.body).params.args;
        const id = args[0][0];
        let payload = { result: true };
        if (method === 'read') payload = { result: [{ write_date: id === 1 ? 'later' : 'then' }] };
        else if (id === 2) payload = { error: { data: { message: 'Not allowed' } } };
        else written.push(id);
        return { ok: true, status: 200, json: async () => payload };
    };
    const results = [];

    await board.saveChanges(
        [1, 2, 3].map(id => ({ id, writeDate: 'then', vals: { sequence: 1 } })),
        (change, result, message) => results.push([change.id, result, message])
    );

    assert.deepEqual(results, [[1, 'conflict', 'Changed in Odoo, reload'], [2, 'error', 'Not allowed'], [3, 'ok', undefined]]);
    assert.deepEqual(written, [3]);
});

test('htmlToText keeps the structure as plain text', () => {
    const html = `<h2>Title</h2>
        <p>Line one<br>two &amp; &lt;b&gt; &#233;&#x21; &amp;lt;</p>
        <ul><li>a</li><li>b</li></ul>
        <style>p{}</style><script>alert(1)</script><img src=x onerror=alert(1)>
        <pre>x = 1
y = 2</pre>`;

    assert.equal(board.htmlToText(html),
        'Title\nLine one\ntwo & <b> é! &lt;\n• a\n• b\n\nx = 1\ny = 2');
    assert.equal(board.htmlToText(false), '');
    assert.equal(board.htmlToText('&#99999999; &unknown;'), '&#99999999; &unknown;');
});
