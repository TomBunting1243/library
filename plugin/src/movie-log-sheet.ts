import {watchFeedback, watchUnconfirmed} from './watch-feedback';
import {describeTheaterAction, bindWatchServices} from './watch-services';
import {initialFinishDate} from './finish-date-default';
import {MOVIE_VIEWING_NOTE_LIMIT, movieViewingNoteError, validMovieViewingNote} from './movie-viewing-note';
import {ADD_THEATER, CHOOSE_THEATER, WATCH_MODES, savedTheaters, serviceName, sourceDetailError, theaterChoice, theaterIsCurrent, type TheaterChoice, type OpenTheaterChild} from './watch-source';
export {ADD_THEATER} from './watch-source';
import {DraftModal} from './draft-guard';
import {bindSheetClose} from './sheet-field-focus';


import * as obsidian from 'obsidian';
import type {App, TFile} from 'obsidian';
import {GRADES} from './media-lens-schemas';
import type {MovieLogDraft,MovieLogOptions} from './production-bridge-movie';
import {completionMonth,completionMonthDraft,completionMonthDate} from './completion-month';
import {attachQuickDates,quickDateChoices,stepDate} from './quick-dates';

interface Screen {setError(text: string): void; setPrimary(text: string, enabled?: boolean): void; show(key: string, visible: boolean): void; destroy(): void; settings: Record<string, {setName(name: string): void; components: Array<{setValue(v: string): void;inputEl?: HTMLInputElement;selectEl?:HTMLSelectElement}>}>}
export interface FinishSheet {finishModal(owner: obsidian.Modal, api: unknown, spec: Record<string, unknown>): Screen}
export interface SheetHelpers {names?(v: unknown): string[]; year?(v: unknown): string; runtimeText?(v: unknown): string; coverOf?(f: TFile): string}

export const validDate = (value: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || value.startsWith('0000')) return false;
    const date = new Date(value + 'T12:00:00Z');
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};
const instruction = 'One line of plain text, up to ' + MOVIE_VIEWING_NOTE_LIMIT + ' characters. No links.';
const noteError = (draft: MovieLogDraft, short = false) => short || draft.viewingMode === ''
    ? movieViewingNoteError(draft.viewingNotes) : null;

let hintNumber = 0;
export function viewingNoteHint(root: HTMLElement, withReview: boolean) {
    const notes = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Viewing notes"]');
    if (!notes) return () => {};
    const hint = notes.ownerDocument.createElement('div');
    hint.className = 'setting-item-description';
    hint.id = 'library-viewing-note-' + ++hintNumber;
    hint.textContent = instruction + (withReview ? ' Use Review for longer text.' : '');
    (notes.closest('.setting-item-info') ?? notes.closest('.setting-item')?.querySelector('.setting-item-info') ?? notes.parentElement)?.append(hint);
    const original = notes.getAttribute('aria-describedby');
    return (short: boolean) => {
        hint.hidden = !short;
        if (short) notes.setAttribute('aria-describedby', [original, hint.id].filter(Boolean).join(' '));
        else if (original) notes.setAttribute('aria-describedby', original);
        else notes.removeAttribute('aria-describedby');
        notes.setAttribute('aria-invalid', String(short && !validMovieViewingNote(notes.value)));
    };
}

export function validateDraft(d: MovieLogDraft, today: string, short = false): string | null {
    if (!validDate(d.date)) return 'Choose a valid date.';
    if (d.date > today) return 'Choose a date no later than today.';
    if (d.rating !== '' && !GRADES.includes(d.rating)) return 'Choose a valid grade or No grade.';
    const message = noteError(d, short);
    if (message || d.viewingMode === '' && !d.theater.length) return message;
    if (!d.viewingMode) return 'Choose where you watched.';
    if (!WATCH_MODES.includes(d.viewingMode)) return 'Choose where you watched.';
    const detailError = sourceDetailError(d.viewingMode, d.theater);
    if (detailError === 'link') return 'Choose a theater note.';
    if (detailError === 'missing') return d.viewingMode === 'Theater' ? 'Choose a theater.' : 'Enter a service or format name.';
    return null;
}

function theaterLabels(choices: TheaterChoice[]): Array<[string, string]> {
    const names = new Set<string>(), duplicates = new Set<string>();
    for (const {file} of choices) {
        if (names.has(file.basename)) duplicates.add(file.basename);
        names.add(file.basename);
    }
    return choices.map(({file, link, path}) => [link, duplicates.has(file.basename)
        ? path.slice(0, -3) : file.basename]);
}

