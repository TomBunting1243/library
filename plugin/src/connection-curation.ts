import type {App, TFile} from 'obsidian';
import {isAlias, isMap, isScalar, isSeq, parseDocument, visit} from 'yaml';
import {HIDDEN, PINNED, type ConnectionsDeps} from './connections-core';
import {connectionScope} from './connection-scope';
import {stringValue} from './lens';
import {roleOf} from './media-edit-scope';
import {splitMediaFrontmatter} from './media-frontmatter';
import {ProductionEdits, productionTarget} from './production-edits';

export type ConnectionAction = 'hide' | 'pin' | 'unpin' | 'unhide' | 'move';
export type ConnectionWriter = (target: TFile, action: ConnectionAction, position?: number, originalPath?: string) => Promise<void>;
export interface CurationEditor {
    allows(target: TFile): boolean;
    local: boolean;
    pins: TFile[];
    signature: string;
    write: ConnectionWriter;
}

const keys = [PINNED, HIDDEN] as const;
type Key = typeof keys[number];
type Fields = Record<string, unknown>;
type Slot = {value: string; file: TFile | null; path?: string};
type Lists = Record<Key, Slot[] | undefined>;
function refuse(): never {throw new Error('Library: check this page’s connections and try again.');}

function destination(app: App, path: string, value: string): TFile | null {
    // Match curationOf exactly. An unknown string occupies a real slot, even if it is not a link.
    const link = /^\[\[([^|\]]+)(?:\|[^\]]*)?\]\]$/u.exec(value);
    return link ? app.metadataCache.getFirstLinkpathDest(link[1], path) : null;
}

function lists(app: App, path: string, fields: Fields): Lists {
    const seen = new Set<string>();
    for (const name of Object.keys(fields)) {
        if (keys.some(key => name !== key && name.trim().toLowerCase() === key)) refuse();
    }
    const read = (key: Key) => {
        if (!Object.hasOwn(fields, key)) return undefined;
        const values = fields[key];
        if (!Array.isArray(values)) return refuse();
        return values.map((value: unknown): Slot => {
            if (typeof value !== 'string') return refuse();
            const file = destination(app, path, value);
            if (file) {
                if (file.path === path || seen.has(file.path) || app.vault.getFileByPath(file.path) !== file) refuse();
                seen.add(file.path);
            }
            return {value, file, path: file?.path};
        });
    };
    return {[PINNED]: read(PINNED), [HIDDEN]: read(HIDDEN)};
}

function sameLists(expected: Lists, actual: Lists): boolean {
    return keys.every(key => {
        const a = expected[key], b = actual[key];
        return !a || !b ? a === b : a.length === b.length && a.every(({value, file, path}, i) =>
            value === b[i].value && file === b[i].file && path === b[i].path);
    });
}

/** Only single-line scalars are movable. Keep the actual quoted YAML tokens, including escapes,
 * instead of serializing a display projection. Reject syntax with shared/ambiguous ownership. */
