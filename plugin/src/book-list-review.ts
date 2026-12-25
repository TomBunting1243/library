import type {App} from 'obsidian';
import type {MediaRow} from './lens-index';
import {captureBookFolderScope, checkCurrentBookFolder} from './book-folder-scope';
import {scanScopedBooks} from './book-folder-scan';
import type {MediaFolderRevision} from './media-folders';
import type {CreationRequest} from './media-creation';
import {stringValue} from './lens';

export type BookListReview = Awaited<ReturnType<typeof reviewBooksForList>>;

export async function reviewBooksForList(app: App, readSelection: () => MediaFolderRevision, active: () => boolean, finding = active) {
    const scope = captureBookFolderScope(app.vault, readSelection);
    const check = () => {
        if (!active()) throw new Error('Library: Add from a list is unavailable');
        checkCurrentBookFolder(app.vault, scope);
    };
    const scanned = await scanScopedBooks(app.vault, scope, () => {
        if (!finding()) throw new Error('Library: Add from a list is closed');
        check();
    });
    const originals = new Map(scanned.rows.map(({file, path, text}) => [file, {file, path, text}]));
    const rows: MediaRow[] = scanned.rows.map(({file, frontmatter}) => ({
        file, frontmatter, title: stringValue(frontmatter.Title ?? file.basename),
        year: stringValue(frontmatter['Publish Year'] ?? '').slice(0, 4), status: frontmatter.Status,
    }));
    return {
        scope, active, check, rows, originals,
        async add(requests: readonly Record<string, unknown>[], label: string, beforeCreate: () => void) {
            beforeCreate();
            if (!requests.length || requests.length > 50) throw new Error('Library: add between 1 and 50 titles');
            const {MediaCreationWriter} = await import('./media-creation');
            beforeCreate();
            const writer = new MediaCreationWriter(app, 'book', 'production', active, undefined, undefined, scope);
            const docs = await Promise.all(requests.map(request => writer.prepare({...request, medium: 'book'} as CreationRequest)));
            const beforeUndo = () => {if (!active()) throw new Error('Library: session Undo is unavailable');};
            const receipt = await writer.commit(docs, label, {silent: true, captureCreatedFiles: true, beforeCreate, beforeUndo});
            // Own the actual creation handles and prepared bytes, never files re-resolved after Save.
            const files = receipt.createdFiles;
            if (!files || files.length !== docs.length) throw new Error('Library: could not confirm every Book in the list');
            const images = docs.map(({path, content}, i) => ({file: files[i], path, text: receipt.createdTexts?.[i] ?? content}));
            const undo = () => writer.undo(receipt.id, beforeUndo);
            return {files, images, undo, preflightPosters: () => writer.preflightCreationPosters(receipt.id), rollback: () => writer.undo(receipt.id)};
        },
    };
}
