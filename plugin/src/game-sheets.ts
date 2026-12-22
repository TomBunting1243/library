import {wishlistChoices, wishlistDestinationAllowed} from './wishlist';
import {initialFinishDate, validReleaseDay} from './finish-date-default';
import {resolveProperty} from './props';
import {platformName} from './game-links';
import {DraftModal} from './draft-guard';


import * as obsidian from 'obsidian';
import type {App, TFile} from 'obsidian';
import {GRADES} from './media-lens-schemas';
import {DISCARD_STATUSES, gameNotesError, gameReviewError, type LibraryGameDraft, type LibraryGameMode} from './game-library-edits';
import {attachQuickDates} from './quick-dates';
import {validDate, type FinishSheet, type SheetHelpers} from './movie-log-sheet';

const HEADINGS: Record<LibraryGameMode, string> = {complete: 'Log finished', start: 'Start playing', session: 'Log session', finish: 'Finish playthrough', abandon: 'Abandon playthrough', dates: 'Edit playthrough dates', discard: 'Discard playthrough'};
const PRIMARY: Record<LibraryGameMode, string> = {complete: 'Save', start: 'Start', session: 'Save', finish: 'Save', abandon: 'Abandon', dates: 'Save', discard: 'Discard'};

export interface GameSheetContext {
    started?: string; playthrough?: number; legacy?: boolean; frontmatter?: Record<string, unknown>;
    /** Latest recorded session for a move, or the earliest finish offered by the session sheet. */
    finishFrom?: string;
    moveTo?: string;
    previousRun?: boolean;
    sessionError?: (draft: LibraryGameDraft) => string;
}

function firstFinishRelease(fm: Record<string, unknown>, context: GameSheetContext, today: string): string | undefined {
    const present = (value: unknown) => value != null && value !== '';
    if (context.previousRun || (context.playthrough ?? 1) > 1 || Number(fm['In Progress Count']) > 1
        || fm.Status === 'Completed' || resolveProperty(fm, 'Date Completed').present.some(key => present(fm[key]))
        || (fm.release_date_precision != null && fm.release_date_precision !== 'day')) return undefined;
    const release = fm['Original Release'] ?? fm['Original release'] ?? fm['Release Date'];
    if (!validReleaseDay(release, today) || [fm['Original Release'], fm['Original release'], fm['Release Date']]
        .some(value => present(value) && value !== release)) return undefined;
    const played = fm['Played On'];
    const sessions: unknown[] = Array.isArray(played) ? played : [played];
    const dates = [context.started, context.finishFrom, ...resolveProperty(fm, 'Date Started').present.map(key => fm[key]),
        fm['Last Session Date'], ...sessions].filter(present);
    return dates.every(date => validReleaseDay(date, release)) ? release : undefined;
}

