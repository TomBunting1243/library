import {ButtonComponent, Setting, SettingGroup, TFile, type App} from 'obsidian';
import {DraftModal} from './draft-guard';
import {attachQuickDates} from './quick-dates';
import {tvIdentity} from './tv-schema';
import {captureTvImportScope, consistentTvNumbers} from './tv-import-scope';
import {tvToday, validateTvDate} from './tv-writer-core';
import {captureTvLog, captureStandaloneEpisode, type TvLoggingOptions} from './tv-log-scope';
import {writeTvLog} from './tv-log-write';

type FM = Record<string, unknown>;
const changed = () => new Error('The episode or its watch date changed. Reopen the note and try again.');

const competingDate = (fm: FM) => Object.keys(fm).some(key =>
    key !== 'Date Watched' && /^(?:date[ _-]?watched|watched[ _-]?date)$/iu.test(key));
const unwatchedStatus = (fm: FM) => [fm.Status,fm.status].some(status =>
    typeof status === 'string' && /^unwatched$/iu.test(status.trim()));

function ownDate(fm: FM): string | undefined {
    const value = fm['Date Watched'];
    if (typeof value !== 'string' || value > tvToday() || (fm.Completed !== undefined && fm.Completed !== true)
        || unwatchedStatus(fm) || competingDate(fm)) return;
    try {validateTvDate(value); return value;} catch {return;}
}

/** Command checks are synchronous. Leave inherited or ambiguous states to the full TV reader.
 * As in tv-model, an explicit false without a date overrides grades, plays and season completion. */
export function explicitEpisodeWatch(fm: FM): boolean | undefined {
    const date = fm['Date Watched'];
    if (date != null && date !== '') return ownDate(fm) ? true : undefined;
    if (competingDate(fm)) return;
    if (fm.Completed === false) return false;
    if (fm.Completed === true && !unwatchedStatus(fm)) return true;
}

/** Capture only this episode and its sibling guide. The TV reader proves ownership from disk before the sheet opens. */
export function episodeDateOffer(app: App, options: TvLoggingOptions, file: TFile, shown: FM) {
    const date = ownDate(shown), {path, parent} = file;
    const {seasonNumber: season, episodeNumber: n} = tvIdentity(shown, path);
    if (!date || !parent || parent === captureTvImportScope(app.vault, options.readSelection).folder || season === null || !n || !consistentTvNumbers(shown, path, season, n)) return;
    const fm = (item: TFile) => app.metadataCache.getFileCache(item)?.frontmatter ?? {};
    let guide: TFile | undefined;
    for (const sibling of parent.children) {
        if (!(sibling instanceof TFile) || sibling === file || sibling.extension !== 'md') continue;
        const fields = fm(sibling), id = tvIdentity(fields, sibling.path);
        if (id.seasonNumber !== season) continue;
        if (id.kind === 'tv-episode' && id.episodeNumber === n) return;
        if (id.kind === 'tv-season') {
            if (guide || fields['ep-' + n + '-watched']) return;
            guide = sibling;
        }
    }
    const stamp = (item: TFile) => JSON.stringify([item.path,item.stat.ctime,item.stat.mtime,item.stat.size]);
    const original = stamp(file), guideStamp = guide && stamp(guide);
    const same = () => file.parent === parent && file.path === path && stamp(file) === original
        && ownDate(fm(file)) === date && (!guide || stamp(guide) === guideStamp);
    return async (current: (snapshot?: FM) => boolean) => {
        const live = () => current() && same();
        if (!live()) throw changed();
        const guided = guide ? await captureTvLog(app,options,file,'tv-episode') : undefined;
        const scope = guided ?? await captureStandaloneEpisode(app,options,file);
        const {target,show} = scope;
        if (ownDate(target.fm) !== date || !current(target.fm) || !live()) throw changed();
        if (guided) {
            const episode = guided.episodes.find(ep => ep.n === n);
            if (guided.season.file !== guide || guided.seasonNumber !== season || episode?.note !== file || !episode.watched
                || episode.watchedDate !== date || episode.ambiguousGuide || episode.legacyDate || guided.season.fm['ep-' + n + '-watched']) throw changed();
        }
        await scope.verify();
        if (!live()) throw changed();
        const title = typeof target.fm.Title === 'string' && target.fm.Title.trim() || file.basename;
        const series = typeof show.fm.Title === 'string' && show.fm.Title.trim() || show.file.basename;
        new WatchedDateModal(app, title, series + ' · S' + season + ' E' + n, date,
            target.fm['Date Aired'] ?? target.fm['Air Date'] ?? target.fm.Aired, async (next, open) => {
                if (!live()) throw changed();
                await writeTvLog(app,scope,[{note:target,patch:{'Date Watched':next}}], title + ' · watched ' + next,open,{current:live});
            }).open();
    };
}

class WatchedDateModal extends DraftModal {
    private busy = false;
    constructor(app: App, private name: string, private series: string, private initial: string, private release: unknown,
        private save: (day: string, open: () => boolean) => Promise<void>) {super(app);}
    close(): void {if (!this.busy) super.close();}
    onOpen(): void {
        this.setTitle('Watched on');
        this.modalEl.addClass('library-ui','library-finish-modal','library-tv-native');
        const root = this.contentEl;
        root.addClass('library-finish');
        const identity = root.createDiv({cls:'library-finish-item is-episode'}).createDiv({cls:'library-finish-identity'});
        identity.createEl('h3',{text:this.name});
        identity.createDiv({cls:'library-finish-meta',text:this.series});
        const group = new SettingGroup(root.createDiv({cls:'library-finish-group library-sheet-group'})).listEl;
        const date = new Setting(group).setName('Date watched');
        let input!: HTMLInputElement;
        date.addText(field => {
            input = field.inputEl;
            input.type = 'date';
            input.max = tvToday();
            input.setAttribute('aria-label','Date watched');
            field.setValue(this.initial);
            attachQuickDates(date,field,this.release);
        });
        const message = root.createDiv({cls:'library-finish-error',attr:{role:'status'}});
        const buttons = root.createDiv({cls:'modal-button-container library-finish-actions'});
        const cancel = new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => this.close());
        const submit = new ButtonComponent(buttons).setButtonText('Save').setCta();
        this.protectDraft('date');
        const open = () => this.modalEl.isConnected && !this.modalEl.inert;
        submit.onClick(async () => {
            if (this.busy || !open() || this.draftGuard?.confirming) return;
            const value = input.value;
            if (value === this.initial) {this.finishDraft(); return;}
            try {
                validateTvDate(value);
                if (value > tvToday()) throw new Error('Choose today or an earlier date.');
                this.busy = group.inert = true;
                cancel.setDisabled(true); submit.setDisabled(true);
                await this.save(value,open);
                this.finishDraft();
            } catch (error) {
                if (open()) message.setText((error instanceof Error ? error.message : 'Couldn’t save the date.') +
                    (this.busy ? ' Your draft is still here. Reopen the episode if it changed.' : ''));
            } finally {
                this.busy = group.inert = false;
                if (open()) {cancel.setDisabled(false); submit.setDisabled(false);}
            }
        });
    }
    onClose(): void {this.draftGuard?.dispose(); this.contentEl.empty();}
}
