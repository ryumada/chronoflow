/**
 * @file odooMatch.js
 * @description Suggests the Odoo task whose name shares most words with a ChronoFlow title
 * @requires None
 */

// Words too common to say anything about which task is meant (English and Indonesian).
const COMMON_WORDS = new Set([
    'the', 'and', 'for', 'with', 'from', 'that', 'this',
    'dan', 'yang', 'untuk', 'dari', 'pada', 'dengan'
]);

const splitWords = (text) => String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const keyWords = (words) => new Set(words.filter(w => w.length > 2 && !COMMON_WORDS.has(w)));

function score(titleWords, candidate) {
    const nameWords = splitWords(candidate.name);
    const title = keyWords(titleWords);
    const name = keyWords(nameWords);
    const shared = [...title].filter(w => name.has(w)).length;
    return {
        candidate,
        exact: titleWords.join(' ') === nameWords.join(' '),
        shared,
        ofTitle: title.size ? shared / title.size : 0,
        ofName: name.size ? shared / name.size : 0
    };
}

const compare = (a, b) => b.exact - a.exact || b.ofTitle - a.ofTitle || b.ofName - a.ofName;

/**
 * The best of `candidates` (Odoo `{id, name, project_id}` records), or null. A suggestion needs
 * the same name, or at least two shared words that are more than half of the title's words.
 * Two equally good tasks give no suggestion.
 */
export function suggestTask(title, candidates) {
    const titleWords = splitWords(title);
    if (titleWords.length === 0) return null;

    const [best, next] = candidates
        .filter(c => c.project_id)
        .map(c => score(titleWords, c))
        .filter(s => s.exact || (s.shared >= 2 && s.ofTitle > 0.5))
        .sort(compare);

    if (!best || (next && compare(best, next) === 0)) return null;
    return best.candidate;
}
