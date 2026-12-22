import type {App, TFile} from 'obsidian';
import {readScopedBookBytes} from './book-folder-replacement';
import {pathKey, privateMediaPath, validComponent, type MediaFolderRevision} from './media-folders';
import {playlistMembershipText, splitMediaFrontmatter} from './media-frontmatter';
import type {Medium} from './media-lens-schemas';
import {hubPlaylistPlan} from './native-hub-actions';
import {applyHubChange, checkHubEditors, exactHubTarget, type HubChange} from './native-hub-write';
import {playlistMembershipUpdate} from './playlist-add-membership';
import {playlistMembershipAction} from './playlist-membership-ownership';
import {canLinkMoviePlaylistFile, capturePlaylistDestination, eligiblePlaylistTitle, isPlaylistMember,
    playlistTitleRoot, requireWorkPlaylist, withItemsOrder} from './playlist-model';
import {verifyOrderLinks} from './playlist-order-review';
import {withPlaylistItemsLock} from './playlist-page';
import {moveToTrash} from './trash';

export type SnapshotSource = {
    app: App; medium: Medium; files: readonly TFile[]; read: () => MediaFolderRevision;
    active: () => boolean;
    /** The verified playlist may itself be awaiting metadata in a recursive Book folder. */
    current: (writing?: boolean, created?: TFile, verified?: ReadonlySet<TFile>) => boolean;
    failureReason?: () => string;
    /** A title picker can have reviewed a note before the naming dialog opened. */
    expected?: ReadonlyMap<TFile, string>;
};
export type SearchPlaylistPlan = {
    files: readonly TFile[];
    memberRoot: string;
    destination(name: string): string;
    create(name: string, onProgress?: (done: number, total: number) => void): Promise<{file: TFile; undo: () => Promise<void>}>;
};

class ReviewFailure extends Error {}
function requireCurrent(ok: unknown, message: string): asserts ok {
    if (!ok) throw new ReviewFailure(message);
}

async function locked<T extends object>(app: App, path: string, run: () => Promise<T>) {
    const result = await withPlaylistItemsLock(app, path, run);
    if (!result) throw new ReviewFailure('This playlist is already being changed.');
    return result;
}

export function prepareSearchPlaylist(source: SnapshotSource): Promise<SearchPlaylistPlan> {
    const failureMessage = source.expected
        ? 'Couldn’t confirm the change. Check the title and playlist notes before trying again.'
        : 'Could not verify every note. Check your titles and open editors, then review the search again.';
    const safeFailure = (error: unknown): never => {
        if (error instanceof ReviewFailure) throw error;
        throw Error(failureMessage, {cause: error});
    };
    return prepare(source, safeFailure).catch(safeFailure);
}

