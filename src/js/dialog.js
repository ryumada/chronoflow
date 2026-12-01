/**
 * @file dialog.js
 * @description In-app message and question dialog that replaces the browser's alert() and confirm()
 * @requires None
 */

const icon = (paths) => `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

// Static markup only: messages are always inserted with textContent.
const TYPES = {
    info: { title: 'Notice', icon: icon('<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line>') },
    success: { title: 'Done', icon: icon('<circle cx="12" cy="12" r="10"></circle><polyline points="8 12 11 15 16 9"></polyline>') },
    warning: { title: 'Check your input', icon: icon('<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line>') },
    error: { title: 'Something went wrong', icon: icon('<circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line>') }
};

const $ = (id) => document.getElementById(id);

let finish = null; // resolves the promise of the dialog on screen
let returnFocus = null;

export function closeAlert(confirmed = false) {
    $('alertModal')?.classList.add('hidden');
    returnFocus?.focus?.();
    returnFocus = null;
    finish?.(confirmed === true);
    finish = null;
}

/** Keys pressed in the dialog must not reach the app's shortcuts (Space, Escape). */
function handleKey(e) {
    e.stopPropagation();
    if (e.key === 'Escape') {
        e.preventDefault();
        closeAlert();
    } else if (e.key === 'Tab') {
        e.preventDefault(); // focus stays on the dialog's buttons
        const cancel = $('alertCancelBtn');
        const toCancel = !cancel.classList.contains('hidden') && document.activeElement !== cancel;
        $(toCancel ? 'alertCancelBtn' : 'alertOkBtn').focus();
    }
}

/** A newer dialog replaces the one on screen, which then counts as cancelled. */
function open(message, { type, title, confirmLabel = 'OK', cancelLabel = null }) {
    const modal = $('alertModal');
    const style = TYPES[type] || TYPES.info;

    finish?.(false);
    if (modal.classList.contains('hidden')) returnFocus = document.activeElement;
    $('alertTitle').textContent = title || style.title;
    $('alertMessage').textContent = message;
    $('alertIcon').innerHTML = style.icon;
    modal.className = `modal-overlay is-${type}${cancelLabel ? ' is-question' : ''}`;

    const ok = $('alertOkBtn');
    ok.textContent = confirmLabel;
    ok.onclick = () => closeAlert(true);
    const cancel = $('alertCancelBtn');
    cancel.textContent = cancelLabel || '';
    cancel.classList.toggle('hidden', !cancelLabel);
    cancel.onclick = () => closeAlert(false);
    modal.onclick = (e) => { if (e.target === modal) closeAlert(false); };
    modal.onkeydown = handleKey;
    // A question starts on Cancel, so a stray Enter cannot delete or discard anything.
    (cancelLabel ? cancel : ok).focus();

    return new Promise(resolve => { finish = resolve; });
}

/** Shows a message and resolves when it is dismissed. Does not block the code after the call. */
export function showAlert(message, { type = 'info', title } = {}) {
    if (!$('alertModal')) {
        console.warn(message);
        return Promise.resolve();
    }
    return open(message, { type, title });
}

/** Asks a question. Resolves true only for the confirm button. */
export function showConfirm(message, { title = 'Are you sure?', confirmLabel = 'OK' } = {}) {
    if (!$('alertModal')) return Promise.resolve(false);
    return open(message, { type: 'warning', title, confirmLabel, cancelLabel: 'Cancel' });
}
