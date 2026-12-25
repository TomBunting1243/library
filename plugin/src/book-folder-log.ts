import {logPulseFor} from './log-saved-pulse';
import {reconcileMarkdownGrade} from './markdown-grade';
import type {App, TFile} from 'obsidian';
import {isScopedBookNote, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import {openBookFolderNote, readBookCandidateFrontmatter} from './book-folder-replacement';
import {stringValue} from './lens';
import type {MediaCreationWriter} from './media-creation';
import type {MediaFolderRevision} from './media-folders';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {keepBom, withoutBom} from './note-bom';
import {resolveFrontmatter} from './props';
import {undoToast} from './undo-toast';

export interface BookFolderLogOptions {readSelection: () => MediaFolderRevision; alive: () => boolean;}
type BookChange = Parameters<MediaCreationWriter['bookChange']>[2];

/** Bind a reading sheet to the original Book bytes, even if its folder setting later returns to the same path. */
export async function openBookFolderLog(app: App, file: TFile, path: string, scope: BookFolderScope, alive: () => boolean) {
    const {vault} = app;
    const {before, frontmatter: original, check, replace} = await openBookFolderNote(app, file, path, scope, alive);
    const frontmatter = resolveFrontmatter(original);
    const title = typeof frontmatter.Title === 'string' && frontmatter.Title.trim() ? frontmatter.Title.trim() : file.basename;

    const save = async (action: BookChange, label: string, today: string) => {
        const logged = logPulseFor();
        const change = structuredClone(action);
        check();
        const [writer, {providerIdentities}] = await Promise.all([
            import('./media-add-writer-core'), import('./media-creation-core'),
        ]);
        check();
        const text = withoutBom(before);
        // Typed transforms expect a canonical Type key. Support a resolved legacy spelling for the
        // computation while retaining the Book's original declaration when writing the result.
        const needsType = stringValue(original.Type ?? '').toLowerCase() !== 'book';
        const input = needsType ? preserveMediaFrontmatter(text, {...original, Type: 'book'}, splitMediaFrontmatter(text).body) : text;
        let changed = change.kind === 'progress' ? writer.updateBookProgress(input, change.draft, today)
            : change.kind === 'reread' ? writer.rereadBook(input, change.draft, today)
                : change.kind === 'edit-finish' ? writer.editBookFinish(input, change.draft, today)
                    : writer.completeBook(input, change.draft, today);
        if (needsType) {
            const {fm, body} = splitMediaFrontmatter(changed);
            for (const key of ['Type', 'type']) {
                if (Object.hasOwn(original, key)) fm[key] = original[key];
                else delete fm[key];
            }
            changed = preserveMediaFrontmatter(text, fm, body);
        }
        const after = keepBom(before, change.kind === 'progress' ? changed : reconcileMarkdownGrade(app, before, changed, change.kind === 'finish' && !!change.draft.grade));
        const ids = providerIdentities('book', resolveFrontmatter(readBookCandidateFrontmatter(after)));
        const verify = () => {
            if (!ids.length) return;
            // Match the typed writer's duplicate-provider guard within the selected collection.
            for (const peer of vault.getMarkdownFiles()) {
                if (peer === file || !isScopedBookPath(peer.path, scope)) continue;
                const fm = app.metadataCache.getFileCache(peer)?.frontmatter;
                if (fm && isScopedBookNote(fm) && providerIdentities('book', resolveFrontmatter(fm)).some(id => ids.includes(id))) {
                    throw new Error('Library: provider item already exists · open it');
                }
            }
        };
        const undo = await replace(after, verify);
        if (after !== before && alive()) {
            const receipt = undoToast(label, undo, 'Undo', {active: alive});
            if (change.kind !== 'edit-finish') logged(receipt);
        }
        return {undo};
    };
    return {before, frontmatter, title, check, save};
}