async function prepare(source: SnapshotSource, safeFailure: (error: unknown) => never): Promise<SearchPlaylistPlan> {
    const {app, medium, read, active, current} = source, {vault} = app;
    const target = capturePlaylistDestination(app, medium, read), {directory, memberRoot} = target;
    const root = vault.getFolderByPath(memberRoot);
    requireCurrent(root, 'The media folder is unavailable.');
    const scope = {medium, path: memberRoot, folder: root};
    const files = Object.freeze([...source.files]), selected = new Set(files);
    requireCurrent(files.length && selected.size === files.length && new Set(files.map(f => pathKey(f.path))).size === files.length, 'The selection is empty or contains duplicates.');
    const live = () => active() && target.current();
    const checkSource = (stage: string, created?: TFile, verified?: ReadonlySet<TFile>) => {
        requireCurrent(active(), 'Library closed during the review.');
        requireCurrent(target.current(), 'The selected media folder changed.');
        if (!current(Boolean(verified?.size), created, verified)) {
            const reason = source.failureReason?.() || (source.expected ? 'This title or its folder changed. Reopen Add to playlist.' : 'The search changed.');
            throw new ReviewFailure(reason + ' ' + stage);
        }
        return true;
    };
    const pins = files.map(file => ({file, path: file.path, parent: file.parent}));
    const check = ({file, path, parent}: typeof pins[number]) => {
        exactHubTarget(app, file, path, live);
        requireCurrent(parent && file.parent === parent && vault.getFolderByPath(parent.path) === parent
            && playlistTitleRoot(path, scope) === medium && canLinkMoviePlaylistFile(file) && !privateMediaPath(path), 'A title moved or cannot be linked safely.');
    };
    const titles: Array<typeof pins[number] & {before: string; fm: Record<string, unknown>}> = [];
    checkSource('Could not start the review.');
    for (const pin of pins) {
        check(pin);
        const before = await readScopedBookBytes(vault, pin.file);
        requireCurrent(!source.expected || source.expected.get(pin.file) === before, 'The selected title changed before review.');
        check(pin);
        checkHubEditors(app, pin.file, before);
        const {fm} = splitMediaFrontmatter(before);
        requireCurrent(eligiblePlaylistTitle(app, pin.file, scope, fm)?.medium === medium, 'A title no longer matches this media type.');
        titles.push({...pin, before, fm});
    }
    checkSource('Could not finish the review.');
    const plan = (name: string) => {
        let list: ReturnType<typeof hubPlaylistPlan>;
        try {list = hubPlaylistPlan(medium, name, directory, memberRoot);}
        catch {throw new ReviewFailure('Enter a name that can be linked from a note.');}
        if (list.name !== name.trim() || !validComponent(list.name + '.md') || privateMediaPath(list.path))
            throw new ReviewFailure('Choose a name that can be linked exactly.');
        if (vault.getAbstractFileByPath(list.path) || vault.getFolderByPath(directory)?.children.some(f => pathKey(f.path) === pathKey(list.path)))
            throw new ReviewFailure('That name is already in use.');
        return list;
    };
    let used = false, pending = false;
    return {files, memberRoot, destination(name) {
        requireCurrent(live(), 'The selected media folder changed.');
        return plan(name).path;
    }, async create(name, progress) {
        const {path, text} = plan(name);
        requireCurrent(!used && !pending, 'This review has already been submitted.');
        checkSource('Stopped before checking the notes.');
        pending = true;
        return locked(app, path, async () => {
            const content = withItemsOrder(text, files);
            const listFields = requireWorkPlaylist(content, path).fm;
            // Also check unresolved short names. Creating a destination can turn an
            // unrelated note into a member without changing a single byte of it.
            const key = pathKey(path.slice(0, -3));
            const checkLinks = (fm: Record<string, unknown>) => {
                for (const value of [fm.Playlists, medium === 'tv' && fm.Collections].flat()) {
                    if (typeof value !== 'string') continue;
                    const link = pathKey(value.trim().replace(/^\[\[/u, '').split(/[|#\]]/u)[0].trim().replace(/\.md$/iu, ''));
                    if (link && (key === link || key.endsWith('/' + link) || link.startsWith('/') && link === '/' + key))
                        throw Object.assign(new ReviewFailure('A note already links to that name. Choose another.'), {nameConflict: true});
                }
            };
            const peers = async () => {
                const candidates = vault.getMarkdownFiles().filter(file => !selected.has(file) && file.path !== path
                    && !privateMediaPath(file.path) && playlistTitleRoot(file.path, scope) === medium);
                const inspect = async (file: TFile) => {
                    const from = file.path;
                    requireCurrent(!privateMediaPath(from) && playlistTitleRoot(from, scope) === medium, 'Another note moved while checking playlist links.');
                    exactHubTarget(app, file, from, live);
                    const bytes = await readScopedBookBytes(vault, file);
                    exactHubTarget(app, file, from, live);
                    checkHubEditors(app, file, bytes);
                    if (/^\uFEFF?---\r?\n/u.test(bytes) && !/^\uFEFF?---\r?\n---(?:\r?\n|$)/u.test(bytes)) {
                        const {fm} = splitMediaFrontmatter(bytes);
                        checkLinks(fm);
                        const list = vault.getFileByPath(path);
                        if (list && isPlaylistMember(app, list, file, scope, fm, listFields)) throw new ReviewFailure('Another title joined this playlist.');
                    }
                };
                for (let i = 0; i < candidates.length; i += 8) {
                    const results = await Promise.allSettled(candidates.slice(i, i + 8).map(inspect));
                    for (const result of results) if (result.status === 'rejected') throw result.reason;
                }
            };
            const verify = async (pin: typeof pins[number], expected: string) => {
                check(pin);
                requireCurrent(await readScopedBookBytes(vault, pin.file) === expected, 'A title changed on disk during the update.');
                check(pin);
                checkHubEditors(app, pin.file, expected);
            };
            for (const title of titles) checkLinks(title.fm);
            await peers();
            for (const title of titles) await verify(title, title.before);
            checkSource('Stopped after checking the notes.');
            plan(name);
            const folder = vault.getFolderByPath(directory) ?? await vault.createFolder(directory);
            const allowed = () => live() && folder.path === directory && vault.getFolderByPath(directory) === folder
                && (!target.parent || folder.parent === target.parent);
            requireCurrent(allowed(), 'The playlist folder changed before creation.');
            checkSource('Stopped before creating the playlist.');
            plan(name);
            const partial = (cause: unknown) => Object.assign(new ReviewFailure('Could not confirm recovery. Check ' + path + ' and the reviewed titles.', {cause}), {hasPartialWrites: true});
            let file: TFile;
            try {file = await vault.create(path, content);}
            catch (cause) {if (vault.getAbstractFileByPath(path)) throw partial(cause); throw cause;}
            used = true;
            const ownsList = () => allowed() && file.path === path && file.parent === folder && vault.getFileByPath(path) === file;
            const verifyList = async () => {
                requireCurrent(ownsList() && await readScopedBookBytes(vault, file) === content && ownsList(), 'The new playlist changed on disk.');
                checkHubEditors(app, file, content);
            };
            const remove = async () => {
                await peers();
                for (const title of titles) await verify(title, title.before);
                await verifyList();
                await moveToTrash(app, file);
                requireCurrent(!vault.getAbstractFileByPath(path), 'The playlist is still present after moving it to Trash.');
            };
            type Entry = HubChange & {parent: TFile['parent']; action: ReturnType<typeof playlistMembershipAction>};
            const written: Entry[] = [];
            const verified = new Set<TFile>();
            const change = async (row: Entry, reverse: boolean, guard: () => boolean, receipt: Entry[]) => {
                const {before, after} = row;
                const edit = reverse ? {...row, before: after, after: before} : row;
                const valid = () => {check(row); return guard() && row.action.owns();};
                await applyHubChange(app, edit, valid);
                receipt.push(row);
                await verify(row, edit.after);
            };
            // Lost acknowledgements are ambiguous. Only compensate acknowledged
            // writes, and never remove the list until all original bytes are back.
            const recover = async (rows: Entry[], reverse: boolean, cause: unknown): Promise<never> => {
                try {
                    let failed = false;
                    for (const row of rows.reverse()) {
                        try {await change(row, reverse, ownsList, []);}
                        catch {failed = true;} // Recover other owned rows even when one changed.
                    }
                    requireCurrent(!failed, 'Could not restore all titles.');
                    await verifyList();
                    if (reverse) await remove();
                    else for (const row of written) await verify(row, row.after);
                } catch {throw partial(cause);}
                throw cause;
            };
            try {
                await verifyList();
                verifyOrderLinks(app, file, content, files);
                const entries = titles.map(title => {
                    const links = playlistMembershipUpdate(app, title.file, file, title.fm, 'add');
                    requireCurrent(links, 'A title already belongs to this playlist.');
                    const after = playlistMembershipText(title.before, links);
                    requireCurrent(isPlaylistMember(app, file, title.file, scope, splitMediaFrontmatter(after).fm, listFields), 'A title could not link to this playlist.');
                    return {...title, after, action: playlistMembershipAction(file, title.file)};
                });
                for (const row of entries) {
                    requireCurrent(row.action.unchanged(), 'Another action changed a playlist membership.');
                    const guard = () => {
                        requireCurrent(ownsList(), 'The new playlist moved during the update.');
                        return checkSource('Stopped at title ' + (written.length + 1) + ' of ' + files.length + '.', file, verified);
                    };
                    guard();
                    row.action.claim();
                    await change(row, false, guard, written);
                    // Only expose acknowledged edits after exact disk and editor readback.
                    verified.add(row.file);
                    progress?.(written.length, files.length);
                }
                await peers();
                for (const row of written) await verify(row, row.after);
                await verifyList();
                checkSource('Stopped during the final check.', file, verified);
                requireCurrent(written.every(row => row.action.owns()), 'Another action changed a membership before the final check.');
            } catch (cause) {return recover(written, true, cause);}
            return {file, async undo() {
                await locked(app, path, async () => {
                    await verifyList();
                    await peers();
                    for (const row of written) await verify(row, row.after);
                    requireCurrent(written.every(row => row.action.owns()), 'A newer membership change prevents Undo.');
                    const restored: Entry[] = [];
                    try {
                        for (const row of written) await change(row, true, ownsList, restored);
                        await remove();
                    } catch (cause) {return recover(restored, false, cause);}
                    return {};
                }).catch(safeFailure);
            }};
        }).catch(safeFailure).finally(() => {pending = false;});
    }};
}
