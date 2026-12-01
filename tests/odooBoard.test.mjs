/**
 * @file odooBoard.test.mjs
 * @description Unit tests for the Odoo task board, pending moves, the edit window and menu entry
 * @requires node:test, node:assert/strict, ./helpers/mockEnv.mjs, ../src/js/odooBoard.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installMockEnv, resetMockEnv, registerElement, createMockElement, mockEnv, answerConfirm } from './helpers/mockEnv.mjs';

installMockEnv();

const ui = await import('../src/js/odooBoard.js');
const { renderOdooMenuItem } = await import('../src/js/ui.js');
const chatterUI = await import('../src/js/odooChatterUI.js');
const { state } = await import('../src/js/state.js');

const SERVER = 'https://erp|prod';
const IDS = [
    'odooBoardBtn', 'odooBoardModal', 'odooBoardProject', 'odooBoardMine', 'odooBoardNotice',
    'odooBoardColumns', 'odooBoardPending', 'odooBoardPendingText', 'odooBoardSaveBtn',
    'odooEditorModal', 'odooEditorForm', 'odooEditError', 'odooEditSaveBtn', 'odooEditName',
    'odooEditStages', 'odooEditPriority', 'odooEditDeadline', 'odooEditSequence', 'odooEditTagFilter', 'odooEditTags',
    'odooEditUserFilter', 'odooEditUsers', 'odooEditDescription', 'odooEditOpenLink',
    'odooNoteInput', 'odooNoteBtn', 'odooChatterStatus', 'odooChatterList', 'odooChatterMoreBtn'
];
const $ = id => document.getElementById(id);
const hidden = id => $(id).classList.contains('hidden');

let odooTasks;
let writes;
let beforeAnswer;
let messages;
let posted;
let edits;
let postedKwargs;

const record = (id, extra = {}) => ({
    id, name: `Task ${id}`, stage_id: [1, 'To Do'], date_deadline: false, tag_ids: [], user_ids: [7],
    sequence: 10, priority: '0', write_date: 'v1', project_id: [4, 'Proj'],
    description: '<p>Hello <img src=x onerror=alert(1)></p>', ...extra
});

const message = (id, extra = {}) => ({
    id, author: { id: 3, name: 'Me' }, message_type: 'comment', is_note: true, body: `<p>note ${id}</p>`,
    date: '2026-11-24 09:00:00', trackingValues: [], attachment_ids: [], write_date: 'v1', ...extra
});

function answerMessages(method, args) {
    if (method === 'search') {
        const before = args[0].find(c => c[0] === 'id')?.[2] ?? Infinity;
        return Object.keys(messages).map(Number).filter(id => id < before).sort((a, b) => b - a).slice(0, 31);
    }
    if (method === 'message_format') return args[0].map(id => ({ ...messages[id] }));
    if (method === 'read') return args[0].map(id => ({ id, write_date: messages[id].write_date }));
    const [[id], vals] = args;
    edits.push([id, vals]);
    Object.assign(messages[id], vals, { write_date: 'v2' });
    return true;
}

function answer(model, method, args) {
    if (model === 'res.users' && method === 'read') return [{ lang: 'en_US', partner_id: [3, 'Me'] }];
    if (model === 'mail.message') return answerMessages(method, args);
    if (method === 'message_post') {
        const id = Math.max(0, ...Object.keys(messages).map(Number)) + 1;
        messages[id] = message(id);
        posted.push(args[0]);
        return `mail.message(${id},)`;
    }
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
    messages = {};
    posted = [];
    edits = [];
    mockEnv.fetchHandler = async (url, options) => {
        const [, , , model, method, args, kwargs] = JSON.parse(options.body).params.args;
        await beforeAnswer?.(model, method);
        if (method === 'message_post') postedKwargs = kwargs;
        const result = answer(model, method, args);
        return { ok: true, status: 200, json: async () => ({ result }) };
    };
    state.tasks = [];
    state.history = [];
});

// Leave no window open or pending move behind for the next test.
test.afterEach(async () => {
    for (let i = 0; i < 2; i += 1) {
        const closing = ui.handleOdooBoardEscape();
        if (!hidden('alertModal')) answerConfirm(true);
        await closing;
    }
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
    const closing = ui.closeOdooBoard();
    assert.match(answerConfirm(false), /Discard 1 unsaved/);
    await closing;
    assert.equal(hidden('odooBoardModal'), false);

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
    assert.equal(hidden('alertModal'), true);
    assert.equal(hidden('odooEditorModal'), true);

    await ui.openOdooEditor(11);
    $('odooEditName').value = '';
    await ui.saveEditor();
    assert.match($('odooEditError').textContent, /name is required/);

    $('odooEditName').value = 'Task 11';
    $('odooEditDeadline').validity = { badInput: true };
    await ui.saveEditor();
    assert.match($('odooEditError').textContent, /complete deadline/);

    const closing = ui.closeOdooEditor();
    answerConfirm(false);
    await closing;
    assert.equal(hidden('odooEditorModal'), false);
    assert.equal(writes.length, 0);
});

test('Now sets the deadline to today, written on Save', async () => {
    await ui.openOdooEditor(11);

    ui.setDeadlineToday();
    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
        .map(part => String(part).padStart(2, '0')).join('-');
    assert.equal($('odooEditDeadline').value, today);
    assert.equal(writes.length, 0);

    await ui.saveEditor();
    assert.deepEqual(writes, [[11, { date_deadline: today }]]);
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

const entries = () => $('odooChatterList').children;
const buttons = node => node.children.flatMap(c => (c.tagName === 'BUTTON' ? [c] : buttons(c)));
const button = (node, label) => buttons(node).find(b => b.textContent === label);
const textarea = node => node.children.flatMap(c => (c.tagName === 'TEXTAREA' ? [c] : c.children))
    .find(c => c.tagName === 'TEXTAREA');
const type = (input, value) => {
    input.value = value;
    input.dispatchEvent({ type: 'input' });
};

test('chatter shows messages as text and offers Edit only on own plain notes', async () => {
    messages = {
        1: message(1, { body: '', trackingValues: [{ changedField: 'Stage', oldValue: { value: 'A' }, newValue: { value: 'B' } }] }),
        2: message(2, { author: { id: 9, name: 'Other' } }),
        3: message(3, { body: '<p><b><img src=x onerror=alert(1)>bold</b></p>' }),
        4: message(4, { body: '<p>mine &amp; plain</p>' }),
        5: message(5, { body: '' })
    };

    await ui.openOdooEditor(11);

    assert.equal(entries().length, 4); // the emptied note is hidden
    const [mine, formatted, others, tracking] = entries();
    assert.equal(mine.children[1].textContent, 'mine & plain');
    assert.equal(mine.children[1].children.length, 0);
    assert.ok(button(mine, 'Edit'));
    assert.equal(formatted.children[1].textContent, 'bold');
    assert.equal(button(formatted, 'Edit'), undefined);
    assert.match(formatted.children.at(-1).textContent, /Edit in Odoo/);
    assert.equal(button(others, 'Edit'), undefined);
    assert.equal(tracking.children[1].textContent, 'Stage: A → B');
});

test('Log note posts escaped text once, with no recipients', async () => {
    await ui.openOdooEditor(11);
    $('odooNoteInput').value = '<b>hi</b>';

    await Promise.all([chatterUI.logNote(), chatterUI.logNote()]);

    assert.equal(posted.length, 1);
    assert.deepEqual(postedKwargs,
        { body: '<p>&lt;b&gt;hi&lt;/b&gt;</p>', message_type: 'comment', subtype_xmlid: 'mail.mt_note' });
    assert.equal($('odooNoteInput').value, '');
    assert.equal(entries().length, 1);
});

test('editing own note writes once and shows the new text', async () => {
    messages = { 4: message(4) };
    await ui.openOdooEditor(11);

    button(entries()[0], 'Edit').click();
    type(textarea(entries()[0]), 'changed <x>');
    await Promise.all([chatterUI.saveEdit(4), chatterUI.saveEdit(4)]);

    assert.deepEqual(edits, [[4, { body: '<p>changed &lt;x&gt;</p>' }]]);
    assert.equal(entries()[0].children[1].textContent, 'changed <x>');
});

test('a note changed in Odoo is not overwritten, and Cancel reloads it', async () => {
    messages = { 4: message(4) };
    await ui.openOdooEditor(11);
    button(entries()[0], 'Edit').click();
    type(textarea(entries()[0]), 'mine');
    Object.assign(messages[4], { body: '<p>theirs</p>', write_date: 'other' });

    await chatterUI.saveEdit(4);

    assert.equal(edits.length, 0);
    assert.equal(button(entries()[0], 'Save').disabled, true);
    await chatterUI.cancelEdit();
    assert.equal(entries()[0].children[1].textContent, 'theirs');
});

test('starting another edit asks before dropping the changed one', async () => {
    messages = { 4: message(4), 5: message(5) };
    await ui.openOdooEditor(11);
    button(entries()[0], 'Edit').click();
    type(textarea(entries()[0]), 'changed');

    const kept = chatterUI.startEdit(4);
    assert.match(answerConfirm(false), /other note/);
    await kept;
    assert.ok(textarea(entries()[0]));
    assert.equal(textarea(entries()[1]), undefined);

    const dropped = chatterUI.startEdit(4);
    answerConfirm(true);
    await dropped;
    assert.equal(textarea(entries()[0]), undefined);
    assert.ok(textarea(entries()[1]));
    await chatterUI.cancelEdit();
});

test('Load older appends the next page', async () => {
    for (let id = 1; id <= 35; id += 1) messages[id] = message(id);
    await ui.openOdooEditor(11);
    assert.equal(entries().length, 30);
    assert.equal(hidden('odooChatterMoreBtn'), false);

    await Promise.all([chatterUI.loadOlder(), chatterUI.loadOlder()]);

    assert.equal(entries().length, 35);
    assert.equal(hidden('odooChatterMoreBtn'), true);
});

test('an unsent note is not lost by closing or by saving the task', async () => {
    await ui.openOdooEditor(11);
    $('odooNoteInput').value = 'draft';

    const closing = ui.closeOdooEditor();
    answerConfirm(false);
    await closing;
    assert.equal(hidden('odooEditorModal'), false);

    $('odooEditSequence').value = '1';
    const refused = ui.saveEditor();
    assert.match(answerConfirm(false), /note is not saved/);
    await refused;
    assert.equal(writes.length, 0);

    const accepted = ui.saveEditor();
    answerConfirm(true);
    await accepted;
    assert.equal(writes.length, 1);
    assert.equal(hidden('odooEditorModal'), true);
});

test('a refused note keeps the text and shows the Odoo message', async () => {
    await ui.openOdooEditor(11);
    $('odooNoteInput').value = 'draft';
    mockEnv.fetchHandler = async () => ({
        ok: true, status: 200,
        json: async () => ({ error: { data: { message: 'Configure the sender email' } } })
    });

    await chatterUI.logNote();

    assert.equal($('odooNoteInput').value, 'draft');
    assert.match($('odooChatterStatus').textContent, /sender email/);
});

test('priority toggle writes only when it changes and keeps higher levels', async () => {
    const saveWith = async (priority, checked) => {
        writes.length = 0;
        odooTasks[11] = record(11, { priority });
        await ui.openOdooEditor(11);
        assert.equal($('odooEditPriority').checked, priority > '0');
        $('odooEditPriority').checked = checked;
        await ui.saveEditor();
        return writes.map(([, vals]) => vals);
    };

    assert.deepEqual(await saveWith('0', true), [{ priority: '1' }]);
    assert.deepEqual(await saveWith('1', false), [{ priority: '0' }]);
    assert.deepEqual(await saveWith('3', true), []);
    assert.deepEqual(await saveWith('3', false), [{ priority: '0' }]);
    assert.deepEqual(await saveWith('0', false), []);
});

test('Ctrl+Enter or Cmd+Enter logs the note, Enter alone does not', async () => {
    await ui.openOdooEditor(11);
    chatterUI.initOdooChatter();
    const press = async (keys) => {
        $('odooNoteInput').value = 'quick note';
        $('odooNoteInput').dispatchEvent({ type: 'keydown', ...keys });
        await new Promise(resolve => setTimeout(resolve, 10));
        return posted.length;
    };

    assert.equal(await press({ key: 'Enter' }), 0);
    assert.equal(await press({ key: 'Enter', ctrlKey: true }), 1);
    assert.equal(await press({ key: 'Enter', metaKey: true }), 2);
});
