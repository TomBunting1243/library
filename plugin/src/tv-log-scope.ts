import {TFile, type App, type TFolder, type Vault} from 'obsidian';
import {resolveProperty} from './props';
import {splitMediaFrontmatter} from './media-frontmatter';
import type {MediaFolderRevision} from './media-folders';
import {captureTvImportScope, consistentTvNumbers, scopedTvLink, tvEpisodeLinks, tvImportSeriesIdentity, type TvImportScope} from './tv-import-scope';
import {createTvModel} from './tv-model';
import {normalizeTvLink, tvIdentity, tvNoteKind, type TvNoteKind} from './tv-schema';

export interface TvLoggingOptions {
    readSelection: () => MediaFolderRevision;
    active: () => boolean;
}

export function tvLoggingKind(fm: Record<string, unknown>, path: string): TvNoteKind | null {
    const declared = resolveProperty(fm, 'Type').value;
    const type = typeof declared === 'string' ? declared.trim().toLowerCase() : declared;
    const kind = tvNoteKind({...fm, Type: type}, path);
    if (fm.jack_preview_of || (type && type !== 'tv' && type !== kind)) return null;
    return kind;
}

export interface TvLogNote {
    readonly file: TFile;
    readonly path: string;
    readonly before: string;
    readonly fm: Record<string, unknown>;
    readonly kind: TvNoteKind | null;
    readonly checkLocation: () => void;
}

/** Keep original folder handles all the way up to the selected root. */
export function pinTvLogLocation(vault: Vault, scope: TvImportScope, file: TFile) {
    const {path, parent} = file;
    const changed = () => new Error('Library: the TV note changed · ' + path);
    if (file.extension !== 'md' || !scope.contains(path) || !parent || path !== parent.path + '/' + file.name) throw changed();
    const folders = new Map<string, TFolder>();
    for (let name = parent.path; name !== scope.root; name = name.slice(0, name.lastIndexOf('/'))) {
        if (!scope.contains(name)) throw changed();
        const folder = vault.getFolderByPath(name);
        if (!folder) throw changed();
        folders.set(name, folder);
    }
    const check = () => {
        if (file.path !== path || vault.getFileByPath(path) !== file || file.parent !== parent
            || vault.getFolderByPath(parent.path) !== parent || path !== parent.path + '/' + file.name || !parent.children.includes(file)) throw changed();
        for (const [name, folder] of folders) {
            if (folder.path !== name || vault.getFolderByPath(name) !== folder) throw changed();
        }
    };
    check();
    return check;
}

const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});

