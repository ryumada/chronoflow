/**
 * @file loader.test.mjs
 * @description Tests for the Material 3 loading indicator
 * @requires helpers/mockEnv, loader
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { installMockEnv, createMockElement } from './helpers/mockEnv.mjs';

installMockEnv();
const frames = [];
globalThis.requestAnimationFrame = (fn) => frames.push(fn);
const { showLoading } = await import('../src/js/loader.js');

test('showLoading swaps the text for an indicator that morphs until it is removed', () => {
    const node = createMockElement('p', { textContent: 'Old text' });
    showLoading(node, 'Searching...', '2rem');

    assert.equal(node.textContent, '');
    const loader = node.children[0];
    assert.equal(loader.getAttribute('role'), 'progressbar');
    assert.equal(loader.getAttribute('aria-label'), 'Searching...');
    assert.equal(loader.style.width, '2rem');

    const path = loader.children[0].children[0];
    path.isConnected = true;
    const first = path.getAttribute('d');
    frames.shift()(0);
    frames.shift()(900);
    assert.notEqual(path.getAttribute('d'), first);
    assert.match(path.getAttribute('transform'), /^rotate\(/);

    // Once detached, the shared loop stops
    path.isConnected = false;
    frames.shift()(1000);
    assert.equal(frames.length, 0);
});
