import {initialFinishDate, validReleaseDay} from './finish-date-default';
import {canLogFirstBookFinish, finishedValue} from './book-signals-core';
import {resolveProperty} from './props';
import {bookPagePercent, bookPages} from './book-progress-model';
import {focusSheetField} from './sheet-field-focus';
import {DraftModal} from './draft-guard';


import * as obsidian from 'obsidian';
import type {App, TFile} from 'obsidian';
import {displayGrade} from './display-format';
import {GRADES} from './media-lens-schemas';
import {validDate, type FinishSheet, type SheetHelpers} from './movie-log-sheet';
import {attachQuickDates, quickDateChoices, stepDate} from './quick-dates';
import {completionMonth, completionMonthDate, completionMonthDraft, type CompletionMonth} from './completion-month';
import {tvToday} from './tv-writer';

export type BookFinishMode = 'finish' | 'edit' | 'reread';
export interface BookFinishMonthOptions {completionMonth?: CompletionMonth}
export interface BookFinishDraft {date: string; grade: string; favorite: boolean; review?: string}
export interface BookProgressResult {page: number; note: string; started?: string}
type Screen = ReturnType<FinishSheet['finishModal']>;
const fmOf = (app: App, file: TFile) => (app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Record<string, unknown>;
export {bookPages} from './book-progress-model';
let pageHintId = 0;
const validPage = (page: number, pages: number) => Number.isSafeInteger(page) && page >= 0 && (!pages || page <= pages);
const pageRange = (pages: number) => pages ? `Enter a whole number from 0 to ${pages}.` : 'Enter a whole number of 0 or more.';
/** The same bounds govern the hint and Save. A missing total never blocks valid page entries. */
export function progressLine(page: number, pages: number): string {
    if (!validPage(page, pages)) return pageRange(pages);
    if (!pages) return 'You can log pages now. To see a percentage, set Pages in Properties.';
    const pct = bookPagePercent(page, pages);
    return page === pages ? `of ${pages} · finished` : `of ${pages} · ${pct}% · ${pages - page} to go`;
}
function sheet<T>(app: App, build: (modal: obsidian.Modal, done: (value: T) => void) => Screen, pending?: () => boolean): Promise<T | null> {
    return new Promise(resolve => {
        class Sheet extends DraftModal {
            private screen?: Screen; private result: T | null = null;
            onOpen(): void {this.modalEl.addClass('library-ui');this.screen = build(this, value => {this.result = value; this.finishDraft();}); this.protectDraft();}
            close(): void {if (!pending?.()) super.close();}
            onClose(): void {this.screen?.destroy(); this.contentEl.empty(); resolve(this.result);}
        }
        new Sheet(app).open();
    });
}
type BookSheetSource = {frontmatter?: Record<string, unknown>};
const identity = (M: SheetHelpers, file: TFile, fm: Record<string, unknown>) => ({title: M.names?.(fm.Title)?.[0] ?? file.basename, year: M.year?.(fm['Publish Year'] ?? fm['Release Date']) || '', meta: M.names?.(fm.Author)?.[0] ?? '', image: M.coverOf?.(file) || '', icon: 'book-open'});

/** `note`: the Reading log line (G10b's typed writer); hidden while progress is a field edit. */
export function openBookProgressSheet(app: App, S: FinishSheet, M: SheetHelpers, file: TFile, options: BookSheetSource & {note?: boolean; confirm?: (result: BookProgressResult) => Promise<unknown>} = {}): Promise<BookProgressResult | null> {
    const fm = options.frontmatter ?? fmOf(app, file), pages = bookPages(fm);
    let page = Number(fm['Current Page']) || 0, note = '';
    const stored = fm['Date Started'];
    let started = typeof stored === 'string' && validDate(stored) && stored <= tvToday() ? stored : '', startedTouched = false;
    const validStart = () => !startedTouched || started === '' || validDate(started) && started <= tvToday();
    let saving = false, uncertain = false;
    const editable = () => !saving && !uncertain;
    const valid = () => editable() && validPage(page, pages) && validStart();
    return sheet<BookProgressResult>(app, (modal, done) => {
        const submit = async () => {
            if (!editable() || modal.modalEl.inert) return;
            if (!validStart()) {screen.setError('Choose a date no later than today.'); return;}
            if (!validPage(page, pages)) {screen.setError(pageRange(pages)); return;}
            const result = {page, note: note.trim(), ...(startedTouched ? {started} : {})};
            if (!options.confirm) {done(result); return;}
            saving = true;
            const fields = Array.from(modal.contentEl.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input,textarea'))
                .filter(input => !input.readOnly);
            const swipeExcluded = modal.modalEl.hasAttribute('data-sheet-swipe-ignore');
            for (const input of fields) input.readOnly = true;
            modal.modalEl.setAttribute('data-sheet-swipe-ignore', '');
            screen.setError('');
            screen.setPrimary('Saving…', false);
            try {await options.confirm(result);}
            catch (error) {
                uncertain = !!error && typeof error === 'object' && 'hasPartialWrites' in error && error.hasPartialWrites === true;
                if (!uncertain) for (const input of fields) input.readOnly = false;
                saving = false;
                screen.setError(error instanceof Error && error.message ? error.message : 'Couldn’t confirm your progress. Check the book note before saving again.');
                screen.setPrimary('Save', valid());
                return;
            } finally {
                saving = false;
                if (!swipeExcluded) modal.modalEl.removeAttribute('data-sheet-swipe-ignore');
            }
            done(result);
        };
        const screen = S.finishModal(modal, {...obsidian}, {heading: 'Update progress', labelFields: true, ...identity(M, file, fm),
            groups: [[{key: 'page', name: 'Current page', type: 'number', min: 0, ...(pages ? {max: pages} : {}), step: 1, value: page, desc: progressLine(page, pages),
                onChange: (v: string, setting: obsidian.Setting) => {if (!editable()) return; page = v.trim() === '' ? NaN : Number(v); setting.setDesc(progressLine(page, pages)); screen.setPrimary('', valid());}},
                {key: 'started', name: 'Started', type: 'date', value: started,
                    onChange: (v: string) => {if (!editable()) return; started = v; startedTouched = true; screen.setError(validStart() ? '' : 'Choose a date no later than today.'); screen.setPrimary('', valid());}}]],
            review: options.note ? [{key: 'note', name: 'Note', placeholder: 'Add a reading log entry', rows: 2, value: '', onChange: (v: string) => {if (editable()) note = v;}}] : undefined,
            primaryText: 'Save', onPrimary: () => {void submit();}});
        if (!valid()) screen.setPrimary('', false);
        const input = modal.contentEl.querySelector<HTMLInputElement>('input[type="number"]');
        const hint = input?.closest('.setting-item')?.querySelector<HTMLElement>('.setting-item-description');
        if (input && hint) {
            hint.id ||= `library-page-hint-${++pageHintId}`;
            const ids = new Set(input.getAttribute('aria-describedby')?.split(/\s+/u));
            ids.add(hint.id);
            input.setAttribute('aria-describedby', [...ids].join(' '));
        }
        focusSheetField(input, true);
        return screen;
    }, () => saving);
}

/** `review`: the Review text (G10b's typed writer appends it to the Review section). */
export function openBookFinishSheet(app: App, S: FinishSheet, M: SheetHelpers, file: TFile, today: string, options: BookSheetSource & {review?: boolean; mode?: BookFinishMode; confirm?:(draft:BookFinishDraft)=>Promise<unknown>} = {}, monthOptions?: BookFinishMonthOptions): Promise<BookFinishDraft | null> {
    const fm = options.frontmatter ?? fmOf(app, file), rating = typeof fm.Rating === 'string' && GRADES.includes(fm.Rating) ? fm.Rating : '';
    const supplied = monthOptions?.completionMonth, month = supplied ? completionMonth(supplied.medium, supplied.month, supplied.label) : null;
    const limits = month ? completionMonthDraft(month, today) : null;
    if (supplied && (!month || month.medium !== 'book' || !limits)) return Promise.reject(new Error('Book logging is unavailable'));
    const reread = options.mode === 'reread';
    const recorded = finishedValue(fm);
    // Queue eligibility checks prior history even for a reviewed finish from Wishlist.
    const firstRelease = () => {
        if (reread || options.mode === 'edit' || fm.Status === 'Completed' || !canLogFirstBookFinish('Queue', fm)) return undefined;
        const published = fm['Release Date'];
        if ((fm.release_date_precision != null && fm.release_date_precision !== 'day') || !validReleaseDay(published, today)) return undefined;
        if (month && !completionMonthDate(month, published, today).valid) return undefined;
        const starts = resolveProperty(fm, 'Date Started').present.map(key => fm[key]);
        return starts.every(start => start == null || start === '' || validReleaseDay(start, published)) ? published : undefined;
    };
    const release = firstRelease();
    const initialDate = () => {
        if (limits) return '';
        if (reread) return today;
        if (recorded) return validDate(recorded) ? recorded : today;
        return initialFinishDate(app, today, release);
    };
    const draft: BookFinishDraft = {date: initialDate(), grade: reread ? '' : rating, favorite: fm.Favorite === true};
    const grades: Array<[string, string]> = [['', (reread || options.confirm) && rating ? `Keep ${displayGrade(rating)}` : 'No grade'], ...GRADES.map(g => [g, g.replace('-', '−')] as [string, string])];
    let saving = false;
    return sheet<BookFinishDraft>(app, (modal, done) => {
        let gradeChanged = false;
        const dateError = () => {if (!month) return validDate(draft.date) && draft.date <= today ? null : 'Choose a date no later than today.';const result = completionMonthDate(month, draft.date, tvToday());return result.valid ? null : result.message;};
        const valid = () => !saving && dateError() === null;
        const now = new Date(today + 'T12:00:00');
        const quickDates = month ? (setting: obsidian.Setting, text: obsidian.TextComponent, release?: unknown) => {
            const quick = attachQuickDates(setting, text, release, now); text.inputEl.required = true;
            const row = setting.settingEl.querySelector('.library-quick-dates')!, choices = quickDateChoices(now, release);
            const mark = () => {quick.refresh(); const value = text.inputEl.value;for (const [i, button] of [...row.querySelectorAll<HTMLButtonElement>('.library-quick-date:not(.library-quick-step)')].entries()) button.disabled ||= !completionMonthDate(month, choices[i].value, tvToday()).valid;
                for (const [i, button] of [...row.querySelectorAll<HTMLButtonElement>('.library-quick-step')].entries()) {const candidate = stepDate(value, [-7, -1, 1, 7][i], now); button.disabled ||= !candidate || candidate === value || !completionMonthDate(month, candidate, tvToday()).valid;}};
            text.inputEl.addEventListener('input', mark); text.inputEl.addEventListener('change', mark); setting.settingEl.addEventListener('click', mark); mark();
            return {setDisabled(on: boolean) {quick.setDisabled(on); mark();}, refresh: mark};
        } : (setting: obsidian.Setting, text: obsidian.TextComponent, day?: unknown) => attachQuickDates(setting, text, day, now);
        const screen = S.finishModal(modal, {...obsidian, quickDates}, {heading: reread ? 'Read again' : options.mode === 'edit' ? 'Edit finish' : 'Log finished', ...identity(M, file, fm),
            groups: [[
                {key: 'date', name: 'Finished' + (month ? ' · ' + month.label : ''), type: 'date', value: draft.date, release, ...(limits ? {min: limits.min, max: limits.max} : {}), onChange: (v: string) => {draft.date = v; screen.setPrimary('', valid());}},
                {key: 'grade', name: 'Grade', type: 'dropdown', options: grades, value: draft.grade, onChange: (v: string) => {draft.grade = v; gradeChanged = true;}},
                {key: 'favorite', name: 'Favourite', type: 'toggle', value: draft.favorite, onChange: (v: boolean) => {draft.favorite = v;}},
            ]],
            review: options.review ? [{key: 'review', name: 'Review', placeholder: 'Review', rows: 4, value: '', onChange: (v: string) => {draft.review = v;}}] : undefined,
            primaryText: 'Save', onPrimary: () => {if (!valid()) {screen.setError(dateError() ?? 'Choose a date no later than today.'); return;}
                const review = draft.review?.trim();
                const result = {date: draft.date, grade: draft.grade, favorite: draft.favorite, ...(review ? {review} : {})};
                if (!options.confirm) {done(result); return;}
                saving = true; screen.setError(''); screen.setPrimary('Saving…', false);
                // The displayed title grade may differ from the latest read. Only
                // submit a grade change when the reader actually chose one.
                const change = gradeChanged ? result : {...result, grade: ''};
                void options.confirm(change).then(() => done(result), (error: unknown) => {saving = false; screen.setError(error instanceof Error ? error.message : 'Couldn’t confirm the finish date. Check the book note before saving again.'); screen.setPrimary('Save', valid());});}});
        if (month) screen.setPrimary('', false);
        return screen;
    }, () => saving);
}
