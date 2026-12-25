import {logPulseFor} from './log-saved-pulse';
import {guardDraft, type DraftGuard} from './draft-guard';
import {ButtonComponent, SettingGroup, TFile, TFolder, type App} from 'obsidian';
import {splitMediaFrontmatter} from './media-frontmatter';
import {MobileModal} from './mobile-sheet';
import type {ProductionPatch} from './production-edits';
import {attachQuickDates} from './quick-dates';
import {captureTvImportScope, consistentTvNumbers, tvImportSeriesIdentity, type TvImportScope} from './tv-import-scope';
import {tvEpisodeSections} from './tv-inline-review';
import {captureTvLog, pinTvLogLocation, tvLoggingKind, type TvLogCapture, type TvLoggingOptions, type TvLogNote} from './tv-log-scope';
import {writeTvLog} from './tv-log-write';
import {createTvModel} from './tv-model';
import {tvEpisodeCode, tvIdentity} from './tv-schema';
import {tvToday, validateTvDate} from './tv-writer-core';
import {showToast, toastMessage} from './undo-toast';

type Fields = Record<string, unknown>;
type EpisodePatch = (fm: Fields, date: string) => ProductionPatch;
const changed = () => new Error('Library: the TV series changed · reopen Log');
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const title = (value: unknown) => typeof value === 'string' ? value.trim() : '';

function seriesKey(fm: Fields, path: string) {
    const identity = tvImportSeriesIdentity(fm, path);
    return identity && tvLoggingKind(fm, path) === 'tv-show'
        ? JSON.stringify([identity, title(fm.Title), fm.Series]) : null;
}

/** Capture the displayed series synchronously. A later click cannot acquire a new folder grant. */
export function captureTvFolderNext(app: App, options: TvLoggingOptions, file: TFile, patch: EpisodePatch, onEmpty?: () => void) {
    try {
        if (!options.active()) return null;
        // Only absent settings imply Library/TV. The resolver rejects an
        // unassigned or unavailable TV folder and rechecks the same revision.
        const scope = captureTvImportScope(app.vault, options.readSelection);
        const location = pinTvLogLocation(app.vault, scope, file);
        const cached = () => app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        const key = seriesKey(cached(), file.path), {mtime, ctime, size} = file.stat;
        if (!key) return null;
        let expired = false, chosen = false;
        const active = () => {
            if (expired) return false;
            try {
                scope.checkCurrent();
                location();
                const stat = file.stat;
                if (options.active() && stat.mtime === mtime && stat.ctime === ctime && stat.size === size
                    && seriesKey(cached(), file.path) === key) return true;
            } catch { /* A removed or inaccessible original selection expires this offer. */ }
            expired = true;
            return false;
        };
        const check = () => {if (!active()) throw changed();};
        return {active: () => !chosen && active(), async choose() {
            check();
            if (chosen) throw changed();
            chosen = true;
            const family = await readSeries(app, scope, file, check);
            if (seriesKey(family.show, file.path) !== key) throw changed();
            const next = await findNext(app, options, family);
            if (!next) {
                await family.verify();
                // The global picker can navigate to the selected series. A direct action already has the note.
                family.check();
                if (onEmpty) return onEmpty();
                const leaf = app.workspace.getLeaf('tab');
                family.check();
                return leaf.openFile(file);
            }
            const {log, note, number, name, aired} = next;
            const code = tvEpisodeCode(log.seasonNumber, number);
            const series = title(family.show.Title) || file.basename;
            // Keep the larger series proof on the forward path only. Original-handle Undo is owned by writeTvLog.
            let written = false;
            const current = () => {family.check(written ? note.file : undefined); log.checkCurrent();};
            const verify = async (images?: ReadonlyMap<TvLogNote, string>) => {
                written = images?.has(note) === true;
                current();
                await family.verify(log, written ? note.file : undefined);
                await log.verify(images);
                current();
            };
            await verify();
            const sheet = new WatchEpisode(app, name, series + ' · ' + code, aired, current, async (date, open) => {
                const fields = note === log.season ? {['ep-' + number + '-watched']: date} : patch(note.fm, date);
                const proof = {...log, checkCurrent: current, verify: async (images?: ReadonlyMap<TvLogNote, string>) => {
                    await verify(images);
                    if (!open()) throw changed();
                }};
                await writeTvLog(app, proof, [{note, patch: fields}], name + ' watched', open, undefined, logPulseFor(sheet.modalEl.ownerDocument));
            }, failure => {
                // Dismissing the sheet revokes the write, but the original session still owns any warning.
                if (!log.active() || !(failure instanceof Error)) return;
                // A rollback failure wraps the affected paths. A retryable one already has its own recovery action.
                const issue = 'uncertainPaths' in failure ? failure : failure.cause;
                if (issue instanceof Error && 'uncertainPaths' in issue && Array.isArray(issue.uncertainPaths)
                    && issue.uncertainPaths.includes(note.path) && !('retryableUndo' in issue && issue.retryableUndo)) {
                    showToast(`Couldn’t confirm the TV watch. Check ${note.path} before trying again.`, [], {beside: true});
                }
            });
            sheet.open();
        }};
    } catch {return null;} // An unconfirmed folder or unrelated row cannot offer this action.
}

