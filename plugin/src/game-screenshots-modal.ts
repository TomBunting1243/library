import {MobileModal} from './mobile-sheet';
// Picks append to the note's Screenshots section in selection order.
// Preserve existing art and allocate fresh filenames for exact Undo.
import {normalizePath, setIcon, type App, type TFile} from 'obsidian';
import {libraryRequestUrl} from './net-request';
import {AttachmentBatch, captureAttachmentNote} from './attachment-ownership';
import {imageSection} from './image-section';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {undoNotice, type ProductionEdits} from './production-edits';

const stillsFolder = (file: TFile) => file.path.slice(0, file.path.lastIndexOf('/') + 1) + 'Screenshots';
const IMAGE = (id: string, size: string) => `https://images.igdb.com/igdb/image/upload/${size}/${id}.jpg`;

export type ScreenshotProvider = Pick<ReturnType<typeof import('./providers').createProviders>['igdb'], 'request'>;

/** IGDB's screenshot image ids for a game, in IGDB's order. */
export async function fetchScreenshots(provider: ScreenshotProvider | undefined, igdbId: string, check: () => void): Promise<string[]> {
    const id = Number(igdbId);
    if (!/^\d+$/u.test(igdbId) || !Number.isSafeInteger(id) || id <= 0) throw new Error('This game has no valid IGDB ID');
    check();
    if (typeof provider?.request !== 'function') throw new Error('The Library IGDB provider is unavailable');
    const rows = await provider.request('games', `fields id,name,screenshots.image_id; where id = ${id}; limit 1;`);
    check();
    const invalid = 'Invalid IGDB screenshot response';
    if (!Array.isArray(rows) || rows.length > 1) throw new Error(invalid);
    if (!rows.length) return [];
    if (rows[0]?.id !== id) throw new Error(invalid);
    const {screenshots} = rows[0] as {screenshots?: Array<{image_id?: unknown}>};
    if (screenshots === undefined) return [];
    if (!Array.isArray(screenshots)) throw new Error(invalid);
    return screenshots.map(shot => {
        const image = shot?.image_id;
        if (typeof image !== 'string' || !/^[\w-]+$/u.test(image)) throw new Error(invalid);
        return image;
    });
}

/** The next free still names for `base` in the stills folder ("Base - Still 5.jpg" after 1–4). */
export function stillNames(base: string, existing: Iterable<string>, count: number): string[] {
    const safe = base.replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, '').trim() || 'Game', taken = new Set<number>();
    const pattern = new RegExp(`^${safe.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')} - Still (\\d+)\\.jpg$`, 'iu');
    for (const name of existing) {const m = pattern.exec(name); if (m) taken.add(Number(m[1]));}
    const out: string[] = [];
    for (let n = 1; out.length < count; n++) if (!taken.has(n)) out.push(`${safe} - Still ${n}.jpg`);
    return out;
}

/** Pin a visible insertion point before creating any images. Leave ambiguous examples and Reviews alone. */
function prepareScreenshots(text: string) {
    const {fm, body} = splitMediaFrontmatter(text), nl = text.includes('\r\n') ? '\r\n' : '\n';
    const insert = imageSection(body, 'Screenshots', nl);
    const spacing = body ? '' : text.endsWith(nl) ? nl : nl + nl;
    return (names: string[]) => {
        const embeds = names.map(name => '![[' + name + ']]').join(nl);
        return preserveMediaFrontmatter(text, fm, spacing + insert(embeds));
    };
}

/** Older callers may still pass an art path. Screenshots never update header art. */
export function withScreenshots(text: string, _unusedPath: string, names: string[]): string {
    return prepareScreenshots(text)(names);
}

