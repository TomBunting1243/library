import type {App, TFile} from 'obsidian';
import {gameFileStamp, scopedGameFiles, type GameFileStamp} from './game-folder-file';
import {isScopedGameNote, scopedGameProviderId} from './game-note-eligibility';
import {checkCurrentGameScope, type GameCreationScope} from './media-folders';
import type {CreationRequest} from './media-creation';
import {splitMediaFrontmatter} from './media-frontmatter';
import {parseMediaLink} from './media-lens-schemas';
import {resolveFrontmatter} from './props';
import {libraryMatch, type ListLocalMatches} from './list-add';
import type {MediaRow} from './lens-index';
import {stringValue} from './lens';
import {undoToast} from './undo-toast';

export interface GameListAccess {scope: GameCreationScope; active: () => boolean;}
export type GameListReview = Awaited<ReturnType<typeof reviewGamesForList>>;

/** The rendered review and writer share the original folder and exact Game collection. */
export async function reviewGamesForList(app: App, {scope, active}: GameListAccess, finding: () => boolean) {
    const {vault} = app, files = scopedGameFiles(vault, scope);
    const changed = () => new Error('Library: Games folder contents changed · find titles again');
    const unavailable = () => new Error('Library: Add from a list is closed');
    const check = () => {
        if (!active()) throw unavailable();
        checkCurrentGameScope(vault, scope);
    };
    const members = () => vault.getMarkdownFiles().filter(files.admitted);
    const originals = new Map<TFile, {stamp: GameFileStamp; text: string}>();
    const checkOriginals = () => {
        check();
        for (const [file, {stamp}] of originals) files.checkStamp(file, stamp, changed);
    };
    const checkCollection = (exclude: ReadonlySet<TFile> = new Set()) => {
        checkOriginals();
        const present = members().filter(file => !exclude.has(file));
        if (present.length !== originals.size || present.some(file => !originals.has(file))) throw changed();
    };
    check();
    const captured = members().map(file => ({file, stamp: gameFileStamp(file)}));
    const rows: MediaRow[] = [];
    for (const {file, stamp} of captured) {
        if (!finding()) throw unavailable();
        check();
        files.checkStamp(file, stamp, changed);
        const text = await files.read({file, path: stamp.path});
        files.checkStamp(file, stamp, changed);
        originals.set(file, {stamp, text});
        if (!/^\uFEFF?---\r?\n/u.test(text) || /^\uFEFF?---\r?\n---(?:\r?\n|$)/u.test(text)) continue;
        const frontmatter = resolveFrontmatter(splitMediaFrontmatter(text).fm);
        if (!isScopedGameNote(frontmatter, scope.path)) continue;
        rows.push({file, frontmatter, title: stringValue(frontmatter.Title ?? file.basename),
            year: stringValue(frontmatter['Release Year'] ?? frontmatter['Release Date'] ?? '').slice(0, 4),
            status: frontmatter.Status});
    }
    checkCollection();
    const unique = (matches: MediaRow[]) => matches.length === 1 ? matches[0] : null;
    const matches: ListLocalMatches = {
        entry(entry) {
            if (!entry.link) return libraryMatch(entry, rows);
            const {medium, source, id} = entry.link;
            if (medium !== 'game') return null;
            if (source === 'igdb') return unique(rows.filter(row =>
                parseMediaLink(row.frontmatter['IGDB URL'])?.id.toLowerCase() === id.toLowerCase()));
            if (source === 'steam') return unique(rows.filter(row => {
                const apps = row.frontmatter['Steam App IDs'];
                return (Array.isArray(apps) ? apps as unknown[] : [apps]).some(appId => stringValue(appId) === id);
            }));
            return null;
        },
        candidate(item) {
            const id = scopedGameProviderId(item.id);
            return id ? unique(rows.filter(row => scopedGameProviderId(row.frontmatter['IGDB ID']) === id)) : null;
        },
    };

    async function verifyBytes(viewActive: () => boolean, exclude?: ReadonlySet<TFile>) {
        checkCollection(exclude);
        for (const [file, {stamp, text}] of originals) {
            if (!viewActive()) throw unavailable();
            check();
            if (await files.read({file, path: stamp.path}) !== text) throw changed();
        }
        if (!viewActive()) throw unavailable();
        checkCollection(exclude);
    }

    async function add(requests: readonly Record<string, unknown>[], label: string, viewActive: () => boolean) {
        if (!requests.length || requests.length > 50) throw new Error('Library: add between 1 and 50 titles');
        const {MediaCreationWriter} = await import('./media-creation');
        const writer = new MediaCreationWriter(app, 'game', 'production', active, undefined, undefined, undefined, scope);
        const docs = await Promise.all(requests.map(request => writer.prepare({...request, medium: 'game'} as CreationRequest)));
        await verifyBytes(viewActive);
        let began = false;
        const beforeCreate = () => {
            if (!viewActive()) throw unavailable();
            // The Game queue checks collection membership after the first creation using
            // only its acknowledged handles as exclusions.
            if (began) checkOriginals(); else checkCollection();
            began = true;
        };
        const beforeUndo = () => {if (!active()) throw new Error('Library: session Undo is unavailable');};
        const receipt = await writer.commit(docs, label, {silent: true, captureCreatedFiles: true, beforeCreate, beforeUndo});
        const created = receipt.createdFiles ?? [];
        const undo = () => writer.undo(receipt.id, beforeUndo);
        try {
            if (created.length !== docs.length) throw new Error('Library: could not confirm every Game in the list');
            await verifyBytes(viewActive, new Set(created));
        } catch (error) {
            try {await writer.undo(receipt.id);}
            catch (cause) {
                const message = 'Library: Games partly added · check ' + docs.map(doc => doc.path).join(', ');
                if (active()) undoToast(message, undo, 'Undo', {active});
                throw new AggregateError([error, cause], message);
            }
            throw error;
        }
        return {files: created, undo, preflightPosters: () => writer.preflightCreationPosters(receipt.id)};
    }
    return {active, check, rows, matches, add};
}