function plan(before: string, original: Lists, target: TFile, action: ConnectionAction, position: number | undefined, newLink: string) {
    const front = /^(\uFEFF?---(\r?\n))([\s\S]*?\r?\n)---(?:\r?\n|$)/u.exec(before);
    if (!front || /\r(?!\n)/u.test(front[3])) return refuse();
    const [, opening, nl, yaml] = front;
    const doc = parseDocument(yaml);
    const root = doc.contents;
    if (!isMap(root) || root.flow || doc.errors.length || doc.warnings.length) return refuse();
    visit(doc, (_key, node) => {
        if (isAlias(node) || (node && typeof node === 'object' && 'anchor' in node && node.anchor)) refuse();
        if (isMap(node) && node.items.some(({key}) => !isScalar(key) || key.value === '<<')) refuse();
    });
    const {fm, body} = splitMediaFrontmatter(before);
    const edits: Array<{start: number; end: number; text: string}> = [];
    const patch = (start: number, end: number, text: string) => edits.push({start, end, text});
    const lineStart = (at: number) => yaml.lastIndexOf('\n', at - 1) + 1;
    const lineEnd = (at: number) => yaml.indexOf('\n', at) + 1;
    const eraseLine = (start: number, end: number) => {
        const stop = lineEnd(end), suffix = yaml.slice(end, stop);
        if (!/^[ \t]*(?:#[^\r\n]*)?\r?\n$/u.test(suffix)) refuse();
        patch(start, stop, suffix.includes('#') ? suffix : '');
    };
    const inspect = (key: Key) => {
        const pair = root.items.find(pair => isScalar(pair.key) && pair.key.value === key);
        const slots = original[key];
        if (!pair && !slots) return undefined;
        if (!slots || !pair || !isScalar(pair.key) || !pair.key.range || !isSeq(pair.value) || !pair.value.range
            || pair.value.tag || pair.value.items.length !== slots.length) return refuse();
        const [start, keyEnd] = pair.key.range, [left, right] = pair.value.range, flow = !!pair.value.flow;
        if (start !== lineStart(start) || yaml[keyEnd] !== ':') refuse();
        if (flow && (yaml[left] !== '[' || yaml[right - 1] !== ']' || lineStart(right) !== start)) refuse();
        const items = pair.value.items.map((item, i) => {
            if (!isScalar(item) || !item.range || item.tag || item.value !== slots[i].value) return refuse();
            const [at, end] = item.range, raw = yaml.slice(at, end);
            if (!raw || /[\r\n]/u.test(raw) || item.type === 'BLOCK_LITERAL' || item.type === 'BLOCK_FOLDED') refuse();
            const prefix = yaml.slice(lineStart(at), at);
            if (!flow && !/^ *-[ \t]+$/u.test(prefix)) refuse();
            return {at, end, raw, prefix, slot: slots[i]};
        });
        return {start, keyEnd, left, right, flow, items};
    };
    const source = {[PINNED]: inspect(PINNED), [HIDDEN]: inspect(HIDDEN)};
    const next = {...original};
    const remove = (key: Key) => {
        const list = source[key];
        if (!list) return;
        const {items, start, keyEnd, right, flow} = list;
        const i = items.findIndex(item => item.slot.file === target);
        if (i < 0) return;
        const chosen = items[i];
        if (items.length === 1) {
            eraseLine(start, flow ? right : keyEnd + 1);
            next[key] = undefined;
        } else {
            next[key] = items.filter(item => item !== chosen).map(item => item.slot);
            if (flow) {
                if (i + 1 < items.length) patch(chosen.at, items[i + 1].at, '');
                else patch(items[i - 1].end, chosen.end, '');
            }
        }
        if (!flow) eraseLine(lineStart(chosen.at), chosen.end);
        return chosen;
    };
    const add = (key: Key, raw: string, slot: Slot) => {
        const list = source[key], last = list?.items.at(-1);
        if (list?.items.some(item => item.slot.file === target)) refuse();
        if (!list) patch(yaml.length, yaml.length, key + ':' + nl + '  - ' + raw + nl);
        else if (list.flow) {
            const at = last?.end ?? list.left + 1;
            patch(at, at, (last ? ', ' : '') + raw);
        } else {
            if (!last) return refuse();
            const at = lineEnd(last.end);
            patch(at, at, last.prefix + raw + nl);
        }
        next[key] = [...original[key] ?? [], slot];
    };
    if (action === 'move') {
        const list = source[PINNED];
        if (!list) return refuse();
        const visible = list.items.filter(item => item.slot.file);
        const index = visible.findIndex(item => item.slot.file === target);
        if (index < 0 || position === undefined || !Number.isInteger(position) || position < 0 || position >= visible.length || index === position) refuse();
        const order = [...visible];
        order.splice(position, 0, ...order.splice(index, 1));
        let i = 0;
        next[PINNED] = list.items.map(item => {
            if (!item.slot.file) return item.slot;
            const moved = order[i++];
            if (item !== moved) patch(item.at, item.end, moved.raw);
            return moved.slot;
        });
    } else if (action === 'unpin' || action === 'unhide') {
        if (!remove(action === 'unpin' ? PINNED : HIDDEN)) refuse();
    } else {
        const chosen = remove(action === 'hide' ? PINNED : HIDDEN);
        add(action === 'hide' ? HIDDEN : PINNED, chosen?.raw ?? JSON.stringify(newLink),
            chosen?.slot ?? {value: newLink, file: target, path: target.path});
    }

    let result = yaml, boundary = yaml.length;
    for (const {start, end, text} of edits.sort((a, b) => b.start - a.start || b.end - a.end)) {
        if (start < 0 || start > end || end > boundary) refuse();
        result = result.slice(0, start) + text + result.slice(end);
        boundary = start;
    }
    const after = opening + result + before.slice(opening.length + yaml.length);
    const checked = splitMediaFrontmatter(after);
    const unrelated = (fields: Fields) => Object.entries(fields).filter(([key]) => key !== PINNED && key !== HIDDEN);
    if (before === after || body !== checked.body || JSON.stringify(unrelated(fm)) !== JSON.stringify(unrelated(checked.fm))) refuse();
    return {after, next, checked: checked.fm};
}

// Only this planner can issue a patch, consumed once by the exact source.
type Approved = {file: TFile; before: string; after: string; label: string; check: () => void; verify: () => Promise<void>};
const patches = new WeakMap<object, Approved>();
export function takeConnectionPatch(ticket: object, file: TFile) {
    const patch = patches.get(ticket);
    patches.delete(ticket);
    if (!patch || patch.file !== file) return refuse();
    return patch;
}

/** A retained menu or drag owns its original paths, resolved slots and media-folder revision.
 * Reading notes waits for a deliberate action. Only forward publication needs the live control.
 * Undo stays with the writer that verified the original postimage, even after redraw. */
export function captureCuration(file: TFile, deps: ConnectionsDeps, active = () => true): CurationEditor | null {
    try {
        const {app} = deps, {vault} = app, {path, parent} = file;
        const fields = () => app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        const initial = fields(), role = roleOf(path, initial);
        if (deps.canCurate?.(file) === false || vault.getFileByPath(path) !== file
            || /\/resume_session\.md$/iu.test(path) || (role !== 'movie' && role !== 'game' && role !== 'tv-show')) return null;
        const {personal, allows} = connectionScope(file, role, deps);
        if (!personal && !productionTarget(file)) return null;
        const original = lists(app, path, initial), forward = ProductionEdits.forwardGuard(app, file, personal ? undefined : 'queue');
        const complete = () => keys.every(key => original[key]?.every(slot => !slot.file || allows(slot.file)) !== false);
        if (!complete()) return null;
        const session = ProductionEdits.sessionGuard(app);
        const check = (fm: Fields) => {
            if (roleOf(path, fm) !== role || Object.hasOwn(fm, 'jack_preview_of') || !sameLists(original, lists(app, path, fm))) refuse();
        };
        return {
            local: !!personal, allows,
            pins: (original[PINNED] ?? []).flatMap(slot => slot.file ? [slot.file] : []),
            signature: JSON.stringify(keys.map(key => original[key]?.map(slot => [slot.value, slot.path]))),
            async write(target, action, position, originalPath = target.path) {
                const validate = (content?: string) => {
                    if (!session() || !active() || !allows(target) || !complete() || app.vault !== vault || deps.canCurate?.(file) === false
                        || file.path !== path || file.parent !== parent || vault.getFileByPath(path) !== file
                        || target === file || target.path !== originalPath || target.extension !== 'md'
                        || vault.getFileByPath(originalPath) !== target || /\/resume_session\.md$/iu.test(originalPath)) refuse();
                    check(fields());
                    forward(content);
                };
                validate();
                const before = await vault.adapter.read(path);
                validate(before);
                const title = stringValue(app.metadataCache.getFileCache(target)?.frontmatter?.Title ?? target.basename).replace(/\s*\(\d{4}\)\s*$/u, '');
                const link = '[[' + originalPath.replace(/\.md$/u, '') + '|' + title + ']]';
                const {after, next, checked} = (() => {
                    try {
                        check(splitMediaFrontmatter(before).fm);
                        return plan(before, original, target, action, position, link);
                    } catch {
                        // Parser diagnostics can contain note text.
                        return refuse();
                    }
                })();
                const ready = (text: string) => {
                    validate(text);
                    if (!sameLists(next, lists(app, path, checked))) refuse();
                };
                ready(before);
                const label = action === 'hide' ? title + ' hidden from this page' : action === 'pin' ? title + ' pinned to this page'
                    : action === 'unpin' ? title + ' unpinned' : action === 'unhide' ? title + ' back on this page' : title + ' → position ' + (position! + 1);
                if (personal?.saveConnection) {
                    const ticket = {};
                    patches.set(ticket, {file, before, after, label, check: () => ready(before), verify: async () => {
                        if (!session() || !allows(target) || !complete() || target.path !== originalPath || !sameLists(next, lists(app, path, checked))) refuse();
                    }});
                    try {await personal.saveConnection(ticket);}
                    finally {patches.delete(ticket);}
                    return;
                }
                await deps.edits.replace([{file, before, after, expectedIdentity: {file, path}, validate: ready}], label, undefined, {exactText: true});
            },
        };
    } catch {
        // Ambiguous lists and unavailable write scope leave all reading and navigation intact.
        return null;
    }
}

export async function writeConnection(file: TFile, target: TFile, action: ConnectionAction, deps: ConnectionsDeps, position?: number): Promise<void> {
    const editor = captureCuration(file, deps);
    if (!editor) return refuse();
    await editor.write(target, action, position);
}
