/**
 * @file escaping.test.mjs
 * @description Imported titles, IDs and journal entries must render inert in every HTML template
 * @requires node:test, node:assert/strict, ./helpers/mockEnv.mjs, ../src/js/ui.js, ../src/js/history.js, ../src/js/journal.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installMockEnv, resetMockEnv } from './helpers/mockEnv.mjs';

installMockEnv();

const { renderTasks } = await import('../src/js/ui.js');
const { renderHistory } = await import('../src/js/history.js');
const { renderJournalList } = await import('../src/js/journal.js');
const { escapeHtml, escapeJsArg } = await import('../src/js/utils.js');
const { state } = await import('../src/js/state.js');

const TITLE = '<img src=x onerror=alert(1)>';
const ID = `x');alert(1);//"><img src=x onerror=alert(2)>\\`;

const task = () => ({
    id: ID,
    title: TITLE,
    timeLog: [{ start: new Date(2026, 10, 24, 9).toISOString(), end: new Date(2026, 10, 24, 10).toISOString() }],
    journal: [],
    odoo: { server: 'https://erp|prod', projectId: 1, taskId: 2, label: TITLE, lines: {} }
});

// What the browser does to an attribute value before running it as a script
const decodeAttribute = (value) => value
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

function assertInert(html) {
    assert.doesNotMatch(html, /<img/);
    const handlers = [...html.matchAll(/\son(?:click|change)="([^"]*)"/g)].map(m => decodeAttribute(m[1]));
    assert.ok(handlers.length > 0);

    for (const code of handlers) {
        const calls = [];
        const names = [...code.matchAll(/^(\w+)\(/g)].map(m => m[1]);
        const stub = (...args) => calls.push(args);
        const alert = () => assert.fail(`injected code ran from: ${code}`);
        new Function(...names, 'alert', 'event', code).call({ value: 'low' }, ...names.map(() => stub), alert, {});
        // The editor opens by Odoo task id, every other handler by ChronoFlow id.
        const expected = code.startsWith('openOdooEditor(') ? '2' : ID;
        assert.ok(calls[0].includes(expected), `handler lost the original id: ${code}`);
    }
}

test.beforeEach(() => {
    resetMockEnv();
    localStorage.setItem('chrono_odoo_config', JSON.stringify({ url: 'https://erp', db: 'prod' }));
    state.tasks = [];
    state.history = [];
    state.currentViewDate = new Date(2026, 10, 24, 12);
});

test('escapeJsArg round-trips through a quoted script string', () => {
    const value = `a'b"c\\d<e>&f\ng\u2028h`;
    assert.equal(new Function(`return '${escapeJsArg(value)}';`)(), value);
    assert.doesNotMatch(escapeJsArg(value), /['"<>&]/);
    assert.equal(escapeJsArg('3f2a-uuid'), '3f2a-uuid');
});

test('active task list renders a hostile title and id inert', () => {
    state.tasks = [task()];
    renderTasks();
    const html = document.getElementById('todoList').children[0].innerHTML;

    assertInert(html);
    assert.ok(html.includes(escapeHtml(TITLE)));
});

test('history list renders a hostile title and id inert', () => {
    state.history = [task()];
    renderHistory('day');
    const html = document.getElementById('historyList').children[0].innerHTML;

    assertInert(html);
    assert.ok(html.includes(escapeHtml(TITLE)));
});

test('journal list renders hostile entries as text', () => {
    renderJournalList({ journal: [{ title: TITLE, content: TITLE, createdAt: new Date().toISOString() }] });
    const html = document.getElementById('journalList').children[0].innerHTML;

    assert.doesNotMatch(html, /<img/);
    assert.equal(html.split(escapeHtml(TITLE)).length - 1, 2);
});
