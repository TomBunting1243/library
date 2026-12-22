import {guardDraft, type DraftGuard} from './draft-guard';
import {MobileModal, MobileFuzzySuggestModal} from './mobile-sheet';



import {ButtonComponent, Notice, SettingGroup, type App, type FuzzyMatch, type Setting, type TFile} from 'obsidian';
import {GRADES} from './media-lens-schemas';
import {displayDate, displayGrade} from './display-format';
import {tvToday, validateTvDate} from './tv-writer';
import {attachQuickDates} from './quick-dates';

export interface PickerEpisode {n: number; title: string; code: string; aired: string; watched: boolean; watchedDate: string; grade: string}

const shortDate = (iso: string) => displayDate(iso, false) || iso;
/** "watched 12 Oct · B+", "not watched", "airs 3 Nov". */
export function episodeState(e: PickerEpisode, aired: boolean): string {
    if (!aired) return e.aired ? `airs ${shortDate(e.aired)}` : 'not aired';
    return [e.watched ? (e.watchedDate ? `watched ${shortDate(e.watchedDate)}` : 'watched') : 'not watched', e.grade ? displayGrade(e.grade) : ''].filter(Boolean).join(' · ');
}
export class EpisodePicker extends MobileFuzzySuggestModal<PickerEpisode> {
    constructor(app: App, private readonly episodes: PickerEpisode[], private readonly isAired: (e: PickerEpisode) => boolean, private readonly choose: (e: PickerEpisode) => void, private readonly prompt?: string) {
        super(app);
        this.modalEl.addClass('library-tv-episode-picker');
        this.setPlaceholder(prompt ?? 'Review which episode?');
        this.emptyStateText = 'No episode matches';
    }
    getItems(): PickerEpisode[] {return this.episodes;}
    private code(e: PickerEpisode) {return this.prompt && e.code ? e.code : `E${e.n}`;}
    getItemText(e: PickerEpisode): string {return `${this.code(e)} ${e.title}`;}
    renderSuggestion(match: FuzzyMatch<PickerEpisode>, el: HTMLElement): void {
        const e = match.item;
        el.addClass('mod-complex');
        const content = el.createDiv({cls: 'suggestion-content'});
        content.createDiv({cls: 'suggestion-title', text: `${this.code(e)} · ${e.title}`});
        content.createDiv({cls: 'suggestion-note', text: episodeState(e, this.isAired(e))});
    }
    onChooseItem(e: PickerEpisode): void {this.choose(e);}
}

export interface DatesValue {started: string; finished: string}
export interface SeasonWatchedValue extends DatesValue {grade: string}

export function seasonDateError(value: DatesValue, latest: string, today: string): string {
    try {for (const d of [value.started, value.finished]) if (d) validateTvDate(d);} catch {return 'Choose a valid date';}
    if (!value.finished) return 'Choose when you finished';
    if (value.started && value.finished < value.started) return 'Finished can’t be before Started';
    if (value.finished > today) return 'Choose today or an earlier finish date.';
    if (value.finished < latest) return 'Choose ' + (displayDate(latest) || latest) + ' or later to include all remaining aired episodes.';
    return '';
}
abstract class TvActivitySheet extends MobileModal {
    protected draft?: DraftGuard;
    protected busy = false;
    protected closeAfterSave(): void {super.close();}
    close(): void {
        if (this.busy) return;
        if (this.draft) this.draft.dismiss(() => super.close());
        else super.close();
    }
    dispose(): void {this.draft?.dispose(); this.busy = false; super.dispose();}
    onClose(): void {this.draft?.dispose(); this.contentEl.empty();}
}
export class TvDatesSheet extends TvActivitySheet {
    private value: DatesValue; private primary?: ButtonComponent; private error!: HTMLElement;
    constructor(app: App, private readonly options: {itemTitle: string; subtitle: string; image?: string; value: DatesValue; save: (value: DatesValue) => Promise<unknown>}) {
        super(app); this.value = {...options.value};
    }
    onOpen(): void {
        this.setTitle('Edit dates');
        this.modalEl.addClass('library-tv-native', 'library-finish-modal', 'library-ui');
        const root = this.contentEl; root.empty(); root.addClass('library-finish');
        const item = root.createDiv({cls: 'library-finish-item'}), art = item.createDiv({cls: 'library-finish-art'});
        // The bridge resolves TMDB or vault resources; preserve the platform's resource scheme.
        if (this.options.image) art.createEl('img', {attr: {src: this.options.image, alt: ''}}); else art.addClass('is-empty');
        const identity = item.createDiv({cls: 'library-finish-identity'});
        identity.createEl('h3', {text: this.options.itemTitle});
        identity.createDiv({cls: 'library-finish-meta', text: this.options.subtitle});
        const row = (name: string, key: keyof DatesValue) => (setting: Setting): void => {setting.setName(name).addText(text => {text.inputEl.type = 'date'; text.setValue(this.value[key]).onChange(v => {this.value[key] = v; this.validate();}); attachQuickDates(setting, text);});};
        new SettingGroup(root.createDiv({cls: 'library-finish-group'})).addSetting(row('Started', 'started')).addSetting(row('Finished', 'finished'));
        this.error = root.createDiv({cls: 'library-finish-error', attr: {role: 'status'}});
        const actions = root.createDiv({cls: 'modal-button-container library-finish-actions'});
        this.primary = new ButtonComponent(actions).setButtonText('Save').setCta().onClick(() => {void this.submit();});
        this.draft = guardDraft(this, 'dates');
        this.validate();
    }
    private message(): string {
        try {for (const d of [this.value.started, this.value.finished]) if (d) validateTvDate(d);} catch {return 'Choose a valid date';}
        return this.value.started && this.value.finished && this.value.finished < this.value.started ? 'Finished can’t be before Started' : '';
    }
    private validate(): void {const m = this.message(); this.error.textContent = m; this.primary?.setDisabled(Boolean(m) || this.busy);}
    private async submit(): Promise<void> {
        if (this.busy || this.draft?.confirming || this.message()) return;
        this.busy = true; this.contentEl.inert = true; this.validate();
        try {await this.options.save({...this.value}); super.closeAfterSave();}
        catch (error) {
            this.error.textContent = error instanceof Error ? error.message : 'Couldn’t save';
            this.busy = false; this.contentEl.inert = false;
            if (this.modalEl.isConnected) this.primary?.setDisabled(Boolean(this.message()));
        }
    }
}




