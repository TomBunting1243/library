import {catalogImageUrl} from './images';
import {requestUrl, type App, type TFile} from 'obsidian';
import type {createProviders} from './providers';
import type {ArtSources} from './art-chooser';
import {bookArt, igdbArt, tmdbArt} from './art-model';
import {pinnedGoogleBook} from './book-provider-identities';
import {stringValue} from './lens';
import {AttachmentChanged, type AttachmentNote} from './attachment-ownership';
import {isTitleCandidate} from './manual-title-matches';
import {splitMediaFrontmatter} from './media-frontmatter';
import type {MediaFolderRevision} from './media-folders';
import {captureTvImportScope, consistentTvNumbers, scopedTvLink, tvEpisodeLinks} from './tv-import-scope';
import {pinTvLogLocation, tvLoggingKind} from './tv-log-scope';
import {sanitizeTvFileName, seriesFileBase} from './tv-render';
import {tvIdentity, tvNoteKind} from './tv-schema';
import {isTrackingFrontmatter, matchesRetainedWriteKind} from './tracking-write-retired';

type Fields = Record<string, unknown>;
const cached = (app: App, file: TFile): Fields => app.metadataCache.getFileCache(file)?.frontmatter ?? {};
function providerId(value: unknown) {
    if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/u.test(value.trim()))) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}
function seasonNumber(fm: Fields, path: string) {
    const {seasonNumber: season} = tvIdentity(fm, path);
    return fm.Season !== undefined && season !== null && consistentTvNumbers(fm, path, season) ? season : null;
}
export class BookArtUnavailable extends Error {}
function requireArtworkOwner(pin: ReturnType<typeof pinnedGoogleBook>): void {
    if (pin.kind === 'google') throw new BookArtUnavailable('Library doesn’t download covers for Google Books volumes. Your current artwork is unchanged.');
    if (pin.kind === 'invalid') throw new BookArtUnavailable('The saved book source is invalid or conflicting. Check Properties before choosing a cover.');
}
export function checkBookArtwork(fm: Fields): void {requireArtworkOwner(pinnedGoogleBook(fm));}
const bookSource = (file: TFile, fm: Fields) => ({
    pin: pinnedGoogleBook(fm),
    key: stringValue(fm['Open Library Key'] ?? ''), google: stringValue(fm['Google Books ID'] ?? ''),
    title: stringValue(fm.Title ?? '') || file.basename, author: stringValue(fm.Author ?? ''),
});
function linkedShow(app: App, file: TFile, fm: Fields) {
    const link = scopedTvLink(fm.Show);
    if (!link) return null;
    return link.includes('/') ? app.vault.getFileByPath(link + '.md') : app.metadataCache.getFirstLinkpathDest(link, file.path);
}

/** A retained action can outlive the note's kind, even when both providers use the same ID. */
function matchesTitle(kind: string, fm: Fields, path: string) {
    if (kind === 'tv-show') {
        const tv = tvNoteKind(fm, path);
        return (!tv || tv === kind) && fm.Season === undefined && [fm.Type, fm.type].every(value =>
            value == null || typeof value === 'string' && /^(?:tv|tv-show)?$/iu.test(value.trim()));
    }
    return (kind === 'movie' || kind === 'game' || kind === 'book') && matchesRetainedWriteKind(fm, kind);
}

/** The metadata-only identity is also used to detect drift against the captured note. */
export function artIdentity(app: App, file: TFile, kind: string, fm = cached(app, file)): {id: number; season?: number} | null {
    if (kind === 'tv-season') {
        const show = linkedShow(app, file, fm);
        const id = show && providerId(cached(app, show).tmdb_id), season = seasonNumber(fm, file.path);
        return id && season !== null ? {id, season} : null;
    }
    const id = providerId(kind === 'game' ? fm['IGDB ID'] : fm.tmdb_id);
    return id ? {id} : null;
}

class ArtSourceChanged extends AttachmentChanged {
    constructor(path: string, cause?: unknown) {
        super(path, cause);
        this.message = 'The artwork source changed or is unavailable. Reopen the note and choose again.';
    }
}

/** The sole extra note a season may read is its positively identified, linked Show.
 * Never discover parents by scanning a folder or following the Show's own links. */
