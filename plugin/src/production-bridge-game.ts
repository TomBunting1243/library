import {logPulseFor} from './log-saved-pulse';
import {reconcileMarkdownGrade} from './markdown-grade';
import {titlePlaylistEntry, type TitlePlaylistFolder} from './title-playlist-entry';
import {writeTitleGrade} from './title-grade-write';
import {platformName} from './game-links';
export {platformName} from './game-links';
import {statusLine} from './display-format';
import {addProductionPlaylist} from './production-playlists';
import {MobileSuggestModal} from './mobile-sheet';
import {loadChunk} from './module-loader';
import type {App, TFile} from 'obsidian';
import {appendReview} from './review-order';
import type {HeaderActions} from './page-header';
import type {ProductionBridge} from './production-bridge';
import {gameDownloadState, ProductionEdits, productionTarget, statusPatch, type ProductionPatch} from './production-edits';
import {splitMediaFrontmatter} from './media-frontmatter';
import {openQuickNote, saveQuickNote} from './quick-note-modal';
import type {LibraryGameDraft, LibraryGameMode} from './game-library-edits';
import {parseGameRuns} from './game-edits';
import {parseYaml} from 'obsidian';
import {assertWishlistDestination} from './wishlist';
import {statusChange} from './status-change';
import type {GameMetadataProvider} from './native-title-metadata';
import {captureGameMove, captureNativeTitle, type NativeTitleNote} from './native-title-note';
import {captureGameCreationScope, type GameCreationScope, type MediaFolderRevision} from './media-folders';
import type {GameSheetContext} from './game-sheets';
import {undoToast} from './undo-toast';

type FM = Record<string, unknown>;
export interface GameBridgeDeps {
    playlistFolder?: TitlePlaylistFolder;
    app: App;
    edits: ProductionEdits;
    kindOf(file: TFile): string;
    /** After any lazy loading, check the visible entry immediately before opening the sheet. */
    playSheet(file: TFile, mode: LibraryGameMode, context: GameSheetContext, checkBeforeOpen?: () => void): Promise<LibraryGameDraft | null>;
    /** Optional confirmed folder authority for the existing-note Start playing action. */
    readGameFolderRevision?: () => MediaFolderRevision;
    metadata?: GameMetadataProvider;
    screenshotProvider?: () => import('./game-screenshots-modal').ScreenshotProvider | undefined;
    today(): string;
    /** False once Library is unloaded or restarted: a note write after that is refused. */
    alive(): boolean;
}
const SUPPORTED: ReadonlySet<string> = new Set(['setStatus', 'rate', 'favorite', 'game', 'note:note', 'playlist', 'update-info', 'stills', 'platform', 'playthrough', 'downloaded']);
const GONE = 'Library unloaded or the note was replaced';
/** Stated omissions (G8 contract D): the curated-upcoming button only works on curated list notes. */
export const GAME_OMITTED = ['Add curated source item to upcoming'];

type Forward = ReturnType<typeof ProductionEdits.forwardGuard>;

/** A picker or modal can call its writer much later.
 * Check the opening revision on entry to the original writer. Its own receipt
 * must never inherit that revision as a condition of Undo or compensation. */