function createTvLogReader(app: App, options: TvLoggingOptions) {
    const {vault} = app;
    const scope = captureTvImportScope(vault, options.readSelection);
    const notes = new Map<TFile, TvLogNote>();
    const memberships: Array<() => void> = [];
    const changed = (path: string) => new Error(`Library: TV logging target changed · ${path}`);
    const eligible = (candidate: TFile) => candidate.extension === 'md' && scope.contains(candidate.path);
    const active = () => options.active();
    const checkActive = () => {
        if (!active()) throw new Error('Library: this TV logging action is no longer available');
    };
    const checkCurrent = () => {
        checkActive();
        scope.checkCurrent();
        for (const check of memberships) check();
        for (const note of notes.values()) checkFile(note);
    };
    function checkFile(note: Pick<TvLogNote, 'path' | 'checkLocation'>) {
        if (!scope.contains(note.path)) throw changed(note.path);
        note.checkLocation();
    }
    function checkOriginal(note: TvLogNote) {
        checkActive();
        scope.checkOriginal();
        checkFile(note);
    }
    async function read(note: Pick<TvLogNote, 'file' | 'path' | 'checkLocation'>): Promise<string> {
        checkFile(note);
        const text = decoder.decode(await vault.readBinary(note.file));
        checkFile(note);
        return text;
    }
    async function snapshot(candidate: TFile): Promise<TvLogNote> {
        const prior = notes.get(candidate);
        if (prior) return prior;
        checkCurrent();
        const identity = {file: candidate, path: candidate.path, checkLocation: pinTvLogLocation(vault, scope, candidate)};
        const before = await read(identity);
        checkCurrent();
        const fm = /^\uFEFF?---(?:\r?\n|$)/u.test(before) ? splitMediaFrontmatter(before).fm : {};
        const note = {...identity, before, fm, kind: tvLoggingKind(fm, identity.path)};
        notes.set(candidate, note);
        return note;
    }
    function pinMembership(list: () => TFile[], path: string): TFile[] {
        const original = list(), entries = new Map(original.map(candidate => [candidate, candidate.path]));
        memberships.push(() => {
            const latest = list();
            if (latest.length !== original.length || latest.some(candidate => entries.get(candidate) !== candidate.path)) throw changed(path);
        });
        return original;
    }
    function children(folder: TFolder): TFile[] {
        const path = folder.path;
        return pinMembership(() => {
            if (folder.path !== path || vault.getFolderByPath(path) !== folder) throw changed(path);
            return folder.children.filter((child): child is TFile => child instanceof TFile && eligible(child)
                && child.parent === folder && child.path === `${path}/${child.name}`);
        }, path);
    }

    /** Resolve the season once from its bytes, then pin every link used to grant a related write. */
    async function family(season: TvLogNote, siblings: TvLogNote[]) {
        const unidentified = () => new Error('Library: the TV series could not be identified in the selected folder');
        const showLink = scopedTvLink(season.fm.Show);
        let candidates: TvLogNote[];
        if (showLink?.includes('/')) {
            const path = showLink + '.md';
            const linked = scope.contains(path) ? vault.getFileByPath(path) : null;
            candidates = linked ? [await snapshot(linked)] : [];
        } else if (showLink) {
            const flat = vault.getFileByPath(scope.root + '/' + showLink + '.md');
            const found = flat ? [flat] : pinMembership(() => vault.getMarkdownFiles().filter(candidate =>
                eligible(candidate) && candidate.basename === showLink), showLink);
            candidates = await Promise.all(found.map(snapshot));
        } else {
            if (season.fm.Show != null && season.fm.Show !== '') throw unidentified();
            // Keep legacy unlinked canonical seasons when the containing show is unambiguous.
            candidates = siblings.filter(note => note.kind === 'tv-show');
            const parent = season.file.parent?.parent;
            if (!candidates.length && parent && scope.contains(parent.path)) candidates = await Promise.all(children(parent).map(snapshot));
        }
        const shows = candidates.filter(note => note.kind === 'tv-show');
        if (shows.length !== 1) throw unidentified();
        const show = shows[0], flat = show.file.parent === scope.folder;
        const matches = (note: TvLogNote, link: string) => link === show.path.slice(0, -3)
            || (link === show.file.basename && (!flat || app.metadataCache.getFirstLinkpathDest(link, note.path) === show.file));
        const number = tvIdentity(season.fm, season.path).seasonNumber;
        if (number === null || !consistentTvNumbers(season.fm, season.path, number) || !show.file.parent || !season.path.startsWith(show.file.parent.path + '/')) throw unidentified();
        if (flat) {
            const series = show.path.slice(0, -3);
            if (!showLink || !scope.contains(series) || !season.path.startsWith(series + '/')
                || !tvImportSeriesIdentity(show.fm, show.path)) throw unidentified();
            memberships.push(() => {
                if (!matches(season, showLink) || (season.fm.Series !== undefined && season.fm.Series !== true
                    && !matches(season, scopedTvLink(season.fm.Series) ?? ''))) throw unidentified();
            });
        }
        const requireEpisode = (note: TvLogNote) => {
            const identity = tvIdentity(note.fm, note.path), n = identity.episodeNumber;
            if (note.kind !== 'tv-episode' || identity.seasonNumber !== number || n === null || n < 1
                || !consistentTvNumbers(note.fm, note.path, number, n)) throw changed(note.path);
            const check = () => {
                if (!tvEpisodeLinks(note.fm, flat, link => matches(note, link))) throw changed(note.path);
            };
            check();
            if (flat) memberships.push(check);
        };
        checkCurrent();
        return {show, flat, requireEpisode};
    }

    async function verify(images: ReadonlyMap<TvLogNote, string> = new Map()) {
        checkCurrent();
        for (const note of notes.values()) {
            if (await read(note) !== (images.get(note) ?? note.before)) throw new Error('Library: the TV note changed · ' + note.path);
        }
        checkCurrent();
    }
    async function readOriginal(note: TvLogNote) {
        checkOriginal(note);
        const text = await read(note);
        checkOriginal(note);
        return text;
    }
    return {scope, vault, notes, snapshot, family, children, active, checkCurrent, checkOriginal, readOriginal, verify};
}

