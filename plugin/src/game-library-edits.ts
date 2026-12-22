import {hasGameIdentity} from './game-note-eligibility';
import {statusMirrors} from './status-change-core';








import {parseYaml, stringifyYaml} from 'obsidian';
import {GRADES} from './media-lens-schemas';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {bodyLines, reviewHeadings, reviewText} from './review-order';
import {inspectMarkdown} from './markdown-regions';
import type {ProductionPatch} from './production-edits';
import {platformName} from './game-links';
import {END, START, elapsed, gameHistoryTable, parseGameRuns, validDate, type GameRun} from './game-edits-core';

export type LibraryGameMode = 'start' | 'session' | 'finish' | 'abandon' | 'dates' | 'discard' | 'complete';
export interface LibraryGameDraft {mode: LibraryGameMode; date: string; hours?: number | string; grade?: string; notes?: string; review?: string; nextStatus?: string; platform?: string;
    /** Telling Library about the past (the games sort): the date may be '' and, for abandon, no playthrough was running. */
    retro?: boolean}
export class LegacyPlaythroughs extends Error {constructor() {super('This game’s playthrough history is still in the old format.');}}
/** Statuses Discard may return to. Queue is offered; unlike the old command it never queues research. */
export const DISCARD_STATUSES = ['Queue', 'Backlog', 'Wishlist', 'Index'];

const LEGACY = /^> \[![^\]]+\] Playthrough \d+/mu;
export const hasLegacyPlaythroughs = (content: string): boolean => LEGACY.test(content);
const ALIASES: Record<string, string[]> = {
    'Date Started': ['Date Started', 'In Progress Started', 'Started', 'StartedWatching'],
    'Date Completed': ['Date Completed', 'Date-Completed'],
};
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
// A blank mirror must not hide a recorded date on an imported game.
function gameMoveStart(fm: Record<string, unknown>, today: string): string {
    let start = '';
    for (const key of ALIASES['Date Started']) {
        const day = fm[key];
        if (day == null || (typeof day === 'string' && !day.trim())) continue;
        if (typeof day !== 'string' || !validDate(day) || day > today || (start && day !== start)) {
            throw new Error('Check the start date on the active playthrough.');
        }
        start = day;
    }
    return start;
}
// Shift the decimal spelling before rounding. Multiplication can put a typed
// half hundredth (e.g. 1.005) on the wrong side of the rounding boundary.
function sessionHundredths(hours: LibraryGameDraft['hours']): number {
    const units = Math.round(Number(`${Number(text(hours))}e2`));
    if (!Number.isSafeInteger(units) || units <= 0) throw new Error('Enter at least 0.005 hours for this session.');
    return units;
}

function addSessionHours(previous: number, units: number): number {
    const sum = Math.round(previous * 100) + units;
    if (!Number.isSafeInteger(sum) || Math.round(sum / 100 * 100) !== sum) throw new Error('The total hours are too large.');
    return sum / 100;
}

// Both the first insertion and all later replacements must own a visible section.
export function historyLocation(body: string) {
    // A later, unfinished example is harmless when the real section precedes it.
    // Check the final location too so appending inside that example can never pass.
    const sections = reviewHeadings(body, false, 2, false).filter(h => h.level === 2 && /^Playthroughs$/iu.test(h.title));
    const refuse = () => {throw new Error('The playthrough table needs review.');};
    if (sections.length > 1) refuse();
    const section = sections[0];
    const a = body.indexOf(START), b = body.indexOf(END);
    if (a < 0 && b < 0) return {section};
    if (!section || a < section.after || b < a || b + END.length > section.end
        || body.indexOf(START, a + 1) >= 0 || body.indexOf(END, b + 1) >= 0) refuse();
    let found = 0;
    inspectMarkdown(body, (text, at, hidden) => {
        if (!hidden && ((at === a && text === START) || (at === b && text === END))) found++;
    });
    if (found !== 2) refuse();
    // Reading old tables is lossless. Replacing one with seven columns would drop Source.
    if (/^\s*\|\s*Playthrough\s*\|/u.test(body.slice(a + START.length, b))) {
        throw new Error('This playthrough table has a Source column. Preserve it before converting the table.');
    }
    return {section, old: {start: a, end: b + END.length}};
}