function retainedWriter(edits: ProductionEdits, file: TFile, check: Forward): ProductionEdits {
    const only = (target: TFile | undefined, text?: string) => {
        if (target !== file) throw new Error(GONE);
        check(text);
    };
    const writes: Pick<ProductionEdits, 'edit' | 'editMany' | 'replace'> = {
        async edit(...args) {
            only(args[0], args[3]);
            return edits.edit(...args);
        },
        async editMany(...args) {
            const [item] = args[0];
            only(args[0].length === 1 ? item.file : undefined, item?.expectedContent);
            return edits.editMany(...args);
        },
        async replace(...args) {
            const [doc] = args[0];
            only(args[0].length === 1 ? doc.file : undefined, doc?.before);
            return edits.replace(...args);
        },
    };
    return new Proxy(edits, {
        get(target, key): unknown {
            if (key === 'edit' || key === 'editMany' || key === 'replace') return writes[key];
            return Reflect.get(target, key);
        },
    });
}
/** The platforms you play on, most used first (from every game's Primary Platform); the current one always included. */
export function usualPlatforms(values: Iterable<unknown>, current: string, limit = 6): string[] {
    const count = new Map<string, number>();
    for (const value of values) {const name = platformName(value); if (name) count.set(name, (count.get(name) ?? 0) + 1);}
    const out = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([name]) => name);
    if (current && !out.includes(current)) out.push(current);
    return out;
}
/** Other platform…: every platform the library knows plus this game's release platforms; a typed name you haven't used is offered too. */
class PlatformSuggest extends MobileSuggestModal<string> {
    private chosen = false;
    constructor(app: App, private readonly names: string[], private readonly done: (name: string | null) => void) {
        super(app);
        this.modalEl.addClass('library-game-platform-picker');
        this.setPlaceholder('Choose a platform');
        this.emptyStateText = 'Type a platform name';
    }
    getSuggestions(query: string): string[] {
        const q = query.trim().toLowerCase(), hits = this.names.filter(n => n.toLowerCase().includes(q));
        return q && !this.names.some(n => n.toLowerCase() === q) ? [...hits, query.trim()] : hits;
    }
    renderSuggestion(name: string, el: HTMLElement): void {el.setText(this.names.includes(name) ? name : `Use “${name}”`);}
    onChooseSuggestion(name: string): void {this.chosen = true; this.done(name);}
    onClose(): void {window.setTimeout(() => {if (!this.chosen) this.done(null);}, 0);}
}

