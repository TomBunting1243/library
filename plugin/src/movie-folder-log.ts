import {reconcileMarkdownGrade} from './markdown-grade';
import {TFile, type App} from 'obsidian';
import {
    checkCurrentMovieScope, checkOriginalMovieRoot, LEGACY_MEDIA_FOLDERS, pathKey, validComponent, type MovieCreationScope,
} from './media-folders';
import {planMovieFolderLog, type MovieFolderLogDraft} from './movie-folder-log-plan';
import {isScopedMovieChild, isScopedMovieNote} from './movie-note-eligibility';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {matchesRetainedWriteKind} from './tracking-write-retired';
import {canonicalTheaterLink} from './theater-create';
import {serviceName, theaterIsCurrent, THEATER_CHANGED, type WatchSource} from './watch-source';
import {withTheaterNoteLocks} from './theater-transaction';

export {MOVIE_VIEWING_NOTE_LIMIT, type MovieFolderLogDraft} from './movie-folder-log-plan';

export interface MovieFolderLog {
    readonly rewatch: boolean;
    readonly releaseDay?: unknown;
    readonly canRetry: boolean;
    save(draft: MovieFolderLogDraft, source?: WatchSource | null): Promise<() => Promise<void>>;
}

const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const busy = new WeakSet<TFile>();
// A newer save or Undo also invalidates an older sheet whose bytes happen to match again.
const generations = new WeakMap<TFile, object>();
const stamp = (file: TFile) => ({...file.stat});
type Stamp = ReturnType<typeof stamp>;

async function exclusive<T>(file: TFile, action: () => Promise<T>, undo = false): Promise<T> {
    if (busy.has(file)) {
        const error = new Error('Library: a Movie change is already in progress. Try again.');
        throw undo ? Object.assign(error, {retryableUndo: true}) : error;
    }
    busy.add(file);
    try {return await action();}
    finally {busy.delete(file);}
}