const LEGACY_HEADER = /^> \[!warning\|no-icon\] Playthrough ([1-9]\d*)$/u;
const LEGACY_FINISHED = /^> \[![^\]]+\] Playthrough ([1-9]\d*) \((Completed|Abandoned)\)$/u;
const LEGACY_CALLOUT = /^\s*(?:>\s*)+\[![^\]]+\][+-]?\s+playthrough\b/iu;
const LEGACY_STARTED = /^> \*\*Started\*\*: (\d{4}-\d{2}-\d{2})(?: \| \*\*Hours\*\*: `\$= dv\.current\(\)\["Time Played"\] \?\? 0`)?$/u;
const GENERATED_GAME_TOOLBAR = [
    '> > [!note-toolbar|left]',
    ...[
        ['Clock', 'Log Session', 'Game Log Session'],
        // eslint-disable-next-line library/words -- exact Templater command from the generated scaffold
        ['CheckCircle', 'Mark Complete', 'Game Mark as Completed'],
        ['Calendar', 'Edit Dates', 'Game Update Playthrough'],
        ['XCircle', 'Abandon', 'Game Abandon Playthrough'],
        ['Ban', 'Cancel', 'Game Cancel Playthrough'],
    ].map(([icon, label, command]) => {
        const template = `Resources/Templates/${command}.md`;
        return `> > - [:Li${icon}: ${label}](<obsidian://note-toolbar?commandid=${encodeURIComponent('templater-obsidian:' + template)}>)<data data-ntb-command="templater-obsidian:${template}"/>`;
    }),
    '>',
];
const legacyReview = () => new Error('Library: the old playthrough needs review before discarding.');

// The active header, optional toolbar and Started row must be one generated scaffold.
// Each caller separately proves which section and source bytes it can use.
function generatedGameStart(region: ReturnType<typeof bodyLines>, fm: Record<string, unknown>, review: () => Error) {
    const first = region.findIndex(line => line.text.trim());
    const heading = region[first];
    const active = !heading || heading.fenced ? null : LEGACY_HEADER.exec(heading.text);
    if (!active) throw review();
    const id = Number(active[1]);
    if (!Number.isSafeInteger(id) || (Object.hasOwn(fm, 'In Progress Count') && text(fm['In Progress Count']) !== active[1])) throw review();
    let startIndex = first + 1;
    if (region[startIndex]?.text === GENERATED_GAME_TOOLBAR[0]) {
        if (!GENERATED_GAME_TOOLBAR.every((line, index) => line === region[startIndex + index]?.text)) throw review();
        startIndex += GENERATED_GAME_TOOLBAR.length;
    }
    const startLine = region[startIndex];
    const started = startLine && !startLine.fenced ? LEGACY_STARTED.exec(startLine.text)?.[1] : undefined;
    if (!started || !validDate(started) || ALIASES['Date Started'].some(key => text(fm[key]) && text(fm[key]) !== started)) throw review();
    return {first, heading, id, startLine, started};
}

