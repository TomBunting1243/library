import {logPulseFor} from './log-saved-pulse';
import {assertWishlistDestination, watchWishlist, wishlistChoices} from './wishlist';
import type {App, TFile} from 'obsidian';
import {finishSheet} from './finish-sheet';
import {gameFileStamp, scopedGameFiles, type GameFileStamp, type GameFileTarget} from './game-folder-file';
import {pluginById} from './host-seams';
import {captureGameCreationScope, checkCurrentGameScope, pathKey, validComponent, type GameCreationScope, type MediaFolderRevision} from './media-folders';
import {GAME_CREATE_DESTINATIONS, isScopedGameCreationCandidate, isScopedGameNote, scopedGameProviderId} from './game-note-eligibility';
import {renderGame} from './media-add-writer-core';
import type {CreationRequest, MediaCreationWriter} from './media-creation';
import {bindProductionAdd} from './plugin-creation';
import {resolveFrontmatter} from './props';
import {scopedGameMoves} from './game-folder-moves';
import {tvToday} from './tv-writer';
import {undoToast} from './undo-toast';
import type LibraryPlugin from './main';

export type GameAddCreationHost = ReturnType<typeof createGameAddCreationHost>;
type GameRow = {file: TFile; frontmatter: Record<string, unknown>};
type StartHandoff = () => boolean;

