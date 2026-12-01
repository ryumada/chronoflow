/**
 * @file dialog.js
 * @description In-app message dialog that replaces the browser's alert()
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

let finish = null; // resolves the promise of the message on screen
let returnFocus = null;

export function closeAlert() {
    $('alertModal')?.classList.add('hidden');
    returnFocus?.focus?.();
    returnFocus = null;
    finish?.();
    finish = null;
}

/** Keys pressed in the dialog must not reach the app's shortcuts (Space, Escape). */
function handleKey(e) {
    e.stopPropagation();
    if (e.key === 'Escape') {
        e.preventDefault();
        closeAlert();
    } else if (e.key === 'Tab') {
        e.preventDefault(); // OK is the only control
        $('alertOkBtn').focus();
    }
}

/**
 * Shows a message and resolves when it is dismissed. Does not block: code after the call
 * keeps running. A newer message replaces the one on screen.
 */
export function showAlert(message, { type = 'info', title } = {}) {
    const modal = $('alertModal');
    if (!modal) {
        console.warn(message);
        return Promise.resolve();
    }
    const style = TYPES[type] || TYPES.info;

    finish?.();
    if (modal.classList.contains('hidden')) returnFocus = document.activeElement;
    $('alertTitle').textContent = title || style.title;
    $('alertMessage').textContent = message;
    $('alertIcon').innerHTML = style.icon;
    modal.className = `modal-overlay is-${type}`;

    const ok = $('alertOkBtn');
    ok.onclick = closeAlert;
    modal.onclick = (e) => { if (e.target === modal) closeAlert(); };
    modal.onkeydown = handleKey;
    ok.focus();

    return new Promise(resolve => { finish = resolve; });
}