/** Locate the active scaffold emitted at the start of Playthroughs. The generated session caption and all session text stay. */
export function legacyGameDiscard(content: string) {
    const {fm, body} = splitMediaFrontmatter(content);
    if (!hasGameIdentity(fm, '') || fm.Status !== 'In Progress' ||
        (Object.hasOwn(fm, 'status') && fm.status !== fm.Status) || body.includes(START) || body.includes(END)) throw legacyReview();
    const lines = bodyLines(body);
    const sections = lines.filter(line => !line.fenced && line.text.trimEnd() === '## Playthroughs');
    if (sections.length !== 1) throw legacyReview();
    const section = sections[0];
    const end = lines.find(line => line.at >= section.after && !line.fenced && /^ {0,3}#{1,2}(?:\s|$)/u.test(line.text))?.at ?? body.length;
    // Accept the generated Markdown layout only. Literal blocks can hide an apparent section or history row.
    const plain = lines.filter(line => !line.fenced);
    if (plain.some(({at, text}) => at < end &&
        (/^ {0,3}<[a-z!?/]/iu.test(text) || /<!--|%%|\$\$/u.test(text)) &&
        !/^ {0,3}<!--(?:(?!-->).)*-->\s*$/u.test(text))) throw legacyReview();
    const region = lines.filter(line => line.at >= section.after && line.at < end);
    const {first, heading, id, startLine, started} = generatedGameStart(region, fm, legacyReview);
    if (plain.some(line => line !== heading && LEGACY_CALLOUT.test(line.text) && !LEGACY_FINISHED.test(line.text))) throw legacyReview();
    const oldIds = new Set<number>();
    for (const line of region.slice(first + 1)) {
        if (line.fenced || !LEGACY.test(line.text)) continue;
        const old = LEGACY_FINISHED.exec(line.text);
        const oldId = Number(old?.[1]);
        if (!old || !Number.isSafeInteger(oldId) || oldId >= id || oldIds.has(oldId)) throw legacyReview();
        oldIds.add(oldId);
    }
    return {
        id, started, fm,
        discard(patch: ProductionPatch): string {
            const next = {...fm, ...patch};
            if (Object.hasOwn(fm, 'In Progress Count')) next['In Progress Count'] = Math.max(0, ...oldIds);
            return preserveMediaFrontmatter(content, next, body.slice(0, heading.at) + body.slice(startLine.after));
        },
    };
}

// The raw detector is intentionally broad. Account for every scaffold before
// handing ownership to the native table.
export function prepareLegacyGameHistory(content: string, mode: Exclude<LibraryGameMode, 'discard'>, today: string) {
    const review = () => new Error('Library: the playthrough history needs review before using this action.');
    const {fm, body} = splitMediaFrontmatter(content);
    const active = mode !== 'start' && mode !== 'complete';
    if (!hasGameIdentity(fm, '') || typeof fm.Status !== 'string' || !fm.Status.trim() || (fm.Status === 'In Progress') !== active ||
        (Object.hasOwn(fm, 'status') && fm.status !== fm.Status) || body.includes(START) || body.includes(END)) throw review();

    const regions = {standaloneDollar: true, standaloneDetailsClose: true};
    const sections = reviewHeadings(body, false, 6, false, regions).filter(h => h.level === 2 && /^Playthroughs$/iu.test(h.title));
    const section = sections[0];
    if (sections.length !== 1 || body.slice(section.at, section.after).trimEnd() !== '## Playthroughs') throw review();
    // Account for every raw match, even across lines or inside a literal block.
    const raw = new Set([...content.matchAll(new RegExp(LEGACY, 'gmu'))].map(m => m.index - (content.length - body.length)));
    const records: {line: string; at: number; dates?: string}[] = [];
    inspectMarkdown(body, (line, at, hidden) => {
        const inside = at >= section.after && at < section.end;
        if (LEGACY_CALLOUT.test(line)) {
            if (!inside || hidden || !raw.delete(at) || (!records.length && body.slice(section.after, at).trim())) throw review();
            records.push({line, at});
        } else if (inside && /^\s*>/u.test(line) && /\*\*(?:Started|Completed|Abandoned|Ended)\*\*:/iu.test(line)) {
            const record = records.at(-1);
            if (hidden || !record || record.dates || (!LEGACY_HEADER.test(record.line) && body.indexOf('\n', record.at) + 1 !== at)) throw review();
            record.dates = line;
        }
    }, regions);
    if (!records.length || raw.size) throw review();

    // A blank property carries no date. Every populated mirror must itself be a
    // single calendar date, even when an earlier alias already had a value.
    const mirror = (name: string) => {
        let date: string | undefined;
        for (const key of ALIASES[name] ?? [name]) {
            const value = fm[key];
            if (value == null) continue;
            if (typeof value !== 'string') throw review();
            const day = value.trim();
            if (!day) continue;
            if (!validDate(day) || (date && date !== day)) throw review();
            date = day;
        }
        return date;
    };
    const started = mirror('Date Started'), completed = mirror('Date Completed'), ended = mirror('In Progress Ended');
    let previous = Infinity, latest: string | undefined, seenCompletion = false;
    const runs: GameRun[] = [];
    const ranges: Array<{at: number; after: number; text: string}> = [];
    const nl = content.includes('\r\n') ? '\r\n' : '\n';
    const parsed = parseGameRuns(body, {...fm, 'Date Started': started}, today);
    if (active) {
        const current = generatedGameStart(bodyLines(body.slice(section.after, section.end)), fm, review);
        if (records[0].dates !== current.startLine.text || ended || (completed && completed > current.started)) throw review();
        previous = current.id;
        latest = current.started;
        runs.push({id: current.id, status: 'In Progress', started: current.started, ended: '', grade: '', hours: null, days: elapsed(current.started, today), origin: 'Legacy callout'});
        const hasNotes = body.slice(section.after + current.startLine.after, records[1]?.at ?? section.end).trim();
        ranges.push({at: section.after + current.heading.at, after: section.after + current.startLine.after,
            text: hasNotes ? '> [!note] Archived playthrough ' + current.id + nl : ''});
    }
    for (const {line, at, dates} of records.slice(active ? 1 : 0)) {
        const old = LEGACY_FINISHED.exec(line), id = Number(old?.[1]);
        if (!old || !Number.isSafeInteger(id) || id >= previous ||
            !(old[2] === 'Completed' ? /^> \[!success(?:\|no-icon)?\]/u : /^> \[!(?:failure|warning)(?:\|no-icon)?\]/u).test(line)) throw review();
        const newest = previous === Infinity;
        if (newest && Object.hasOwn(fm, 'In Progress Count') && text(fm['In Progress Count']) !== old[1]) throw review();
        previous = id;
        const legacy = parsed.find(run => run.id === id);
        const run: GameRun = {id, status: old[2], started: '', ended: '', grade: legacy?.grade ?? '',
            hours: legacy?.hours ?? null, days: null, origin: 'Legacy callout'};
        runs.push(run);
        ranges.push({at, after: at + line.length, text: line.replace('Playthrough ', 'Archived playthrough ')});
        const completion = old[2] === 'Completed' && !seenCompletion ? completed : undefined;
        if (old[2] === 'Completed') seenCompletion = true;
        // An active scaffold can retain an older review with no date line.
        if (active && !dates) {
            if (completion && latest && completion > latest) throw review();
            latest = completion ?? latest;
            run.ended = completion ?? '';
            continue;
        }
        const pair = /^> \*\*Started\*\*: (Unknown|\d{4}-\d{2}-\d{2}) \| \*\*(Completed|Abandoned)\*\*: (\d{4}-\d{2}-\d{2})$/u.exec(dates ?? '');
        if (!pair || pair[2] !== old[2] || !validDate(pair[3]) || (latest && pair[3] > latest) ||
            (pair[1] !== 'Unknown' && (!validDate(pair[1]) || pair[1] > pair[3]))) throw review();
        if (completion && completion !== pair[3]) throw review();
        if (newest && ((ended && ended !== pair[3]) || (started && (pair[1] === 'Unknown' ? started > pair[3] : started !== pair[1])))) throw review();
        latest = pair[1] === 'Unknown' ? pair[3] : pair[1];
        run.started = pair[1] === 'Unknown' ? '' : pair[1];
        run.ended = pair[3];
        run.days = elapsed(run.started, run.ended);
    }
    // Only recognized scaffolding changes. The archived callout text, all other
    // sections and the existing frontmatter keep their original bytes here.
    let nextBody = body;
    for (const range of ranges.reverse()) nextBody = nextBody.slice(0, range.at) + range.text + nextBody.slice(range.after);
    const table = gameHistoryTable(runs.sort((a, b) => a.id - b.id), nl);
    nextBody = nextBody.slice(0, section.after) + nl + table + nl + nextBody.slice(section.after);
    return {content: content.slice(0, content.length - body.length) + nextBody, active: runs.find(run => run.status === 'In Progress')};
}

function recordedHours(value: unknown): number {
    if (value == null || value === '') return 0;
    const n = Number(text(value)), units = Math.round(n * 100);
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/u.test(text(value)) || !Number.isSafeInteger(units)
        || Math.abs(n - units / 100) > Math.min(1e-9, Number.EPSILON * n)) {
        throw new Error('Check Time Played and playthrough hours before saving.');
    }
    return n;
}