export function theaterChoices(app: App): Array<[string, string]> {
    return theaterLabels(savedTheaters(app));
}

// Disabling Save can drop keyboard focus to body. Yield permanently to any new focus or input.
function watchSaveFocus(modal: HTMLElement, save: HTMLButtonElement, lifetime: AbortSignal) {
    const doc = save.ownerDocument, win = doc.defaultView;
    if (!win || win.closed) return;
    let moved = false;
    const events = ['focusin', 'pointerdown', 'keydown'];
    const cancel = () => {moved = true; stop();};
    const stop = () => {
        for (const event of events) doc.removeEventListener(event, cancel, true);
        win.removeEventListener('blur', cancel);
        lifetime.removeEventListener('abort', cancel);
    };
    for (const event of events) doc.addEventListener(event, cancel, true);
    // A window switch cancels handback. The disabled button's own blur must not.
    win.addEventListener('blur', cancel);
    lifetime.addEventListener('abort', cancel, {once: true});
    return (retry: boolean) => {
        if (moved) return;
        stop();
        if (!retry || lifetime.aborted || win.closed || doc.defaultView !== win ||
            (typeof activeDocument !== 'undefined' && activeDocument !== doc) ||
            (typeof activeWindow !== 'undefined' && activeWindow !== win) ||
            doc.activeElement !== doc.body || save.ownerDocument !== doc ||
            !save.isConnected || !modal.contains(save) || save.disabled || modal.inert ||
            save.closest('[inert], [hidden], [aria-hidden="true"], .library-sheet-suspended')) return;
        const stack = doc.querySelectorAll('.modal-container .modal');
        if (stack.length && stack[stack.length - 1] !== modal) return;
        save.focus({preventScroll: true});
    };
}

/** Both Movie sheets keep the live region and its original Save together in the mobile footer. */
export function bindWatchSave(modal: HTMLElement, content: HTMLElement, lifetime: AbortSignal) {
    const actions = content.querySelector<HTMLElement>('.modal-button-container');
    const save = actions?.querySelector<HTMLButtonElement>('button.mod-cta');
    const status = content.querySelector<HTMLElement>('.library-finish-error');
    if (actions && status) {
        actions.classList.add('library-movie-log-actions');
        actions.prepend(status);
    }
    let activation: MouseEvent | undefined;
    const capture = (event: MouseEvent) => {activation = event;};
    save?.addEventListener('click', capture, true);
    lifetime.addEventListener('abort', () => {
        save?.removeEventListener('click', capture, true);
        activation = undefined;
    }, {once: true});
    return () => save && activation?.currentTarget === save && activation.detail === 0 &&
        save.ownerDocument.activeElement === save ? watchSaveFocus(modal, save, lifetime) : undefined;
}