type Source = {file: TFile; before: string; fm: Fields; mtime: number; ctime: number; size: number};

/** Mirror the TV reader's two-level season search. A flat series owns only its namesake sibling folder. */
async function readSeries(app: App, scope: TvImportScope, show: TFile, active: () => void) {
    const {vault} = app;
    const folderPath = show.parent === scope.folder ? show.path.slice(0, -3) : show.parent!.path;
    function members() {
        active();
        const files = new Set([show]);
        const visit = (folder: TFolder, depth: number) => {
            if (vault.getFolderByPath(folder.path) !== folder) throw changed();
            for (const child of folder.children) {
                if (!scope.contains(child.path)) continue;
                if (child.parent !== folder || child.path !== folder.path + '/' + child.name) throw changed();
                if (child instanceof TFolder && depth < 2) visit(child, depth + 1);
                else if (child instanceof TFile && child.extension === 'md') files.add(child);
            }
        };
        const folder = vault.getFolderByPath(folderPath);
        if (folder) {
            if (folder.path !== folderPath || !scope.contains(folderPath)
                || (show.parent === scope.folder && folder.parent !== scope.folder)) throw changed();
            visit(folder, 0);
        }
        return files;
    }
    const sources = new Map<TFile, Source>();
    const locations = new Map([...members()].map(file => [file, pinTvLogLocation(vault, scope, file)]));
    const read = async (file: TFile) => {
        active();
        locations.get(file)!();
        const bytes = decoder.decode(await vault.readBinary(file));
        active();
        locations.get(file)!();
        return bytes;
    };
    for (const file of locations.keys()) {
        const {mtime, ctime, size} = file.stat;
        const before = await read(file);
        const fm = /^\uFEFF?---(?:\r?\n|$)/u.test(before) ? splitMediaFrontmatter(before).fm : {};
        sources.set(file, {file, before, fm, mtime, ctime, size});
    }
    function check(written?: TFile) {
        const latest = members();
        if (latest.size !== sources.size) throw changed();
        for (const source of sources.values()) {
            const {file, mtime, ctime, size} = source;
            locations.get(file)!();
            if (!latest.has(file) || file !== written && (file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size)) {
                throw changed();
            }
        }
    }
    check();
    const model = createTvModel(app, {
        libraryRoot: () => scope.root, followPreviewSource: false, admit: file => sources.has(file),
        frontmatter: file => sources.get(file)?.fm ?? {},
        noteKind: file => tvLoggingKind(sources.get(file)?.fm ?? {}, file.path) ?? '',
    });
    const seasons = model.seasonsOf(show);
    const verify = async (log?: TvLogCapture, written?: TFile) => {
        check(written);
        // The scoped writer separately verifies the selected season, all siblings and the series itself.
        for (const {file, before} of sources.values()) {
            if (log && (file === show || file === log.season.file || log.episodeNote(file))) continue;
            if (await read(file) !== before) throw changed();
        }
        check(written);
    };
    // Discovery and the writer take independent snapshots. A conflicting number must never
    // make an existing episode look absent and silently redirect the watch to its guide.
    function checkCapture(log: TvLogCapture) {
        const matches = (note: TvLogNote) => sources.get(note.file)?.before === note.before;
        if (log.show.file !== show || !matches(log.show) || !matches(log.season)
            || !consistentTvNumbers(log.season.fm, log.season.path, log.seasonNumber)) throw changed();
        for (const {file, fm} of sources.values()) {
            if (file.parent !== log.season.file.parent) continue;
            const note = log.episodeNote(file);
            if (note && !matches(note)) throw changed();
            const {kind, seasonNumber, episodeNumber} = tvIdentity(fm, file.path);
            if (kind !== 'tv-episode') continue;
            if (seasonNumber === null || episodeNumber === null || !consistentTvNumbers(fm, file.path, seasonNumber, episodeNumber)
                || (seasonNumber === log.seasonNumber && !note)) throw changed();
        }
    }
    return {show: sources.get(show)!.fm, seasons, check, verify, checkCapture};
}

interface Next {log: TvLogCapture; note: TvLogNote; number: number; name: string; aired: string;}