/** Number the selected IGDB images in their Markdown insertion order. */
export function chooseScreenshots(app: App, title: string, load: Promise<string[]>, file: TFile): Promise<string[] | null> {
    return new Promise(resolve => {
        class Sheet extends MobileModal {
 protected sheetSize = 'task' as const;
            private picked: string[] = [];
            private result: string[] | null = null;
            onOpen(): void {
                this.modalEl.addClass('library-shots-modal');
                this.setTitle(title);
                this.contentEl.createEl('p', {cls: 'library-document-path', text: 'Save in ' + stillsFolder(file)});
                const grid = this.contentEl.createDiv({cls: 'library-shots-grid'});
                // Fixed-ratio placeholders while IGDB answers, so nothing moves when the images arrive.
                for (let i = 0; i < 6; i++) grid.createDiv({cls: 'library-shot-tile is-placeholder'});
                const actions = this.contentEl.createDiv({cls: 'modal-button-container'});
                actions.createEl('button', {text: 'Cancel', attr: {type: 'button'}}).addEventListener('click', () => this.close());
                const primary = actions.createEl('button', {cls: 'mod-cta', attr: {type: 'button'}});
                const sync = () => {
                    primary.disabled = !this.picked.length;
                    primary.setText(this.picked.length ? `Use ${this.picked.length} screenshot${this.picked.length === 1 ? '' : 's'}` : 'Use screenshots');
                    for (const tile of Array.from(grid.querySelectorAll<HTMLElement>('.library-shot-tile[data-id]'))) {
                        const n = this.picked.indexOf(tile.dataset.id ?? '') + 1;
                        tile.toggleClass('is-picked', n > 0); tile.setAttr('aria-pressed', String(n > 0));
                        tile.querySelector('.library-shot-order')!.setText(n ? String(n) : '');
                    }
                };
                primary.addEventListener('click', () => {this.result = [...this.picked]; this.close();});
                sync();
                void load.then(ids => {
                    grid.empty();
                    if (!ids.length) {grid.addClass('is-empty'); grid.createDiv({cls: 'library-shots-empty', text: 'IGDB has no screenshots for this game.'}); return;}
                    ids.forEach((id, i) => {
                        const tile = grid.createEl('button', {cls: 'library-shot-tile', attr: {type: 'button', 'data-id': id}});
                        const img = tile.createEl('img', {attr: {src: IMAGE(id, 't_screenshot_med'), alt: '', loading: 'lazy', decoding: 'async'}});
                        img.addEventListener('load', () => tile.addClass('is-loaded'), {once: true});
                        setIcon(tile.createSpan({cls: 'library-shot-check'}), 'check');
                        tile.createSpan({cls: 'library-shot-order'});
                        tile.createSpan({cls: 'library-visually-hidden', text: `Screenshot ${i + 1}`});
                        tile.addEventListener('click', () => {const at = this.picked.indexOf(id); if (at >= 0) this.picked.splice(at, 1); else this.picked.push(id); sync();});
                    });
                    sync();
                }, (error: unknown) => {
                    grid.empty(); grid.addClass('is-empty');
                    grid.createDiv({cls: 'library-shots-empty', text: `Couldn’t load screenshots · ${error instanceof Error ? error.message : 'try again'}`});
                });
            }
            onClose(): void {this.contentEl.empty(); resolve(this.result);}
        }
        new Sheet(app).open();
    });
}

// Some browser decoders recover partial JPEGs. Require both boundary markers as well.
async function validateScreenshot(bytes: ArrayBuffer): Promise<void> {
    const data = new Uint8Array(bytes);
    const invalid = 'Library: invalid screenshot download';
    if (data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff
        || data.at(-2) !== 0xff || data.at(-1) !== 0xd9) throw new Error(invalid);
    const image = new Image(), url = URL.createObjectURL(new Blob([bytes], {type: 'image/jpeg'}));
    try {
        image.src = url;
        await image.decode();
        if (!image.naturalWidth || !image.naturalHeight) throw new Error(invalid);
    } finally {image.src = ''; URL.revokeObjectURL(url);}
}

export interface ScreenshotWriter {replace(docs: ReadonlyArray<{file: TFile; before: string; after: string}>, label: string, afterUndo?: () => void): Promise<unknown>;}

/** A retained picker supplies a silent writer. Publish its single Undo only after both sides verify.
 * Existing direct callers have a notifying writer that awaits the image cleanup after note Undo. */
export async function saveScreenshots(app: App, edits: Pick<ProductionEdits, 'replace'>, file: TFile, ids: string[],
    download = async (url: string) => (await libraryRequestUrl({url})).arrayBuffer,
    choice?: {before: string; active(): boolean}): Promise<void> {
    if (!ids.length) return;
    const note = await captureAttachmentNote(app, file, choice), directory = stillsFolder(file), batch = new AttachmentBatch(note, directory);
    const {before} = note, paths: string[] = [], apply = prepareScreenshots(before);
    const checkLinks = () => {
        batch.check();
        for (const path of paths) {
            const created = app.vault.getFileByPath(path);
            if (!created || app.metadataCache.getFirstLinkpathDest(path, note.path) !== created) {
                throw new Error('Library: could not resolve screenshot ' + path);
            }
        }
    };
    try {
        for (const id of ids) {
            batch.check();
            const bytes = await download(IMAGE(id, 't_screenshot_big'));
            await validateScreenshot(bytes);
            const name = await batch.create(bytes, existing => stillNames(file.basename, existing, 1)[0]);
            const path = directory + '/' + name;
            if (normalizePath(path) !== path) throw new Error('Library: invalid screenshot path');
            paths.push(path);
        }
        const after = apply(paths);
        await batch.beforeWrite();
        checkLinks();
        const label = file.basename + ' · ' + ids.length + ' screenshot' + (ids.length === 1 ? '' : 's') + ' added';
        const restore = await edits.replace([{file, before, after, validate: checkLinks}], label, undefined, {
            guard: note.alive, exactText: true, pairedAttachment: true,
            wrapNoticeUndo: choice ? undefined : undo => batch.undo(undo),
        });
        await batch.confirm(after);
        note.owner();
        if (choice) undoNotice(label, () => batch.undo(restore), 'Undo', {active: note.alive});
    } catch (error) {return batch.fail(error);}
}
