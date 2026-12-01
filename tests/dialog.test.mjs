/**
 * @file dialog.test.mjs
 * @description Unit tests for the in-app message dialog, and that no source file uses alert() or confirm()
 * @requires node:test, node:assert/strict, node:fs, ./helpers/mockEnv.mjs, ../src/js/dialog.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { installMockEnv, resetMockEnv } from './helpers/mockEnv.mjs';

installMockEnv();

const { showAlert, showConfirm, closeAlert } = await import('../src/js/dialog.js');

const $ = id => document.getElementById(id);
const hidden = () => $('alertModal').classList.contains('hidden');
const key = name => {
    const event = { key: name, stopped: false, prevented: false };
    event.stopPropagation = () => { event.stopped = true; };
    event.preventDefault = () => { event.prevented = true; };
    $('alertModal').onkeydown(event);
    return event;
};

test.beforeEach(() => resetMockEnv());

test('shows the message as text with a type, and OK closes it', async () => {
    const closed = showAlert('<img src=x>', { type: 'error', title: 'Backup failed' });

    assert.equal(hidden(), false);
    assert.equal($('alertTitle').textContent, 'Backup failed');
    assert.equal($('alertMessage').textContent, '<img src=x>');
    assert.equal($('alertModal').classList.contains('is-error'), true);
    assert.equal($('alertOkBtn').focused, true);

    $('alertOkBtn').click();
    await closed;
    assert.equal(hidden(), true);
});

test('Escape closes it, and keys never reach the app shortcuts', async () => {
    const closed = showAlert('hello');

    assert.equal(key(' ').stopped, true);
    assert.equal(hidden(), false);
    assert.equal(key('Tab').prevented, true);
    assert.equal(key('Escape').stopped, true);

    await closed;
    assert.equal(hidden(), true);
});

test('focus returns to where it was, and a newer message replaces the old one', async () => {
    const opener = $('addTaskBtn');
    document.activeElement = opener;

    const first = showAlert('first');
    const second = showAlert('second', { type: 'success' });
    await first;
    assert.equal($('alertMessage').textContent, 'second');
    assert.equal($('alertTitle').textContent, 'Done');

    closeAlert();
    await second;
    assert.equal(opener.focused, true);
});

test('a question is true only for the confirm button, and starts on Cancel', async () => {
    const ask = () => showConfirm('Delete it?', { confirmLabel: 'Delete' });

    let answer = ask();
    assert.equal($('alertOkBtn').textContent, 'Delete');
    assert.equal($('alertCancelBtn').classList.contains('hidden'), false);
    assert.equal($('alertCancelBtn').focused, true);
    $('alertOkBtn').click();
    assert.equal(await answer, true);

    answer = ask();
    $('alertCancelBtn').click();
    assert.equal(await answer, false);

    answer = ask();
    key('Escape');
    assert.equal(await answer, false);

    answer = ask();
    showAlert('something else'); // replaces the question
    assert.equal(await answer, false);
    assert.equal($('alertCancelBtn').classList.contains('hidden'), true);
    closeAlert();
});

test('no source file calls the native alert() or confirm()', () => {
    const files = ['script.js', ...readdirSync('src/js').map(name => `src/js/${name}`)];
    const offenders = files.filter(file => /(^|[^.\w])(window\.)?(alert|confirm)\(/m.test(
        readFileSync(file, 'utf8').replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, '')
    ));
    assert.deepEqual(offenders, []);
});
