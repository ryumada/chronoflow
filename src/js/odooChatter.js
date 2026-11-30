/**
 * @file odooChatter.js
 * @description Chatter rules: note text to HTML and back, what may be edited, conflict-safe edit
 * @requires odoo, odooBoardData, utils
 */
import { getMessageWriteDate, writeMessageBody } from './odoo.js';
import { decodeEntities, htmlToText } from './odooBoardData.js';
import { escapeHtml } from './utils.js';

/** HTML for a typed note: every character escaped, blank lines make paragraphs. */
export function textToHtml(text) {
    const clean = String(text ?? '').replace(/\r\n?/g, '\n').replace(/^\s*\n|\s+$/g, '');
    if (!clean.trim()) throw new Error('Note is empty.');

    return clean
        .split(/\n[ \t]*\n\s*/)
        .map(paragraph => `<p>${paragraph.split('\n').map(escapeHtml).join('<br>')}</p>`)
        .join('');
}

/** True when the body holds only paragraphs, line breaks and text, so editing loses nothing. */
export function isPlainNoteBody(html) {
    return !String(html || '').replace(/<\/?p>|<br\s*\/?>/gi, '').includes('<');
}

/** Inverse of textToHtml for plain bodies. */
export function noteBodyToText(html) {
    const text = String(html || '')
        // Source line breaks between or inside tags mean nothing in HTML.
        .replace(/>\s*\n\s*</g, '><')
        .replace(/(<br\s*\/?>)\s*\n\s*/gi, '$1')
        .replace(/\s*\n\s*/g, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n\n')
        .replace(/<p>/gi, '');
    return decodeEntities(text).trim();
}

/** What to show for a message body. Never insert the result as HTML. */
export const messageText = (body) => (isPlainNoteBody(body) ? noteBodyToText(body) : htmlToText(body));

/** Odoo hides messages with nothing left to show, for example a note deleted there. */
export function isVisibleMessage(message) {
    return Boolean(
        messageText(message.body) ||
        message.subtype_description ||
        message.trackingValues?.length ||
        message.attachment_ids?.length
    );
}

/**
 * Odoo does not apply its chatter edit rules to API writes, so they are applied here:
 * only your own log notes, without change records or formatting.
 * `reason` is set only for your own notes that must be edited in Odoo.
 */
export function canEditMessage(message, myPartnerId) {
    const ownNote = Boolean(myPartnerId) &&
        message.author?.id === myPartnerId &&
        message.message_type === 'comment' &&
        message.is_note === true;

    if (!ownNote) return { editable: false, reason: '' };
    if (message.trackingValues?.length) return { editable: false, reason: 'Has change records. Edit in Odoo.' };
    if (!isPlainNoteBody(message.body)) return { editable: false, reason: 'Formatted note. Edit in Odoo.' };
    return { editable: true, reason: '' };
}

function trackingValue({ value, fieldType } = {}) {
    if (fieldType === 'boolean') return value ? 'Yes' : 'No';
    return value === false || value === null || value === undefined || value === '' ? 'None' : String(value);
}

export function formatTracking(values) {
    return (values || []).map(
        v => `${v.changedField}: ${trackingValue(v.oldValue)} → ${trackingValue(v.newValue)}`
    );
}

/** Saves an edited note unless it changed in Odoo since it was loaded. */
export async function saveNoteEdit(message, text) {
    try {
        const html = textToHtml(text);
        if (await getMessageWriteDate(message.id) !== message.write_date) {
            return { result: 'conflict', message: 'Changed in Odoo, reload' };
        }
        await writeMessageBody(message.id, html);
        return { result: 'ok' };
    } catch (err) {
        return { result: 'error', message: err.message };
    }
}