export class SeasonWatchedSheet extends TvActivitySheet {
    private value: SeasonWatchedValue; private primary?: ButtonComponent; private error!: HTMLElement;
    constructor(app: App, private readonly options: {itemTitle: string; subtitle: string; image?: string; value: SeasonWatchedValue; remaining: number; latest: string; save: (value: SeasonWatchedValue) => Promise<unknown>}) {
        super(app); this.value = {...options.value};
    }
    onOpen(): void {
        this.setTitle('Mark season watched');
        this.modalEl.addClass('library-tv-native', 'library-finish-modal', 'library-ui');
        const root = this.contentEl; root.empty(); root.addClass('library-finish');
        const item = root.createDiv({cls: 'library-finish-item'}), art = item.createDiv({cls: 'library-finish-art'});
        if (this.options.image) art.createEl('img', {attr: {src: this.options.image, alt: ''}}); else art.addClass('is-empty');
        const identity = item.createDiv({cls: 'library-finish-identity'});
        identity.createEl('h3', {text: this.options.itemTitle});
        identity.createDiv({cls: 'library-finish-meta', text: this.options.subtitle});
        const n = this.options.remaining;
        root.createDiv({cls: 'setting-item-description', text: n === 0 ? 'No remaining aired episodes. Only the season will change.'
            : n + (n === 1 ? ' remaining episode will use the finish date.' : ' remaining episodes will use the finish date.')});
        const date = (name: string, key: keyof DatesValue) => (setting: Setting): void => {setting.setName(name).addText(text => {text.inputEl.type = 'date'; text.inputEl.max = tvToday(); text.setValue(this.value[key]).onChange(v => {this.value[key] = v; this.validate();}); attachQuickDates(setting, text);});};
        const grade = (setting: Setting): void => {setting.setName('Grade').addDropdown(d => {d.addOption('', 'No grade'); for (const g of GRADES) d.addOption(g, displayGrade(g)); d.setValue(this.value.grade).onChange(v => {this.value.grade = v;});});};
        new SettingGroup(root.createDiv({cls: 'library-finish-group'})).addSetting(grade).addSetting(date('Started', 'started')).addSetting(date('Finished', 'finished'));
        this.error = root.createDiv({cls: 'library-finish-error', attr: {role: 'status'}});
        const actions = root.createDiv({cls: 'modal-button-container library-finish-actions'});
        new ButtonComponent(actions).setButtonText('Cancel').onClick(() => this.close());
        this.primary = new ButtonComponent(actions).setButtonText('Mark watched').setCta().onClick(() => {void this.submit();});
        this.draft = guardDraft(this, 'activity');
        this.validate();
    }
    private message(): string {
        return seasonDateError(this.value, this.options.latest, tvToday());
    }
    private validate(): void {const m = this.message(); this.error.textContent = m; this.primary?.setDisabled(Boolean(m) || this.busy);}
    private async submit(): Promise<void> {
        if (this.busy || this.draft?.confirming || this.message()) return;
        this.busy = true; this.contentEl.inert = true; this.validate();
        try {await this.options.save({...this.value}); super.closeAfterSave();}
        catch (error) {
            this.error.textContent = error instanceof Error ? error.message : 'Couldn’t save';
            this.busy = false; this.contentEl.inert = false;
            if (this.modalEl.isConnected) this.primary?.setDisabled(Boolean(this.message()));
        }
    }
}

