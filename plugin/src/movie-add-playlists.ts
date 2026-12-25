import {editorsAgree, UNSAVED_EDITOR} from './editor-write-guard';
import {assertPlaylistSource, playlistDirectory, playlistSourceIssue} from './playlist-source';
import {TFile, TFolder, type App} from 'obsidian';
import {parseDocument, stringify} from 'yaml';
import {splitMediaFrontmatter} from './media-frontmatter';
import {checkCurrentMovieScope, pathKey, protectedMediaFolderPath, validComponent, type MovieCreationScope} from './media-folders';
import {isResearchRunPath} from './tracking-fence';
import {isLegacyAwardsPath, playlistTarget, playlistDestinationRole, requireMembershipText} from './playlist-target';

type Choice = {label: string; value: string};
type Offered = {choice: Choice; file: TFile; path: string; stamp: TFile['stat']};
type Snapshot = {folder: TFolder | null; offered: Map<string, Offered>};

const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const changed = () => new Error('Library: a selected playlist changed; reopen Movie Add');
const playlistYaml = {
    parseYaml(text: string): unknown {
        const doc = parseDocument(text);
        if (doc.errors.length || doc.warnings.length) throw changed();
        return doc.toJS();
    },
    stringifyYaml: stringify,
};

const isMembership = (fm?: Record<string, unknown>) => playlistDestinationRole(fm, 'movie');

