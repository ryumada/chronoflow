/**
 * @file odoo.js
 * @description Odoo 16 JSON-RPC client (API key auth) and local connection storage
 * @requires None
 */

const CONFIG_KEY = 'chrono_odoo_config';
const ROUND_KEY = 'chrono_odoo_round_sub_minute';
const ENABLED_KEY = 'chrono_odoo_enabled';
const LINE_MODEL = 'account.analytic.line';

let rpcId = 0;

export class OdooError extends Error {
    constructor(message, data = null) {
        super(message);
        this.name = 'OdooError';
        this.data = data;
    }
}

const normalizeUrl = (url) => String(url || '').trim().replace(/\/+$/, '');

export function getOdooConfig() {
    try {
        return JSON.parse(localStorage.getItem(CONFIG_KEY));
    } catch {
        return null;
    }
}

export function saveOdooConfig(cfg) {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
}

export function clearOdooConfig() {
    localStorage.removeItem(CONFIG_KEY);
}

/** Off hides every Odoo action. The connection and task links are kept. */
export function isOdooEnabled() {
    return localStorage.getItem(ENABLED_KEY) !== 'false';
}

export function setOdooEnabled(enabled) {
    localStorage.setItem(ENABLED_KEY, String(Boolean(enabled)));
}

export function getRoundSubMinute() {
    return localStorage.getItem(ROUND_KEY) !== 'false';
}

export function setRoundSubMinute(enabled) {
    localStorage.setItem(ROUND_KEY, String(Boolean(enabled)));
}

/** Identifies the Odoo database that stored task/line IDs belong to. */
export function getServerFingerprint() {
    const cfg = getOdooConfig();
    return cfg ? `${cfg.url}|${cfg.db}` : null;
}

export async function rpc(url, service, method, args) {
    let json;
    try {
        const res = await fetch(`${normalizeUrl(url)}/jsonrpc`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            // Never send an Odoo session cookie: the API key is the only credential.
            credentials: 'omit',
            body: JSON.stringify({
                jsonrpc: '2.0',
                method: 'call',
                id: ++rpcId,
                params: { service, method, args }
            })
        });
        if (!res.ok) throw new OdooError(`Odoo request failed (HTTP ${res.status})`);
        json = await res.json();
    } catch (err) {
        if (err instanceof OdooError) throw err;
        if (err instanceof TypeError) {
            throw new OdooError('Cannot reach Odoo. Check URL and nginx CORS for /jsonrpc');
        }
        throw new OdooError('Invalid response from Odoo. Check the URL.');
    }

    if (json.error) {
        const message = json.error.data?.message || json.error.message || 'Odoo error';
        throw new OdooError(message, json.error.data);
    }
    return json.result;
}

export async function executeKw(model, method, args, kwargs = {}) {
    const cfg = getOdooConfig();
    if (!cfg) throw new OdooError('Odoo is not connected.');
    return rpc(cfg.url, 'object', 'execute_kw', [cfg.db, cfg.uid, cfg.apiKey, model, method, args, kwargs]);
}

export async function connect({ url, db, login, apiKey }) {
    const cleanUrl = normalizeUrl(url);
    const version = await rpc(cleanUrl, 'common', 'version', []);
    const uid = await rpc(cleanUrl, 'common', 'authenticate', [db, login, apiKey, {}]);
    if (!uid) throw new OdooError('Invalid login or API key');

    const users = await rpc(cleanUrl, 'object', 'execute_kw',
        [db, uid, apiKey, 'res.users', 'read', [[uid], ['name']], {}]);
    const serverVersion = String(version?.server_version || '');

    saveOdooConfig({ url: cleanUrl, db, login, apiKey, uid, serverVersion });

    return {
        uid,
        name: users?.[0]?.name || login,
        serverVersion,
        versionWarning: !serverVersion.startsWith('16')
    };
}

export async function searchTasks(query, myTasks = true, excludedStageIds = []) {
    const q = String(query || '').trim();
    const domain = [
        ['allow_timesheets', '=', true],
        ['is_closed', '=', false],
        '|', ['name', 'ilike', q], ['project_id.name', 'ilike', q]
    ];
    if (myTasks) domain.push(['user_ids', 'in', [getOdooConfig()?.uid]]);
    // Odoo keeps tasks without a stage in a "not in" result.
    if (excludedStageIds.length) domain.push(['stage_id', 'not in', excludedStageIds]);

    return executeKw('project.task', 'search_read', [domain], {
        fields: ['id', 'name', 'project_id'],
        limit: 20,
        order: 'project_id, name'
    });
}

/** Stages of every project that takes timesheets. */
export async function listTimesheetStages() {
    return executeKw('project.task.type', 'search_read', [[['project_ids.allow_timesheets', '=', true]]], {
        fields: ['id', 'name'],
        order: 'sequence, id'
    });
}

export async function listProjects() {
    return executeKw('project.project', 'search_read', [[['allow_timesheets', '=', true]]], {
        fields: ['id', 'name'],
        order: 'name'
    });
}

/** My open tasks, used to suggest links by name. */
export async function listMyOpenTasks() {
    const domain = [
        ['allow_timesheets', '=', true],
        ['is_closed', '=', false],
        ['user_ids', 'in', [getOdooConfig()?.uid]]
    ];
    return executeKw('project.task', 'search_read', [domain], { fields: ['id', 'name', 'project_id'], limit: 500 });
}