export function playedDays(raw: Record<string, unknown>, today: string) {
    const prior = raw['Played On'], last = raw['Last Session Date'];
    const checked = (day: unknown) => {
        if (typeof day !== 'string' || !validDate(day) || day > today) {
            throw new Error('Check Played On and Last Session Date before saving.');
        }
        return day;
    };
    const days = Array.isArray(prior) ? prior.map(checked) : prior == null || prior === '' ? [] : [checked(prior)];
    return {days, all: last == null || last === '' ? days : [...days, checked(last)]};
}

// A discarded run can leave its journal behind. Old writers also lowered the
// count, so reserving only the IDs still in the table would reassign that prose.
export function journalDates(body: string, active?: GameRun) {
    const sessions: string[] = [];
    let highest = 0;
    inspectMarkdown(body, (line, _at, hidden) => {
        if (hidden) return;
        const entry = /^#### Playthrough ([1-9]\d*) · (\d{4}-\d{2}-\d{2}) · (.+)$/u.exec(line);
        if (!entry) return;
        const id = Number(entry[1]);
        highest = Math.max(highest, id);
        if (active?.id === id && entry[3].startsWith('Session · ')) sessions.push(entry[2]);
    });
    return {highest, sessions};
}

// Match the text appendReview will insert, including its first-line whitespace handling.
export function gameReviewError(value?: string): string {
    return value && hasLegacyPlaythroughs(reviewText(value))
        ? 'Remove the old playthrough callout from Review, even inside a code block.' : '';
}

