/**
 * @file odooChatter.test.mjs
 * @description Unit tests for chatter text conversion, edit rules, tracking labels and note saving
 * @requires node:test, node:assert/strict, ./helpers/mockEnv.mjs, ../src/js/odooChatter.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installMockEnv, resetMockEnv, mockEnv } from './helpers/mockEnv.mjs';

installMockEnv();

const chatter = await import('../src/js/odooChatter.js');
const { saveOdooConfig } = await import('../src/js/odoo.js');

const note = (extra = {}) => ({
    id: 5, author: { id: 3, name: 'Me' }, message_type: 'comment', is_note: true,
    body: '<p>hi</p>', trackingValues: [], write_date: 'v1', ...extra
});

test.beforeEach(() => resetMockEnv());

test('textToHtml escapes everything and builds paragraphs and line breaks', () => {
    assert.equal(chatter.textToHtml('\n\n  one\r\ntwo\n\n\n\nthree  \n'), '<p>  one<br>two</p><p>three</p>');
    assert.equal(chatter.textToHtml('<img src=x onerror=alert(1)> "&\''),
        '<p>&lt;img src=x onerror=alert(1)&gt; &quot;&amp;&#39;</p>');
    assert.throws(() => chatter.textToHtml('  \n '), /Note is empty/);
});

test('text survives the round trip through HTML, hostile characters included', () => {
    const text = 'a <b> & "c" \'d\' &amp;\nsecond  line\n\nnew paragraph';
    assert.equal(chatter.noteBodyToText(chatter.textToHtml(text)), text);
    assert.equal(chatter.noteBodyToText('<p>a</p>\n<p>b<br/>\nc &amp; d</p>'), 'a\n\nb\nc & d');
    assert.equal(chatter.noteBodyToText('line<br>two'), 'line\ntwo');
});

test('isPlainNoteBody accepts only paragraphs, line breaks and text', () => {
    for (const body of ['', false, 'text', '<p>a<br>b<br />c</p>', '<p>&lt;a&gt;</p>']) {
        assert.equal(chatter.isPlainNoteBody(body), true, String(body));
    }
    for (const body of ['<p><a href="x">l</a></p>', '<p class="x">a</p>', '<ul><li>a</li></ul>',
        '<div>a</div>', '<p><img src=x></p>', '<p><b>a</b></p>', '<!-- c --><p>a</p>']) {
        assert.equal(chatter.isPlainNoteBody(body), false, body);
    }
});

test('only own plain log notes without change records are editable', () => {
    const check = (message, partner = 3) => chatter.canEditMessage(message, partner);

    assert.deepEqual(check(note()), { editable: true, reason: '' });
    assert.deepEqual(check(note(), 4), { editable: false, reason: '' });
    assert.deepEqual(check(note(), null), { editable: false, reason: '' });
    assert.deepEqual(check(note({ author: [['clear']] })), { editable: false, reason: '' });
    assert.deepEqual(check(note({ is_note: false })), { editable: false, reason: '' });
    assert.deepEqual(check(note({ message_type: 'notification' })), { editable: false, reason: '' });
    assert.match(check(note({ trackingValues: [{}] })).reason, /change records/);
    assert.match(check(note({ body: '<p><b>x</b></p>' })).reason, /Formatted/);
});

test('empty deleted notes are hidden, change records and attachments are not', () => {
    assert.equal(chatter.isVisibleMessage(note({ body: '' })), false);
    assert.equal(chatter.isVisibleMessage(note({ body: '<p><br></p>' })), false);
    assert.equal(chatter.isVisibleMessage(note({ body: '', trackingValues: [{}] })), true);
    assert.equal(chatter.isVisibleMessage(note({ body: '', subtype_description: 'Task Created' })), true);
    assert.equal(chatter.isVisibleMessage(note({ body: '', attachment_ids: [{ name: 'a' }] })), true);
});

test('formatTracking names the field with old and new values', () => {
    const value = (v, fieldType = 'char') => ({ value: v, fieldType });
    assert.deepEqual(chatter.formatTracking([
        { changedField: 'Stage', oldValue: value('To Do'), newValue: value('Done') },
        { changedField: 'Deadline', oldValue: value(false), newValue: value('2026-12-01') },
        { changedField: 'Active', oldValue: value(true, 'boolean'), newValue: value(false, 'boolean') },
        { changedField: 'Hours', oldValue: value(0, 'float'), newValue: value(2, 'float') }
    ]), ['Stage: To Do → Done', 'Deadline: None → 2026-12-01', 'Active: Yes → No', 'Hours: 0 → 2']);
});

test('saveNoteEdit writes escaped HTML only when the note is unchanged', async () => {
    saveOdooConfig({ url: 'https://erp', db: 'prod', apiKey: 'k', uid: 7 });
    let stamp = 'v1';
    const writes = [];
    mockEnv.fetchHandler = (url, options) => {
        const [, , , , method, args] = JSON.parse(options.body).params.args;
        if (method === 'write') writes.push(args);
        const result = method === 'read' ? [{ write_date: stamp }] : true;
        return { ok: true, status: 200, json: async () => ({ result }) };
    };

    assert.deepEqual(await chatter.saveNoteEdit(note(), 'a<b'), { result: 'ok' });
    assert.deepEqual(writes, [[[5], { body: '<p>a&lt;b</p>' }]]);

    stamp = 'v2';
    assert.equal((await chatter.saveNoteEdit(note(), 'x')).result, 'conflict');
    assert.deepEqual(await chatter.saveNoteEdit(note(), '  '), { result: 'error', message: 'Note is empty.' });
    assert.equal(writes.length, 1);
});