export function openMovieLogSheet(app: App, S: FinishSheet, M: SheetHelpers, file: TFile, rewatch: boolean, today: string, initialTheater?: string, confirm?: (draft: MovieLogDraft) => Promise<unknown>, back?: (draft: MovieLogDraft) => void, initialDraft?: MovieLogDraft, addTheater?: OpenTheaterChild, options?:MovieLogOptions): Promise<MovieLogDraft | null> {
    const month=options?.completionMonth,context=month?completionMonth(month.medium,month.month,month.label):null;
    const bounds=context?completionMonthDraft(context,today):null;
    if(month&&(!context||context.medium!=='movie'||!bounds))return Promise.reject(new Error('Invalid completion month context'));
    const fm = (app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Record<string, unknown>;
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    // A production bridge pins the release to the bytes reviewed for this sheet.
    const release = options && 'releaseDay' in options ? options.releaseDay
        : !fm.release_date_precision || fm.release_date_precision === 'day' ? fm['Release Date'] : undefined;
    // A month-specific log always requires an explicit day, even when reusing other draft fields.
    const date = context ? '' : initialDraft ? initialDraft.date : rewatch ? today : initialFinishDate(app, today, release);
    const draft: MovieLogDraft = initialDraft ? {...initialDraft, date, theater: [...initialDraft.theater]} : {date, rating: !rewatch && GRADES.includes(text(fm.Rating)) ? text(fm.Rating) : '', viewingMode: '', theater: [], reviewText: '', viewingNotes: rewatch ? '' : text(fm['Viewing-Notes'] ?? fm['Viewing Notes']), favorite: fm.Favorite === true};
    const optionalPlace = !initialTheater && options?.watch;
    if (optionalPlace && !initialDraft) {
        draft.viewingMode = '';
        draft.theater = [];
        draft.rating = '';
        draft.viewingNotes = '';
        draft.favorite = optionalPlace.favorite;
    }
    // Retain the exact files that supplied these options, even across Back. A
    // fresh lookup of the same link may now point to a different theater.
    const choices = new Map(savedTheaters(app).map(choice => [choice.link, choice]));
    if (initialTheater && !initialDraft) {
        draft.viewingMode = 'Theater';
        draft.selectedTheater = [...choices.values()].find(choice => choice.path === initialTheater);
        draft.theater = draft.selectedTheater ? [draft.selectedTheater.link] : [];
    } else if (draft.viewingMode === 'Theater') {
        draft.selectedTheater ??= choices.get(draft.theater[0]);
    }
    const snapshot = () => {
        const copy = {...draft, theater: [...draft.theater]};
        // Only an in-process confirmation flow retains a live file in its draft.
        if (!confirm) delete copy.selectedTheater;
        return copy;
    };
    const grades: Array<[string, string]> = [['', 'No grade'], ...GRADES.map(g => [g, g.replace('-', '−')] as [string, string])];
    const quickDates=context?(setting: obsidian.Setting, text: obsidian.TextComponent, release?: unknown)=>{
        text.inputEl.required=true;
        const now=new Date(today+'T12:00:00'),quick=attachQuickDates(setting,text,release,now);
        const row=setting.settingEl.querySelector('.library-quick-dates')!,choices=quickDateChoices(now,release);
        const allowed=(value:string)=>completionMonthDate(context,value,today).valid;
        const mark=()=>{quick.refresh();for(const [i,button] of [...row.querySelectorAll<HTMLButtonElement>('.library-quick-date:not(.library-quick-step)')].entries())button.disabled||=!allowed(choices[i].value);
            const steps=row.querySelectorAll<HTMLButtonElement>('.library-quick-step');for(const [i,button] of [...steps].entries()){const candidate=stepDate(text.inputEl.value,[-7,-1,1,7][i],now);button.disabled||=!candidate||candidate===text.inputEl.value||!allowed(candidate);}};
        row.addEventListener('click',event=>{if((event.target as Element).closest<HTMLButtonElement>('button')?.disabled){event.preventDefault();event.stopImmediatePropagation();}},true);
        row.addEventListener('click',mark);text.inputEl.addEventListener('input',mark);text.inputEl.addEventListener('change',mark);mark();
        return {setDisabled(on: boolean){quick.setDisabled(on);mark();},refresh:mark};
    }:attachQuickDates;
    const api = {...obsidian, quickDates}, theaters = theaterLabels([...choices.values()]);
    const validate=()=>{const scoped=context?completionMonthDate(context,draft.date,today):null;return scoped&&!scoped.valid&&scoped.reason!=='future'?scoped.message:validateDraft(draft,today,options?.shortViewingNote);};
    const theaterOptions:Array<[string,string]>=[['',CHOOSE_THEATER],...theaters];
    return new Promise(resolve => {
        class Sheet extends DraftModal {
            private screen?: Screen;
            private result: MovieLogDraft | null = null;
            private saving = false;
            private unconfirmed = false;
            private backButton?: obsidian.ButtonComponent;
            private creating = false;
            private closed = false;
            private childLifetime=new AbortController();
            onOpen(): void {this.modalEl.addClass('library-ui'); if (initialTheater) this.modalEl.addClass('library-theater-watch-sheet');
                // The action sentinel is never draft data; the native dropdown exists even with no theater notes.
                const valid = () => validate() === null && (draft.viewingMode !== 'Theater' ||
                    Boolean(draft.selectedTheater && draft.theater.length === 1 && draft.selectedTheater.link === draft.theater[0] &&
                        theaterIsCurrent(app, draft.selectedTheater)));
                let hint: ((short: boolean) => void) | undefined;
                let showingNoteError = false;
                const sync = () => {
                    if (!this.unconfirmed && !this.saving && this.screen) {
                        hint?.(draft.viewingMode === '' || !!options?.shortViewingNote);
                        const message = noteError(draft, options?.shortViewingNote);
                        if (message || showingNoteError) this.screen.setError(message ?? '');
                        showingNoteError = !!message;
                    }
                    this.screen?.setPrimary('', !this.unconfirmed && !this.saving && !this.creating && valid());
                };
                const chooseTheater = (value:string) => {
                    if (this.closed || this.modalEl.inert || this.unconfirmed || this.saving || this.creating) return;
                    const component=this.screen?.settings.theater.components[0];
                    if (value !== ADD_THEATER) {
                        draft.selectedTheater = choices.get(value);
                        draft.theater = value ? [value] : [];
                        sync();
                        return;
                    }
                    component?.setValue(draft.theater[0]??'');
                    if (draft.viewingMode !== 'Theater') return;
                    if(!addTheater){this.screen?.setError('Theater creation is unavailable. Try again after Library loads.');return;}
                    this.creating=true;sync();
                    const active = () => !this.closed && this.creating && draft.viewingMode === 'Theater';
                    void addTheater(this.childLifetime.signal, active).then(receipt=>{
                        if(!receipt||!active())return;
                        try {draft.selectedTheater = theaterChoice(app, receipt);} catch { // A moved or replaced note is no longer selectable.
                            delete draft.selectedTheater;
                            draft.theater=[];
                            component?.setValue('');
                            this.screen?.setError('This theater is no longer available. Choose a theater before saving.');
                            return;
                        }
                        draft.viewingMode='Theater';draft.theater=[receipt.link];
                        choices.set(receipt.link, draft.selectedTheater);
                        const select = component?.selectEl;
                        if (select) {
                            select.empty();
                            const options = [['', CHOOSE_THEATER], ...theaterLabels([...choices.values()])];
                            for (const [value, label] of options) select.createEl('option', {text: label, attr: {value}});
                        }
                        updateTheater();
                        component?.setValue(receipt.link);this.screen?.setError('');
                    },(error:unknown)=>{if(!this.closed)this.screen?.setError(watchFeedback(error, 'theater'));}).finally(()=>{this.creating=false;
                        if(!this.closed) {
                            sync();
                            if (draft.viewingMode === 'Theater') (picker?.hidden ? add : picker)?.focus({preventScroll:true});
                        }});
                };
                const heading = rewatch ? 'Log rewatch' : 'Log watch';
                this.screen = S.finishModal(this, api, {
                    heading, labelFields: true,
                    title: M.names?.(fm.Title)?.[0] ?? file.basename, year: M.year?.(fm.Year ?? fm['Release Date']) || '',
                    meta: [M.names?.(fm.Director)?.[0], M.runtimeText?.(fm.Runtime)].filter(Boolean).join(' · '), image: M.coverOf?.(file) || '', icon: 'film',
                    groups: [[
                        {key: 'date', name: context?`Watched · ${context.label}`:'Watched', type: 'date', value: draft.date, ...(bounds?{min:bounds.min,max:bounds.max}:{}), release, onChange: (v: string) => {draft.date = v; sync();}},
                        {key: 'mode', name: 'Watched on', type: 'dropdown', options: [['', 'Not recorded'], ...WATCH_MODES.map(value => [value, value])], value: draft.viewingMode, onChange: (v: MovieLogDraft['viewingMode']) => {
                            delete draft.selectedTheater;
                            draft.viewingMode = v; draft.theater = [];
                            const screen = this.screen!;
                            for(const key of ['place','theater']){screen.settings[key].components[0]?.setValue('');screen.show(key,key==='theater'?v==='Theater':v==='Service or format');}
                            if (v === 'Service or format' && input) input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input'));
                            sync();
                        }},
                        {key: 'place', name: 'Name', type: 'text', placeholder: 'Enter a name', value: draft.viewingMode === 'Service or format' ? draft.theater[0] ?? '' : '', hidden: draft.viewingMode !== 'Service or format', onChange: (v: string) => {const name = serviceName(v); draft.theater = name ? [name] : []; sync();}},
                        {key: 'theater', name: 'Theater', type: 'dropdown', options: theaterOptions, value: draft.viewingMode === 'Theater' ? draft.theater[0] : '', hidden: draft.viewingMode !== 'Theater', onChange: chooseTheater},
                        {key: 'grade', name: 'Grade', type: 'dropdown', options: grades, value: draft.rating, onChange: (v: string) => {draft.rating = v;}},
                        {key: 'favorite', name: 'Favourite', type: 'toggle', value: draft.favorite, onChange: (v: boolean) => {draft.favorite = v;}},
                    ]],
                    review: [{key: 'review', name: 'Review', placeholder: 'Review', rows: 4, value: draft.reviewText, onChange: (v: string) => {draft.reviewText = v;}}, {key: 'notes', name: 'Viewing notes', placeholder: 'Viewing notes', rows: 2, value: draft.viewingNotes, onChange: (v: string) => {draft.viewingNotes = v; sync();}}],
                    primaryText: 'Save',
                    onPrimary: () => {
                        if (this.closed || this.modalEl.inert || this.unconfirmed || this.saving || this.creating) return;
                        const error = validate() ?? (!valid() ? 'Choose an existing theater note.' : null);
                        if (error) {this.screen?.setError(error); sync(); return;}
                        const result = snapshot();
                        if (!confirm) {this.result = result; this.finishDraft(); return;}
                        const focus = beginSaveFocus();
                        this.saving = true; this.backButton?.setDisabled(true); this.screen?.setError(''); this.screen?.setPrimary('Saving…', false);
                        const refused = (failure: unknown) => {
                            this.saving = false;
                            this.unconfirmed = watchUnconfirmed(failure);
                            this.backButton?.setDisabled(this.unconfirmed);
                            this.screen?.setError(watchFeedback(failure, 'save'));
                            const retry = !this.unconfirmed && valid();
                            this.screen?.setPrimary('Save', retry);
                            focus?.(retry);
                        };
                        try {
                            void confirm(result).then(() => {focus?.(false); this.saving = false; this.result = result; this.finishDraft();}, refused);
                        } catch (failure) {refused(failure);}
                    },
                });
                const input = this.screen.settings.place.components[0]?.inputEl;
                if (input) bindWatchServices(app, input, this.childLifetime.signal);
                const picker = this.screen.settings.theater.components[0]?.selectEl;
                const host = picker?.parentElement;
                host?.classList.add('library-watch-theater-controls');
                const empty = host?.createSpan({cls: 'setting-item-description', text: 'No saved theaters yet.'});
                const add = host?.createEl('button', {text: 'Add theater…', attr: {type: 'button'}});
                if (add) describeTheaterAction(add);
                add?.addEventListener('click', () => chooseTheater(ADD_THEATER));
                const updateTheater = () => {
                    if (picker) picker.hidden = !choices.size;
                    if (empty) empty.hidden = !!choices.size;
                };
                updateTheater();
                // Prefer an existing native dialog. Only supply semantics missing from this Movie sheet.
                const dialog = this.containerEl?.matches('dialog, [role="dialog"], [role="alertdialog"]') ? this.containerEl : this.modalEl;
                if (!dialog.hasAttribute('role') && !dialog.matches('dialog')) dialog.setAttribute('role', 'dialog');
                if (!dialog.hasAttribute('aria-modal')) dialog.setAttribute('aria-modal', 'true');
                if (!dialog.hasAttribute('aria-label') && !dialog.hasAttribute('aria-labelledby')) {
                    dialog.setAttribute('aria-label', this.titleEl?.textContent?.trim() || heading);
                }
                this.childLifetime.signal.addEventListener('abort', bindSheetClose(this.modalEl), {once: true});
                const actions = this.contentEl.querySelector<HTMLElement>('.modal-button-container');
                if (back && actions) {
                    this.backButton = new obsidian.ButtonComponent(actions).setButtonText('Back').onClick(() => {
                        // Back would issue a fresh Save against the possibly published image.
                        if (this.closed || this.modalEl.inert || this.unconfirmed || this.saving || this.creating) return;
                        this.finishDraft();
                        back(snapshot());
                    });
                    actions.prepend(this.backButton.buttonEl);
                }
                const beginSaveFocus = bindWatchSave(this.modalEl, this.contentEl, this.childLifetime.signal);
                hint = viewingNoteHint(this.contentEl, true);
                sync();
                this.protectDraft();
            }
            /** A save in flight can't be cancelled, so the sheet stays until it says how it went. */
            close(): void {if (!this.saving) super.close();}
            onClose(): void {this.closed=true;this.childLifetime.abort();this.screen?.destroy(); this.contentEl.empty(); resolve(this.result);}
        }
        new Sheet(app).open();
    });
}
