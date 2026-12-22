import {PageUndoFailure} from './undo-feedback';
import {reserveCreationPaths} from './creation-lease';
import {confirmAction} from './confirm-action';
import {hasHubAlias, HOME_PATH, isHubContent} from './hub-ownership';
import {parseHubInput} from './hub-input';
import {inspectMarkdown} from './markdown-regions';
import {splitMediaFrontmatter} from './media-frontmatter';
import {moveToTrash} from './trash';
import {MarkdownView, Notice, type App, type TFile} from 'obsidian';
import {undoNotice} from './production-edits';

export type LibraryPage = 'Reviews' | 'Margins' | number;
const views: Record<Exclude<LibraryPage, number>, string> = {Reviews: 'library-reviews', Margins: 'library-margins'};
export const libraryPageBytes = (page: LibraryPage): string => `---\ncssclasses:\n  - folio-page\n  - folio-hub\n  - NoProps\n  - max\n---\n\n\`\`\`library\nview ${typeof page === 'number' ? `library-wrap ${JSON.stringify({year: page})}` : `${views[page]} {}`}\n\`\`\`\n`;
const pending = new WeakMap<App, Map<string, Promise<TFile | null>>>();

function pageUndo(app: App, file: TFile, path: string, content: string): () => Promise<void> {
    const {mtime, ctime, size} = file.stat;
    const changed = () => new Error('Newer edits prevent Undo');
    const verify = () => {
        if (file.path !== path || app.vault.getFileByPath(path) !== file ||
            file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size) throw changed();
    };
    return async () => {
        verify();
        const bytes = new Uint8Array(await app.vault.readBinary(file));
        const expected = new TextEncoder().encode(content);
        if (bytes.length !== expected.length || bytes.some((byte, i) => byte !== expected[i])) throw changed();
        // Disk can lag a background editor. Check all panes before starting trash without another await.
        app.workspace.iterateAllLeaves(({view}) => {
            if (!(view instanceof MarkdownView) || view.file !== file || view.getMode() === 'preview') return;
            if (view.getMode() !== 'source' || view.editor.getValue() !== content || view.getViewData() !== content) throw changed();
        });
        verify();
        try {await moveToTrash(app, file);}
        catch (error) {throw new PageUndoFailure(path, error);}
    };
}

export function matchesLibraryPage(text: string, page: LibraryPage): boolean {
    try {
        let body = text.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
        if (/^---[ \t]*\n/u.test(body)) {
            const parsed = splitMediaFrontmatter(body);
            if (Object.keys(parsed.fm).some(key => /^(?:type|status|media type|playlist kind|jack_preview_of)$/iu.test(key))
                || [parsed.fm.tags].flat().some(tag => typeof tag === 'string' && /^#?type\//iu.test(tag.trim()))) return false;
            body = parsed.body;
        }
        let count = 0, matched = false;
        inspectMarkdown(body, (line, start, hidden) => {
            if (hidden || line !== '```library') return;
            count++;
            const view = /^```library\nview (?:Resources\/Views\/)?([\w-]+)(?:\/view\.js)?(?:[ \t]+([^\n]*))?\n```(?=\n|$)/u.exec(body.slice(start));
            if (!view || view[1] !== (typeof page === 'number' ? 'library-wrap' : views[page])) return;
            const args = parseHubInput(view[2] || '{}');
            matched = !!args && typeof args === 'object' && !Array.isArray(args)
                && (typeof page !== 'number' || ('year' in args && args.year === page));
        }, {standaloneDollar:true, standaloneDetailsClose:true});
        return count === 1 && matched;
    } catch {return false;}
}

async function createPage(app: App, name: string, path: string, page: LibraryPage): Promise<TFile | null> {
    const {vault} = app;
    const home = vault.getFileByPath(HOME_PATH);
    const verified = async () => home && isHubContent(HOME_PATH, await vault.read(home))
        && home.path === HOME_PATH && vault.getFileByPath(HOME_PATH) === home;
    if (!await verified()) {
        new Notice('Open or create Library Home before adding this page.');
        return null;
    }
    if (!await confirmAction(app, {title: `Create ${name}?`, body: `Library will create ${path} and open it.`, cta: 'Create page'})) return null;
    const bytes = libraryPageBytes(page);
    let created: TFile;
    const release = await reserveCreationPaths(app, [path]);
    try {
        const occupied = await vault.adapter.exists(path);
        if (!await verified()) return null;
        const existing = vault.getFileByPath(path);
        if (existing) return existing;
        if (occupied || vault.getAbstractFileByPath(path) || hasHubAlias(vault.getAllLoadedFiles?.() ?? vault.getMarkdownFiles(), path)) {
            new Notice(`Another note already uses this path. ${path}`);
            return null;
        }
        try {created = await vault.create(path, bytes);}
        catch (error) {
            const winner = vault.getFileByPath(path);
            if (winner) return winner;
            throw error;
        }
    } finally {void release();}
    if (await vault.adapter.read(path) !== bytes || created.path !== path || vault.getFileByPath(path) !== created) {
        new Notice(`Check ${path}. The new page changed before it could be verified.`);
        return null;
    }
    undoNotice(`${name} page added`, pageUndo(app, created, path, bytes));
    return created;
}

/** Concurrent taps share the same confirmation and create. */
export async function openLibraryPage(app: App, page: LibraryPage, event: MouseEvent | KeyboardEvent): Promise<void> {
    if (typeof page !== 'number' && !Object.hasOwn(views, page)) return;
    if (typeof page === 'number' && (!Number.isInteger(page) || page < 1 || page > 9999)) throw new Error('Library: invalid year');
    const name = typeof page === 'number' ? `Your ${page}` : page;
    const path = HOME_PATH.slice(0, HOME_PATH.lastIndexOf('/') + 1) + name + '.md';
    try {
        let file = app.vault.getFileByPath(path);
        if (!file) {
            let tasks = pending.get(app);
            if (!tasks) pending.set(app, tasks = new Map<string, Promise<TFile | null>>());
            const task = tasks.get(path) ?? createPage(app, name, path, page);
            tasks.set(path, task);
            try {file = await task;} finally {if (tasks.get(path) === task) tasks.delete(path);}
        }
        if (!file) return;
        if (!matchesLibraryPage(await app.vault.read(file), page) || file.path !== path || app.vault.getFileByPath(path) !== file
            || hasHubAlias(app.vault.getAllLoadedFiles?.() ?? app.vault.getMarkdownFiles(), path)) {
            new Notice(`Another note already uses this path. ${path}`);
            return;
        }
        await app.workspace.getLeaf(event.metaKey || event.ctrlKey).openFile(file);
    } catch {new Notice(`Couldn’t verify ${path}. Check the page before trying again.`);}
}
