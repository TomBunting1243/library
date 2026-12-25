import {RetainedPoster} from './undo-feedback';
import {moveToTrash} from './trash';
import {normalizePath, type App, type TFile, type TFolder} from 'obsidian';
import {pathKey, validComponent} from './media-folders';
import {splitMediaFrontmatter} from './media-frontmatter';
import {ProductionEdits} from './production-edits';

export class AttachmentChanged extends Error {
    constructor(path: string, cause?: unknown) {super('Couldn’t save the image. Check ' + path + '. Reopen the note before saving again.', {cause});}
}

/** Capture the session, handle, folder revision and exact text before offering a choice.
 * Prepared Checkup actions already own their forward admission (including scoped Books). */
export async function captureAttachmentNote(app: App, file: TFile, choice?: {before: string; check?(): void; active?(): boolean}) {
    const {vault} = app, {path, parent} = file, directory = path.slice(0, path.lastIndexOf('/'));
    const session = ProductionEdits.sessionGuard(app), alive = () => session() && choice?.active?.() !== false;
    const forward = choice?.check ? undefined : ProductionEdits.forwardGuard(app, file);
    const owner = () => {
        if (!alive() || app.vault !== vault || file.path !== path || vault.getFileByPath(path) !== file
            || !parent || file.parent !== parent || parent.path !== directory || vault.getFolderByPath(directory) !== parent) {
            throw new AttachmentChanged(path);
        }
    };
    owner(); choice?.check?.();
    const before = await vault.adapter.read(path);
    const check = (source?: string) => {
        owner();
        choice?.check?.();
        try {forward?.(source);} catch (cause) {throw new AttachmentChanged(path, cause);}
    };
    check(before);
    if (before.includes('\uFFFD') || choice && choice.before !== before) throw new AttachmentChanged(path);
    const {fm} = splitMediaFrontmatter(before);
    return {app, file, path, before, fm, alive, owner, check};
}
export type AttachmentNote = Awaited<ReturnType<typeof captureAttachmentNote>>;

interface ImageReceipt {
    file: TFile;
    path: string;
    bytes: Uint8Array;
    stat: TFile['stat'];
}

function decoded(source: string): string {
    return source.replace(/(?:%[\da-f]{2})+/giu, part => {
        try {return decodeURIComponent(part);} catch {return part;}
    });
}

/** One save only. A path known before createBinary resolves is evidence to inspect, never ownership. */
export class AttachmentBatch {
    private folder?: TFolder;
    private madeFolder = false;
    private pending?: string;
    private readonly images: ImageReceipt[] = [];
    private readonly references: string;
    private published = false;
    private attemptedUndo = false;

    constructor(private readonly note: AttachmentNote, private readonly directory: string, private readonly currentPoster = false) {
        // Keep raw Markdown, decoded link destinations and semantic YAML values (including escapes).
        const original = note.before + '\n' + JSON.stringify(note.fm);
        this.references = pathKey(original + '\n' + decoded(original).replace(/\\([()[\]])/gu, '$1'));
    }

    private identity(image?: ImageReceipt): void {
        this.note.owner();
        const {vault} = this.note.app;
        if (this.currentPoster && this.note.file.parent?.children.some(child => pathKey(child.path) === pathKey(this.directory)
            && (child.path !== this.directory || (this.folder && child !== this.folder)))) throw new AttachmentChanged(this.directory);
        if (this.folder && (this.folder.path !== this.directory || vault.getFolderByPath(this.directory) !== this.folder)) {
            throw new AttachmentChanged(this.directory);
        }
        if (!image) return;
        const {file, path, stat} = image;
        if (file.path !== path || vault.getFileByPath(path) !== file || file.parent !== this.folder
            || file.stat.mtime !== stat.mtime || file.stat.ctime !== stat.ctime || file.stat.size !== stat.size
            || this.folder?.children.some(child => child !== file && pathKey(child.path) === pathKey(path))) {
            throw new AttachmentChanged(path);
        }
    }

    private async verifyImage(image: ImageReceipt): Promise<void> {
        this.identity(image);
        let bytes: Uint8Array;
        try {bytes = new Uint8Array(await this.note.app.vault.readBinary(image.file));}
        catch (cause) {throw new AttachmentChanged(image.path, cause);}
        this.identity(image);
        if (bytes.length !== image.bytes.length || !bytes.every((value, index) => value === image.bytes[index])) {
            throw new AttachmentChanged(image.path);
        }
    }

    /** Also used by prepared writers beside their own admission inside the note transform. */
    readonly checkImages = () => {
        this.identity();
        for (const image of this.images) this.identity(image);
    };

    readonly check = () => {this.note.check(); this.checkImages();};

    private async verifyText(expected: string): Promise<void> {
        this.identity();
        const {app, file, path} = this.note, {mtime, size} = file.stat;
        let current: string;
        try {current = await app.vault.adapter.read(path);}
        catch (cause) {throw new AttachmentChanged(path, cause);}
        this.identity();
        if (current !== expected || file.stat.mtime !== mtime || file.stat.size !== size) throw new AttachmentChanged(path);
    }

    async beforeWrite(): Promise<void> {
        this.check();
        for (const image of this.images) await this.verifyImage(image);
        await this.verifyText(this.note.before);
        this.check();
    }

