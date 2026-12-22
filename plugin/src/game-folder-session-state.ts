import {GAME_STATUS_ORDER} from './media-lens-schemas';
import {END, START, gameHistoryTable, parseGameRuns, validDate} from './game-edits-core';
import {checkGameQueuePosition} from './game-folder-file';
import {checkFolderFinish, folderFinishFrom} from './game-folder-session-finish';
import {gameLiteral, visibleSessionLines} from './game-folder-session-lines';
import {applyLibraryGameEdit, assertGameActionFields, hasLegacyPlaythroughs, type LibraryGameDraft} from './game-library-edits';
import {gameTitleHistory} from './game-title-history';
import {isGameCreateDestination, isScopedGameNote} from './game-note-eligibility';
import {splitMediaFrontmatter} from './media-frontmatter';
import {keepBom, withoutBom} from './note-bom';
import {resolveFrontmatter, resolveProperty} from './props';
import {bodyLines} from './review-order';

export type FolderPlayMode = 'start' | 'session';
const review = () => new Error('Library: the Game playthrough history needs review');
const legacy = /^\s*(?:>\s*)+\[![^\]]+\][+-]?\s+playthrough\b/imu;
const caption = /^ {0,3}####[ \t]+Playthrough\b/iu;
const section = /^ {0,3}#{1,2}(?:[ \t]|$)/u;
const historyHeader = /^[ \t]*\|[ \t]*(?:#|Playthrough)[ \t]*\|[ \t]*Outcome[ \t]*\|[ \t]*Started[ \t]*\|/gimu;
const decimal = /^(?:\d+(?:\.\d*)?|\.\d+)$/u;
const nonempty = (value: unknown) => value !== '' && value != null;
const admitted = (raw: Record<string, unknown>, root: string, mode: FolderPlayMode) => {
    if (mode === 'start') checkGameQueuePosition(raw['Queue Position']);
    const fm = resolveFrontmatter(raw);
    return typeof fm.Type === 'string' && typeof fm.Status === 'string' && isScopedGameNote(fm, root)
        && !Object.hasOwn(raw, 'jack_preview_of')
        && (!Object.hasOwn(raw, 'type') || raw.type === fm.Type)
        && (!Object.hasOwn(raw, 'status') || raw.status === fm.Status);
};

/** Test a heading at the insertion point. Unclosed examples must not hide the
 * history or any personal section after a pasted Notes field. */
function visibleAfter(prefix: string): boolean {
    const lines = bodyLines(prefix + '\n\n## Playthroughs');
    if (lines.at(-1)?.fenced) return false;
    const plain = lines.filter(line => !line.fenced).map(line => line.text).join('\n');
    const outside = plain.replace(/<!--[\s\S]*?-->|%%[\s\S]*?%%|\$\$[\s\S]*?\$\$/gu, '');
    return !gameLiteral.test(outside);
}

/** Only a visible caption in this Playthroughs section can substantiate a
 * logged session. Skip the same literal examples as the history reader. */
function finishHeadings(body: string): string[] | undefined {
    // Probe beyond a final closing fence, even if the file ends at the example.
    const lines = bodyLines(body.slice(body.indexOf(END) + END.length) + '\n\n');
    const visible = visibleSessionLines(lines);
    const headings: string[] = [];
    for (const {text, raw} of visible) {
        if (section.test(text)) return headings;
        if (!caption.test(text)) continue;
        if (!raw) return;
        headings.push(raw);
    }
    if (visible.length === lines.length) return headings;
}

/** Check the exact trimmed text the editor will insert, both while the sheet
 * owns the draft and at the write boundary. A following blank tests whether
 * the next older session will still be outside a fence or literal. */
function sessionError(input: LibraryGameDraft): string {
    const value = Number(input.hours);
    if (input.hours !== '' && (!decimal.test(String(input.hours).trim()) || value < 0.005 || value > Number.MAX_SAFE_INTEGER / 100)) {
        return 'Enter at least 0.005 hours as a decimal number.';
    }
    const notes = input.notes?.trim();
    if (!notes) return '';
    const lines = bodyLines(notes + '\n\n');
    const visible = visibleSessionLines(lines);
    if (visible.some(line => caption.test(line.text))) return 'Remove the playthrough heading from Notes or put the example in a code block.';
    if (/folio-game-history|^[ \t]*##[ \t]+playthroughs/imu.test(notes) || legacy.test(notes) || notes.match(historyHeader)) {
        return 'Remove the playthrough table or callout from Notes.';
    }
    if (visible.some(line => section.test(line.text))) return 'Use three or more # marks for headings in Notes.';
    if (visible.length !== lines.length) return 'Close any code, comment or math blocks and remove HTML blocks from Notes.';
    return '';
}

/** The general editor also accepts old tables, property-only runs and markers anywhere
 * in the text. Here the only managed block is immediately under the real Playthroughs heading. */
function checkHistoryLocation(body: string, table: string, mode: FolderPlayMode): void {
    if (hasLegacyPlaythroughs(body) || legacy.test(body)) throw review();
    const lines = bodyLines(body);
    const headings = lines.filter(line => /^[ \t]*##[ \t]+playthroughs/iu.test(line.text));
    const markers = body.match(/folio-game-history/giu) ?? [];
    const headers = body.match(historyHeader) ?? [];
    if (headers.length !== (markers.length ? 1 : 0)) throw review();
    const heading = headings[0];
    if (headings.length > 1 || (heading && (heading.fenced || !/^## Playthroughs[ \t]*$/u.test(heading.text)))) throw review();
    // Also check where the Start writer would append a missing section.
    if (!visibleAfter(body.slice(0, heading?.at ?? body.length))) throw review();
    if (!markers.length) {
        if (mode !== 'start') throw review();
        if (heading && body.slice(heading.after).split(/^ {0,3}#{1,2}(?:[ \t]|$)/mu)[0].trim()) throw review();
        return;
    }
    const first = body.indexOf(START), last = body.indexOf(END);
    if (markers.length !== 2 || !heading || first < heading.after || body.slice(heading.after, first).trim()
        || body.slice(first, last + END.length) !== table
        || !lines.some(line => line.at === first && !line.fenced && line.text === START)
        || !lines.some(line => line.at === last && !line.fenced && line.text === END)) throw review();
}

function hours(value: unknown): number {
    if ((typeof value !== 'number' && typeof value !== 'string') || !decimal.test(String(value).trim())) throw review();
    const n = Number(value);
    if (!Number.isSafeInteger(Math.round(n * 100))) throw review();
    return n;
}

// Existing totals are already recorded. Only a new duration may be rounded.
// Tolerate one floating-point step near a hundredth, never a material fraction.
function losesPrecision(total: number): boolean {
    const rounded = Math.round(total * 100) / 100;
    return Math.abs(total - rounded) > Math.min(1e-9, Number.EPSILON * Math.abs(total));
}

function played(fields: Record<string, unknown>, body: string) {
    return gameTitleHistory(fields, body).filter(row => row.label === 'Played');
}

// Log hides ordinary writer errors after dismissal. Show the conflict while the
// draft is still editable. Either the new day or the increased lifetime total
// can make a previously uncredited caption appear as a real session.
function sheetCheck(fm: Record<string, unknown>, body: string, total: number, dates: unknown[]) {
    let checkedDate: string | undefined, checkedTotal: number | undefined, conflict = false;
    return (input: LibraryGameDraft): string => {
        const error = sessionError(input);
        if (error || !input.hours) return error;
        if (losesPrecision(total)) return 'Inconsistent hours. Check Time Played before logging another session.';
        // Match the editor's decimal shift for typed half-hundredths such as 1.005.
        const units = Math.round(Number(String(Number(input.hours)) + 'e2'));
        const sum = Math.round(total * 100) + units;
        if (!Number.isSafeInteger(sum) || Math.round(sum / 100 * 100) !== sum) return 'The total hours are too large.';
        const proposed = sum / 100;
        if (input.date !== checkedDate || proposed !== checkedTotal) {
            const eligible = played({...fm, 'Time Played': proposed,
                'Played On': [...dates, input.date], 'Last Session Date': undefined}, body);
            conflict = JSON.stringify(eligible) !== JSON.stringify(played(fm, body));
            checkedDate = input.date;
            checkedTotal = proposed;
        }
        return conflict ? 'Conflicting session. Check the dates and hours in Playthroughs, Played On and Time Played.' : '';
    };
}

/** Never derive an active run or silently repair totals from metadata cache or Status alone. */
export function inspectFolderGame(before: string, root: string, mode: FolderPlayMode, today: string) {
    const {fm: raw, body} = splitMediaFrontmatter(before);
    if (!admitted(raw, root, mode)) throw new Error('Library: this is no longer an eligible Game note');
    const fm = resolveFrontmatter(raw);
    const starting = mode === 'start';
    const status = fm.Status;
    if (typeof status !== 'string' || (starting ? !isGameCreateDestination(status) : mode !== 'session' || status !== 'In Progress')) {
        throw new Error('Library: the Game status does not match this action');
    }
    const tags = Array.isArray(raw.tags) ? raw.tags : raw.tags == null ? [] : [raw.tags];
    if (tags.some(tag => typeof tag !== 'string' || (tag.startsWith('Status/') && tag !== 'Status/' + status && [...GAME_STATUS_ORDER, 'Abandoned', 'Upcoming'].includes(tag.slice(7))))) throw review();
    const count = fm['In Progress Count'], started = fm['Date Started'], last = fm['Last Session Date'];
    const prior = fm['Played On'];
    const dates = Array.isArray(prior) ? prior : nonempty(prior) ? [prior] : [];
    const total = nonempty(fm['Time Played']) ? hours(fm['Time Played']) : 0;
    const dateValues = (key: string) => resolveProperty(raw, key).present.map(name => raw[name]).filter(nonempty);
    const starts = dateValues('Date Started'), completions = dateValues('Date Completed');
    if (starts.some(date => date !== started)) throw review();
    const asOf = typeof started !== 'string' ? today : typeof last === 'string' && last >= started ? last : started;
    const runs = parseGameRuns(body, fm, asOf);
    const active = runs.find(run => run.status === 'In Progress');
    checkHistoryLocation(body, gameHistoryTable(runs, before.includes('\r\n') ? '\r\n' : '\n'), mode);
    if (starting) {
        if (runs.length || (count != null && count !== 0) || starts.length || dates.length || nonempty(last)
            || completions.length || /^#### Playthrough \d+/mu.test(body)) throw review();
    } else {
        if (!active || active !== runs.at(-1) || active.id !== count || !validDate(started) || active.started !== started
            || active.started > today || active.ended || active.grade || active.hours === null || fm['In Progress Ended']) throw review();
        if (completions.some(date => !runs.some(run => run.status === 'Completed' && run.ended === date))) throw review();
        if (total < active.hours || (active.hours > 0 && (typeof last !== 'string' || last < active.started))) throw review();
        if (dates.some(date => !validDate(date) || date > today) || (nonempty(last) &&
            (typeof last !== 'string' || !validDate(last) || last > today || !dates.includes(last)))) throw review();
    }
    const finishFrom = !starting && folderFinishFrom(raw, runs, dates, total, finishHeadings(body));
    return {frontmatter: fm, started: active?.started, playthrough: active?.id, ...(!starting && {sessionError: sheetCheck(fm, body, total, dates)}), ...(finishFrom ? {finishFrom} : {})};
}

/** Dry-run the normal editor against the exact opening bytes. Session never takes a
 * platform, grade or review from the sheet, including its prefilled hidden defaults. */
export function prepareFolderPlay(before: string, root: string, mode: FolderPlayMode, input: LibraryGameDraft, today: string) {
    if (mode === 'session' && input.mode === 'finish') {
        const {finishFrom} = inspectFolderGame(before, root, mode, today);
        if (!finishFrom || Object.keys(input).some(key => key !== 'mode' && key !== 'date')) throw review();
        if (!validDate(input.date) || input.date < finishFrom || input.date > today) throw new Error('Choose a valid finish date.');
        const draft: LibraryGameDraft = {mode: 'finish', date: input.date};
        const text = withoutBom(before);
        const planned = applyLibraryGameEdit(text, draft, today, undefined, fm => admitted(fm, root, mode));
        assertGameActionFields(text, planned);
        checkFolderFinish(text, planned, input.date);
        return {draft, after: keepBom(before, planned)};
    }
    if (input.mode !== mode || input.retro) throw new Error('Library: reopen the Game action');
    if (input.notes !== undefined && typeof input.notes !== 'string') throw review();
    const notes = input.notes?.trim() ?? '';
    if (mode === 'start' && (!visibleAfter(notes) || /^ {0,3}#{1,2}(?:[ \t]|$)/mu.test(notes))) {
        throw new Error('Keep the notes within this playthrough.');
    }
    const draft: LibraryGameDraft = {mode, date: input.date, notes};
    if (mode === 'session') {
        const error = sessionError(input);
        if (error) throw new Error(error);
        draft.hours = hours(input.hours);
        const prior = splitMediaFrontmatter(before).fm['Time Played'];
        if (nonempty(prior) && losesPrecision(hours(prior))) throw review();
    } else if (input.platform) {
        const {fm} = splitMediaFrontmatter(before), platforms = fm.Platforms;
        if (input.platform !== fm['Primary Platform'] && !(Array.isArray(platforms) ? platforms : [platforms]).includes(input.platform)) throw new Error('Choose a listed platform.');
        draft.platform = input.platform;
    }
    const text = withoutBom(before);
    const planned = applyLibraryGameEdit(text, draft, today, undefined, fm => admitted(fm, root, mode));
    assertGameActionFields(text, planned);
    const after = keepBom(before, planned);
    const checked = inspectFolderGame(after, root, 'session', today);
    if (mode === 'session') {
        const previous = splitMediaFrontmatter(before);
        const next = played(checked.frontmatter, splitMediaFrontmatter(after).body);
        // History sorts by day, newest submission first on ties. Remove only
        // this insertion, including when backdated or identical to another.
        const index = next.findIndex(row => row.date === draft.date
            && row.detail?.startsWith('Playthrough ' + checked.playthrough + ' · '));
        if (index >= 0) next.splice(index, 1);
        if (JSON.stringify(next) !== JSON.stringify(played(resolveFrontmatter(previous.fm), previous.body))) throw review();
    }
    return {after, draft};
}