export function gameNotesError(value?: string): string {
    const notes = text(value);
    if (!notes) return '';
    if (notes.includes(START) || notes.includes(END)) return 'Remove the reserved table markers from the notes.';
    if (hasLegacyPlaythroughs(notes)) return 'Remove the old playthrough callout from Notes, even inside a code block.';
    // Probe the next section with the history reader. A pasted heading can
    // split the journal, and an unfinished example can hide older entries.
    const prefix = notes + '\n\n';
    try {
        const headings = reviewHeadings(prefix + '## Playthroughs', false, 2, false);
        if (headings.length !== 1 || headings[0].at !== prefix.length)
            return 'Use ### or deeper headings in Notes and close any open blocks.';
    } catch {
        return 'Check the section headings and callouts in Notes.';
    }
    return journalDates(notes).highest ? 'Put example playthrough entries in a code block in Notes.' : '';
}

/** Pure transform for a real game note. Returns the new content; throws LegacyPlaythroughs for unconverted notes. */
export function applyLibraryGameEdit(content: string, draft: LibraryGameDraft, today: string, yaml = {parseYaml, stringifyYaml},
    admits: (fm: Record<string, unknown>) => boolean = fm => hasGameIdentity(fm, '')): string {
    return editGame(content, draft, today, yaml, admits);
}

/** Validate the exact history shown in the confirmation, including property-only and older games. */
export function prepareGameMove(before: string, today: string) {
    const changed = () => new Error('Check this game’s playthrough dates and history before moving it.');
    const {fm, body: original} = splitMediaFrontmatter(before);
    if (!hasGameIdentity(fm, '') || (fm.Status ?? fm.status) !== 'In Progress'
        || (fm.status !== undefined && fm.status !== 'In Progress')) throw changed();
    const legacy = hasLegacyPlaythroughs(before) ? prepareLegacyGameHistory(before, 'abandon', today) : undefined;
    const blank = (value: unknown) => value == null || typeof value === 'string' && !value.trim();
    if (!blank(fm['In Progress Ended'])) throw changed();
    const started = gameMoveStart(fm, today);
    const prepared = legacy?.content ?? before;
    const body = legacy ? splitMediaFrontmatter(prepared).body : original;
    const {old, section} = historyLocation(body);
    // Without a table, In Progress identifies a run even if its start date is unknown.
    const runs = parseGameRuns(body, {...fm, 'Date Started': started}, today);
    const active = runs.at(-1);
    if (!active || active.status !== 'In Progress' || active.ended || active.started > today ||
        (started && started !== active.started) ||
        (fm['In Progress Count'] != null && Number(fm['In Progress Count']) !== active.id)) throw changed();
    const {sessions, highest} = journalDates(section ? body.slice(section.after, section.end) : '', active);
    if (!old && highest > active.id) throw changed();
    for (const day of playedDays(fm, today).all) if (!active.started || day >= active.started) sessions.push(day);
    const completions = [fm['Date Completed'], fm['Date-Completed']].filter(value => !blank(value));
    if (new Set(completions).size > 1 || (completions.length && !old && active.id === 1)) throw changed();
    for (const end of [...completions, ...runs.slice(0, -1).map(run => run.ended).filter(Boolean)]) {
        if (typeof end !== 'string' || !validDate(end) || end > (active.started || today)) throw changed();
        if (!active.started) sessions.push(end);
    }
    if (sessions.some(day => !validDate(day) || day > today || day < active.started)) throw changed();
    const finishFrom = sessions.sort().at(-1);
    return {playthrough: active.id, started: active.started, finishFrom,
        confirm(draft: LibraryGameDraft, patch: ProductionPatch) {
            if (finishFrom && draft.date < finishFrom) throw changed();
            return applyGameMove(prepared, draft, today, patch);
        }};
}

