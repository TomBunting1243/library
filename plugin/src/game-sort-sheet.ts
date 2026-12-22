import {reconcileMarkdownGrade} from './markdown-grade';
import {SettingGroup, type App, type TFile} from 'obsidian';
import type {MediaRow} from './lens-index';
import {stringValue} from './lens';
import {MEDIA, clean, fmOf, hubSub} from './dashboard-media';
import {displayDate, displayGrade} from './display-format';
import type {HiddenStore} from './hidden-store';
import {parseGameRuns} from './game-edits-core';
import {applyLibraryGameEdit, assertGameActionFields, type LibraryGameDraft} from './game-library-edits';
import {gradeOptions, whenRows, whenValid, type When} from './book-catchup-sheet';
import {openOneAtATime, type SheetStep, type SheetWrite} from './one-at-a-time';
import {captureGameCreationScope, checkCurrentGameScope, type GameCreationScope, type MediaFolderRevision} from './media-folders';
import {checkGameQueuePosition, gameFileStamp, scopedGameFiles} from './game-folder-file';
import {isScopedGameNote} from './game-note-eligibility';
import {isTrackingPath} from './tracking-fence';
import {resolveFrontmatter} from './props';
import {splitMediaFrontmatter} from './media-frontmatter';
import {keepBom, withoutBom} from './note-bom';
import {editorsAgree, UNSAVED_EDITOR} from './editor-write-guard';
import {tvToday} from './tv-writer';





export const NO_ENDING = 'no-ending', SKIPPED = 'skipped';
const WAITING: ReadonlySet<string> = new Set(['Index', 'Backlog', 'Queue', 'Wishlist']);
export interface GameSortDeps {app: App; rows: readonly MediaRow[]; cover(file: TFile): string; sorted: HiddenStore;
    readGameFolders?: () => MediaFolderRevision; active?(): boolean; track?(work: Promise<unknown>): void}
const number = (value: unknown): number => {const n = Number(typeof value === 'string' ? value.trim() : value); return Number.isFinite(n) ? n : 0;};
/** The larger of what you logged and what Steam counted. */
export const gameHours = (fm: Record<string, unknown>): number => Math.max(number(fm['Time Played']), number(fm['Steam Playtime Hours']));
export const hoursLabel = (hours: number): string => {const n = Math.round(hours * 10) / 10; return n < 0.1 ? 'Under 6 minutes' : `${n.toLocaleString()} ${n === 1 ? 'hour' : 'hours'}`;};
/** Played, waiting in a pile, no playthrough on record and no finish: nobody has said what happened. */
export function needsSort(row: MediaRow): boolean {
    const fm = fmOf(row);
    return WAITING.has(clean(fm.Status)) && gameHours(fm) > 0 && !clean(fm['Date Completed']) && !number(fm['In Progress Count']);
}
const byHours = (a: MediaRow, b: MediaRow) => gameHours(fmOf(b)) - gameHours(fmOf(a)) || a.title.localeCompare(b.title);
export function gameQueue(rows: readonly MediaRow[], marks: (path: string) => ReadonlySet<string>): MediaRow[] {
    return rows.filter(row => needsSort(row) && !marks(row.file.path).has(NO_ENDING) && !marks(row.file.path).has(SKIPPED)).sort(byHours);
}
export function skippedGames(rows: readonly MediaRow[], marks: (path: string) => ReadonlySet<string>): MediaRow[] {
    return rows.filter(row => needsSort(row) && !marks(row.file.path).has(NO_ENDING) && marks(row.file.path).has(SKIPPED)).sort(byHours);
}
export const gameQueueLine = (count: number): string => `${count.toLocaleString()} played but not sorted`;

function eligible(scope: GameCreationScope, row: MediaRow, fields: Record<string, unknown>): boolean {
    const fm = resolveFrontmatter(fields);
    return isScopedGameNote(fields, scope.path)
        && (fields.status === undefined || fields.Status === undefined || fields.status === fields.Status)
        && needsSort({...row, frontmatter: fm}) && fm.Status === fmOf(row).Status && gameHours(fm) === gameHours(fmOf(row));
}