export async function captureTvNote(app: App, options: TvLoggingOptions, file: TFile, kind: TvNoteKind, purpose: 'dates' | 'field' | 'clear-grade' = 'dates') {
    const {scope, vault, snapshot, family, children, active, checkCurrent, checkOriginal, readOriginal, verify} = createTvLogReader(app, options);
    const changed = () => new Error('Library: the TV note changed · ' + file.path);
    const target = await snapshot(file);
    if (target.kind !== kind || !file.parent) throw changed();
    const identity = tvIdentity(target.fm, target.path);
    let season: TvLogNote | undefined;
    let show: TFile | null = null;
    if (kind === 'tv-episode') {
        if (identity.episodeNumber === null || identity.episodeNumber < 1) throw changed();
        if (purpose === 'clear-grade') {
            const siblings = await Promise.all(children(file.parent).map(snapshot));
            const related = siblings.filter(note => identity.seasonNumber === null || tvIdentity(note.fm, note.path).seasonNumber === identity.seasonNumber);
            const seasons = related.filter(note => tvIdentity(note.fm, note.path).kind === 'tv-season');
            season = seasons[0];
            if (season) {
                const link = normalizeTvLink(season.fm.Show);
                if (seasons.length !== 1 || season.kind !== 'tv-season'
                    || (identity.seasonNumber === null && (!link || !identity.showLink))
                    || related.some(note => note !== target && tvIdentity(note.fm, note.path).episodeNumber === identity.episodeNumber)) {
                    throw new Error('Library: the grade’s season could not be identified');
                }
                // Clearing a grade can also remove the season's inherited copy.
                (await family(season, siblings)).requireEpisode(target);
            }
        }
    } else if (kind === 'tv-season') {
        if (identity.seasonNumber === null) throw changed();
        if (purpose === 'dates') {
            const showLink = identity.showLink;
            // The show only supplies the subtitle and artwork. It does not own the season's dates.
            const matches = vault.getMarkdownFiles().filter(candidate => {
                if (!scope.contains(candidate.path)) return false;
                const matched = showLink ? (showLink.includes('/') ? candidate.path === showLink + '.md' : candidate.basename === showLink)
                    : candidate.parent === file.parent || candidate.parent === file.parent?.parent;
                return matched && tvLoggingKind(app.metadataCache.getFileCache(candidate)?.frontmatter ?? {}, candidate.path) === 'tv-show';
            });
            show = matches.length === 1 ? matches[0] : null;
        }
    }
    checkCurrent();
    return {target, season, show, identity, active, checkCurrent, checkOriginal, readOriginal, verify, owns: (note: TvLogNote) => note === target || note === season};
}

