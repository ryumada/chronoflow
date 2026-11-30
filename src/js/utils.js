/**
 * @file utils.js
 * @description Utility functions for time and date formatting
 * @requires None
 */

export function getTaskDuration(task) {
    return task.timeLog.reduce((total, log) => {
        const start = new Date(log.start).getTime();
        const end = log.end ? new Date(log.end).getTime() : new Date().getTime();
        return total + (end - start);
    }, 0);
}

export function formatTime(ms, includeSeconds = true) {
    const totalSeconds = Math.floor(ms / 1000);
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;

    if (!includeSeconds) {
        return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
    }

    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export function formatDate(date, includeTime = true) {
    const d = new Date(date);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');

    if (!includeTime) return `${yyyy}-${mm}-${dd}`;

    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');

    return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}

export function escapeHtml(value) {
    const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(value ?? '').replace(/[&<>"']/g, ch => entities[ch]);
}

/**
 * For a value placed in a quoted string inside an inline handler such as onclick="f('...')".
 * HTML escaping is not enough there: the browser decodes it before running the script.
 */
export function escapeJsArg(value) {
    return String(value ?? '').replace(/[\\'"<>&\n\r\u2028\u2029]/g,
        ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
}