/** One sheet, one selected file. The caller presents one success receipt after save resolves. */
export async function openMovieFolderLog(app: App, file: TFile, scope: MovieCreationScope,
    alive: () => boolean, today: string, theater?: TFile): Promise<MovieFolderLog> {
    const venue = theater && {file: theater, path: theater.path, link: canonicalTheaterLink(theater)};
    const checkVenue = () => {
        if (venue && (!theaterIsCurrent(app, venue) || venue.file === file)) throw new Error(THEATER_CHANGED);
    };
    const {vault} = app, path = file.path, generation = generations.get(file), opened = stamp(file);
    let stale = false;
    const changed = () => {
        stale = true;
        return new Error('Library: the Movie changed. Reopen it to log a viewing.');
    };
    const active = () => {if (!alive()) throw new Error('Library: Movie logging is closed.');};
    function original() {
        checkOriginalMovieRoot(vault, scope);
        if (app.vault !== vault || pathKey(scope.path) === pathKey(LEGACY_MEDIA_FOLDERS.movie)
            || !(file instanceof TFile) || file.path !== path || vault.getFileByPath(path) !== file
            || !isScopedMovieChild(file, scope) || !validComponent(file.name) || isResearchRunPath(path) || isTrackingPath(path)
            || file.stat.ctime !== opened.ctime) throw changed();
    }
    function sameImage(expected: Stamp, owner: object | undefined) {
        original();
        if (generations.get(file) !== owner || file.stat.size !== expected.size || file.stat.mtime !== expected.mtime) throw changed();
    }
    function current() {
        active();
        checkVenue();
        checkCurrentMovieScope(vault, scope);
        sameImage(opened, generation);
        const fm = app.metadataCache.getFileCache(file)?.frontmatter;
        if (!fm || !isScopedMovieNote(fm, path) || !matchesRetainedWriteKind(fm, 'movie')) throw changed();
    }
    async function read(check: () => void) {
        check();
        const bytes = await vault.readBinary(file);
        check();
        return decoder.decode(bytes);
    }
    const uncertain = (action: string, cause: unknown) => Object.assign(
        new Error(`Library: could not verify the Movie ${action}. Check ${path} before trying again.`, {cause}),
        {hasPartialWrites: true, uncertainPaths: [path]},
    );

    const before = await read(current);
    current();
    const plan = planMovieFolderLog(before, path, today, venue ? 'located' : 'log');
    let used = false;

    async function save(draft: MovieFolderLogDraft, source?: WatchSource | null) {
        // Omitted means the originating venue. An explicit blank clears that preselection.
        const selected = source === undefined ? venue : source?.theater;
        const place = source === undefined ? venue?.link : source?.value;
        if (source && !selected && (!place || serviceName(place) !== place)) throw new Error('Enter a valid service or format.');
        const validateSource = () => {
            if (selected && (selected.file === file || selected.link !== place || !theaterIsCurrent(app, selected))) {
                throw new Error(THEATER_CHANGED);
            }
        };
        const check = () => {current(); validateSource();};
        const submit = () => exclusive(file, async () => {
            if (used) throw new Error('Library: this Movie log has already been submitted.');
            check();
            const located = place && !venue ? planMovieFolderLog(before, path, today, 'located') : plan;
            const after = reconcileMarkdownGrade(app, before, located.render(draft, place), !located.separateEvent && !!draft.rating);
            if (await read(check) !== before) throw changed();
            check();
            let offered = false;
            try {
                const saved = await vault.process(file, text => {
                    check();
                    if (offered || text !== before) throw changed();
                    offered = true;
                    return after;
                });
                if (!offered || saved !== after) throw new Error('Library: Movie save was not acknowledged.');
            } catch (error) {
                if (!offered) throw error;
                // A rejected write and a foreign writer can leave indistinguishable postimages.
                const untouched = await read(current).catch(() => undefined); // expected: an unreadable target leaves publication uncertain.
                if (untouched === before) throw error;
                used = true;
                generations.set(file, {});
                throw uncertain('save', error);
            }
            used = true;
            const receipt = {}, saved = stamp(file);
            generations.set(file, receipt);
            const owned = () => sameImage(saved, receipt);
            const confirmed = () => {active(); checkVenue(); validateSource(); checkCurrentMovieScope(vault, scope); owned();};

            async function restore(rollback: boolean) {
                const guard = () => {if (!rollback) active(); owned();};
                let restoring = false;
                try {
                    if (await read(guard) !== after) throw changed();
                    guard();
                    const restored = await vault.process(file, text => {
                        guard();
                        if (restoring || text !== after) throw changed();
                        restoring = true;
                        return before;
                    });
                    if (!restoring || restored !== before) throw new Error('Library: Movie Undo was not acknowledged.');
                    const restoredStamp = stamp(file);
                    const check = () => sameImage(restoredStamp, receipt);
                    if (await read(check) !== before) throw changed();
                    check();
                } catch (error) {
                    const untouched = await read(guard).catch(() => undefined); // expected: a failed verification rules out a safe retry.
                    if (!rollback && untouched === after) {
                        throw Object.assign(new Error('Library: Movie Undo failed. Try again.', {cause: error}), {retryableUndo: true});
                    }
                    if (generations.get(file) === receipt) generations.set(file, {});
                    if (restoring || rollback) throw uncertain(rollback ? 'rollback' : 'Undo', error);
                    throw error;
                }
                generations.set(file, {});
            }
            try {
                if (await read(confirmed) !== after) throw changed();
                confirmed();
            } catch (error) {
                // Only an acknowledged publication is ours to roll back, even after settings change or unload.
                await restore(true);
                throw error;
            }
            return () => exclusive(file, () => restore(false), true);
        });
        return selected ? withTheaterNoteLocks(app, [selected.path], submit) : submit();
    }
    return {
        rewatch: plan.rewatch, releaseDay: plan.releaseDay, save,
        // A verified rollback still consumed this session. A byte mismatch can
        // also leave the file's cached stamp unchanged. Neither is a fresh draft.
        get canRetry() {
            if (used || stale) return false;
            try {current(); return true;}
            catch {return false;} // expected: a lost scope, target or lifetime also blocks retry.
        },
    };
}
