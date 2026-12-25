import {showSavedPulse} from './save-feedback';
import {watchFeedback, watchUnconfirmed} from './watch-feedback';
import {initialFinishDate} from './finish-date-default';
import {ButtonComponent, type App, type DropdownComponent, type TFile} from 'obsidian';
import {describeTheaterAction, bindWatchServices, rememberWatchService} from './watch-services';
import {WATCH_MODES, savedTheaters, theaterChoice, theaterIsCurrent, serviceName, CHOOSE_THEATER,
    type OpenTheaterChild, type TheaterChoice, type WatchSource} from './watch-source';
import {reportError} from './error-report';
import {finishModal, type FinishScreen} from './finish-sheet';
import {checkCurrentMovieScope, type MovieCreationScope} from './media-folders';
import {GRADES} from './media-lens-schemas';
import {DraftModal} from './draft-guard';
import {bindSheetClose} from './sheet-field-focus';
import {openMovieFolderLog, type MovieFolderLogDraft} from './movie-folder-log';
import {movieViewingNoteError, validMovieViewingNote} from './movie-viewing-note';
import {bindWatchSave, viewingNoteHint} from './movie-log-sheet';
import {validWatchDate} from './movie-rewatch';
import {attachQuickDates} from './quick-dates';
import {tvToday} from './tv-writer-core';
import {undoToast} from './undo-toast';

const grades: [string, string][] = [['', 'No grade'], ...GRADES.map(g => [g, g.replace('-', '−')] as [string, string])];