// Only the active row changes. Prior rows can hold imported durations with no recorded start date.
function endGameRow(table: string, active: GameRun): string {
    let found = 0;
    const updated = table.replace(/^[^\r\n]+/gmu, line => {
        const cells = line.split('|');
        if (cells[1]?.trim() !== String(active.id) || cells[2]?.trim() !== 'In Progress') return line;
        if (cells.length !== 9) throw new Error('The playthrough table needs review.');
        found++;
        const days = elapsed(active.started, active.ended);
        cells[2] = cells[2].replace('In Progress', active.status);
        cells[4] = cells[4].replace(cells[4].trim(), active.ended);
        if (days !== null) cells[5] = cells[5].replace(cells[5].trim(), String(days));
        return cells.join('|');
    });
    if (found !== 1) throw new Error('Check the active playthrough before moving this game.');
    return updated;
}

/** End a confirmed run and move it in the same replacement, including the queue position. */
function applyGameMove(content: string, draft: LibraryGameDraft, today: string, patch: ProductionPatch): string {
    const destination = draft.nextStatus;
    if (draft.mode !== 'abandon' || draft.retro || !destination || !DISCARD_STATUSES.includes(destination) || patch.Status !== destination)
        throw new Error('Choose where the game goes next.');
    const position = patch['Queue Position'];
    if (destination === 'Queue' && (typeof position !== 'number' || !Number.isFinite(position) || position <= 0))
        throw new Error('The game needs a queue position.');
    const after = editGame(content, draft, today, {parseYaml, stringifyYaml},
        fm => hasGameIdentity(fm, '') && (fm.Status ?? fm.status) === 'In Progress'
            && (fm.status === undefined || fm.status === 'In Progress'), patch);
    checkGameFields(content, after, {parseYaml}, MOVE_FIELDS);
    return after;
}