/** The original folder owns Undo. Only the current selection can accept a new answer. */
function bindAnswer(deps: GameSortDeps, scope: GameCreationScope, row: MediaRow) {
    const {app} = deps, {vault} = app, files = scopedGameFiles(vault, scope);
    const {file} = row, stamp = gameFileStamp(file), target = {file, path: stamp.path};
    const changed = () => new Error('The game changed. Reopen Sort played games.');
    const identity = () => files.check(target);
    const currentScope = () => {
        if (deps.active?.() === false || file !== row.file) throw changed();
        checkCurrentGameScope(vault, scope);
        identity();
    };
    const check = () => {
        currentScope();
        files.checkStamp(file, stamp, changed);
        if (!eligible(scope, row, app.metadataCache.getFileCache(file)?.frontmatter ?? {})) throw changed();
    };
    const read = async () => {
        check();
        const before = await files.read(target);
        check();
        const {fm} = splitMediaFrontmatter(before);
        if (!eligible(scope, row, fm)) throw changed();
        if (!editorsAgree(app, file, before)) throw Error(UNSAVED_EDITOR);
        return before;
    };
    const mark = (changes: Record<string, boolean>): SheetWrite => async () => {
        await read();
        const undo = await deps.sorted.update(target.path, changes, check, identity);
        return () => undo.cancel();
    };
    let checkSaved: (() => Promise<void>) | undefined;
    const write = (draft: LibraryGameDraft): SheetWrite => async () => {
        const before = await read(), content = withoutBom(before);
        const {fm, body} = splitMediaFrontmatter(content);
        checkGameQueuePosition(fm['Queue Position']);
        const edited = applyLibraryGameEdit(content, draft, tvToday(), undefined, fm => eligible(scope, row, fm));
        assertGameActionFields(content, edited);
        // Sorting an older playthrough is not authority to adopt an unchanged event grade.
        const finish = draft.mode === 'finish' || draft.mode === 'complete';
        const first = finish && !!draft.grade && !parseGameRuns(body, resolveFrontmatter(fm), draft.date).length;
        const after = keepBom(before, finish ? reconcileMarkdownGrade(app, before, edited, first) : edited);
        const saved = await files.publish(target, before, after, current => {
            check();
            if (!editorsAgree(app, file, current)) throw Error(UNSAVED_EDITOR);
        }, 'save', changed);
        checkSaved = async () => {
            files.checkStamp(file, saved, changed);
            if (await files.read(target) !== after) throw changed();
            files.checkStamp(file, saved, changed);
            if (!editorsAgree(app, file, after)) throw Error(UNSAVED_EDITOR);
        };
        return async () => {
            files.checkStamp(file, saved, changed);
            await files.publish(target, after, before, current => {
                files.checkStamp(file, saved, changed);
                if (!editorsAgree(app, file, current)) throw Error(UNSAVED_EDITOR);
            }, 'restore', changed);
        };
    };
    const unskip: SheetWrite = async () => {
        const saved = checkSaved;
        if (!saved) throw changed();
        await saved();
        const undo = await deps.sorted.update(target.path, {[SKIPPED]: false}, currentScope, identity);
        return async () => {await saved(); await undo.cancel();};
    };
    return {write, mark, unskip};
}
type Answer = ReturnType<typeof bindAnswer>;
function renderChoices(deps: GameSortDeps, row: MediaRow, body: HTMLElement, step: SheetStep, answer: Answer): void {
    const path = row.file.path, wasSkipped = deps.sorted.keys(path).has(SKIPPED);
    const unskip: SheetWrite[] = wasSkipped ? [answer.unskip] : [];
    const grid = body.createDiv({cls: 'library-one-choices'});
    const choice = (text: string, run: () => void) => grid.createEl('button', {text, attr: {type: 'button'}}).addEventListener('click', run);
    choice('Finished', () => step.redraw(screen => renderFinished(deps, row, screen, step, unskip, answer)));
    choice('Still playing', () => step.commit(`${row.title} · Playing`, [answer.write({mode: 'start', date: '', retro: true}), ...unskip]));
    choice('Stopped', () => step.commit(`${row.title} · Stopped`, [answer.write({mode: 'abandon', date: '', retro: true}), ...unskip]));
    choice('No ending', () => step.attempt(`${row.title} · No ending`, answer.mark({[NO_ENDING]: true, [SKIPPED]: false}), {lockNavigation: true}));
    step.footer([{text: 'Skip', run: () => {if (wasSkipped) step.skip(); else step.attempt(`${row.title} · Skipped`, answer.mark({[SKIPPED]: true}), {lockNavigation: true});}}]);
}
function renderFinished(deps: GameSortDeps, row: MediaRow, body: HTMLElement, step: SheetStep, unskip: SheetWrite[], answer: Answer): void {
    const today = tvToday(), when: When = {mode: 'unknown', value: ''};
    let grade = '';
    const host = body.createDiv({cls: 'library-finish-group'}), group = new SettingGroup(host);
    let save: HTMLButtonElement | undefined;
    // A playthrough table holds days, so a game's choice is a day or none.
    whenRows(group, when, {modes: [['unknown', 'Don’t remember'], ['day', 'On a day']], today, changed: () => {if (save) save.disabled = !whenValid(when, today);}});
    group.addSetting(setting => {
        setting.setName('Grade').addDropdown(dropdown => {
            for (const [value, label] of gradeOptions()) dropdown.addOption(value, label);
            dropdown.setValue(grade).onChange(value => {grade = value;});
        });
    });
    [, save] = step.footer([
        {text: 'Back', run: () => step.redraw(screen => renderChoices(deps, row, screen, step, answer))},
        {text: 'Save', cta: true, run: () => {
            if (!whenValid(when, today)) {step.setError('Choose a date no later than today.'); return;}
            const label = [row.title, 'Finished', when.value ? displayDate(when.value) : '', grade ? displayGrade(grade) : ''].filter(Boolean).join(' · ');
            step.commit(label, [answer.write({mode: 'complete', date: when.value, grade, retro: true}), ...unskip]);
        }},
    ]);
}