/** The caller owns routing. Only the plugin lifetime gates the receipt after the sheet closes. */
export async function openMovieFolderLogSheet(app: App, file: TFile, scope: MovieCreationScope, alive: () => boolean,
    opening?: () => boolean, theater?: TFile, addTheater?: OpenTheaterChild): Promise<boolean> {
    const now = new Date(), today = tvToday(now);
    const session = await openMovieFolderLog(app, file, scope, alive, today, theater);
    if (!alive()) return false;
    const name: unknown = app.metadataCache.getFileCache(file)?.frontmatter?.Title;
    const title = typeof name === 'string' && name.trim() ? name.trim() : file.basename;
    const draft: MovieFolderLogDraft = {date: session.rewatch ? today : initialFinishDate(app, today, session.releaseDay), rating: '', viewingNotes: ''};

    return new Promise<boolean>((resolve, reject) => {
        class Sheet extends DraftModal {
            private screen?: FinishScreen;
            private dates?: ReturnType<typeof attachQuickDates>;
            private phase: 'editing' | 'saving' | 'saved' | 'blocked' = 'editing';
            private closed = false;
            private mode = theater ? 'Theater' : '';
            private name = '';
            private selected?: TheaterChoice;
            private choices: TheaterChoice[] = [];
            private creating = false;
            private add?: ButtonComponent;
            private picker!: HTMLSelectElement;
            private readonly lifetime = new AbortController();

            onOpen(): void {
                // MobileModal may have waited for the previous sheet to finish closing.
                if (!alive()) {this.finishDraft(); return;}
                try {
                    if (opening?.() === false) throw new Error('Movie changed. Reopen the note.');
                    checkCurrentMovieScope(app.vault, scope);
                }
                catch (error) {
                    reject(new Error(watchFeedback(error, 'open'), {cause: error}));
                    this.close();
                    return;
                }
                this.modalEl.addClass('library-ui');
                let hint: ((short: boolean) => void) | undefined;
                const change = (key: keyof MovieFolderLogDraft) => (value: string) => {
                    if (this.closed || this.phase !== 'editing') return;
                    draft[key] = value;
                    hint?.(true);
                    this.screen?.setError(movieViewingNoteError(draft.viewingNotes) ?? '');
                    this.screen?.setPrimary('Save', this.valid());
                };
                const heading = session.rewatch ? 'Log rewatch' : 'Log watch';
                this.screen = finishModal(this, {
                    quickDates: (setting, text) => {
                        text.inputEl.required = true;
                        this.dates = attachQuickDates(setting, text, session.releaseDay, now);
                    },
                }, {
                    heading, labelFields: true, title, icon: 'film',
                    groups: [[
                        {key: 'date', name: 'Watched', type: 'date', value: draft.date, max: today, onChange: change('date')},
                        {key: 'mode', name: 'Watched on', type: 'dropdown', value: this.mode,
                            options: [['', 'Not recorded'], ...WATCH_MODES.map(mode => [mode, mode] as const)],
                            onChange: (value: string) => {
                                if (!this.screen || this.closed || this.creating || this.phase !== 'editing') return;
                                this.mode = value;
                                this.sourceRows(this.screen);
                            }},
                        {key: 'service', name: 'Name', type: 'text', placeholder: 'Enter a name',
                            onChange: (value: string) => {
                                this.name = serviceName(value);
                                this.screen?.setError(value.trim() && !this.name ? 'Enter a name without brackets or vertical bars.' : '');
                                this.screen?.setPrimary('Save', this.valid());
                            }},
                        {key: 'venue', name: 'Theater', type: 'dropdown', onChange: (value: string) => {
                            this.selected = this.choices.find(choice => choice.link === value);
                            this.screen?.setError('');
                            this.screen?.setPrimary('Save', this.valid());
                        }},
                        {key: 'grade', name: 'Grade', type: 'dropdown', options: grades, value: '', onChange: change('rating')},
                    ]],
                    review: {key: 'notes', name: 'Viewing notes', rows: 2, value: '', onChange: change('viewingNotes')},
                    primaryText: 'Save', onPrimary: () => {void this.submit(beginSaveFocus);},
                });
                const {service, venue} = this.screen.settings;
                bindWatchServices(app, service.controlEl.querySelector('input')!, this.lifetime.signal);
                // Obsidian can prepend a hidden measuring select. Keep the live control for updates and focus.
                this.picker = (venue.components?.[0] as DropdownComponent | undefined)?.selectEl
                    ?? venue.controlEl.querySelector<HTMLSelectElement>('select[aria-label="Theater"]:not([aria-hidden="true"])')!;
                venue.controlEl.addClass('library-watch-theater-controls');
                venue.controlEl.createSpan({cls: 'setting-item-description', text: 'No saved theaters yet.'});
                this.add = new ButtonComponent(venue.controlEl).setButtonText('Add theater…').onClick(() => {void this.createVenue();});
                describeTheaterAction(this.add.buttonEl);
                if (theater) this.selected = savedTheaters(app).find(choice => choice.file === theater);
                this.sourceRows(this.screen);
                // Prefer an existing native dialog. Only supply semantics missing from this Movie sheet.
                const dialog = this.containerEl?.matches('dialog, [role="dialog"], [role="alertdialog"]') ? this.containerEl : this.modalEl;
                if (!dialog.hasAttribute('role') && !dialog.matches('dialog')) dialog.setAttribute('role', 'dialog');
                if (!dialog.hasAttribute('aria-modal')) dialog.setAttribute('aria-modal', 'true');
                if (!dialog.hasAttribute('aria-label') && !dialog.hasAttribute('aria-labelledby')) {
                    dialog.setAttribute('aria-label', this.titleEl?.textContent?.trim() || heading);
                }
                this.lifetime.signal.addEventListener('abort', bindSheetClose(this.modalEl), {once: true});
                const beginSaveFocus = bindWatchSave(this.modalEl, this.contentEl, this.lifetime.signal);
                hint = viewingNoteHint(this.contentEl, false);
                hint(true);
                this.protectDraft();
            }

            private sourceRows(screen: FinishScreen): void {
                const {service, venue} = screen.settings;
                service.settingEl.hidden = this.mode !== 'Service or format';
                venue.settingEl.hidden = this.mode !== 'Theater';
                if (!venue.settingEl.hidden) {
                    this.choices = savedTheaters(app);
                    if (this.selected && !theaterIsCurrent(app, this.selected)) this.selected = undefined;
                    if (this.selected && !this.choices.some(choice => choice.file === this.selected?.file)) this.choices.push(this.selected);
                    const picker = this.picker;
                    const empty = venue.controlEl.querySelector<HTMLElement>('.setting-item-description')!;
                    picker.hidden = this.choices.length === 0;
                    empty.hidden = !picker.hidden;
                    picker.replaceChildren();
                    picker.createEl('option', {text: CHOOSE_THEATER, attr: {value: ''}});
                    const names = new Set<string>(), duplicates = new Set<string>();
                    for (const {file} of this.choices) {
                        if (names.has(file.basename)) duplicates.add(file.basename);
                        names.add(file.basename);
                    }
                    for (const {file, path, link} of this.choices) {
                        picker.createEl('option', {text: duplicates.has(file.basename) ? path.slice(0, -3) : file.basename, attr: {value: link}});
                    }
                    picker.value = this.selected?.link ?? '';
                }
                screen.setError(movieViewingNoteError(draft.viewingNotes) ?? '');
                this.sync(screen);
            }

            private async createVenue(): Promise<void> {
                const screen = this.screen;
                if (!screen || this.closed || this.phase !== 'editing' || this.creating || this.mode !== 'Theater') return;
                if (!addTheater) {screen.setError('Can’t add a theater right now. Choose a saved theater or select Not recorded.'); return;}
                this.creating = true;
                this.sync(screen);
                const active = () => !this.closed && this.creating && this.mode === 'Theater' && alive() && session.canRetry;
                try {
                    const receipt = await addTheater(this.lifetime.signal, active);
                    if (!active()) return;
                    if (receipt) this.selected = theaterChoice(app, receipt);
                    this.sourceRows(screen);
                } catch (error) {
                    if (!this.closed) screen.setError(watchFeedback(error, 'theater'));
                } finally {
                    this.creating = false;
                    if (!this.closed) {
                        this.sync(screen);
                        (this.picker.hidden ? this.add?.buttonEl : this.picker)?.focus({preventScroll: true});
                    }
                }
            }

            private source(): WatchSource | null {
                if (this.mode === 'Theater' && this.selected) return {value: this.selected.link, theater: this.selected};
                return this.mode === 'Service or format' ? {value: this.name} : null;
            }

            private valid(): boolean {
                if (this.creating || (this.mode === 'Service or format' && !this.name)
                    || (this.mode === 'Theater' && (!this.selected || !theaterIsCurrent(app, this.selected)))) return false;
                return validWatchDate(draft.date) && !draft.date.startsWith('0000-') && draft.date <= today
                    && validMovieViewingNote(draft.viewingNotes);
            }

            private sync(screen: FinishScreen): void {
                const locked = this.phase !== 'editing' || this.creating;
                this.add?.setDisabled(locked);
                for (const setting of Object.values(screen.settings)) setting.setDisabled(locked);
                this.dates?.setDisabled(locked);
                const label = this.phase === 'saving' ? 'Saving…' : this.phase === 'saved' ? 'Saved' : 'Save';
                screen.setPrimary(label, !locked && this.valid());
            }

            private async submit(beginSaveFocus: ReturnType<typeof bindWatchSave>): Promise<void> {
                const screen = this.screen;
                if (!screen || this.closed || this.phase !== 'editing' || !this.valid()
                    || this.modalEl.inert || !this.modalEl.isConnected) return;
                if (!alive()) {this.finishDraft(); return;}
                const focus = beginSaveFocus();
                this.phase = 'saving';
                const submitted = {...draft}, source = this.source();
                screen.setError('');
                this.sync(screen);
                let undo: () => Promise<void>;
                try {undo = await session.save(submitted, source);}
                catch (error) {
                    if (this.closed) {
                        const failure = new Error(watchFeedback(error, 'save'), {cause: error});
                        reject(watchUnconfirmed(error) ? Object.assign(failure, {hasPartialWrites: true}) : failure);
                        return;
                    }
                    this.phase = 'editing';
                    if (!alive()) {this.finishDraft(); return;}
                    // The same draft can retry an ordinary failure. Never repeat an uncertain publication.
                    if (!session.canRetry || watchUnconfirmed(error)) {
                        this.phase = 'blocked';
                    }
                    screen.setError(watchFeedback(error, 'save'));
                    this.sync(screen);
                    focus?.(this.phase === 'editing' && this.valid());
                    return;
                }
                if (source && !source.theater) rememberWatchService(app, source.value);
                focus?.(false);
                this.phase = 'saved';
                const label = `${title} ${session.rewatch ? 'rewatched' : 'watched'}${submitted.rating ? ' · ' + submitted.rating.replace('-', '−') : ''}`;
                try {if (alive()) undoToast(label, undo, 'Undo', {active: alive});}
                catch (error) {
                    reportError('runtime', error);
                    if (!this.closed) {
                        this.sync(screen);
                        screen.setError('Watch saved. Couldn’t show Undo.');
                        return;
                    }
                }
                if (alive()) showSavedPulse(this.modalEl.ownerDocument, 'log');
                if (this.closed) resolve(true);
                else this.close();
            }

            close(): void {if (this.phase === 'saved') this.finishDraft(); else if (this.phase !== 'saving') super.close();}
            onClose(): void {
                this.closed = true;
                this.lifetime.abort();
                this.screen?.destroy();
                if (this.phase !== 'saving') resolve(this.phase === 'saved');
            }
        }
        new Sheet(app).open();
    });
}