/** Creates an Odoo task assigned to the connected user, so it shows under "My tasks". */
export async function createTask({ name, projectId }) {
    const result = await executeKw('project.task', 'create', [[{
        name,
        project_id: projectId,
        user_ids: [[6, 0, [getOdooConfig()?.uid]]]
    }]]);
    return Array.isArray(result) ? result[0] : result;
}

/* ---------- Task board ---------- */

export const BOARD_LIMIT = 200;
const BOARD_FIELDS = ['id', 'name', 'stage_id', 'date_deadline', 'tag_ids', 'user_ids', 'sequence', 'priority', 'write_date'];

// Odoo translates stage and tag names only when told the user's language.
const inLang = (lang) => (lang ? { context: { lang } } : {});

export async function getUserLang() {
    const uid = getOdooConfig()?.uid;
    const users = await executeKw('res.users', 'read', [[uid], ['lang']]);
    return users?.[0]?.lang || null;
}

export async function listStages(projectId, lang) {
    return executeKw('project.task.type', 'search_read', [[['project_ids', '=', projectId]]], {
        fields: ['id', 'name', 'fold', 'sequence'],
        order: 'sequence, id',
        ...inLang(lang)
    });
}

/** Same domain and order as Odoo's project kanban. Fetches one extra row to detect truncation. */
export async function listBoardTasks(projectId, myTasks, lang) {
    const domain = [['display_project_id', '=', projectId]];
    if (myTasks) domain.push(['user_ids', 'in', [getOdooConfig()?.uid]]);

    return executeKw('project.task', 'search_read', [domain], {
        fields: BOARD_FIELDS,
        order: 'priority desc, sequence, id desc',
        limit: BOARD_LIMIT + 1,
        ...inLang(lang)
    });
}

/** Everything the editor needs, also for a task opened outside the board. */
export async function readTask(id, lang) {
    const rows = await executeKw('project.task', 'read',
        [[id], [...BOARD_FIELDS, 'project_id', 'description']], inLang(lang));
    return rows?.[0] || null;
}

export async function getTaskWriteDate(id) {
    const rows = await executeKw('project.task', 'read', [[id], ['write_date']]);
    return rows?.[0]?.write_date || null;
}

export async function listTags(lang) {
    return executeKw('project.tags', 'search_read', [[]], {
        fields: ['id', 'name', 'color'],
        order: 'name',
        ...inLang(lang)
    });
}

export async function listUsers() {
    return executeKw('res.users', 'search_read', [[['share', '=', false]]], {
        fields: ['id', 'name'],
        order: 'name'
    });
}

export async function writeTask(id, vals) {
    return executeKw('project.task', 'write', [[id], vals]);
}

/* ---------- Task chatter ---------- */

export const CHATTER_PAGE = 30;
const MESSAGE_MODEL = 'mail.message';

export async function getMyPartnerId() {
    const users = await executeKw('res.users', 'read', [[getOdooConfig()?.uid], ['partner_id']]);
    return users?.[0]?.partner_id?.[0] || null;
}

/** One page of a task's chatter, newest first. `beforeId` fetches the next older page. */
export async function listMessages(taskId, beforeId = null, lang = null) {
    const domain = [
        ['model', '=', 'project.task'],
        ['res_id', '=', taskId],
        ['message_type', '!=', 'user_notification']
    ];
    if (beforeId) domain.push(['id', '<', beforeId]);
    const found = await executeKw(MESSAGE_MODEL, 'search', [domain], { order: 'id desc', limit: CHATTER_PAGE + 1 });
    const ids = found.slice(0, CHATTER_PAGE);
    if (ids.length === 0) return { messages: [], hasMore: false };

    const [formatted, stamps] = await Promise.all([
        executeKw(MESSAGE_MODEL, 'message_format', [ids], { format_reply: false, ...inLang(lang) }),
        executeKw(MESSAGE_MODEL, 'read', [ids, ['write_date']])
    ]);
    const writeDates = new Map(stamps.map(r => [r.id, r.write_date]));
    return {
        messages: formatted
            .map(message => ({ ...message, write_date: writeDates.get(message.id) }))
            .sort((a, b) => b.id - a.id),
        hasMore: found.length > CHATTER_PAGE
    };
}

/** Posts a log note. No recipients are ever passed, so nobody is notified. */
export async function postNote(taskId, html) {
    await executeKw('project.task', 'message_post', [[taskId]], {
        body: html,
        message_type: 'comment',
        subtype_xmlid: 'mail.mt_note'
    });
}

export async function getMessageWriteDate(id) {
    const rows = await executeKw(MESSAGE_MODEL, 'read', [[id], ['write_date']]);
    return rows?.[0]?.write_date || null;
}

export async function writeMessageBody(id, html) {
    return executeKw(MESSAGE_MODEL, 'write', [[id], { body: html }]);
}

/* ---------- Timesheet lines ---------- */

export async function createLine(vals) {
    const result = await executeKw(LINE_MODEL, 'create', [[vals]]);
    return Array.isArray(result) ? result[0] : result;
}

export async function writeLine(id, vals) {
    return executeKw(LINE_MODEL, 'write', [[id], vals]);
}

export async function unlinkLine(id) {
    return executeKw(LINE_MODEL, 'unlink', [[id]]);
}

export async function existingLineIds(ids) {
    if (!ids.length) return new Set();
    const rows = await executeKw(LINE_MODEL, 'search_read', [[['id', 'in', ids]]], { fields: ['id'] });
    return new Set(rows.map(r => r.id));
}