// A legacy episode may live directly beside its series without a guide.
// Prove the absence of a competing guide or owner from the same pinned sibling set.
export async function captureStandaloneEpisode(app: App, options: TvLoggingOptions, file: TFile) {
    const {scope, snapshot, family, children, active, checkCurrent, checkOriginal, readOriginal, verify} = createTvLogReader(app, options);
    if (!file.parent || file.parent === scope.folder) throw new Error('The episode needs an identifiable series folder.');
    const target = await snapshot(file), id = tvIdentity(target.fm, target.path);
    const siblings = await Promise.all(children(file.parent).map(snapshot));
    if (!siblings.includes(target) || siblings.some(note => {
        if (note === target) return false;
        const other = tvIdentity(note.fm, note.path);
        return other.seasonNumber === id.seasonNumber && (other.kind === 'tv-season'
            || (other.kind === 'tv-episode' && other.episodeNumber === id.episodeNumber));
    })) throw new Error('The episode owner changed. Reopen the note.');
    const {show, requireEpisode} = await family(target, siblings);
    requireEpisode(target);
    return {target, show, active, checkCurrent, checkOriginal, readOriginal, verify, owns: (note: TvLogNote) => note === target};
}

export async function captureTvLog(app: App, options: TvLoggingOptions, file: TFile, kind: 'tv-season' | 'tv-episode') {
    const {notes, snapshot, family, children, active, checkCurrent, checkOriginal, readOriginal, verify} = createTvLogReader(app, options);
    const changed = (path: string) => new Error(`Library: TV logging target changed · ${path}`);
    const target = await snapshot(file);
    if (target.kind !== kind || !file.parent) throw changed(target.path);
    const siblings = await Promise.all(children(file.parent).map(snapshot));
    if (!siblings.includes(target)) throw changed(target.path);
    const targetSeason = tvIdentity(target.fm, target.path).seasonNumber;
    const seasonMatches = siblings.filter(note => note.kind === 'tv-season'
        && tvIdentity(note.fm, note.path).seasonNumber === targetSeason);
    const season = seasonMatches[0];
    if (targetSeason === null || seasonMatches.length !== 1 || (kind === 'tv-season' && season !== target)) {
        throw new Error('Library: the TV season could not be identified');
    }

    const {show, requireEpisode} = await family(season, siblings);
    const episodeNumbers = new Set<number>();
    const episodeFiles = new Set<TFile>();
    for (const note of siblings) {
        const identity = tvIdentity(note.fm, note.path);
        if (identity.kind !== 'tv-episode') continue;
        const n = identity.episodeNumber;
        if (identity.seasonNumber !== targetSeason) {
            // A contradictory Season cannot hide a same-season code from the guard.
            if (identity.seasonNumber === null || n === null
                || !consistentTvNumbers(note.fm, note.path, identity.seasonNumber, n)) throw changed(note.path);
            continue;
        }
        if (n === null || episodeNumbers.has(n)) throw changed(note.path);
        requireEpisode(note);
        episodeNumbers.add(n);
        episodeFiles.add(note.file);
    }
    if (kind === 'tv-episode' && !episodeFiles.has(file)) throw changed(file.path);

    const model = createTvModel(app, {
        noteKind: candidate => episodeFiles.has(candidate) ? 'tv-episode' : '',
        frontmatter: candidate => {
            const note = notes.get(candidate);
            return note && episodeFiles.has(candidate)
                ? {...note.fm, 'Episode Number': tvIdentity(note.fm, note.path).episodeNumber}
                : note?.fm ?? {};
        },
        readText: async candidate => notes.get(candidate)?.before ?? '',
        followPreviewSource: false,
    });
    const episodes = await model.episodesOf(season.file);
    checkCurrent();

    return {
        target, season, show, seasonNumber: targetSeason, episodes, active, checkCurrent, checkOriginal, readOriginal, verify,
        owns: (note: TvLogNote) => note === season || (episodeFiles.has(note.file) && notes.get(note.file) === note),
        episodeNote: (candidate: TFile) => episodeFiles.has(candidate) ? notes.get(candidate) : undefined,
    };
}

export type TvLogCapture = Awaited<ReturnType<typeof captureTvLog>>;

export type TvLogWriteCapture = Pick<TvLogCapture, 'active' | 'checkCurrent' | 'checkOriginal' | 'readOriginal' | 'verify' | 'owns'>;
