/**
 * @file odooChatterUI.js
 * @description Chatter section of the Odoo task edit window: read, log a note, edit own notes
 * @requires odoo, odooChatter, utils, audio, dialog, loader
 */
import { getMyPartnerId, listMessages, postNote } from './odoo.js';
import {
    textToHtml, noteBodyToText, messageText, isVisibleMessage, canEditMessage,
    formatTracking, saveNoteEdit
} from './odooChatter.js';
import { formatDate } from './utils.js';
import { sounds } from './audio.js';
import { showConfirm } from './dialog.js';
import { showLoading } from './loader.js';

const $ = (id) => document.getElementById(id);

function el(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

const emptyChat = () => ({
    taskId: null,
    lang: null,
    partnerId: null,
    messages: [],
    hasMore: false,
    editing: null // { id, original, text, error, conflict }
});

let chat = emptyChat();
let seq = 0; // changes whenever another task's chatter is shown, to drop stale responses
let busy = false; // a note is being written
let loadingMore = false;

function setStatus(message, isError = false) {
    const status = $('odooChatterStatus');
    if (!status) return;
    status.textContent = message;
    status.className = isError ? 'odoo-status is-error' : 'odoo-status';
}

export const isChatterBusy = () => busy;

/** An unsent note or an unsaved edit that closing would lose. */
export function isChatterDirty() {
    const unsent = Boolean(chat.taskId && $('odooNoteInput')?.value.trim());
    const edited = Boolean(chat.editing && chat.editing.text !== chat.editing.original);
    return unsent || edited;
}

export function resetChatter() {
    seq += 1;
    chat = emptyChat();
    loadingMore = false;
    if (!$('odooChatterList')) return;
    $('odooNoteInput').value = '';
    $('odooChatterList').innerHTML = '';
    $('odooChatterMoreBtn').classList.add('hidden');
    setStatus('');
}

export async function openChatter(taskId, lang) {
    resetChatter();
    const mine = seq;
    chat.taskId = taskId;
    chat.lang = lang;
    $('odooNoteBtn').disabled = busy;
    setStatus('');
    showLoading($('odooChatterStatus'), 'Loading chatter...', '1.5rem');

    try {
        const [partnerId, page] = await Promise.all([getMyPartnerId(), listMessages(taskId, null, lang)]);
        if (mine !== seq) return;
        chat.partnerId = partnerId;
        chat.messages = page.messages;
        chat.hasMore = page.hasMore;
        setStatus('');
        render();
    } catch (err) {
        if (mine === seq) setStatus(`Could not load the chatter: ${err.message}`, true);
    }
}

// Odoo sends UTC without a zone marker.
const localDate = (value) => (value ? formatDate(new Date(`${value.replace(' ', 'T')}Z`)) : '');

function typeLabel(message) {
    if (message.message_type === 'comment' && message.is_note) return 'Note';
    return ['comment', 'email'].includes(message.message_type) ? 'Message' : '';
}

function renderEditor(message) {
    const box = el('div', 'odoo-message-editor');
    const input = el('textarea', 'input-sm');
    input.rows = 4;
    input.value = chat.editing.text;
    input.setAttribute('aria-label', 'Edit note');
    input.addEventListener('input', () => { chat.editing.text = input.value; });
    box.appendChild(input);
    if (chat.editing.error) box.appendChild(el('p', 'odoo-status is-error', chat.editing.error));

    const actions = el('div', 'odoo-card-actions');
    const cancel = el('button', 'btn btn-outline btn-sm', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => cancelEdit());
    const save = el('button', 'btn btn-primary btn-sm', 'Save');
    save.type = 'button';
    // After a conflict the text is based on an old version: only Cancel remains.
    save.disabled = busy || chat.editing.conflict;
    save.addEventListener('click', () => saveEdit(message.id));
    actions.appendChild(cancel);
    actions.appendChild(save);
    box.appendChild(actions);
    return box;
}

/** Odoo content is only ever inserted with textContent. */
function renderMessage(message) {
    const node = el('article', 'odoo-message');

    const header = el('div', 'odoo-message-header');
    header.appendChild(el('strong', '', message.author?.name || message.guestAuthor?.name || message.email_from || 'Unknown'));
    header.appendChild(el('span', '', localDate(message.date)));
    const label = typeLabel(message);
    if (label) header.appendChild(el('span', 'odoo-tag', label));
    node.appendChild(header);

    if (chat.editing?.id === message.id) {
        node.appendChild(renderEditor(message));
        return node;
    }

    const body = messageText(message.body) || message.subtype_description || '';
    if (body) node.appendChild(el('div', 'odoo-message-body', body));
    for (const line of formatTracking(message.trackingValues)) {
        node.appendChild(el('div', 'odoo-message-tracking', line));
    }
    if (message.attachment_ids?.length) {
        const files = message.attachment_ids.map(a => a.name || a.filename).join(', ');
        node.appendChild(el('div', 'odoo-message-tracking', `Attachments: ${files}`));
    }

    const { editable, reason } = canEditMessage(message, chat.partnerId);
    if (editable) {
        const edit = el('button', 'btn btn-outline btn-sm odoo-message-edit', 'Edit');
        edit.type = 'button';
        edit.addEventListener('click', () => startEdit(message.id));
        node.appendChild(edit);
    } else if (reason) {
        node.appendChild(el('div', 'odoo-message-tracking', reason));
    }
    return node;
}

function render() {
    const list = $('odooChatterList');
    list.innerHTML = '';
    const visible = chat.messages.filter(isVisibleMessage);
    visible.forEach(message => list.appendChild(renderMessage(message)));
    if (visible.length === 0) list.appendChild(el('p', 'odoo-note', 'No messages yet.'));
    $('odooChatterMoreBtn').classList.toggle('hidden', !chat.hasMore);
}

/** Fetches the newest page again, keeping older pages already loaded. */
async function reloadNewest(mine) {
    const page = await listMessages(chat.taskId, null, chat.lang);
    if (mine !== seq) return;

    const oldest = page.messages.at(-1)?.id;
    const overlaps = chat.messages.some(m => m.id >= oldest);
    const older = overlaps ? chat.messages.filter(m => m.id < oldest) : [];
    chat.messages = [...page.messages, ...older];
    if (older.length === 0) chat.hasMore = page.hasMore;
    render();
}

export async function loadOlder() {
    if (loadingMore || !chat.hasMore || chat.messages.length === 0) return;
    loadingMore = true;
    const mine = seq;
    try {
        const page = await listMessages(chat.taskId, chat.messages.at(-1).id, chat.lang);
        if (mine !== seq) return;
        chat.messages = [...chat.messages, ...page.messages];
        chat.hasMore = page.hasMore;
        setStatus('');
        render();
    } catch (err) {
        if (mine === seq) setStatus(err.message, true);
    } finally {
        if (mine === seq) loadingMore = false;
    }
}

export async function logNote() {
    if (busy || !chat.taskId) return;
    let html;
    try {
        html = textToHtml($('odooNoteInput').value);
    } catch (err) {
        setStatus(err.message, true);
        return;
    }

    const mine = seq;
    busy = true;
    $('odooNoteBtn').disabled = true;
    setStatus('');
    showLoading($('odooChatterStatus'), 'Saving note...', '1.5rem');
    let posted = false;
    try {
        await postNote(chat.taskId, html);
        posted = true;
        sounds.playSuccess();
        if (mine !== seq) return;
        $('odooNoteInput').value = '';
        await reloadNewest(mine);
        if (mine === seq) setStatus('');
    } catch (err) {
        if (mine !== seq) return;
        // Say plainly when the note exists, so it is not logged twice.
        setStatus(posted ? `Note saved, but the chatter could not be reloaded: ${err.message}` : err.message, true);
        if (!posted) sounds.playError();
    } finally {
        busy = false;
        $('odooNoteBtn').disabled = false;
    }
}

export async function startEdit(messageId) {
    if (busy) return;
    if (chat.editing && chat.editing.text !== chat.editing.original) {
        const mine = seq;
        const discard = await showConfirm('Discard your changes to the other note?',
            { title: 'Unsaved note edit', confirmLabel: 'Discard' });
        if (!discard || mine !== seq || busy) return;
    }

    const message = chat.messages.find(m => m.id === messageId);
    if (!message || !canEditMessage(message, chat.partnerId).editable) return;
    const text = noteBodyToText(message.body);
    chat.editing = { id: messageId, original: text, text, error: '', conflict: false };
    render();
}

/** Reads one message again: it is the first of the page that starts at its id. */
async function refreshMessage(messageId, mine) {
    const page = await listMessages(chat.taskId, messageId + 1, chat.lang);
    if (mine !== seq) return;
    const fresh = page.messages.find(m => m.id === messageId);
    chat.messages = chat.messages.flatMap(m => (m.id !== messageId ? [m] : fresh ? [fresh] : []));
    render();
}

export async function cancelEdit() {
    if (busy || !chat.editing) return;
    const { id, conflict } = chat.editing;
    const mine = seq;
    chat.editing = null;
    render();
    if (!conflict) return;

    try {
        await refreshMessage(id, mine); // show what Odoo holds now
    } catch (err) {
        if (mine === seq) setStatus(err.message, true);
    }
}

export async function saveEdit(messageId) {
    if (busy || chat.editing?.id !== messageId || chat.editing.conflict) return;
    const message = chat.messages.find(m => m.id === messageId);
    const { text, original } = chat.editing;
    if (text === original) {
        cancelEdit();
        return;
    }

    const mine = seq;
    busy = true;
    $('odooNoteBtn').disabled = true;
    try {
        const outcome = await saveNoteEdit(message, text);
        if (mine !== seq) return;

        if (outcome.result !== 'ok') {
            const conflict = outcome.result === 'conflict';
            chat.editing = {
                ...chat.editing,
                conflict,
                error: conflict ? 'Changed in Odoo. Nothing was saved. Cancel to reload this note.' : outcome.message
            };
            sounds.playError();
            busy = false;
            render();
            return;
        }

        chat.editing = null;
        busy = false;
        sounds.playSuccess();
        await refreshMessage(messageId, mine);
    } catch (err) {
        if (mine === seq) setStatus(`Note saved, but it could not be reloaded: ${err.message}`, true);
    } finally {
        busy = false;
        $('odooNoteBtn').disabled = false;
    }
}

export function initOdooChatter() {
    $('odooNoteBtn')?.addEventListener('click', logNote);
    $('odooNoteInput')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            logNote();
        }
    });
    $('odooChatterMoreBtn')?.addEventListener('click', loadOlder);
}