export function openGameSheet(app: App, S: FinishSheet, M: SheetHelpers, file: TFile, mode: LibraryGameMode, today: string, context: GameSheetContext = {}): Promise<LibraryGameDraft | null> {
    const fm = context.frontmatter ?? app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const moveTo = mode === 'abandon' && context.moveTo && DISCARD_STATUSES.includes(context.moveTo) ? context.moveTo : undefined;
    const completion = mode === 'complete' || mode === 'finish';
    const release = completion || mode === 'session' ? firstFinishRelease(fm, context, today) : undefined;
    const initial = mode === 'dates' && context.started && validDate(context.started) ? context.started
        : completion ? initialFinishDate(app, today, release) : today;
    const draft: LibraryGameDraft = {mode, date: initial, notes: '', hours: '', grade: typeof fm.Rating === 'string' && GRADES.includes(fm.Rating) ? fm.Rating : '', nextStatus: mode === 'discard' ? 'Backlog' : undefined};
    // The game's own platforms (links or names); availability alone never establishes what was played.
    const listed = (Array.isArray(fm.Platforms) ? fm.Platforms : [fm.Platforms]).filter((p): p is string => typeof p === 'string' && p.trim() !== '');
    const primary = typeof fm['Primary Platform'] === 'string' ? fm['Primary Platform'] : '';
    const choices = new Map<string, string>();
    for (const value of [...listed, primary]) if (platformName(value)) choices.set(platformName(value), value);
    const platforms: Array<[string, string]> = [...choices].map(([label, value]) => [value, label]);
    draft.platform = primary;
    const grades: Array<[string, string]> = [['', 'No grade'], ...GRADES.map(g => [g, g.replace('-', '−')] as [string, string])];
    const dateName = {complete: 'Finished', start: 'Started', session: 'Played', finish: 'Finished', abandon: 'Stopped', dates: 'Started', discard: ''}[mode];
    const sessionStart = (mode === 'session' || moveTo) && context.started && validDate(context.started) ? context.started : undefined;
    const moveFrom = moveTo && context.finishFrom && validDate(context.finishFrom)
        && (!sessionStart || context.finishFrom > sessionStart) ? context.finishFrom : undefined;
    const finishFrom = mode === 'session' && sessionStart && context.finishFrom && validDate(context.finishFrom)
        && context.finishFrom >= sessionStart && context.finishFrom <= today ? context.finishFrom : undefined;
    let finishing = false, dateEdited = false;
    // Only an untouched date may take the finish default. A user edit remains shared across switches.
    const finishDefault = finishFrom ? initialFinishDate(app, today, release) : today;
    const dateError = () => {
        if (mode === 'discard') return '';
        if (!validDate(draft.date) || draft.date > today) return 'Choose a date no later than today.';
        if (sessionStart && draft.date < sessionStart) return `This playthrough started on ${sessionStart}. Choose that day or a later date.`;
        const lastPlayed = finishing ? finishFrom : moveFrom;
        if (lastPlayed && draft.date < lastPlayed) return `You played on ${lastPlayed}. Choose that day or a later date.`;
        return '';
    };
    const validHours = () => mode !== 'session' || (Number.isFinite(Number(draft.hours)) && Number(draft.hours) > 0);
    return new Promise(resolve => {
        class Sheet extends DraftModal {
            private screen?: ReturnType<FinishSheet['finishModal']>;
            private result: LibraryGameDraft | null = null;
            onOpen(): void {this.modalEl.addClass('library-ui');
                let dates: ReturnType<typeof attachQuickDates> | undefined;
                const quickDates = (setting: obsidian.Setting, text: obsidian.TextComponent, day?: unknown) => {
                    dates = attachQuickDates(setting, text, day, new Date(today + 'T12:00:00'));
                    return dates;
                };
                const rows: Array<Record<string, unknown>> = [];
                const keepDraft = 'Save this session first or clear Hours and Notes before finishing.';
                const hasDraft = () => {
                    const hours = this.contentEl.querySelector<HTMLInputElement>('input[type=number]');
                    return Boolean(draft.hours || draft.notes || hours?.value || hours?.validity.badInput
                        || this.contentEl.querySelector('textarea')?.value);
                };
                const errorText = () => finishing && hasDraft() ? keepDraft : dateError()
                    || (!finishing && mode === 'session' ? context.sessionError?.(draft) ?? '' : '') || gameNotesError(draft.notes) || gameReviewError(draft.review);
                const sync = (label = '') => {
                    const error = errorText();
                    this.screen?.setError(error);
                    this.screen?.setPrimary(label, !error && (finishing || validHours()));
                };
                if (finishFrom && sessionStart) rows.push({
                    key: 'action', name: 'Action', type: 'dropdown', value: 'session',
                    options: [['session', 'Log session'], ['finish', 'Finish this playthrough']],
                    onChange: (v: string) => {
                        if (!this.screen) return;
                        if (v === 'finish' && hasDraft()) {
                            this.screen.settings.action.components[0].setValue('session');
                            this.screen.setError(keepDraft);
                            return;
                        }
                        finishing = v === 'finish';
                        const name = finishing ? 'Finished' : 'Played';
                        this.screen.settings.date.setName(name);
                        const date = this.contentEl.querySelector<HTMLInputElement>('input[type=date]');
                        if (date) {
                            if (!dateEdited && date.value === draft.date) {
                                draft.date = finishing ? finishDefault : today;
                                date.value = draft.date;
                            }
                            date.min = finishing ? finishFrom : sessionStart;
                            date.setAttribute('aria-label', name);
                            dates?.setRelease(finishing ? release : undefined);
                            dates?.refresh();
                        }
                        this.screen.show('hours', !finishing);
                        const notesGroup = this.contentEl.querySelector<HTMLElement>('.library-finish-group.is-review');
                        if (notesGroup) notesGroup.hidden = finishing;
                        sync(finishing ? 'Finish playthrough' : PRIMARY.session);
                    },
                });
                if (mode !== 'discard') rows.push({key: 'date', name: dateName, type: 'date', release: completion ? release : undefined, min: moveFrom ?? sessionStart, value: draft.date, onChange: (v: string) => {dateEdited = true; draft.date = v; sync();}});
                if (platforms.length && (mode === 'start' || mode === 'complete')) rows.push({key: 'platform', name: 'Platform', type: 'dropdown', options: [...(draft.platform ? [] : [['', 'Not set'] as [string, string]]), ...platforms], value: draft.platform, onChange: (v: string) => {draft.platform = v;}});
                if (mode === 'session') rows.push({key: 'hours', name: 'Hours', type: 'number', min: 0, step: 0.25, placeholder: '1.5', value: '', onChange: (v: string) => {draft.hours = v; sync();}});
                if (mode === 'finish' || mode === 'complete') rows.push({key: 'grade', name: 'Grade', type: 'dropdown', options: grades, value: draft.grade, onChange: (v: string) => {draft.grade = v;}});
                if (mode === 'discard') rows.push({key: 'next', name: 'Then', type: 'dropdown', options: wishlistChoices(app, 'game', DISCARD_STATUSES).map(s => [s, s]), value: draft.nextStatus, onChange: (v: string) => {draft.nextStatus = v;}});
                const meta = moveTo
                    ? `Playthrough${context.playthrough ? ' ' + context.playthrough : ''} will end and stay in your history as Abandoned. Your hours and notes will be kept.`
                    : mode === 'discard'
                    ? `Playthrough ${context.playthrough ?? ''}${context.started ? ' · started ' + context.started : ''}${context.legacy ? ' is discarded' : ' leaves the history table'}. Your notes stay.`
                    : [platformName(fm.Developer), mode === 'start' || mode === 'complete' ? '' : platformName(fm['Primary Platform'])].filter(Boolean).join(' · ');

                const again = mode === 'start' && fm.Status === 'Completed';
                this.screen = S.finishModal(this, {...obsidian, quickDates}, {
                    heading: moveTo ? `Move to ${moveTo}?` : again ? 'Play again' : HEADINGS[mode], title: typeof fm.Title === 'string' ? fm.Title : file.basename, year: M.year?.(fm['Release Year'] ?? fm['Release Date']) || '',
                    meta, image: M.coverOf?.(file) || '', icon: 'gamepad-2',
                    groups: rows.length ? [rows] : [],

                    review: mode === 'dates' || mode === 'discard' ? undefined : [...(mode === 'finish' || mode === 'complete' ? [{key: 'review', name: 'Review', placeholder: 'Review', rows: 4, value: '', onChange: (v: string) => {draft.review = v; sync();}}] : []), {key: 'notes', name: 'Notes', placeholder: mode === 'session' ? 'How it went' : 'Notes', rows: 3, value: '', onChange: (v: string) => {draft.notes = v; sync();}}],
                    primaryText: moveTo ? 'End and move' : again ? 'Start playthrough' : PRIMARY[mode],
                    onPrimary: () => {
                        if (!wishlistDestinationAllowed(app, 'game', moveTo ?? draft.nextStatus ?? '')) {
                            this.screen?.setError('Wishlist is off. Choose another status or turn on Wishlist in Settings → Library.');
                            return;
                        }
                        const error = errorText() || (!finishing && !validHours() ? 'Enter the hours you played.' : '');
                        if (error) {this.screen?.setError(error); return;}
                        this.result = moveTo ? {mode: 'abandon', nextStatus: moveTo, date: draft.date, notes: draft.notes}
                            : finishing ? {mode: 'finish', date: draft.date} : {...draft};
                        this.finishDraft();
                    },
                });
                if (moveTo) {
                    const actions = this.contentEl.querySelector<HTMLElement>('.library-finish-actions');
                    if (actions) {
                        actions.addClass('library-game-move-actions');
                        const cancel = new obsidian.ButtonComponent(actions).setButtonText('Cancel').onClick(() => this.close());
                        actions.prepend(cancel.buttonEl);
                    }
                    this.contentEl.querySelector('input[type=date]')?.setAttribute('aria-label', 'Stopped');
                    this.contentEl.querySelector('textarea')?.setAttribute('aria-label', 'Notes');
                }
                if (finishFrom) {
                    this.screen.settings.action.components?.[0]?.selectEl?.setAttribute('aria-label', 'Action');
                    this.contentEl.querySelector('input[type=date]')?.setAttribute('aria-label', 'Played');
                    this.contentEl.querySelector('input[type=number]')?.setAttribute('aria-label', 'Hours');
                    this.contentEl.querySelector('textarea')?.setAttribute('aria-label', 'Notes');
                }
                // Discard is destructive: its button is the warning style, not the accent.
                if (mode === 'discard') {const button = this.contentEl.querySelector('.library-finish-actions button.mod-cta'); button?.classList.replace('mod-cta', 'mod-warning');}
                sync();
                this.protectDraft(mode === 'session' || mode === 'dates' ? mode : 'activity');
            }
            onClose(): void {this.screen?.destroy(); this.contentEl.empty(); resolve(this.result);}
        }
        new Sheet(app).open();
    });
}