/** Episode counts are display estimates. Only real, dated guide entries or episode notes can supply a watch. */
async function findNext(app: App, options: TvLoggingOptions, family: Awaited<ReturnType<typeof readSeries>>) {
    let started: Next | undefined, first: Next | undefined;
    const seen = new Set<number>();
    for (const season of family.seasons) {
        family.check();
        const log = await captureTvLog(app, options, season, 'tv-season');
        family.check();
        family.checkCapture(log);
        if (seen.has(log.seasonNumber)) throw changed();
        seen.add(log.seasonNumber);
        const rows = tvEpisodeSections(splitMediaFrontmatter(log.season.before).body);
        const guides = new Map(rows.map(row => [row.number, row.title.trim()]));
        if (guides.size !== rows.length) throw changed();
        for (const ep of log.episodes) {
            const own = ep.note ? log.episodeNote(ep.note) : undefined;
            if (ep.note && !own) throw changed();
            if (ep.watched) continue;
            const date = title(own?.fm['Date Aired']);
            if (ep.aired && date && date !== ep.aired) throw changed();
            const aired = ep.aired || date;
            const name = title(own?.fm.Title) || guides.get(ep.n);
            if (!name || !aired || aired > tvToday()) continue;
            validateTvDate(aired);
            const next = {log, note: own ?? log.season, number: ep.n, name, aired};
            first ??= next;
            // Like showProgress, resume the latest started season before the first untouched one.
            if (log.episodes.some(row => row.watched)) started = next;
            break;
        }
    }
    return started ?? first;
}

/** The existing Watched date controls, with the actual episode and one explicit confirmation. */
class WatchEpisode extends MobileModal {
    private draft?: DraftGuard;
    private closed = false;
    private busy = false;
    constructor(app: App, private name: string, private series: string, private aired: string, private check: () => void,
        private save: (date: string, open: () => boolean) => Promise<void>, private dismissedFailure: (failure: unknown) => void) {super(app);}
    open(): void {
        if (this.closed) return;
        try {this.check();} catch {this.closed = true; return;} // A queued mobile opening may have expired.
        super.open();
    }
    close(): void {
        if (!this.busy) this.cancelWatch();
    }
    private cancelWatch(): void {
        if (this.closed) return;
        if (this.draft) this.draft.dismiss(() => this.finish());
        else this.finish();
    }
    private finish(): void {this.closed = true; this.draft?.dispose(); super.close();}
    dispose(): void {this.draft?.dispose(); this.busy = false; super.dispose();}
    whenClosed(): Promise<void> {this.closed = true; return super.whenClosed();}
    onClose(): void {this.draft?.dispose(); this.closed = true; this.contentEl.empty();}
    onOpen(): void {
        this.setTitle('Mark episode watched');
        this.modalEl.addClass('library-tv-native', 'library-finish-modal', 'library-ui');
        const root = this.contentEl;
        root.addClass('library-finish');
        const identity = root.createDiv({cls: 'library-finish-item is-episode'}).createDiv({cls: 'library-finish-identity'});
        identity.createEl('h3', {text: this.name});
        identity.createDiv({cls: 'library-finish-meta', text: this.series});
        const initial = tvToday();
        let date = initial;
        this.draft = guardDraft(this, 'activity', () => date !== initial);
        new SettingGroup(root.createDiv({cls: 'library-finish-group'})).addSetting(setting => {
            const label = 'Watched';
            setting.setName(label).addText(field => {
                field.inputEl.type = 'date';
                field.inputEl.max = tvToday();
                field.inputEl.setAttribute('aria-label', label);
                field.setValue(date).onChange(value => {date = value;});
                attachQuickDates(setting, field, this.aired);
            });
        });
        const error = root.createDiv({cls: 'library-finish-error', attr: {role: 'status'}});
        const buttons = root.createDiv({cls: 'modal-button-container library-finish-actions'});
        // Explicit Cancel revokes the writer's open() proof until final verification.
        // Ordinary dismissal stays blocked during publication.
        new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => this.cancelWatch());
        const submit = new ButtonComponent(buttons).setButtonText('Mark watched').setCta();
        const open = () => !this.closed && this.modalEl.isConnected;
        submit.onClick(async () => {
            if (!open() || this.busy || this.draft?.confirming) return;
            const fields = root.querySelector<HTMLElement>('.library-finish-group')!;
            fields.inert = true;
            this.busy = true;
            submit.setDisabled(true);
            try {
                this.check();
                validateTvDate(date);
                if (date > tvToday()) throw new Error('Choose today or an earlier date');
                await this.save(date, open);
                this.finish();
            } catch (failure) {
                if (open()) error.setText(toastMessage(failure, 'Couldn’t save · reopen Log'));
                else this.dismissedFailure(failure);
            } finally {
                this.busy = false;
                if (open()) {fields.inert = false; submit.setDisabled(false);}
            }
        });
    }
}
