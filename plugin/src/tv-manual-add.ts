import {TFile, TFolder, type App} from 'obsidian';
import {conflictsWithTvTitle, createTvImportWriter, nextTvQueuePosition, type TvImportResult} from './list-add-tv';
import {pathKey, validComponent} from './media-folders';
import {splitMediaFrontmatter} from './media-frontmatter';
import {tvImportSeriesIdentity, type TvImportScope} from './tv-import-scope';
import {sanitizeTvFileName, seriesFileBase} from './tv-render';
import {TV_CYCLE, tvToday} from './tv-writer-core';

const pending = new WeakSet<TFolder>();
const changed = () => new Error('Library: the TV folder changed during matching · try again');
const occupied = (path: string) => new Error('Library: a TV note or folder already uses this name · ' + path);

/** No provider work, file enumeration or folder creation while the title is being entered. */
export function planManualTv(app: App, scope: TvImportScope, active: () => boolean, input: string, destination: string) {
    if (!active()) throw new Error('Library: Add Media closed');
    scope.checkCurrent();
    const status = TV_CYCLE.find(value => value === destination);
    if (!status) throw new Error('Use TMDB to finish a show and confirm its rating and date.');
    const title = input.trim();
    const name = sanitizeTvFileName(title).normalize('NFC');
    const folder = `${scope.root}/${name}`, path = folder + '.md', canonical = `${folder}/${name}.md`;
    // Both the filename and its future season folder must be usable, including in a Show wikilink.
    if (!seriesFileBase(title) || !validComponent(name) || /\.md$/iu.test(name)
        || /[\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(title) || /[#^[\]|]/u.test(folder)
        || !scope.contains(path) || !scope.contains(canonical) || / - S\d{2}E\d{2}/u.test(name)
        || !tvImportSeriesIdentity({Type: 'tv', Series: true}, path)) {
        throw new Error('Choose a title that can be used as a TV series note name.');
    }

    const {vault} = app;
    const names = new Set([pathKey(folder), pathKey(path)]);
    function members(created?: TFile) {
        const files: TFile[] = [];
        const walk = (parent: TFolder) => {
            for (const entry of parent.children) {
                if (entry === created) continue;
                if (names.has(pathKey(entry.path))) throw occupied(entry.path);
                if (!scope.contains(entry.path)) continue;
                if (entry.parent !== parent || entry.path !== parent.path + '/' + entry.name
                    || vault.getAbstractFileByPath(entry.path) !== entry) throw changed();
                if (entry instanceof TFolder) walk(entry);
                else if (entry instanceof TFile && entry.extension === 'md') files.push(entry);
            }
        };
        walk(scope.folder);
        for (const target of [folder, canonical, path]) {
            const entry = vault.getAbstractFileByPath(target);
            if (entry && entry !== created) throw occupied(target);
        }
        return files;
    }

    async function save(): Promise<TvImportResult> {
        const writer = createTvImportWriter(app, active, scope);
        let acquired = false;
        try {
            writer.checkCurrent();
            if (pending.has(scope.folder)) throw new Error('Library: another TV save is in progress');
            pending.add(scope.folder);
            acquired = true;
            const originals = new Map(members().map(file => [file, {path: file.path, parent: file.parent, ...file.stat}]));
            const verifyFile = (file: TFile) => {
                const original = originals.get(file);
                if (!original || original.path !== file.path || original.parent !== file.parent || vault.getFileByPath(file.path) !== file
                    || original.mtime !== file.stat.mtime || original.ctime !== file.stat.ctime || original.size !== file.stat.size) throw changed();
                let parent = original.parent;
                let expected = original.path.slice(0, original.path.lastIndexOf('/'));
                while (parent !== scope.folder) {
                    if (!parent || parent.path !== expected || vault.getFolderByPath(expected) !== parent) throw changed();
                    expected = expected.slice(0, expected.lastIndexOf('/'));
                    parent = parent.parent;
                }
                if (expected !== scope.root) throw changed();
            };
            const verify = (created?: TFile) => {
                writer.checkCurrent();
                const latest = members(created);
                if (latest.length !== originals.size) throw changed();
                latest.forEach(verifyFile);
                if (created) writer.checkCreated(created, path);
            };
            const rows = [];
            for (const [file, original] of originals) {
                writer.checkCurrent();
                verifyFile(file);
                const before = await writer.read(file, original.path);
                writer.checkCurrent();
                verifyFile(file);
                if (!/^\uFEFF?---(?:\r?\n|$)/u.test(before)) continue;
                const {fm} = splitMediaFrontmatter(before);
                if (!tvImportSeriesIdentity(fm, original.path)) continue;
                if (conflictsWithTvTitle({file, fm}, name)) throw occupied(original.path);
                rows.push({fm});
            }
            // The adapter can see a case or normalization variant before the vault has indexed it.
            const checkDisk = async (created?: TFile) => {
                const children = await vault.adapter.list(scope.root);
                writer.checkCurrent();
                for (const location of [...children.files, ...children.folders]) {
                    if ((!created || location !== path) && names.has(pathKey(location))) throw occupied(location);
                }
            };
            await checkDisk();
            verify();
            const position = status === 'Queue' ? nextTvQueuePosition(rows) : undefined;
            if (position !== undefined && !Number.isSafeInteger(position)) throw new Error('Library: TV queue positions need review');
            const text = ['---', 'Type: tv', 'Series: true', 'Title: ' + JSON.stringify(title), 'Status: ' + status,
                'Date Added: ' + JSON.stringify(tvToday()), ...(position === undefined ? [] : ['Queue Position: ' + String(position)]), '---', ''].join('\n');
            const file = await writer.create(path, text, {parent: scope.folder, verify});
            verify(file);
            await checkDisk(file);
            await writer.verifyCommit();
            verify(file);
            return {files: [file], failures: [], undo: writer.undo};
        } catch (error) {
            let message = error instanceof Error && error.message.startsWith('Library:') ? error.message : 'Check the TV folder and note properties · ' + path;
            try {await writer.rollback();}
            catch {message += ' · could not confirm restoration, check ' + path;}
            return {files: [], failures: [{message}], undo: writer.undo, hasPartialWrites: writer.hasPartialWrites()};
        } finally {
            if (acquired) pending.delete(scope.folder);
        }
    }

    // The queued action owns one confirmation and one receipt, even if handed off twice.
    let receipt: Promise<TvImportResult> | undefined;
    return {title, path, status, run: () => receipt ??= save()};
}
