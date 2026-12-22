import {editorsAgree, NEWER_EDITOR, UNSAVED_EDITOR} from './editor-write-guard';
import {Notice, type App, type TFile, type Setting, type TextComponent} from 'obsidian';
import {displayDate} from './display-format';
import {noteDates} from './header-dates';
import {parseGameRuns} from './game-edits';
import {splitMediaFrontmatter} from './media-frontmatter';
import {productionTarget, undoNotice} from './production-edits';
import {validDate} from './movie-log-sheet';
import {tvToday} from './tv-writer';
import {expectFinishDate} from './finish-date-state';
import {editorMediaFromFrontmatter} from './editor-media';
import {stringValue} from './lens';
import {attachQuickDates} from './quick-dates';
import {keepBom, sameNoteText} from './note-bom';
import {isScopedBookNote} from './book-folder-scope';
import type {MediaEditGuard} from './media-edit-scope';
import {resolveProperty} from './props';

class ManagedFinish extends Error {}
const FINISH = ['Date Completed', 'Date-Completed', 'Finished', 'Date Finished'];
const KEYS: Record<string, string[]> = {movie: ['Date Completed', 'Date-Completed', 'Rewatches'], book: FINISH, game: FINISH, 'tv-show': FINISH, 'tv-season': FINISH, 'tv-episode': ['Date Watched']};
export interface FinishTarget {key: string; index?: number; date: string; previous: string; word: string; future: boolean}
/** Only a uniquely identified latest property event; managed body histories never get a new mirror. */
export function finishTarget(content: string, kind: string, file?: TFile): FinishTarget {
    const {fm, body} = splitMediaFrontmatter(content.replace(/^\uFEFF/u, ''));
    if (!KEYS[kind]) throw Error('This title has no editable finish date');
    const type = stringValue(fm.Type ?? fm.type ?? '').toLowerCase();
    const matches = file ? editorMediaFromFrontmatter(file, fm)?.kind === kind
        : kind === 'book' ? isScopedBookNote(fm) : (type === 'video game' ? 'game' : type) === kind;
    if (!matches) throw Error('The note type changed; open it again');
    if (fm.Rereads != null || /^#{1,6}\s+(?:Rewatches|Rereads|Completion History)\b|folio-game-history:|^>\s*\[![^\]]+\]\s*Playthrough\b/imu.test(body)) throw new ManagedFinish('The latest finish is recorded in a history; its date needs review');
    const events: Array<{key: string; index?: number; date: string}> = [];
    for (const key of KEYS[kind]) {
        const value = fm[key], values = Array.isArray(value) ? value : [value];
        for (const [index, raw] of values.entries()) {
            if (Array.isArray(value) && (typeof raw !== 'string' || !validDate(raw))) throw Error('The finish history needs review');
            if (raw == null || raw === '' || typeof raw === 'boolean') continue;
            if (typeof raw !== 'string' || !validDate(raw)) throw Error('The finish date is incomplete or ambiguous; it needs review');
            events.push({key, ...(Array.isArray(value) ? {index} : {}), date: raw.slice(0, 10)});
        }
    }
    events.sort((a, b) => b.date.localeCompare(a.date));
    if (!events.length) throw Error('This title has no finish date');
    if (Number(fm.TimesCompleted) > Math.max(1, events.length)) throw Error('The watch count has more events than the date history; its date needs review');
    if (events[1]?.date === events[0].date) throw Error('More than one finish has that date; the latest event is ambiguous');
    return {...events[0], previous: events[1]?.date ?? '', word: kind === 'game' ? 'Played' : kind === 'book' || kind === 'tv-show' || kind === 'tv-season' ? 'Finished' : 'Watched', future: kind.startsWith('tv-')};
}
function requireCompleted(kind: string, source: Record<string, unknown>) {
    const status = stringValue((kind === 'book' ? resolveProperty(source, 'Status').value : source.Status) ?? '').replace(/["*]/gu, '').trim();
    if (status !== 'Completed') throw Error('This title isn’t finished any more');
}
export function changedFinish(content: string, kind: string, next: string, today = tvToday(), file?: TFile): {after: string; target: FinishTarget} {
    const target = finishTarget(content, kind, file);
    const source = splitMediaFrontmatter(content.replace(/^\uFEFF/u, '')).fm;
    requireCompleted(kind, source);
    if (!validDate(next)) throw Error('Choose a valid date');
    if (kind === 'book') {
        const start = noteDates('book', source).start;
        if (start && validDate(start) && next < start) throw Error('Choose a finish on or after the start of this read.');
    }
    if (!target.future && next > today) throw Error('Choose a date no later than today');
    if (target.previous && next <= target.previous) throw Error('Choose a date after the previous finish');
    const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '', raw = content.slice(bom.length), {fm} = splitMediaFrontmatter(raw);
    if (target.index === undefined) fm[target.key] = next;
    else {const dates = [...fm[target.key] as string[]]; dates[target.index] = next; fm[target.key] = dates;}
    // Replace just the selected date token, not the YAML pair: old array entries, quotes and comments stay byte-exact.
    const at = finishTokenOffset(raw, target);
    const after = bom + raw.slice(0, at) + next + raw.slice(at + 10);
    if (JSON.stringify(splitMediaFrontmatter(after.slice(bom.length)).fm) !== JSON.stringify(fm)) throw Error('The date property needs review');
    return {after, target};
}
function finishTokenOffset(raw: string, target: FinishTarget): number {
    const end = raw.indexOf('\n---', 3), front = raw.slice(0, end);
    const key = target.key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const blocks = [...front.matchAll(new RegExp(`^(?:${key}|"${key}"|'${key}'):[^\\n]*(?:\\n(?:[ \\t]+[^\\n]*|[ \\t]*))*`, 'gmu'))];
    if (blocks.length !== 1) throw Error('The date property needs review');
    const block = blocks[0], tokens = standaloneTokens(block[0], target.date);
    if (tokens.length !== 1) throw Error('The date property is ambiguous; it needs review');
    return block.index + tokens[0].index;
}
/**
 * Where `token` appears with no word character or '-' directly before or after it. Gives the same
 * matches as matchAll(new RegExp(`(?<![\\w-])${token}(?![\\w-])`, 'gu')) for a token with no regex
 * metacharacters (a YYYY-MM-DD date), without a lookbehind, which iOS before 16.4 cannot parse.
 */
export function standaloneTokens(text: string, token: string): Array<{index: number}> {
    const edge = (ch: string | undefined) => ch !== undefined && /[\w-]/u.test(ch);
    const found: Array<{index: number}> = [];
    if (!token) return found;
    for (let i = text.indexOf(token); i >= 0; i = text.indexOf(token, i)) {
        if (!edge(text[i - 1]) && !edge(text[i + token.length])) {found.push({index: i}); i += token.length;}
        else i += 1;
    }
    return found;
}

type DatePublication = {before: string; after: string};

class UncertainFinishDate extends Error {
    readonly hasPartialWrites = true;
    readonly uncertainPaths: readonly string[];
    constructor(path: string, cause: unknown) {
        super('Library: could not confirm the finish date · check the original note before trying again', {cause});
        this.uncertainPaths = Object.freeze([path]);
    }
}

/** A rejected process can still have committed its callback. Recovery, like Undo,
 * belongs only to that original handle and byte-exact postimage. */
async function recoverRejectedDate(app: App, file: TFile, path: string, same: () => boolean,
    {before, after}: DatePublication, cause: unknown): Promise<never> {
    const inspect = async () => {
        if (!same()) throw new UncertainFinishDate(path, cause);
        let bytes: string;
        try {
            // vault.read strips the BOM. Neither comparison may overlook a changed mark.
            bytes = typeof app.vault.readBinary === 'function'
                ? new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(await app.vault.readBinary(file))
                : await app.vault.adapter.read(path);
        } catch (error) {throw new UncertainFinishDate(path, error);}
        if (!same()) throw new UncertainFinishDate(path, cause);
        return bytes;
    };
    const observed = await inspect();
    if (observed === before) throw cause;
    if (observed !== after) throw new UncertainFinishDate(path, cause);
    try {
        await app.vault.process(file, current => {
            if (!same() || current !== after) throw Error('Library: newer edits prevent restoration');
            if (!editorsAgree(app, file, current)) throw Error(NEWER_EDITOR);
            return before;
        });
    } catch (error) {
        // The restore can also lose its acknowledgement. Inspect once, never retry.
        cause = error;
    }
    if (await inspect() !== before) throw new UncertainFinishDate(path, cause);
    throw Error('Library: the finish date was not saved · original note restored', {cause});
}

export async function saveFinishDate(app: App, file: TFile, before: string, kind: string, next: string, notice = undoNotice,
    runtimeActive: () => boolean = () => true, canEdit?: MediaEditGuard): Promise<(() => Promise<void>) | null> {
    if (!runtimeActive() || canEdit?.() === false) return null;
    const {after, target} = changedFinish(before, kind, next, tvToday(), file);
    if (after === before) return null;
    const {path, parent} = file;
    const same = () => file.name !== 'RESUME_SESSION.md' && productionTarget(file) && file.path === path
        && file.parent === parent && app.vault.getFileByPath(path) === file;
    if (!same()) throw Error('The note moved; open it again');
    if (canEdit && !canEdit(splitMediaFrontmatter(before).fm)) return null;
    const forget = expectFinishDate(file, before, after, target.date, next);
    let offered: DatePublication | undefined;
    try {
        await app.vault.process(file, current => {
            if (!runtimeActive()) throw Error('Library: finish date context is disposed');
            if (!same() || !sameNoteText(current, before) || canEdit && !canEdit(splitMediaFrontmatter(current).fm)) {
                throw Error('The note changed; check again');
            }
            if (!editorsAgree(app, file, current)) throw Error(UNSAVED_EDITOR);
            offered = {before: current, after: keepBom(current, after)};
            return offered.after;
        });
        if (!offered) throw Error('Library: the finish date was not saved');
    } catch (error) {
        forget();
        if (offered) return recoverRejectedDate(app, file, path, same, offered, error);
        if (!runtimeActive() || canEdit?.() === false) return null;
        throw error;
    }
    // A changed folder expires forward actions. Undo still owns the original
    // file and exact postimage, even if another title is now selected.
    const receipt = offered;
    const undo = async () => {
        if (!runtimeActive()) return;
        if (!same()) throw Error('Library: newer edits prevent Undo');
        try {
            await app.vault.process(file, current => {
                if (!runtimeActive()) throw Error('Library: finish date context is disposed');
                if (!same() || current !== receipt.after) throw Error('Library: newer edits prevent Undo');
                if (!editorsAgree(app, file, current)) throw Error(NEWER_EDITOR);
                return receipt.before;
            });
        }
        catch (error) {if (runtimeActive()) throw error;}
    };
    if (runtimeActive()) notice(`${file.basename} · ${target.word.toLowerCase()} ${next}`, undo);
    return undo;
}

export interface FinishDateAccess {
    read(): Promise<string>;
    save(before: string, next: string, active: () => boolean): Promise<unknown>;
}

/** Show history only when its own reader can account for the finish. A
 * property alone is insufficient evidence for a playthrough or reread. */
async function historyDate(raw: string, body: string, fm: Record<string, unknown>, kind: string) {
    if (kind === 'book') {
        const {bookReadTable, editBookFinish} = await import('./media-add-writer-core');
        const table = bookReadTable(body);
        // A first finish may retain an empty Rereads mirror. Never infer a
        // finish from properties when an unrecognised history is present.
        if (!table && (fm.Rereads == null || /^#{1,6}\s+(?:Rewatches|Rereads|Completion History)\b/imu.test(body))) return '';
        const dates = table?.rows.map(row => row.date).filter(date => date !== '—').sort().reverse();
        const date = table ? dates?.[0] : noteDates('book', fm).end;
        if (!date || !validDate(date) || dates?.[1] === date) return '';
        // Pure planning only. Check the writer's mirrors, chronology and archived start.
        editBookFinish(raw, {date, grade: ''}, tvToday());
        return date;
    }
    if (kind !== 'game' || !/folio-game-history:|^>\s*\[![^\]]+\]\s*Playthrough\b/imu.test(body)) return '';
    const runs = parseGameRuns(body, fm);
    const latest = runs.at(-1);
    if (fm.TimesCompleted != null && fm.TimesCompleted !== '' && Number(fm.TimesCompleted) !== runs.filter(run => run.status === 'Completed').length) return '';
    if (!latest || latest.origin === 'Completion properties' || latest.status !== 'Completed'
        || !validDate(latest.ended) || latest.ended > tvToday()
        || runs.slice(0,-1).some(run => run.status === 'In Progress' || run.ended >= latest.ended)) return '';
    for (const key of FINISH) {
        const value = fm[key];
        if (value != null && value !== '' && value !== latest.ended) return '';
    }
    return latest.ended;
}

/** One native Quick-sheet field. Reads and writes belong to this opened sheet, never a later or renamed note. */
export function mountFinishDateField(app: App, file: TFile, kind: string, row: Setting, completed: () => boolean,
    runtimeActive: () => boolean = () => true, access?: FinishDateAccess, canEdit?: MediaEditGuard, bookEditSupported: () => boolean = () => false) {
    const path = file.path;
    let disposed = false, generation = 0, busy = false, before = '', shown = '', input: TextComponent | undefined;
    let quick: ReturnType<typeof attachQuickDates> | undefined;
    const current = () => runtimeActive() && !disposed && file.name !== 'RESUME_SESSION.md' && row.settingEl.isConnected
        && file.path === path && app.vault.getFileByPath?.(path) === file && canEdit?.() !== false;
    const visible = (show: boolean) => {row.settingEl.hidden = !show;};
    const clear = () => {
        visible(false);
        input?.inputEl.removeEventListener('change', change);
        input = undefined; quick = undefined;
        row.controlEl.replaceChildren();
        row.settingEl.classList.remove('has-quick-dates');
        row.setDesc('');
    };
    row.settingEl.addClass('library-qs-finish-date'); visible(false);
    const refresh = async () => {
        const version = ++generation;
        if (!current()) return;
        if (!completed()) {clear(); return;}
        if (busy) return;
        try {
            const raw = await (access ? access.read() : app.vault.read(file));
            if (!current() || busy || version !== generation) return;
            const content = raw.replace(/^\uFEFF/u, '');
            const {fm, body} = splitMediaFrontmatter(content);
            if (!completed() || canEdit?.(fm) === false) {clear(); return;}
            requireCompleted(kind, fm);
            let target: FinishTarget;
            try {
                target = finishTarget(raw, kind, access && kind === 'book' ? undefined : file);
            } catch (error) {
                clear();
                if (!(error instanceof ManagedFinish)) return;
                const date = await historyDate(content, body, fm, kind);
                if (!date || !current() || busy || version !== generation || !completed() || canEdit?.(fm) === false) return;
                row.setName(kind === 'game' ? 'Played' : 'Finished');
                row.setDesc(kind === 'game' ? 'Recorded in playthrough history' : bookEditSupported() ? 'Page actions → Edit finish' : '');
                row.controlEl.createEl('time', {text: displayDate(date), attr: {datetime: date}});
                visible(true);
                return;
            }
            finishTokenOffset(content, target);
            const {date} = target;
            if (!input) {
                row.setName(target.word);
                row.addText(text => {
                    input = text;
                    text.inputEl.type = 'date';
                    if (!target.future) text.inputEl.max = tvToday();
                    text.inputEl.addEventListener('change', change);
                    quick = attachQuickDates(row, text, undefined, new Date(tvToday() + 'T12:00:00'), {pick: () => {if (input === text) change();}});
                });
            }
            visible(true);
            before = raw; shown = date; input!.setValue(date);
            quick?.refresh();
        } catch {if (current() && version === generation) clear(); /* expected: unavailable or malformed source offers no writable date. */}
    };
    const change = () => {
        if (!input || !current() || busy || !completed() || row.settingEl.hidden) return;
        const next = input.getValue(); if (next === shown) return;
        busy = true; input.inputEl.disabled = true;
        quick?.setDisabled(true);
        const field = input;
        const save = access ? access.save(before, next, current) : saveFinishDate(app, file, before, kind, next, undoNotice, runtimeActive, canEdit);
        void save.catch((error: unknown) => {
            const uncertainBook = access && kind === 'book' && error instanceof Error
                && 'hasPartialWrites' in error && error.hasPartialWrites === true;
            if (!runtimeActive() || canEdit?.() === false && !(error instanceof UncertainFinishDate) && !uncertainBook) return;
            if (current()) field.setValue(shown);
            new Notice(error instanceof Error ? error.message : 'Couldn’t change that date');
        }).finally(() => {busy = false; if (!current()) return; quick?.setDisabled(false); field.inputEl.disabled = false; void refresh();});
    };
    void refresh();
    return {refresh, dispose: () => {disposed = true; generation++; input?.inputEl.removeEventListener('change', change);}};
}
