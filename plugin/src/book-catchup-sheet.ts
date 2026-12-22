import {reconcileMarkdownGrade} from './markdown-grade';
import {Setting, SettingGroup, type App, type TFile} from 'obsidian';
import type {MediaRow} from './lens-index';
import {stringValue} from './lens';
import {GRADES} from './media-lens-schemas';
import {MEDIA, clean, fmOf, hubSub} from './dashboard-media';
import {displayDate, displayGrade} from './display-format';
import type {HiddenStore, HiddenUndo} from './hidden-store';
import {openOneAtATime, type SheetStep, type SheetWrite} from './one-at-a-time';
import {DATE_UNKNOWN, NO_GRADE, bookQueue, bookQueueLine, finishedValue, type BookNeeds} from './book-signals';
import {captureBookFolderScope, checkCurrentBookFolder, checkOriginalBookFolder, isScopedBookNote, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {openBookFolderNote, readBookCandidateFrontmatter, readScopedBookBytes, replaceScopedBook} from './book-folder-replacement';
import type {MediaFolderRevision} from './media-folders';
import {editMediaFrontmatter} from './media-frontmatter';
import {ProductionEdits, statusPatch, type ProductionPatch} from './production-edits';
import {tvToday} from './tv-writer';
import {undoToast} from './undo-toast';
import {calendarDate} from './watch-dates';
import {resolveFrontmatter} from './props';





export interface CatchUpDeps {
    app: App;
    rows: readonly MediaRow[];
    cover(file: TFile): string;
    sorted: HiddenStore;
    readBookFolders?: () => MediaFolderRevision;
    active?(): boolean;
    track?: (work: Promise<unknown>) => void;
}
export type WhenMode = 'day' | 'month' | 'unknown';
export interface When {mode: WhenMode; value: string}
/** A date this sheet can write: a real day or month, not in the future; or knowingly none. */
export function whenValid(when: When, today: string): boolean {
    if (when.mode === 'unknown') return true;
    if (when.mode === 'day') return calendarDate(when.value) === when.value && when.value <= today;
    return /^\d{4}-(?:0[1-9]|1[0-2])$/u.test(when.value) && when.value <= today.slice(0, 7);
}
/** The note's date, else the last highlight as a suggestion, else "Don't remember". */
export function initialWhen(fm: Record<string, unknown>): When {
    const finished = finishedValue(fm);
    if (finished) return {mode: finished.length === 7 ? 'month' : 'day', value: finished};
    const read = clean(fm['Date Last Read']).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/u.test(read) ? {mode: 'day', value: read} : {mode: 'unknown', value: ''};
}
const INPUT: Record<Exclude<WhenMode, 'unknown'>, [type: string, name: string]> = {day: ['date', 'Date'], month: ['month', 'Month']};
/** Finished on, as native rows: how much you remember, then the system date or month picker. */
export function whenRows(group: SettingGroup, when: When, options: {modes: Array<[WhenMode, string]>; today: string; changed(): void}): void {
    let input: HTMLInputElement | null = null, row: Setting | null = null;
    const show = () => {
        row?.settingEl.toggle(when.mode !== 'unknown');
        if (!input || !row || when.mode === 'unknown') return;
        const [type, name] = INPUT[when.mode];
        input.type = type; row.setName(name);
        input.max = when.mode === 'day' ? options.today : options.today.slice(0, 7);
        input.value = when.value;
    };
    group.addSetting(setting => {
        setting.setName('Finished').addDropdown(dropdown => {
            for (const [mode, label] of options.modes) dropdown.addOption(mode, label);
            dropdown.setValue(when.mode).onChange(value => {
                const mode = value as WhenMode;
                when.value = mode === 'unknown' ? '' : mode === 'month' ? when.value.slice(0, 7) : when.value.length === 10 ? when.value : '';
                when.mode = mode; show(); options.changed();
            });
        });
    });
    group.addSetting(setting => {
        row = setting;
        setting.setName('Date').addText(text => {input = text.inputEl; text.onChange(value => {when.value = value; options.changed();});});
    });
    show();
}
export const gradeOptions = (): Array<[string, string]> => [['', 'No grade'], ...GRADES.map((grade): [string, string] => [grade, displayGrade(grade)])];

/** What Save does for one book, as data: the note's patch, the marks to set and clear, and the toast's words. */
export function bookAnswer(fm: Record<string, unknown>, title: string, when: When, grade: string, had: ReadonlySet<string>): {patch: ProductionPatch; set: string[]; clear: string[]; label: string} {
    const patch: ProductionPatch = {}, set: string[] = [], clear: string[] = [], existing = finishedValue(fm);
    if (when.mode === 'unknown') {if (!had.has(DATE_UNKNOWN)) set.push(DATE_UNKNOWN); if (existing) patch['Date Completed'] = undefined;}
    else {if (when.value !== existing) patch['Date Completed'] = when.value; if (had.has(DATE_UNKNOWN)) clear.push(DATE_UNKNOWN);}
    if (grade) {if (grade !== clean(fm.Rating)) patch.Rating = grade; if (had.has(NO_GRADE)) clear.push(NO_GRADE);}
    else if (!GRADES.includes(clean(fm.Rating)) && !had.has(NO_GRADE)) set.push(NO_GRADE);
    const said = [when.mode === 'unknown' ? 'no date' : displayDate(when.value), grade ? displayGrade(grade) : 'no grade'];
    return {patch, set, clear, label: `${title} · ${said.join(' · ')}`};
}

type ScopedBook = Awaited<ReturnType<typeof openBookFolderNote>>;
type BookAnswer = ReturnType<typeof bookAnswer>;

/** Preserve the spelling of an imported grade. Choosing the same grade authorizes a body
 * projection but does not require a Properties edit. Only this sheet's two facts are accepted. */
async function catchupContent(app: App, before: string, patch: ProductionPatch, explicitGrade: boolean): Promise<string> {
    const fields = Object.entries(patch);
    const after = fields.length ? editMediaFrontmatter(before, fm => {
        for (const [field, value] of fields) {
            if (field !== 'Rating' && field !== 'Date Completed') throw Error('Library: unsupported Book catch up field');
            const key = field === 'Rating' && !Object.hasOwn(fm, 'Rating') && Object.hasOwn(fm, 'rating') ? 'rating' : field;
            if (value === undefined) delete fm[key]; else fm[key] = value;
        }
    }) : before;
    const result = explicitGrade || Object.hasOwn(patch, 'Rating') ? reconcileMarkdownGrade(app, before, after, true) : after;
    if (Object.hasOwn(patch, 'Date Completed')) {
        const {assertBookCatchupDate} = await import('./media-add-writer-core');
        try {assertBookCatchupDate(before, result, tvToday());}
        catch {throw new Error('Check the saved reading history and use Edit finish to correct a read.');}
    }
    return result;
}

function scopedAnswer(deps: CatchUpDeps, book: ScopedBook, file: TFile, path: string,
    checkForward: () => void, identity: () => void, alive: () => boolean, answer: BookAnswer, explicitGrade: boolean): SheetWrite {
    return async () => {
        const after = await catchupContent(deps.app, book.before, answer.patch, explicitGrade);
        const changes: Record<string, boolean> = {};
        for (const key of answer.set) changes[key] = true;
        for (const key of answer.clear) changes[key] = false;
        const hasMarks = Object.keys(changes).length > 0;
        if (after === book.before && !hasMarks) return;
        checkForward();
        // Even a marks-only answer must belong to the exact Book revision shown in the sheet.
        const replacement = await book.replace(after, checkForward);
        const note = after !== book.before ? replacement : undefined;
        let marks: HiddenUndo | undefined;
        let forward = true;
        const checkUndo = () => {
            if (!alive()) throw new Error('Library: Catch up is unavailable');
            identity();
        };
        try {
            checkForward();
            if (hasMarks) {
                marks = await deps.sorted.update(path, changes, () => forward ? checkForward() : checkUndo(), identity);
                await marks.checkPersisted();
            }
            // The stores publish independently. Detect an intervening note edit or scope change before success.
            if (hasMarks && await readScopedBookBytes(deps.app.vault, file) !== after) {
                throw new Error('Library: the Book changed; reopen the action');
            }
            checkForward();
        } catch (error) {
            const failures: unknown[] = [];
            try {await marks?.cancel();} catch (failure) {failures.push(failure);}
            try {await note?.rollback();} catch (failure) {failures.push(failure);}
            if (failures.length) throw new AggregateError([error, ...failures], `Library: Catch up rollback failed · check ${path}`, {cause: error});
            throw error;
        } finally {
            forward = false;
        }
        return async () => {
            checkUndo();
            await note?.preflight();
            await marks?.checkPersisted();
            await note?.();
            try {await marks?.();}
            catch (error) {
                if (!note) throw error;
                throw new Error(`Library: Book restored, but its Catch up marks could not be restored · check ${path}`, {cause: error});
            }
        };
    };
}

function bookFailure(error: unknown): string | undefined {
    if (!(error instanceof Error) || 'hasPartialWrites' in error || 'uncertainPaths' in error) return;
    switch (error.message) {
        case 'Library: selected Books folder settings changed': return 'Your Books folder settings changed. Reopen Catch up.';
        case 'Library: the Book changed; reopen the action':
        case 'Library: the Book changed · choose it again':
        case 'Library: the Book changed during verification': return 'The Book changed. Review the note and reopen Catch up.';
        case 'Library: the Book moved or was replaced': return 'The book moved or was replaced. Reopen Catch up.';
        case 'Library: the finish date was not saved · original note restored': return 'The finish date wasn’t saved. Library restored the original note.';
        case 'Library: selected Books folder is unavailable':
        case 'Library: selected Books folder moved or was replaced': return 'Can’t access the Books folder. Check your folder choice in Library settings.';
        case 'Library: the note is no longer a Book': return 'The note is no longer a book. Check its Type property.';
        case 'Library: the Book is no longer finished': return 'This book is no longer finished. Check the Status property in the note.';
        default: return undefined;
    }
}

function renderScopedBook(deps: CatchUpDeps, need: BookNeeds, body: HTMLElement, step: SheetStep,
    scope: BookFolderScope, path: string, alive: () => boolean): void {
    const {vault} = deps.app, {file} = need.row;
    const identity = () => {
        checkOriginalBookFolder(vault, scope);
        if (file.path !== path || vault.getFileByPath(path) !== file) throw new Error('Library: the Book moved or was replaced');
    };
    const skip = {text: 'Skip', run: () => step.skip()};
    step.footer([skip, {text: 'Save', cta: true, disabled: true, run: () => {}}]);
    let current = true;
    step.onLeave(() => {current = false;});
    void openBookFolderNote(deps.app, file, path, scope, alive).then(book => {
        if (!current || !step.alive()) return;
        const fm = resolveFrontmatter(book.frontmatter);
        if (clean(fm.Status) !== 'Completed') throw new Error('Library: the Book is no longer finished');
        const checkForward = () => {
            if (!step.alive()) throw new Error('Library: Catch up is unavailable');
            book.check();
        };
        renderBook(deps, need, body, step, {
            fm, path, write: (answer, explicitGrade) => scopedAnswer(deps, book, file, path, checkForward, identity, alive, answer, explicitGrade),
        });
    }).catch((error: unknown) => {
        if (current) step.setError(bookFailure(error) ?? 'Couldn’t read this book. Check that you can open the note.');
    });
}

function renderBook(deps: CatchUpDeps, need: BookNeeds, body: HTMLElement, step: SheetStep,
    scoped?: {fm: Record<string, unknown>; path: string; write(answer: BookAnswer, explicitGrade: boolean): SheetWrite}): void {
    const {row} = need, fm = scoped?.fm ?? resolveFrontmatter(fmOf(row)), today = tvToday(), path = scoped?.path ?? row.file.path, when = initialWhen(fm);
    const openingFile = row.file, shown: Record<string, unknown> = deps.app.metadataCache.getFileCache(openingFile)?.frontmatter ?? fmOf(row);
    const shownGrade = {Rating: shown.Rating, rating: shown.rating};
    let grade = GRADES.includes(clean(fm.Rating)) ? clean(fm.Rating) : '', choseGrade = false;
    const host = body.createDiv({cls: 'library-finish-group'}), group = new SettingGroup(host);
    let save: HTMLButtonElement | undefined;
    const changed = () => {if (save) save.disabled = !whenValid(when, today);};
    whenRows(group, when, {modes: [['day', 'On a day'], ['month', 'In a month'], ['unknown', 'Don’t remember']], today, changed});
    group.addSetting(setting => {
        setting.setName('Grade').addDropdown(dropdown => {
            for (const [value, label] of gradeOptions()) dropdown.addOption(value, label);
            dropdown.setValue(grade).onChange(value => {grade = value; choseGrade = true;});
        });
    });
    [, save] = step.footer([
        {text: 'Skip', run: () => step.skip()},
        {text: 'Save', cta: true, run: () => {
            if (!whenValid(when, today)) {step.setError('Choose a date no later than today.'); return;}
            const answer = bookAnswer(fm, row.title, when, grade, deps.sorted.keys(path));
            // A date-only Save must not enroll this book's prefilled grade.
            const explicitGrade = choseGrade && !!grade;
            if (scoped) {step.commit(answer.label, [scoped.write(answer, explicitGrade)]); return;}
            const writes: SheetWrite[] = [];
            if (explicitGrade || Object.hasOwn(answer.patch, 'Rating')) {
                writes.push(async () => {
                    const file = row.file, check = ProductionEdits.forwardGuard(deps.app, file);
                    const before = await deps.app.vault.adapter.read(path);
                    check(before);
                    const raw = readBookCandidateFrontmatter(before), current = resolveFrontmatter(raw);
                    if (file !== openingFile || file.path !== path || !isScopedBookNote(raw) || clean(current.Status) !== 'Completed' ||
                        !Object.is(raw.Rating, shownGrade.Rating) || !Object.is(raw.rating, shownGrade.rating) ||
                        clean(current.Rating) !== clean(fm.Rating) || finishedValue(current) !== finishedValue(fm))
                        throw Error('Library: the Book changed; reopen the action');
                    const after = await catchupContent(deps.app, before, answer.patch, explicitGrade);
                    if (after === before) return;
                    return step.edits.replace([{file, before, after, expectedIdentity: {file, path}, validate: check}],
                        answer.label, undefined, {exactText: true});
                });
            } else if (Object.keys(answer.patch).length) writes.push(() => step.edits.edit(row.file, answer.patch, answer.label));
            for (const key of answer.set) writes.push(() => deps.sorted.set(path, key, true));
            for (const key of answer.clear) writes.push(() => deps.sorted.set(path, key, false));
            step.commit(answer.label, writes);
        }},
    ]);
    changed();
}

/** The Books hub's row, when any finished book still needs something. */
export function bookAttention(deps: CatchUpDeps): Array<{text: string; open: () => void}> {
    const {app, sorted, readBookFolders} = deps, {vault} = app;
    const session = ProductionEdits.sessionGuard(app);
    const alive = () => session() && deps.active?.() !== false;
    let scope: BookFolderScope | undefined;
    const paths = new Map<MediaRow, string>();
    if (readBookFolders) {
        if (!alive()) return [];
        try {scope = captureBookFolderScope(vault, readBookFolders);}
        catch {return []; } // Unassigned or unavailable Books selection has no Catch up queue.
        for (const row of deps.rows) if (isScopedBookPath(row.file.path, scope)) paths.set(row, row.file.path);
    }
    const rows = scope ? [...paths.keys()] : deps.rows;
    const marks = (path: string) => sorted.keys(path), queue = bookQueue(rows, marks);
    if (!queue.length) return [];
    const captured = scope;
    return [{text: bookQueueLine(queue), open: () => {
        if (captured && !alive()) return;
        openOneAtATime<BookNeeds>(app, {
            heading: 'Catch up', failureMessage: bookFailure,
            items: bookQueue(rows, marks),
            key: need => paths.get(need.row) ?? need.row.file.path,
            identity: need => ({title: need.row.title, year: stringValue(need.row.year ?? ''), meta: hubSub(MEDIA.book, need.row), image: deps.cover(need.row.file), icon: MEDIA.book.icon}),
            render: (need, body, step) => captured
                ? renderScopedBook(deps, need, body, step, captured, paths.get(need.row)!, alive)
                : renderBook(deps, need, body, step),
            ...(captured ? {active: alive, track: deps.track, fenceAnswers: true} : {}),
            doneText: 'All caught up',
        });
    }}];
}

interface StartReadingOptions {
    readSelection: () => MediaFolderRevision;
    active: () => boolean;
}

/** Start reading from Home: the status chip's status, mirrors and positions, with its Undo toast. */
export async function startReading(app: App, row: MediaRow, options?: StartReadingOptions): Promise<unknown> {
    if (options) {
        const {vault} = app, {file, title} = row, path = file.path;
        const alive = ProductionEdits.sessionGuard(app);
        const checkAction = () => {
            if (!alive() || !options.active()) throw new Error('Library: Start reading is unavailable');
        };
        checkAction();
        const scope = captureBookFolderScope(vault, options.readSelection);
        const checkTarget = () => {
            checkAction();
            checkCurrentBookFolder(vault, scope);
            if (!isScopedBookPath(path, scope) || file.path !== path || vault.getFileByPath(path) !== file) {
                throw new Error('Library: the Book moved or was replaced');
            }
        };
        checkTarget();
        const before = await readScopedBookBytes(vault, file);
        checkTarget();
        const fields = readBookCandidateFrontmatter(before);
        if (!isScopedBookNote(fields)) throw new Error('Library: the note is no longer a Book');
        const {assertBookMove} = await import('./media-add-writer-core');
        checkTarget();
        if (clean(resolveFrontmatter(fields).Status) !== clean(fmOf(row).Status)) throw new Error('Library: the Book status changed');
        assertBookMove(before, 'Reading', tvToday());
        const after = editMediaFrontmatter(before, fm => {Object.assign(fm, statusPatch(fm, 'Reading'));});
        // Forward publication needs Home to stay open. Undo follows the original Book and plugin session.
        const undo = await replaceScopedBook(app, scope, {file, path, before, after}, alive, checkAction);
        if (after !== before && alive()) undoToast(`${title} → Reading`, undo, 'Undo', {active: alive});
        return undo;
    }
    const fm = fmOf(row), patch: ProductionPatch = statusPatch(fm, 'Reading');
    if (fm['Queue Position'] != null) patch['Queue Position'] = undefined;
    return new ProductionEdits(app).edit(row.file, patch, `${row.title} → Reading`);
}