function safePath(path: string): boolean {
    return !/[[\]#^]|%[\da-f]{2}/iu.test(path)
        && !isResearchRunPath(path)
        && !isLegacyAwardsPath(path) && path.split('/').every(part => validComponent(part) && pathKey(part) !== 'resume_session.md');
}

/** Use exact vault handles and refuse case or Unicode-equivalent siblings. */
function childrenByPath(folder: TFolder) {
    const children = new Map<string, TFolder['children'][number] | null>();
    for (const child of folder.children) {
        const key = pathKey(child.path);
        children.set(key, children.has(key) ? null : child);
    }
    return children;
}

export type MoviePlaylistChoices = ReturnType<typeof createMoviePlaylistChoices>;
export type MoviePlaylistGuard = (() => void) & {
    verifyBytes?: () => Promise<void>;
    resolveAuthored?: (link: string, from: string) => string | undefined;
};
const owners = new WeakMap<MoviePlaylistChoices, MovieCreationScope>();

/** Do not let another sheet's folder or a caller-supplied review function authorize creation. */
export function requireMoviePlaylistChoices(choices: MoviePlaylistChoices | undefined, scope: MovieCreationScope) {
    if (!choices || owners.get(choices) !== scope) throw changed();
    return choices;
}

/** One Movie sheet owns the choices and can review only those exact links. */
export function createMoviePlaylistChoices(app: App, scope: MovieCreationScope, check: () => void) {
    const {vault, metadataCache} = app;
    const folderPath = playlistDirectory('movie', scope.path);
    const folderKey = pathKey(folderPath);
    let snapshot: Snapshot | undefined;

    function eligible(file: TFile) {
        const fm = metadataCache.getFileCache(file)?.frontmatter;
        return fm && isMembership(fm) && !playlistSourceIssue({medium: 'movie', root: scope.path, path: file.path, fm});
    }

    function checkScope() {
        check();
        checkCurrentMovieScope(vault, scope);
    }

    function currentFolder(): TFolder | null {
        if (!safePath(folderPath) || protectedMediaFolderPath(folderPath, vault.configDir)) return null;
        const folder = vault.getFolderByPath(folderPath);
        if (!(folder instanceof TFolder) || folder.path !== folderPath || folder.parent !== scope.folder) return null;
        const matches = scope.folder.children.filter(child => pathKey(child.path) === folderKey);
        return matches.length === 1 && matches[0] === folder ? folder : null;
    }

    function currentFile(folder: TFolder, file: TFile, path: string, children: ReturnType<typeof childrenByPath>): boolean {
        return file.path === path && file.parent === folder && file.extension === 'md'
            && file.name === file.basename + '.md' && path === folderPath + '/' + file.name
            && children.get(pathKey(path)) === file && vault.getFileByPath(path) === file;
    }

    function choices(): Choice[] {
        checkScope();
        if (!snapshot) {
            const folder = currentFolder();
            const offered = new Map<string, Offered>();
            if (folder) {
                const children = childrenByPath(folder);
                const files = folder.children.filter((child): child is TFile => child instanceof TFile);
                for (const file of files.sort((a, b) => a.basename.localeCompare(b.basename))) {
                    const {path, basename} = file;
                    // A literal .md suffix on the extensionless target would be stripped by membership readers.
                    if (!safePath(path) || !validComponent(basename) || /\.md$/iu.test(basename)
                        || !currentFile(folder, file, path, children)
                        || !eligible(file)) continue;
                    const choice = {label: basename, value: `[[${path.slice(0, -3)}|${basename}]]`};
                    offered.set(choice.value, {choice, file, path, stamp: {...file.stat}});
                }
            }
            snapshot = {folder, offered};
        }
        return [...snapshot.offered.values()].map(({choice}) => ({...choice}));
    }

    async function review(links: readonly string[]): Promise<MoviePlaylistGuard> {
        checkScope();
        if (!links.length) return checkScope;
        const folder = snapshot?.folder;
        if (!folder) throw changed();
        const selected = [...new Set(links)].map(link => {
            const match = snapshot?.offered.get(link);
            if (!match) throw changed();
            return match;
        });
        // Keep the first byte-checked review for subsequent synchronous guards, including
        // the time between fetching an optional poster and creating its attachment.
        const reviewed = new Map<TFile, string>();
        // Only deduplicate existing links here. Discovery and permission always use pinned handles.
        const selectedFiles = new Map(selected.map(({file, path}) => [file, path.slice(0, -3)]));
        const resolveAuthored = (link: string, from: string) => {
            requireMembershipText(link);
            const file = link.trim() ? playlistTarget(app, link.trim(), from) : null;
            return file ? selectedFiles.get(file) : undefined;
        };
        const guard = () => {
            checkScope();
            if (currentFolder() !== folder) throw changed();
            const children = childrenByPath(folder);
            for (const {file, path, stamp} of selected) {
                const {mtime, ctime, size} = file.stat;
                if (!currentFile(folder, file, path, children)
                    || mtime !== stamp.mtime || ctime !== stamp.ctime || size !== stamp.size
                    || !eligible(file)) throw changed();
                const text = reviewed.get(file);
                if (text !== undefined && !editorsAgree(app,file,text)) throw Error(UNSAVED_EDITOR);
            }
        };

        // A sync write may reach disk before Obsidian updates either its cache or its file stamps.
        const verifyBytes = async () => {
            guard();
            const bytes = await Promise.all(selected.map(({file}) => vault.readBinary(file)));
            guard();
            // The first read may already be stale while a later file is still being read.
            // Ask the adapter only after the entire read set has completed.
            const stats = await Promise.all(selected.map(({path}) => vault.adapter.stat(path))).catch(() => { throw changed(); });
            guard();
            for (const [index, {stamp}] of selected.entries()) {
                const stat = stats[index];
                if (!stat || stat.type !== 'file' || stat.mtime !== stamp.mtime
                    || stat.ctime !== stamp.ctime || stat.size !== stamp.size) throw changed();
            }
            for (const [index, source] of bytes.entries()) {
                const {file, path} = selected[index];
                let text: string, fm: Record<string, unknown>;
                try {
                    text = decoder.decode(source);
                    fm = splitMediaFrontmatter(text, playlistYaml).fm;
                    if (!isMembership(fm)) throw changed();
                } catch {
                    // A selected note no longer contains readable playlist frontmatter.
                    throw changed();
                }
                assertPlaylistSource({medium: 'movie', root: scope.path, path, fm, text, app, file});
                const prior = reviewed.get(file);
                if (prior !== undefined && prior !== text) throw changed();
                if (!editorsAgree(app,file,text)) throw Error(UNSAVED_EDITOR);
                reviewed.set(file,text);
            }
            guard();
        };
        await verifyBytes();
        guard();
        return Object.assign(guard, {verifyBytes, resolveAuthored});
    }

    const sheet = Object.freeze({choices, review});
    owners.set(sheet, scope);
    return sheet;
}