function editGame(content: string, draft: LibraryGameDraft, today: string, yaml: {parseYaml: typeof parseYaml; stringifyYaml: typeof stringifyYaml},
    admits: (fm: Record<string, unknown>) => boolean, move?: ProductionPatch): string {
    if (hasLegacyPlaythroughs(content)) throw new LegacyPlaythroughs();
    const undated = draft.retro === true && draft.date === '' && ['start', 'complete', 'abandon'].includes(draft.mode);
    if (!undated && (!validDate(draft.date) || draft.date > today)) throw new Error('Choose a date no later than today.');
    const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content);
    if (!front) throw new Error('This note has no properties.');
    const raw = yaml.parseYaml(front[1]) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !admits(raw)) throw new Error('This action only writes a game note.');
    // Read through aliases, write back to the key the note already uses.
    const keyOf = (canonical: string) => (ALIASES[canonical] ?? [canonical]).find(k => Object.hasOwn(raw, k)) ?? canonical;
    const read = (canonical: string) => raw[keyOf(canonical)];
    const next: Record<string, unknown> = {...raw};
    const set = (canonical: string, value: unknown) => {
        const present = (ALIASES[canonical] ?? [canonical]).filter(key => Object.hasOwn(raw, key));
        for (const key of present.length ? present : [canonical]) {
            if (value === undefined) delete next[key];
            else next[key] = value;
        }
    };
    const setStatus = (value: string) => {
        next.Status = value;
        if (move && typeof raw.tags === 'string' && /(?:^|[\s,])Status\/In Progress$/u.test(raw.tags) && raw.tags !== 'Status/In Progress') {
            throw new Error('Check the game’s status tag before moving it.');
        }
        Object.assign(next, statusMirrors(raw, value, 'game'));
    };
    const nl = content.includes('\r\n') ? '\r\n' : '\n';
    let body = content.slice(front[0].length);
    const canonicalFm = {...raw, 'Date Started': move ? gameMoveStart(raw, today) : read('Date Started'), 'Date Completed': read('Date Completed')};
    const runs: GameRun[] = parseGameRuns(body, canonicalFm, draft.date);
    let active = runs.find(r => r.status === 'In Progress');
    const {old, section} = historyLocation(body);
    if (active?.ended) throw new Error('Check the finish date on the active playthrough.');
    for (const run of runs) recordedHours(run.hours);
    const {highest, sessions} = journalDates(old && section ? body.slice(old.end, section.end) : '', active);
    const nextId = () => {
        const id = Math.max(highest, Number(raw['In Progress Count']) || 0, ...runs.map(r => r.id)) + 1;
        if (!Number.isSafeInteger(id)) throw new Error('Playthrough count needs review.');
        if (draft.date && runs.some(r => r.ended > draft.date)) throw new Error('This playthrough can’t begin before the previous one ended.');
        return id;
    };
    if (active && (draft.mode === 'finish' || draft.mode === 'abandon' || draft.mode === 'dates')) {
        // The last submission may be a backfill. Check the whole ledger and
        // any surviving captions, including when a mirror was removed by hand.
        const {all} = playedDays(raw, today);
        for (const day of all) if ((move && !active.started) || (active.started && day >= active.started)) sessions.push(day);
        if (sessions.some(day => !validDate(day) || (draft.mode === 'dates' ? day < draft.date : day > draft.date))) {
            throw new Error('The playthrough dates must include every recorded session.');
        }
    }
    const notes = text(draft.notes);
    let entryId = active?.id ?? 0;
    let sessionUnits = 0;
    const notesError = gameNotesError(notes);
    if (notesError) throw new Error(notesError);
    if (draft.mode === 'complete') {
        // Completed with no playthrough running: a finished row with an unknown start (never a made-up one).
        if (active || raw.Status === 'In Progress') throw new Error('A playthrough is running. Finish it instead.');
        const grade = text(draft.grade);
        if (grade && !GRADES.includes(grade)) throw new Error('Choose a valid grade, or leave it ungraded.');
        const id = nextId();
        runs.push({id, status: 'Completed', started: '', ended: draft.date, grade, hours: null, days: null, origin: 'Library'}); entryId = id;
        setStatus('Completed'); if (draft.date) set('Date Completed', draft.date); next['Completion Percentage'] = 100;
        if (grade) next.Rating = grade;
        if (raw['Queue Position'] != null) delete next['Queue Position'];
    } else if (draft.mode === 'start') {
        if (active || raw.Status === 'In Progress') throw new Error('A playthrough is already active. Log a session or finish it first.');
        const id = nextId();
        active = {id, status: 'In Progress', started: draft.date, ended: '', grade: '', hours: 0, days: 0, origin: 'Library'};
        runs.push(active); entryId = id;
        setStatus('In Progress'); if (draft.date) set('Date Started', draft.date);
        if (Object.hasOwn(raw, 'In Progress Ended')) next['In Progress Ended'] = '';
        if (raw['Queue Position'] != null) delete next['Queue Position'];
    } else if (draft.mode === 'abandon' && draft.retro === true) {
        // Stopped some time ago with nothing running: a stopped row, as the abandon action leaves one, with its dates unknown.
        if (active || raw.Status === 'In Progress') throw new Error('A playthrough is running. Abandon it instead.');
        const id = nextId();
        runs.push({id, status: 'Abandoned', started: '', ended: draft.date, grade: '', hours: null, days: null, origin: 'Library'}); entryId = id;
        setStatus(runs.some(r => r.status === 'Completed') ? 'Completed' : 'Index');
        if (raw['Queue Position'] != null) delete next['Queue Position'];
    } else {
        if (!active) throw new Error('Start a playthrough first.');
        if (active.started && draft.mode !== 'dates' && draft.date < active.started) throw new Error('The date can’t be before this playthrough started.');
        if (draft.mode === 'session') {
            sessionUnits = sessionHundredths(draft.hours);
            const total = recordedHours(raw['Time Played']);
            if (active.hours !== null) {
                if (active.hours > total) throw new Error('Time Played is less than this playthrough’s hours.');
                active.hours = addSessionHours(active.hours, sessionUnits);
            }
            next['Time Played'] = addSessionHours(total, sessionUnits);
            next['Last Session Date'] = draft.date;
            const {days: prior} = playedDays(raw, today);
            next['Played On'] = [...new Set([...prior, draft.date])].sort();
        } else if (draft.mode === 'finish' || draft.mode === 'abandon') {
            const grade = move ? active.grade : text(draft.grade);
            if (grade && !GRADES.includes(grade)) throw new Error('Choose a valid grade, or leave it ungraded.');
            active.status = draft.mode === 'finish' ? 'Completed' : 'Abandoned';
            active.ended = draft.date; active.grade = grade;
            if (Object.hasOwn(raw, 'In Progress Ended')) next['In Progress Ended'] = draft.date;
            if (draft.mode === 'finish') {
                setStatus('Completed'); set('Date Completed', draft.date);
                if (grade) next.Rating = grade;
                next['Completion Percentage'] = 100;
            } else if (move) {
                setStatus(text(draft.nextStatus));
                if (draft.nextStatus === 'Queue') next['Queue Position'] = move['Queue Position'];
                else delete next['Queue Position'];
                if (draft.nextStatus !== 'Backlog') delete next['Backlog Position'];
            } else setStatus(DISCARD_STATUSES.includes(text(draft.nextStatus)) ? text(draft.nextStatus) : runs.some(r => r.status === 'Completed') ? 'Completed' : 'Index');
        } else if (draft.mode === 'dates') {
            const ended = runs.filter(r => r !== active && r.ended).map(r => r.ended).sort().at(-1);
            if (ended && draft.date < ended) throw new Error('This playthrough can’t start before the previous one ended.');
            active.started = draft.date; set('Date Started', draft.date);
        } else if (draft.mode === 'discard') {
            const status = text(draft.nextStatus);
            if (!DISCARD_STATUSES.includes(status)) throw new Error('Choose where the game goes next.');
            runs.splice(runs.indexOf(active), 1);
            setStatus(status);
        }
    }
    // Start / Log finished name the platform (G10c: a new game has none yet). Keep a current link when the same display name is chosen.
    const platform = text(draft.platform);
    if (platform && (draft.mode === 'start' || draft.mode === 'complete') && platformName(platform) !== platformName(raw['Primary Platform'])) next['Primary Platform'] = platform;
    const count = Math.max(0, ...runs.map(r => r.id));
    if (Object.hasOwn(raw, 'In Progress Count') || count > 0) next['In Progress Count'] = count;

    const table = move && old && active ? endGameRow(body.slice(old.start, old.end), active)
        : gameHistoryTable(runs.map(r => ({...r, days: elapsed(r.started, r.status === 'In Progress' ? draft.date : r.ended)})), nl);
    if (old) body = body.slice(0, old.start) + table + body.slice(old.end);
    else {
        if (section) {const at = section.after; body = body.slice(0, at) + nl + table + nl + body.slice(at);}
        else body += nl + nl + '## Playthroughs' + nl + nl + table + nl;
    }
    // A dated notes entry after the table: always for a session, otherwise only when there are notes.
    if (draft.mode === 'session' || notes) {
        const title = draft.mode === 'session' ? `Session · ${sessionUnits / 100} h` : ({start: 'Started', complete: 'Completed', finish: 'Completed', abandon: 'Abandoned', dates: 'Dates', discard: 'Discarded'} as Record<string, string>)[draft.mode];
        const at = body.indexOf(END) + END.length, entry = nl + nl + `#### Playthrough ${entryId} · ${draft.date} · ${title}` + nl + (notes ? nl + notes.replace(/\r?\n/gu, nl) + nl : '');
        body = body.slice(0, at) + entry + body.slice(at);
    }
    if (!historyLocation(body).old) throw new Error('The playthrough table needs review.');
    return preserveMediaFrontmatter(content, next, body, yaml);
}