function seasonParent(note: AttachmentNote, read: () => MediaFolderRevision) {
    const {app, file, fm, path} = note, {vault} = app;
    const scope = captureTvImportScope(vault, read), season = seasonNumber(fm, path);
    const guide = pinTvLogLocation(vault, scope, file);
    const show = linkedShow(app, file, fm);
    if (!show?.parent || show === file || season === null) throw new ArtSourceChanged(path);
    const parent = pinTvLogLocation(vault, scope, show), showPath = show.path;
    const directory = show.parent === scope.folder ? showPath.slice(0, -3) : show.parent.path;
    const named = sanitizeTvFileName(/^(.+) \(Season \d+\)$/iu.exec(file.basename)?.[1] ?? '');
    if (named && named !== show.basename && named !== seriesFileBase(show.basename)) throw new ArtSourceChanged(path);
    if (!path.startsWith(directory + '/') && !(named && show.parent === scope.folder && file.parent === scope.folder)) {
        throw new ArtSourceChanged(path);
    }
    const id = providerId(cached(app, show).tmdb_id), {mtime, ctime, size} = show.stat;
    if (!id) throw new ArtSourceChanged(path);
    const admitted = (fields: Fields) => isTitleCandidate({medium: 'tv', folderPath: scope.root}, show, fields)
        && providerId(fields.tmdb_id) === id;
    const belongs = (fields: Fields) => !isTrackingFrontmatter(fields) && tvLoggingKind(fields, path) === 'tv-season'
        && seasonNumber(fields, path) === season && fields.Show !== undefined
        && tvEpisodeLinks(fields.Series === true ? {Show: fields.Show} : fields, true,
            link => link === showPath.slice(0, -3) || link === show.basename && app.metadataCache.getFirstLinkpathDest(link, path) === show);
    const check = () => {
        scope.checkCurrent(); guide(); parent();
        if (show.stat.mtime !== mtime || show.stat.ctime !== ctime || show.stat.size !== size
            || !belongs(fm) || !belongs(cached(app, file)) || !admitted(cached(app, show))) throw new ArtSourceChanged(path);
    };
    return {source: {id, season}, check, async verify() {
        check();
        const source = await vault.adapter.read(showPath);
        check();
        if (source.includes('\uFFFD') || !admitted(splitMediaFrontmatter(source).fm)) throw new ArtSourceChanged(path);
    }};
}

/** Capture once before lazy loading. A retry retains this identity and the opening revision. */
export function captureArtLookup(note: AttachmentNote, kind: string, read?: () => MediaFolderRevision, active = () => true) {
    const {app, file, path} = note;
    const identify = (fm: Fields) => {
        if (!matchesTitle(kind, fm, path)) throw new ArtSourceChanged(path);
        return kind === 'book' ? bookSource(file, fm) : artIdentity(app, file, kind, fm);
    };
    const failure = (cause: unknown) => cause instanceof AttachmentChanged ? cause : new ArtSourceChanged(path, cause);
    try {
        note.check();
        // Only standalone fixtures omit the reader. A failed production read must refuse.
        const parent = kind === 'tv-season' ? seasonParent(note, read === undefined ? () => ({selection: undefined, revision: 0}) : read) : undefined;
        const source = parent?.source ?? identify(note.fm);
        const original = JSON.stringify(source);
        const check = () => {
            try {
                if (!active()) throw new ArtSourceChanged(path);
                note.check();
                if (parent) parent.check();
                else if (JSON.stringify(identify(cached(app, file))) !== original) throw new ArtSourceChanged(path);
            } catch (cause) {throw failure(cause);}
        };
        const verify = async () => {
            try {
                check();
                if (await app.vault.adapter.read(path) !== note.before) throw new ArtSourceChanged(path);
                check();
                if (parent) {await parent.verify(); check();}
            } catch (cause) {throw failure(cause);}
        };
        check();
        return {app, file, kind, source, check, verify};
    } catch (cause) {throw failure(cause);}
}
export type ArtLookup = ReturnType<typeof captureArtLookup>;

export function createArtSources(app: App, providers: ReturnType<typeof createProviders>): ArtSources {
    return {
        fetch: async raw => {
            const url = catalogImageUrl(raw);
            if (!url) throw new Error('Unsupported artwork source.');
            return (await requestUrl({url})).arrayBuffer;
        },
        async load(file, kind, role, lookup) {
            if (lookup.app !== app || lookup.file !== file || lookup.kind !== kind) throw new ArtSourceChanged(file.path);
            await lookup.verify();
            lookup.check();
            const identity = lookup.source;
            if (!identity) return [];
            if ('key' in identity) {
                requireArtworkOwner(identity.pin);
                const {key, title, author} = identity;
                let covers: number[] = [];
                if (/^\/(?:works\/OL\d+W|books\/OL\d+M)$/u.test(key)) {
                    try {
                        const book = await providers.openLibrary.document(key);
                        if (book.key === key && Array.isArray(book.covers)) covers = book.covers;
                    } catch (error) {
                        // Avoid a second lookup when the queue is full or the provider has closed.
                        const code = (error as {code?: string} | null)?.code;
                        if (code === 'rate-limit' || code === 'disposed') {
                            await lookup.verify();
                            lookup.check();
                            throw error;
                        }
                    }
                    await lookup.verify();
                    lookup.check();
                }
                const options = bookArt(covers);
                if (options.length) return options;
                const found = await providers.openLibrary.searchCovers(title, author);
                await lookup.verify();
                lookup.check();
                return bookArt(found);
            }
            try {
                if (kind === 'game') {const art = await providers.igdb.art(identity.id); return igdbArt(art.cover, art.artworks);}
                return tmdbArt(await providers.tmdb.images(kind === 'movie' ? 'movie' : 'tv', identity.id, identity.season), role);
            } catch (error) {
                if ((error as {code?: string}).code === 'credentials') throw new Error(kind === 'game' ? 'IGDB isn’t set up in Library’s settings' : 'TMDB isn’t set up in Library’s settings');
                throw error;
            }
        },
    };
}