/** Keep the opening scope with the sheet and its original folder with each saved Undo. */
export function createGameAddCreationHost(app: App, readSelection: () => MediaFolderRevision) {
    const {vault} = app;
    let disposed = false;
    const active = () => !disposed;
    const writers = new Set<MediaCreationWriter>();
    let current: ReturnType<typeof capture> | undefined;

    function capture(scope = captureGameCreationScope(vault, readSelection)) {
        const check = () => {
            if (!active()) throw new Error('Library: Add Game is closed');
            checkCurrentGameScope(vault, scope);
        };
        check();
        const moves = scopedGameMoves(app, scope, check, active);
        const files = scopedGameFiles(vault, scope);
        const targets = new WeakMap<GameRow, {target: GameFileTarget; stamp: GameFileStamp; providerId?: string}>();
        const rows = () => {
            check();
            return vault.getMarkdownFiles().filter(file => isScopedGameCreationCandidate(file, scope)
                && vault.getFileByPath(file.path) === file).flatMap(file => {
                const frontmatter = resolveFrontmatter(app.metadataCache.getFileCache(file)?.frontmatter ?? {});
                if (!isScopedGameNote(frontmatter, scope.path)) return [];
                const row = {file, frontmatter};
                targets.set(row, {
                    target: {file, path: file.path}, stamp: gameFileStamp(file),
                    providerId: scopedGameProviderId(frontmatter['IGDB ID']),
                });
                return [row];
            });
        };

        async function start(target: GameFileTarget, handoff: StartHandoff, options: {
            binding?: {stamp: GameFileStamp; providerId?: string}; preflight?: () => Promise<void>;
        }) {
            const logged = logPulseFor();
            check();
            const plugin = pluginById<Pick<LibraryPlugin, 'api' | 'modules' | 'disposed'>>(app, 'jack-library');
            const model = plugin?.api?.pageModel;
            if (!plugin?.modules || plugin.disposed || !model) throw new Error('Library: Start playing is unavailable');
            const alive = () => active() && !plugin.disposed && pluginById(app, 'jack-library') === plugin;
            const changed = () => new Error('Library: the Game changed; reopen Add game');
            const checkHandoff = () => {
                if (!alive()) throw new Error('Library: Start playing is no longer available');
                check();
                files.check(target);
                if (options.binding) files.checkStamp(target.file, options.binding.stamp, changed);
            };
            const [{openScopedGameStart}, {openGameSheet}] = await Promise.all([
                import('./game-folder-start'),
                plugin.modules.chunk<typeof import('./chunks/add-flows')>('add-flows'),
            ]);
            checkHandoff();
            const note = await openScopedGameStart(vault, scope, target, alive, tvToday());
            if (options.binding && scopedGameProviderId(note.frontmatter['IGDB ID']) !== options.binding.providerId) throw changed();
            const context = note.context();
            if (options.preflight) {
                try { await options.preflight(); }
                catch (cause) { throw new Error(`Library: the new Game changed; reopen Start playing · ${target.path}`, {cause}); }
            }
            checkHandoff();
            if (!handoff()) return;
            await app.workspace.getLeaf(false).openFile(target.file);
            checkHandoff();
            const draft = await openGameSheet(app, finishSheet, model, target.file, 'start', tvToday(), context);
            if (!draft) return;
            const undo = await note.save(draft, tvToday());
            const name = note.frontmatter.Title;
            if (alive()) {
                const receipt = undoToast(`${typeof name === 'string' && name.trim() ? name.trim() : target.file.basename} · Playing`, undo, 'Undo', {active: alive});
                logged(receipt);
            }
        }

        let writer: Promise<MediaCreationWriter> | undefined;
        const getWriter = () => {
            check();
            writer ??= import('./media-creation').then(({MediaCreationWriter}) => {
                check();
                const owned = new MediaCreationWriter(app, 'game', 'production', active, undefined, undefined, undefined, scope);
                writers.add(owned);
                return owned;
            }).catch((error: unknown) => {writer = undefined; throw error;});
            return writer;
        };
        return {
            check,
            watchWishlist: (refresh: () => void) => watchWishlist(app, refresh),
            get destinations() {return wishlistChoices(app, 'game', GAME_CREATE_DESTINATIONS);},
            checkDestination: (status: string) => assertWishlistDestination(app, 'game', status),
            folderPath: scope.path,
            manualPath(name: string) {
                const today = tvToday();
                // The renderer's IGDB type requires an ID, but its manual branch
                // accepts a title alone. The filename is independent of status.
                const seed = {name, manual: true} as Parameters<typeof renderGame>[0];
                const doc = renderGame(seed, 'Backlog', {grade: '', date: today}, today, []);
                const leaf = doc.path.slice(doc.path.lastIndexOf('/') + 1);
                if (!validComponent(leaf) || pathKey(leaf) === 'resume_session.md') throw new Error('Library: choose a different Game title');
                return scope.path + '/' + leaf;
            },
            providerId: scopedGameProviderId,
            rows,
            localRows: () => rows().map(moves.bind),
            prepareMove: moves.prepare,
            async openList(text: string) {
                check();
                const plugin = pluginById<Pick<LibraryPlugin, 'openListAdd'>>(app, 'jack-library');
                if (!plugin?.openListAdd) throw new Error('Library: Add from a list is unavailable');
                await plugin.openListAdd({medium: 'game', text, gameList: {scope, active}});
            },
            async startExisting(row: GameRow, handoff: StartHandoff) {
                const binding = targets.get(row);
                if (!binding || row.file !== binding.target.file) throw new Error('Library: the Game changed; reopen Add game');
                return start(binding.target, handoff, {binding});
            },
            async add(request: Record<string, unknown>, label: string, forStart = false) {
                assertWishlistDestination(app, 'game', String(request.status));
                if (forStart && request.status !== 'Backlog') throw new Error('Library: Start playing needs a Backlog creation');
                const startRequest = forStart ? {...structuredClone(request), status: 'Backlog'} : undefined;
                const add = bindProductionAdd(app, 'game', await getWriter());
                if (!startRequest) return add.add(request, label, {silent: true});
                const created = await add.add(startRequest, label, {silent: true, beforeCreate: check});
                const target = {file: created.files[0], path: created.createdPath};
                const preflight = created.preflight;
                return {...created, start: async (handoff: StartHandoff) => {
                    if (!preflight) throw new Error('Library: Start playing needs a verified Backlog creation');
                    return start(target, handoff, {preflight});
                }};
            },
            async addToPlaylist(request: Record<string, unknown>, label: string, beforeCreate: () => void) {
                assertWishlistDestination(app, 'game', String(request.status));
                const input = {...structuredClone(request), medium: 'game', today: tvToday()} as CreationRequest;
                const owned = await getWriter();
                const doc = await owned.prepare(input);
                const receipt = await owned.commit([doc], label, {silent: true, captureCreatedFile: true, beforeCreate});
                const file = receipt.createdFile;
                if (!file) throw Object.assign(new Error('Library: could not verify the created Game'), {hasPartialWrites: true});
                return {files: [file], createdPath: doc.path, createdText: doc.content};
            },
        };
    }

    return {
        open(pinned?: GameCreationScope) {
            if (!active()) throw new Error('Library: Add Game is closed');
            if (pinned) return capture(pinned);
            if (current) {
                try { current.check(); return current; }
                catch { current = undefined; }
            }
            return current = capture();
        },
        dispose() {
            disposed = true;
            current = undefined;
            for (const writer of writers) writer.dispose();
            writers.clear();
        },
    };
}
