/**
 * @file odooMatch.test.mjs
 * @description Unit tests for suggesting Odoo tasks from ChronoFlow titles
 * @requires node:test, node:assert/strict, ../src/js/odooMatch.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestTask } from '../src/js/odooMatch.js';

const task = (id, name) => ({ id, name, project_id: [1, 'P'] });
const suggest = (title, ...names) => suggestTask(title, names.map((n, i) => task(i + 1, n)))?.name ?? null;

test('suggests the task sharing most words, not one sharing a single word', () => {
    assert.equal(suggest('Fix login token', 'Fix invoice layout', 'Login token expiry fix'), 'Login token expiry fix');
    assert.equal(suggest('Fix login token', 'Fix invoice layout'), null);
});

test('needs two shared words that are more than half of the title', () => {
    assert.equal(suggest('Weekly meeting', 'Meeting room booking'), null);
    assert.equal(suggest('login token invoice layout', 'login token'), null);
    assert.equal(suggest('Meeting', 'Meeting room booking'), null);
});

test('the same name always wins, ignoring case and punctuation', () => {
    assert.equal(suggest('Meeting', 'Meeting room', 'meeting!'), 'meeting!');
    assert.equal(suggest('QA', 'qa'), 'qa');
});

test('common and short words do not count, in English and Indonesian', () => {
    assert.equal(suggest('Laporan untuk dan dari tim', 'Rapat untuk dan dari klien'), null);
    assert.equal(suggest('Update the API docs', 'API docs update'), 'API docs update');
});

test('among matches the closer name wins, and a tie gives nothing', () => {
    assert.equal(suggest('login token', 'login token expiry for portal users', 'login token'), 'login token');
    assert.equal(suggest('fix login token', 'login token fix', 'token login fix'), null);
});

test('ignores tasks without a project and empty titles', () => {
    assert.equal(suggestTask('login token', [{ id: 1, name: 'login token', project_id: false }]), null);
    assert.equal(suggest('  --- ', '---'), null);
});