export interface SeasonFlowEpisode {n: number; label: string; grade: string; favorite: boolean}
export interface SeasonFlowStep {season: TFile; title: string; subtitle: string; image?: string; grade: string; favorite: boolean}
export interface SeasonFlowAnswer {grade: string; favorite: boolean; review: string}
export interface SeasonFlowOptions {
    showDraft?: boolean;
    title: string; steps: readonly SeasonFlowStep[]; completesShow: boolean;
    episodes(season: TFile): Promise<SeasonFlowEpisode[]>;
    rate(season: TFile, n: number, grade: string | undefined, current: () => boolean, shown: string): Promise<unknown>;
    favorite(season: TFile, n: number, on: boolean, current: () => boolean): Promise<unknown>;
    review(season: TFile, n: number, current: () => boolean): Promise<unknown>;
    /** An empty map confirms all skips. Dismissal cancels the entire pending group. */
    done(answers: Map<TFile, SeasonFlowAnswer> | null): void;
}
/** Next stages a season. Only the last Save or Skip confirms show completion.
 *  Controls under Episodes make their own independent edits. */
export class SeasonFlowSheet extends MobileModal {
    private at = 0;
    private draft?: DraftGuard;
    private changed(step: SeasonFlowStep, value: SeasonFlowAnswer): boolean {
        return step.grade !== value.grade || step.favorite !== value.favorite || value.review !== '';
    }
    private dirty(): boolean {
        return this.options.showDraft || this.changed(this.step, this.value) || this.options.steps.some(step => {
            const staged = this.answers.get(step.season);
            return staged && this.changed(step, staged);
        });
    }
    private value!: SeasonFlowAnswer;
    private footer?: HTMLElement;
    private state: 'editing' | 'confirmed' | 'cancelled' | 'settled' = 'editing';
    private readonly answers = new Map<TFile, SeasonFlowAnswer>();
    constructor(app: App, private readonly options: SeasonFlowOptions) {super(app);}
    private get step(): SeasonFlowStep {return this.options.steps[this.at];}
    private current(step: SeasonFlowStep): boolean {
        return this.state === 'editing' && step === this.step && this.modalEl.isConnected
            && !this.modalEl.inert && !this.containerEl.inert;
    }
    onOpen(): void {
        this.setTitle(this.options.title);
        this.modalEl.addClass('library-tv-native', 'library-finish-modal', 'library-ui');
        this.scope.register(['Mod'], 'Enter', () => {this.advance(this.step, true); return false;});
        this.scope.register([], 'Enter', event => {if (['TEXTAREA', 'SELECT', 'BUTTON', 'SUMMARY'].includes((event.target as HTMLElement | null)?.tagName ?? '')) return; this.advance(this.step, true); return false;});
        this.render();
        this.draft = guardDraft(this, 'activity', () => this.dirty());
    }
    private render(): void {
        const {step} = this, {steps} = this.options, later = steps[this.at + 1];
        const value = this.value = {grade: step.grade, favorite: step.favorite, review: ''};
        const root = this.contentEl; root.empty(); root.addClass('library-finish', 'library-season-flow'); root.scrollTop = 0;
        const item = root.createDiv({cls: 'library-finish-item'}), art = item.createDiv({cls: 'library-finish-art'});
        if (step.image) art.createEl('img', {attr: {src: step.image, alt: ''}}); else art.addClass('is-empty');
        const identity = item.createDiv({cls: 'library-finish-identity'});
        identity.createEl('h3', {text: step.title});
        identity.createDiv({cls: 'library-finish-meta', text: steps.length > 1 ? `${step.subtitle} · ${this.at + 1} of ${steps.length}` : step.subtitle});
        let grade: HTMLSelectElement | undefined;
        const group = new SettingGroup(root.createDiv({cls: 'library-finish-group'}));
        group.addSetting(setting => {
            setting.setName('Grade');
            if (this.options.completesShow) setting.setDesc(later
                ? 'Skip to leave this season unrated.' : 'Skip to finish the show without rating this season.');
            setting.addDropdown(d => {
                d.addOption('', 'Choose…');
                for (const g of GRADES) d.addOption(g, displayGrade(g));
                d.setValue(value.grade).onChange(v => {value.grade = v; primary.setDisabled(!GRADES.includes(v));});
                grade = d.selectEl;
            });
        });
        group.addSetting(setting => setting.setName('Favourite').addToggle(toggle => {
            toggle.setValue(value.favorite).onChange(v => {value.favorite = v;});
        }));
        new SettingGroup(root.createDiv({cls: 'library-finish-group is-review'})).addSetting(setting => {
            setting.setName('Review').setClass('library-tv-review').addTextArea(area => {
                area.inputEl.rows = 4;
                area.inputEl.setAttribute('aria-label', 'Review');
                area.onChange(v => {value.review = v;});
            });
        });
        this.renderEpisodes(root.createEl('details', {cls: 'library-season-flow-episodes'}));
        // Mobile moves the footer outside the scroll body. Reuse that same element on every step.
        const actions = this.footer ??= root.createDiv({cls: 'modal-button-container library-finish-actions'});
        if (!actions.parentElement) root.append(actions);
        actions.empty();
        new ButtonComponent(actions).setButtonText('Cancel').onClick(() => {if (this.current(step)) this.close();});
        if (this.options.completesShow) new ButtonComponent(actions).setButtonText('Skip').onClick(() => this.advance(step, false));
        const primary = new ButtonComponent(actions).setButtonText(later ? `Next: ${later.title}` : 'Save')
            .setCta().setDisabled(!GRADES.includes(value.grade)).onClick(() => this.advance(step, true));
        grade?.focus();
    }
    /** A disclosure, as no native control folds a list away; its rows are native Settings, built when first opened. */
    private renderEpisodes(host: HTMLDetailsElement): void {
        const step = this.step, {season} = step, current = () => this.current(step) && host.isConnected;
        host.createEl('summary', {text: 'Episodes'});
        const list = host.createDiv({cls: 'library-finish-group'});
        host.addEventListener('toggle', () => {
            if (!current() || !host.open || list.childElementCount) return;
            void this.options.episodes(season).then(episodes => {
                if (!current()) return;
                const group = new SettingGroup(list);
                for (const episode of episodes) group.addSetting(setting => {
                    setting.setName(episode.label).setClass('library-season-flow-episode');
                    setting.addDropdown(d => {
                        d.addOption('', 'Grade');
                        for (const g of GRADES) d.addOption(g, displayGrade(g));
                        let was = episode.grade;
                        d.setValue(was).onChange(v => {
                            if (!current()) return;
                            const back = was;
                            was = v;
                            void this.options.rate(season, episode.n, v || undefined, current, back).catch((error: unknown) => {
                                was = back; d.setValue(back); this.fail(error);
                            });
                        });
                    });
                    let on = episode.favorite;
                    setting.addExtraButton(b => {
                        const paint = () => {
                            const label = on ? 'Remove from favourites' : 'Add to favourites';
                            b.extraSettingsEl.setAttr('aria-label', label);
                            b.extraSettingsEl.setAttr('title', label);
                            b.extraSettingsEl.toggleClass('is-on', on); b.extraSettingsEl.setAttr('aria-pressed', String(on));};
                        b.setIcon('heart').onClick(() => {
                            if (!current()) return;
                            on = !on; paint();
                            void this.options.favorite(season, episode.n, on, current).catch((error: unknown) => {on = !on; paint(); this.fail(error);});
                        });
                        paint();
                    });
                    setting.addExtraButton(b => {
                        b.setIcon('notebook-pen').onClick(() => {
                            if (current()) void this.options.review(season, episode.n, current).catch((error: unknown) => this.fail(error));
                        });
                        b.extraSettingsEl.setAttr('aria-label', 'Review episode');
                        b.extraSettingsEl.setAttr('title', 'Review episode');
                    });
                });
            }, (error: unknown) => {if (current()) this.fail(error);});
        });
    }
    private fail(error: unknown): void {new Notice(error instanceof Error ? error.message : 'Couldn’t save');}
    private advance(step: SeasonFlowStep, save: boolean): void {
        if (!this.current(step) || this.draft?.confirming) return;
        if (!save && this.draft && this.changed(step, this.value)) {
            this.draft.dismiss(() => this.next());
            return;
        }
        if (save) {
            if (!GRADES.includes(this.value.grade)) return;
            this.answers.set(step.season, {...this.value});
        }
        this.next();
    }
    private next(): void {
        if (this.at + 1 < this.options.steps.length) {this.at++; this.render(); return;}
        this.state = 'confirmed';
        this.close();
    }
    close(): void {
        if (this.state === 'editing' && this.draft) this.draft.dismiss(() => this.finish());
        else this.finish();
    }
    dispose(): void {this.draft?.dispose(); super.dispose();}
    private finish(): void {
        if (this.state === 'editing') this.state = 'cancelled';
        super.close();
        if (!this.footer) this.onClose(); // Cancelled while queued behind a mobile exit.
    }
    onClose(): void {
        if (this.state === 'settled') return;
        this.draft?.dispose();
        const result = this.state === 'confirmed' ? this.answers : null;
        this.state = 'settled';
        this.contentEl.empty();
        this.options.done(result);
    }
}