export class GameProductionBridge implements ProductionBridge {
    constructor(private readonly deps: GameBridgeDeps) {}
    covers(kind: string, _path?: string): boolean {
        return kind === 'game';
    }
    private fm(file: TFile): FM {return this.deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {};}
    private title(file: TFile): string {const t = this.fm(file).Title; return typeof t === 'string' && t.trim() ? t.trim() : file.basename;}
    actions(preview: HeaderActions, target?: TFile): HeaderActions {
        const {edits, app, readGameFolderRevision} = this.deps, targetPath = target?.path;
        const omitted = async (): Promise<never> => {throw new Error('Not available on library notes yet');};
        // Header actions outlive their render. Unbound callers pin at invocation.
        let retained: Forward | undefined;
        if (target) {
            try {retained = ProductionEdits.forwardGuard(app, target);}
            catch (error) {retained = () => {throw error;};} // A refused render must never acquire a later selection.
        }
        const game = (file: TFile, scoped = false): Forward => {
            if (/(?:^|\/)resume_session\.md$/iu.test(file.path)) throw new Error(GONE);
            if (target && (file !== target || file.path !== targetPath)) throw new Error('Library: the Game moved or was replaced');
            const forward = retained ?? ProductionEdits.forwardGuard(app, file);
            const check = (source?: string) => {
                forward(source);
                if (!scoped && (!productionTarget(file) || this.deps.kindOf(file) !== 'game')) throw new Error('Not a game note');
            };
            check();
            return check;
        };
        const scopedStart = (file: TFile, fromStatus = false) => {
            if (!readGameFolderRevision) throw new Error('Library: selected Game folder is unavailable');
            return this.startInFolder(file, readGameFolderRevision, fromStatus, game(file, true));
        };
        return {
            ...preview,
            supports: (name: string, kind: string) => kind === 'game' && SUPPORTED.has(name)
                && (name !== 'update-info' || !!this.deps.metadata),
            setStatus: async (file, value) => {
                if (readGameFolderRevision && value === 'In Progress') return scopedStart(file, true);
                const check = game(file);
                const fm = this.fm(file), stored = fm.Status ?? fm.status, current = typeof stored === 'string' ? stored : '';

                if (value === current) return undefined;

                if (value === 'In Progress' && current !== 'In Progress') return this.play(file, 'start', check);
                if (value === 'Completed' && current !== 'Completed') return this.play(file, current === 'In Progress' ? 'finish' : 'complete', check);
                if (current.replace(/["*]/gu, '').split('·')[0].trim() === 'In Progress') throw Error('Finish or abandon the active playthrough first.');
                assertWishlistDestination(app, 'game', value);
                // The menu and cache can both predate a start. Check the actual
                // status inside the write so shelving cannot strand a live run.
                return edits.editMany([{file, patch: statusPatch(fm, value)}], statusLine(this.title(file), value, 'game'), {
                    validate: (_, text) => {
                        check(text);
                        assertWishlistDestination(app, 'game', value);
                        const raw = splitMediaFrontmatter(text).fm;
                        if ((raw.Status ?? raw.status ?? '') !== current || raw.status !== undefined && raw.status !== current)
                            throw Error('The game changed. Reopen the status menu.');
                    }
                });
            },
            rate: (file, grade, shown, expected) => {
                const check = game(file);
                return writeTitleGrade(app, edits, file, grade, grade ? `${this.title(file)} → ${grade}` : `${this.title(file)} · grade cleared`, shown, expected, check);
            },
            change: async (file, edit, label) => {
                const check = game(file);
                const before = structuredClone(this.fm(file)), after = structuredClone(before); edit(after);
                const patch: ProductionPatch = {};
                for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) patch[key] = after[key] as ProductionPatch[string];
                check();
                if (patch.Status === 'Wishlist' || patch.status === 'Wishlist') throw new Error('Use the game’s status menu to move it to Wishlist.');
                if (Object.hasOwn(patch, 'Downloaded')) {
                    const expected = gameDownloadState(before);
                    if (expected === 'incompatible') throw new Error('Library: check the Downloaded property.');
                    return edits.editMany([{file, patch}], label, {download: {expected}, validate: (_, text) => check(text)});
                }
                return edits.edit(file, patch, label);
            },
            game: async (file, mode) => {
                if (readGameFolderRevision && mode === 'start') return scopedStart(file);
                return this.play(file, mode === 'session' ? 'session' : 'start', game(file));
            },
            playthrough: async (file, action) => this.play(file, action, game(file)),
            moveActiveGame: async (file, destination) => this.moveActiveGame(file, destination, game(file)),
            shelve: async (file, status, writer) => {
                const check = game(file), fm = this.fm(file);
                // The no-dialog stalled sheet cannot confirm ending a run for Wishlist.
                if (status === 'Wishlist') throw new Error('Use the game’s status menu to move it to Wishlist.');
                return fm.Status === 'In Progress' ? this.play(file, 'abandon', check, {nextStatus: status}, writer)
                    : (writer ?? edits).edit(file, statusPatch(fm, status), statusLine(this.title(file), status, 'game'));
            },
            noteControls: async (file, mode) => {
                const check = game(file);
                if (mode !== 'note') return omitted();
                await openQuickNote(app, file, this.title(file), retainedWriter(edits, file, check), undefined, check);
            },
            quickNote: async (file, value, before, active) => {
                const check = game(file);
                return saveQuickNote(app, file, this.title(file), edits, value, before, active, check);
            },
            deleteNote: file => {game(file); preview.deleteNote(file);},
            addToPlaylist: async file => {
                const check = game(file);
                const folder = this.deps.playlistFolder;
                const create = folder && await titlePlaylistEntry(app, file, 'game', folder, check);
                addProductionPlaylist(app, file, 'game', retainedWriter(edits, file, check), create);
            },
            updateInfo: async file => {
                const check = game(file), provider = this.deps.metadata;
                if (!provider) throw new Error('IGDB isn’t available.');
                const {openTitleUpdate} = await import('./native-title-metadata');
                check();
                return openTitleUpdate(app, edits, file, check, {kind: 'game', provider}, () => this.deps.alive());
            },

            stills: async file => {
                const forward = game(file), session = ProductionEdits.sessionGuard(app);
                const raw = this.fm(file)['IGDB ID'], id = typeof raw === 'number' || typeof raw === 'string' ? String(raw).trim() : '';
                if (!/^\d+$/u.test(id)) throw new Error('This game has no IGDB ID');
                const {vault} = app, {path, parent} = file, directory = path.slice(0, path.lastIndexOf('/'));
                const provider = this.deps.screenshotProvider?.();
                const active = () => session() && this.deps.alive() && this.deps.screenshotProvider?.() === provider;
                const check = (text?: string) => {
                    if (!active() || app.vault !== vault || file.path !== path || vault.getFileByPath(path) !== file
                        || !parent || file.parent !== parent || parent.path !== directory || vault.getFolderByPath(directory) !== parent) {
                        throw new Error(GONE);
                    }
                    forward(text);
                };
                const changed = 'Library: the Game changed. Reopen the title.';
                const read = async (expected?: string) => {
                    check();
                    const text = await vault.adapter.read(path);
                    check(text);
                    if (text.includes('\uFFFD') || expected !== undefined && text !== expected) throw new Error(changed);
                    return text;
                };
                // Pin before lazy loading. A stale provider cache must not select images for a different game.
                const before = await read(), original = splitMediaFrontmatter(before).fm['IGDB ID'];
                if (!(typeof original === 'string' || typeof original === 'number') || String(original).trim() !== id) throw new Error(changed);
                check();
                const {chooseScreenshots, fetchScreenshots, saveScreenshots} = await loadChunk<typeof import('./chunks/game-screenshots')>('game-screenshots');
                await read(before);
                check();
                const ids = await chooseScreenshots(app, 'Screenshots', fetchScreenshots(provider, id, check), file);
                if (!ids?.length) return;
                await read(before);
                check();
                // The attachment writer owns the one verified Undo, including image cleanup.
                const writer = retainedWriter(new ProductionEdits(app, () => {}), file, check);
                await saveScreenshots(app, writer, file, ids, undefined, {before, active});
            },
            platformChoices: file => {
                // This synchronous menu query has no error handler. The action itself still reports a stale selection.
                try {game(file);} catch {return [];}
                return usualPlatforms(this.games().map(f => this.fm(f)['Primary Platform']), platformName(this.fm(file)['Primary Platform']));
            },
            platform: async (file, name) => {
                const check = game(file);
                const choice = name ?? await this.pickPlatform(file);
                check();
                return choice ? this.setPlatform(file, choice) : undefined;
            },
            log: omitted, tv: omitted,
        };
    }
    private games(): TFile[] {return this.deps.app.vault.getMarkdownFiles().filter(f => f.path.startsWith('Library/Video Games/'));}
    private pickPlatform(file: TFile): Promise<string | null> {
        const {app} = this.deps, names = new Set<string>(usualPlatforms(this.games().map(f => this.fm(f)['Primary Platform']), '', Infinity));
        const released = this.fm(file).Platforms;
        for (const value of Array.isArray(released) ? released : released == null ? [] : [released]) {const n = platformName(value); if (n) names.add(n);}
        return new Promise(resolve => new PlatformSuggest(app, [...names], resolve).open());
    }
    private async setPlatform(file: TFile, raw: string): Promise<unknown> {
        const name = raw.trim();
        if (!name) throw new Error('Type a platform name');
        if (name === platformName(this.fm(file)['Primary Platform'])) return undefined;
        return this.deps.edits.edit(file, {'Primary Platform': name}, `${this.title(file)} · ${name}`);
    }

    /** Only the two actions admitted by a configured Game entry. Keep its scope through the sheet. */
    async playInFolder(file: TFile, scope: GameCreationScope, mode: 'start' | 'session'): Promise<unknown> {
        const target = {file, path: file.path, ...file.stat};
        const {playGameInFolder} = await import('./game-folder-session');
        return playGameInFolder(this.deps, target, scope, mode);
    }

    private async startInFolder(file: TFile, readRevision: () => MediaFolderRevision, fromStatus: boolean, check: Forward) {
        const logged = logPulseFor();
        const {app} = this.deps, alive = () => this.deps.alive();
        const target = {file, path: file.path};
        const scope = captureGameCreationScope(app.vault, readRevision);
        const {openScopedGameStart} = await import('./game-folder-start');
        check();
        const start = await openScopedGameStart(app.vault, scope, target, alive, this.deps.today());
        const checkBeforeOpen = () => {check(); start.checkBeforeOpen();};
        checkBeforeOpen();
        if (fromStatus && start.frontmatter.Status === 'In Progress') return undefined;
        const draft = await this.deps.playSheet(file, 'start', start.context(), checkBeforeOpen);
        if (!draft) return fromStatus ? false : undefined;
        check();
        const undo = await start.save(draft, this.deps.today());
        const name = start.frontmatter.Title;
        if (alive()) {
            const receipt = undoToast(`${typeof name === 'string' && name.trim() ? name.trim() : file.basename} · Playing`, undo, 'Undo', {active: alive});
            if (!fromStatus) logged(receipt);
        }
        return undo;
    }

    /** A status choice requires its own confirmation, even on managed histories.
     * Pin the actual note through the sheet and the atomic replacement, including legacy conversion. */
    private async moveActiveGame(file: TFile, destination: string, check: Forward) {
        const {app, edits} = this.deps;
        const changed = () => new Error('The playthrough changed. Reopen the game.');
        const playing = (fm: FM) => (fm.Status ?? fm.status) === 'In Progress' && (fm.status === undefined || fm.status === 'In Progress');
        const [note, {DISCARD_STATUSES, prepareGameMove}] = await Promise.all([
            captureGameMove(app, file, source => {
                check(source);
                assertWishlistDestination(app, 'game', destination);
                if (!playing(this.fm(file))) throw changed();
            }, () => this.deps.alive()),
            import('./game-library-edits'),
        ]);
        if (!DISCARD_STATUSES.includes(destination)) throw new Error('Choose where the game goes next.');
        const {fm, before} = note;
        const move = prepareGameMove(before, this.deps.today());
        const context: GameSheetContext = {moveTo: destination, playthrough: move.playthrough, started: move.started,
            frontmatter: structuredClone(fm), finishFrom: move.finishFrom};
        const checkSheet = () => note.check(before);
        checkSheet();
        const draft = await this.deps.playSheet(file, 'abandon', context, checkSheet);
        if (!draft) return false;
        checkSheet();
        if (draft.mode !== 'abandon' || draft.nextStatus !== destination || draft.retro) throw changed();
        await note.verify();
        const confirmed: LibraryGameDraft = {mode: 'abandon', date: draft.date, notes: draft.notes, nextStatus: destination};
        const after = move.confirm(confirmed, statusChange(app, file, fm, destination));
        return note.replace(edits, after, statusLine(this.title(file), destination, 'game'));
    }

    /** One playthrough action. Discard of a generated legacy block uses the same guarded writer as modern notes. */
    private async play(file: TFile, mode: LibraryGameMode, check: Forward, preset?: Partial<LibraryGameDraft>, writer?: ProductionEdits): Promise<unknown> {
        const logged = logPulseFor();
        // The Add handoff has no existing-note Start authority from the rendered header.
        if (mode === 'start' && this.deps.readGameFolderRevision) throw new Error('Library: open the Game note to start playing');
        const {app, edits} = this.deps, path = file.path;
        const [before, {applyLibraryGameEdit, assertGameActionFields, prepareLegacyGameHistory, DISCARD_STATUSES,
            hasLegacyPlaythroughs, legacyGameDiscard, journalDates, gameReviewError}] = await Promise.all([app.vault.read(file), import('./game-library-edits')]);
        check(before);
        const checkBeforeOpen = () => {
            check();
            if (!this.deps.alive() || file.path !== path || app.vault.getFileByPath(path) !== file) throw new Error(GONE);
        };
        checkBeforeOpen();
        if (hasLegacyPlaythroughs(before) && mode === 'discard') {
            const current = () => this.deps.alive() && file.path === path && app.vault.getFileByPath(path) === file && this.deps.kindOf(file) === 'game';
            if (!current()) throw new Error(GONE);
            const exact = await app.vault.adapter.read(path);
            check(exact);
            if (!current() || exact.replace(/^\uFEFF/u, '') !== before.replace(/^\uFEFF/u, '')) throw new Error('Library: the note changed; check again');
            const old = legacyGameDiscard(exact);
            const draft = await this.deps.playSheet(file, 'discard', {playthrough: old.id, started: old.started, legacy: true}, checkBeforeOpen);
            if (!draft) return undefined;
            check();
            if (!current()) throw new Error(GONE);
            const status = draft.nextStatus ?? '';
            if (draft.mode !== 'discard' || !DISCARD_STATUSES.includes(status)) throw new Error('Choose where the game goes next.');
            const validate = () => assertWishlistDestination(app, 'game', status);
            validate();
            const after = old.discard(statusChange(app, file, old.fm, status));
            return (writer ?? edits).replace([{file, before: exact, after, validate, expectedIdentity: {path, file}}], `${this.title(file)} · Playthrough discarded`, undefined, {exactText: true, guard: current, preserveUnacknowledged: true});
        }
        let legacy: ReturnType<typeof prepareLegacyGameHistory> | undefined;
        let retained: NativeTitleNote | undefined;
        if (hasLegacyPlaythroughs(before) && mode !== 'discard') {
            retained = await captureNativeTitle(app, file, check, () => this.deps.alive());
            if (retained.before.replace(/^\uFEFF/u, '') !== before.replace(/^\uFEFF/u, '')) throw new Error('Library: the Game changed. Reopen the title.');
            legacy = prepareLegacyGameHistory(retained.before, mode, this.deps.today());
        }
        const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/u.exec(before), fm = (front ? parseYaml(front[1]) : {}) as FM;
        const runs = legacy ? [] : parseGameRuns(before.slice(front?.[0].length ?? 0),
            {...fm, 'Date Started': fm['Date Started'] ?? fm['In Progress Started']}, this.deps.today());
        const active = legacy ? legacy.active : runs.find(run => run.status === 'In Progress');
        const context: GameSheetContext = {started: active?.started, playthrough: active?.id};
        if (mode === 'finish' || mode === 'complete') {
            context.frontmatter = fm;
            const journal = journalDates(before.slice(front?.[0].length ?? 0), active);
            context.previousRun = journal.highest > (active?.id ?? 0) || (legacy ? !active || active.id !== 1 : runs.some(run => run !== active));
            context.finishFrom = journal.sessions.sort().at(-1);
        }
        const checkSheet = () => {
            checkBeforeOpen();
            retained?.check(retained.before);
        };
        const draft = preset && !legacy ? {mode, date: this.deps.today(), ...preset}
            : await this.deps.playSheet(file, mode, context, checkSheet);
        if (!draft) return false;
        checkBeforeOpen();
        if (draft.mode !== mode) throw new Error('The playthrough action changed. Open it again.');
        const destination = (preset?.nextStatus ?? draft.nextStatus ?? '').trim();
        if (destination === 'Wishlist' && mode !== 'discard') throw new Error('Use the game’s status menu to move it to Wishlist.');
        assertWishlistDestination(app, 'game', destination);

        const played = applyLibraryGameEdit(legacy?.content ?? before, {...draft, ...preset}, this.deps.today());
        const review = mode === 'finish' || mode === 'complete' ? draft.review : undefined;
        const reviewError = gameReviewError(review);
        if (reviewError) throw new Error(reviewError);
        const reviewed = review?.trim() ? appendReview(played, review) : played;
        const after = mode === 'finish' || mode === 'complete' ? reconcileMarkdownGrade(app, before, reviewed, !!draft.grade && !context.previousRun) : reviewed;
        assertGameActionFields(before, after);
        const label = {start: 'Playing', session: 'Session logged', finish: 'Playthrough finished', complete: 'Finished', abandon: 'Playthrough abandoned', dates: 'Dates updated', discard: 'Playthrough discarded'}[mode];
        const message = `${this.title(file)} · ${label}`;
        const onVerifiedChange = ['start', 'session', 'finish', 'complete'].includes(mode) ? logged : undefined;
        if (retained) return retained.replace(writer ?? edits, after, message, undefined, onVerifiedChange);
        return (writer ?? edits).replace([{file, before, after, expectedIdentity: {path, file},
            validate: source => {checkBeforeOpen(); check(source); assertWishlistDestination(app, 'game', destination);}}], message, undefined,
        {onVerifiedChange, preserveUnacknowledged: true, guard: () => this.deps.alive()});
    }
}