/** Keep a single route into the queue, including when only previously skipped games remain. */
export function gameAttention(deps: GameSortDeps): Array<{text: string; open: () => void}> {
    if (!deps.readGameFolders) return [];
    let scope: GameCreationScope;
    try {scope = captureGameCreationScope(deps.app.vault, deps.readGameFolders);}
    catch {return [];}
    const files = scopedGameFiles(deps.app.vault, scope);
    const admitted = () => {
        if (deps.active?.() === false) return [];
        try {checkCurrentGameScope(deps.app.vault, scope);} catch {return [];}
        return deps.rows.filter(row => files.admitted(row.file) && !isTrackingPath(row.file.path)
            && deps.app.vault.getFileByPath(row.file.path) === row.file
            && eligible(scope, row, deps.app.metadataCache.getFileCache(row.file)?.frontmatter ?? {}));
    };
    const marks = (path: string) => deps.sorted.keys(path);
    const skipped = () => skippedGames(admitted(), marks);
    const queue = () => {
        const rows = admitted(), fresh = gameQueue(rows, marks);
        if (fresh.length) return {items: fresh, text: gameQueueLine(fresh.length)};
        const items = skippedGames(rows, marks);
        return {items, text: `Review ${items.length.toLocaleString()} skipped ${items.length === 1 ? 'game' : 'games'}`};
    };
    const current = queue();
    if (!current.items.length) return [];
    return [{text: current.text, open: () => {
        const {items} = queue();
        if (!items.length) return;
        openOneAtATime<MediaRow>(deps.app, {
            heading: 'Sort played games', active: deps.active?.bind(deps), track: deps.track?.bind(deps),
            items,
            key: row => row.file.path,
            identity: row => ({title: row.title, year: stringValue(row.year ?? ''), meta: [hoursLabel(gameHours(fmOf(row))), hubSub(MEDIA.game, row)].filter(Boolean).join(' · '), image: deps.cover(row.file), icon: MEDIA.game.icon}),
            render: (row, body, step) => renderChoices(deps, row, body, step, bindAnswer(deps, scope, row)),
            doneText: () => skipped().length ? 'Caught up' : 'All sorted',
            again: () => {
                const remaining = skipped();
                return remaining.length ? {text: `Go through ${remaining.length.toLocaleString()} skipped`, items: remaining} : null;
            },
        });
    }}];
}