    async create(data: ArrayBuffer, next: (existing: string[]) => string): Promise<string> {
        const {vault} = this.note.app;
        if (!data.byteLength) throw Error('Library: empty image download');
        const bytes = new Uint8Array(data.slice(0));
        this.check();
        await this.verifyText(this.note.before);
        this.check();
        if (!this.directory.split('/').every(validComponent)) throw new AttachmentChanged(this.directory);
        this.folder ??= vault.getFolderByPath(this.directory) ?? undefined;
        this.check();
        // An old embed, including one whose file is missing, still belongs to the original note.
        const names = this.folder?.children.map(child => child.name) ?? [];
        let name: string, path: string;
        for (;;) {
            name = next(names);
            path = this.directory + '/' + name;
            if (!validComponent(name) || normalizePath(path) !== path) throw new AttachmentChanged(path);
            if (!this.references.includes(pathKey(name))) break;
            names.push(name);
        }
        if (!this.folder) {
            this.pending = this.directory;
            this.folder = await vault.createFolder(this.directory);
            this.madeFolder = true;
            this.pending = undefined;
            this.check();
            await this.verifyText(this.note.before);
        }
        this.check();
        if (vault.getAbstractFileByPath(path) || this.folder.children.some(child => pathKey(child.path) === pathKey(path))) {
            throw new AttachmentChanged(path);
        }
        this.pending = path;
        const file = await vault.createBinary(path, data);
        const image = {file, path, bytes, stat: {...file.stat}};
        this.images.push(image);
        this.pending = undefined;
        this.check();
        await this.verifyImage(image);
        this.check();
        return name;
    }

    async confirm(after: string): Promise<void> {
        this.published = true;
        for (const image of this.images) await this.verifyImage(image);
        await this.verifyText(after);
        for (const image of this.images) this.identity(image);
    }

    private warning(cause: unknown): Error {
        const paths = [this.note.path, ...this.images.map(image => image.path)];
        if (this.pending) paths.push(this.pending);
        else if (!this.images.length) paths.push(this.directory);
        if (cause instanceof RetainedPoster) return cause;
        return Object.assign(new Error('Check ' + paths.join(' and ') + '. Reopen the note before saving again.', {cause}),
            {hasPartialWrites: true, uncertainPaths: paths});
    }

    // Other files can reference the new filename even before Obsidian indexes links.
    // Don’t open or scan those files to decide whether it is safe to trash the image.
    private checkExclusive(image: ImageReceipt): void {
        if (this.currentPoster && this.note.app.vault.getFiles().some(file => file !== this.note.file && file !== image.file)) {
            throw new RetainedPoster(this.note.path, image.path);
        }
    }

    private async cleanup(): Promise<void> {
        const {app, path, before} = this.note;
        while (this.images.length) {
            const image = this.images[0];
            await this.verifyImage(image);
            await this.verifyText(before);
            // The restored source may still be indexed as the new postimage. Check its actual
            // text above, and keep any file with another known inbound link. No other note reads.
            const {resolvedLinks, unresolvedLinks} = app.metadataCache;
            for (const source in resolvedLinks) {
                if (source !== path && resolvedLinks[source][image.path]) throw new AttachmentChanged(image.path);
            }
            for (const source in unresolvedLinks) {
                const links = unresolvedLinks[source];
                if (source !== path && (links[image.path] || links[image.file.name])) throw new AttachmentChanged(image.path);
            }
            this.identity(image);
            this.checkExclusive(image);
            await moveToTrash(app, image.file);
            this.identity();
            if (app.vault.getAbstractFileByPath(image.path) || app.vault.getFileByPath(image.file.path) === image.file) {
                throw new AttachmentChanged(image.path);
            }
            this.images.shift();
        }
    }

    async undo(restore?: () => Promise<void>): Promise<void> {
        try {
            if (this.attemptedUndo) throw new AttachmentChanged(this.note.path);
            this.attemptedUndo = true;
            this.note.owner();
            await restore?.();
            await this.cleanup();
            if (this.currentPoster && this.madeFolder && this.folder && !this.folder.children.length) {
                this.identity();
                await moveToTrash(this.note.app, this.folder);
                this.note.owner();
                if (this.note.app.vault.getAbstractFileByPath(this.directory)) throw new AttachmentChanged(this.directory);
            }
        } catch (cause) {throw this.warning(cause);}
    }

    async fail(error: unknown): Promise<never> {
        // Losing verification once is terminal. A later matching read cannot reclaim the asset.
        if (!this.images.length && !this.madeFolder && !this.pending) throw error;
        if (this.published || this.images.length && error instanceof AttachmentChanged
            || error instanceof AggregateError || error && typeof error === 'object' && 'hasPartialWrites' in error) {
            throw this.warning(error);
        }
        try {
            await this.cleanup();
            if (this.madeFolder && this.folder && !this.pending) {
                this.identity();
                if (!this.folder.children.length) {
                    await moveToTrash(this.note.app, this.folder);
                    this.note.owner();
                    if (this.note.app.vault.getAbstractFileByPath(this.directory)) throw new AttachmentChanged(this.directory);
                }
            }
        } catch (cause) {throw this.warning(new AggregateError([error, cause], 'Library: image cleanup failed', {cause: error}));}
        if (this.pending) throw this.warning(error);
        throw error;
    }
}