/** The frontmatter keys a library playthrough action may change; anything else refuses the write. */
export const GAME_ACTION_FIELDS: ReadonlySet<string> = new Set(['Status', 'status', 'tags', 'Date Started', 'In Progress Started', 'Started', 'StartedWatching', 'In Progress Ended', 'Date Completed', 'Date-Completed', 'Rating', 'Completion Percentage', 'Time Played', 'Last Session Date', 'Played On', 'In Progress Count', 'Queue Position', 'Primary Platform']);
const MOVE_FIELDS = new Set(['Status', 'status', 'tags', 'In Progress Ended', 'In Progress Count', 'Queue Position', 'Backlog Position']);
/** The guard every playthrough action writes behind: only its own fields may differ. */
export function assertGameActionFields(before: string, after: string, yaml = {parseYaml}): void {
    checkGameFields(before, after, yaml, GAME_ACTION_FIELDS);
}
function checkGameFields(before: string, after: string, yaml: {parseYaml: typeof parseYaml}, allowed: ReadonlySet<string>): void {
    const props = (content: string) => (yaml.parseYaml(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/u.exec(content)?.[1] ?? '') ?? {}) as Record<string, unknown>;
    const a = props(before), b = props(after);
    const touched = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]) && !allowed.has(k));
    if (touched.length) throw new Error('Library: a playthrough action may not change ' + touched.join(', '));
}
