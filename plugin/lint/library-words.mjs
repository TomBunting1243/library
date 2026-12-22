

















// so with `// eslint-disable-next-line library/words -- <why>`.

/** Each avoided word, the word to use instead, and how it is found. Keep in step with the spec's table. */
export const AVOIDED = [
    {kind: 'value', value: 'Completed', pattern: /\bcompleted\b/iu, avoid: 'Completed', use: 'Finished (Watched for a film)'},
    {kind: 'value', value: 'In Progress', pattern: /\bIn Progress\b/u, avoid: 'In Progress', use: 'In progress'},
    {kind: 'value', value: 'Want to Watch', pattern: /\bWant to Watch\b/u, avoid: 'Want to Watch', use: 'Want to watch'},
    {kind: 'phrase', pattern: /\bRemote Status\b/iu, avoid: 'Remote Status', use: 'Plex'},
    {kind: 'phrase', pattern: /\bShowing saved values\b/iu, avoid: 'Showing saved values', use: 'As of'},
    {kind: 'phrase', pattern: /\bUnprocessed\b/iu, avoid: 'Unprocessed', use: 'To review'},
    {kind: 'phrase', pattern: /\bChores\b/iu, avoid: 'Chores', use: 'To do'},
    {kind: 'phrase', pattern: /\bResearch didn[’']t finish\b/iu, avoid: 'Research didn’t finish', use: 'Research stopped'},
    // The noun ("4 runs", "Open run", "the run stopped"); the verb ("Run it on the iPhone", "Run anyway") is plain English.
    {kind: 'phrase', pattern: /\bruns\b|\b(?:a|the|this|that|open|each|one|last)\s+run\b/iu, avoid: 'run, runs (a research job)', use: 'dossier, dossiers'},
    {kind: 'phrase', pattern: /\bNo update since\b/iu, avoid: 'No update since', use: 'Stuck since'},
    {kind: 'phrase', pattern: /\bVideo Games\b/u, avoid: 'Video Games', use: 'Games'},
];

const CALLS = new Set(['setText', 'appendText', 'setName', 'setDesc', 'setTitle', 'setButtonText', 'setPlaceholder', 'setTooltip', 'undoNotice', 'notice', 'undoToast']);
const PROPS = new Set(['label', 'text', 'desc', 'title', 'primary', 'name', 'aria-label', 'placeholder']);
const DATA_PROPS = new Set(['heading', 'status', 'Status', 'id', 'key', 'path', 'folder', 'hubNote', 'cls', 'icon']);
/** Note property names that hold these words: the notes' own keys, never shown as words. */
const PROPERTY_NAMES = new Set(['Date Completed', 'Date-Completed', 'Playlist Completed', 'Playlist Completed Date', 'In Progress Started', 'In Progress Ended', 'In Progress Count']);
/** A vault path, a link, a Bases or lens expression, or Meta Bind syntax written into a note. */
const NOTE_SYNTAX = /(?:^|["'(\[\s])(?:Library|Areas|Resources)\/|==|\bfile\.(?:folder|inFolder|name|path)\b|\bnote\.|INPUT\[|\[\[/u;
const MATCHERS = new Set(['includes', 'has', 'startsWith', 'endsWith', 'indexOf']);
const COMPARE = new Set(['===', '!==', '==', '!=', 'in']);

const keyName = key => key?.type === 'Identifier' ? key.name : key?.type === 'Literal' ? String(key.value) : '';
const calleeName = callee => callee.type === 'Identifier' ? callee.name : callee.type === 'MemberExpression' && !callee.computed ? keyName(callee.property) : '';

/** The string pieces an expression shows: literals, template text, both arms of a choice, joined arrays. */
function pieces(node, out = []) {
    if (!node) return out;
    switch (node.type) {
        case 'Literal': if (typeof node.value === 'string') out.push(node); break;
        case 'TemplateLiteral': out.push(...node.quasis); for (const expression of node.expressions) pieces(expression, out); break;
        case 'ConditionalExpression': pieces(node.consequent, out); pieces(node.alternate, out); break;
        case 'LogicalExpression': pieces(node.left, out); pieces(node.right, out); break;
        case 'BinaryExpression': if (node.operator === '+') {pieces(node.left, out); pieces(node.right, out);} break;
        case 'ArrayExpression': for (const element of node.elements) pieces(element, out); break;
        case 'CallExpression': if (node.callee.type === 'MemberExpression' && keyName(node.callee.property) === 'join') pieces(node.callee.object, out); break;
        case 'TSAsExpression': case 'TSNonNullExpression': case 'TSSatisfiesExpression': pieces(node.expression, out); break;
        default: break;
    }
    return out;
}
const textOf = node => node.type === 'TemplateElement' ? node.value.cooked ?? node.value.raw : node.value;

/** True when a string literal is note data, not a word on screen (see the list at the top). */
function isData(node) {
    const text = textOf(node);
    if (/^\s*#/u.test(text) || PROPERTY_NAMES.has(text) || NOTE_SYNTAX.test(text)) return true;
    // Several lines of a note's YAML or Markdown, written by a writer ("Status: …\nDate Completed: …").
    if (/\n/u.test(text) && /^\s*"?[A-Za-z][\w -]*"?:\s/mu.test(text)) return true;
    let child = node.type === 'TemplateElement' ? node.parent : node, parent = child.parent;
    while (parent && ['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'ChainExpression'].includes(parent.type)) {child = parent; parent = parent.parent;}
    if (!parent) return false;
    if (parent.type === 'BinaryExpression' && COMPARE.has(parent.operator)) return true;
    if (parent.type === 'SwitchCase' && parent.test === child) return true;
    if (parent.type === 'Property' && parent.key === child) return true;
    if (parent.type === 'Property' && parent.value === child && DATA_PROPS.has(keyName(parent.key))) return true;
    if (parent.type === 'MemberExpression' && parent.property === child) return true;
    if (parent.type === 'TSLiteralType' || parent.type === 'ImportDeclaration' || parent.type === 'ExportNamedDeclaration' || parent.type === 'ImportExpression') return true;
    if (parent.type === 'CallExpression' && parent.arguments.includes(child) && MATCHERS.has(calleeName(parent.callee))) return true;
    // A list searched in place: ['Reading', 'In Progress'].includes(status).
    if (parent.type === 'ArrayExpression' && parent.parent?.type === 'MemberExpression' && parent.parent.object === parent && MATCHERS.has(keyName(parent.parent.property))) return true;
    return false;
}

/** True when a bare value is put into a line of text: a choice or fallback inside a template's `${…}`, or joined with `+`
    ("`${title} → ${done ? 'Completed' : 'Reading'}`"). That line is words on screen, wherever it goes. */
function composed(node) {
    let child = node, parent = node.parent;
    while (parent && (parent.type === 'ConditionalExpression' && parent.test !== child || parent.type === 'LogicalExpression' || ['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression'].includes(parent.type))) {child = parent; parent = parent.parent;}
    if (!parent) return false;
    if (parent.type === 'TemplateLiteral' && parent.expressions.includes(child)) return true;
    return parent.type === 'BinaryExpression' && parent.operator === '+';
}

/** @type {import('eslint').Rule.RuleModule} */
export const words = {
    meta: {type: 'suggestion', docs: {description: 'Library’s word list: avoided words never reach the screen (plugin/lint/library-words.mjs)'}, schema: [],
        messages: {avoid: '“{{avoid}}” is on Library’s avoided list; use {{use}} (plugin/lint/library-words.mjs).'}},
    create(context) {
        const report = (node, entry) => context.report({node, messageId: 'avoid', data: entry});
        /** Every string: phrases, and longer text holding a status value. */
        const anywhere = node => {
            const text = textOf(node);
            if (!text || isData(node)) return;
            for (const entry of AVOIDED) {
                if (!entry.pattern.test(text)) continue;
                if (entry.kind === 'value' && text.trim().toLowerCase() === entry.value.toLowerCase() && !composed(node)) continue;
                report(node, entry);
            }
        };
        /** What reaches the screen: also a bare status value. */
        const shown = expression => {
            for (const node of pieces(expression)) {
                // The bare value, in the case the entry's pattern reads it ("In progress" is the sentence-case word, and passes).
                const text = textOf(node).trim();
                for (const entry of AVOIDED) if (entry.kind === 'value' && text.length === entry.value.length && entry.pattern.test(text)) report(node, entry);
            }
        };
        return {
            Literal(node) {if (typeof node.value === 'string') anywhere(node);},
            TemplateElement: anywhere,
            CallExpression(node) {
                const name = calleeName(node.callee);
                if (CALLS.has(name)) shown(node.arguments[0]);
                if (name === 'addOption') shown(node.arguments[1]);
            },
            NewExpression(node) {if (calleeName(node.callee) === 'Notice') shown(node.arguments[0]);},
            AssignmentExpression(node) {if (node.left.type === 'MemberExpression' && ['textContent', 'innerText'].includes(keyName(node.left.property))) shown(node.right);},
            Property(node) {if (PROPS.has(keyName(node.key)) && node.parent.type === 'ObjectExpression' && node.value !== node.key) shown(node.value);},
        };
    },
};

export default {rules: {words}};
