import {Notice, type App, type TFile} from 'obsidian';
import {MobileModal} from './mobile-sheet';
import {imageSection} from './image-section';
import {splitMediaFrontmatter} from './media-frontmatter';
import type {ProductionEdits} from './production-edits';
import {titleProviderId, type MovieMetadataProvider} from './native-title-metadata';
import {captureNativeTitle} from './native-title-note';

const imagePath = /^\/[\w.-]+\.(?:jpe?g|png|webp)$/iu;
const imageUrl = (path: string, width: number) => 'https://image.tmdb.org/t/p/w' + width + path;

export function appendMovieStills(before: string, images: readonly string[]): string {
    const {body} = splitMediaFrontmatter(before);
    const paths = [...new Set(images)];
    if (paths.some(path => !imagePath.test(path))) throw new Error('TMDB returned an invalid image.');
    const additions = paths.filter(path => !body.includes(imageUrl(path, 1280))).map(path => '![](' + imageUrl(path, 1280) + ')');
    if (!additions.length) return before;
    const nl = before.includes('\r\n') ? '\r\n' : '\n';
    const prefix = before.slice(0, before.length - body.length);
    const insert = imageSection(body, 'Stills', nl);
    return prefix + (prefix.endsWith(nl) ? '' : nl) + insert(additions.join(nl + nl));
}

class MovieStillsPicker extends MobileModal {
    // Obsidian uses the modal’s selection field for its own state.
    private selectedPaths: string[] = [];
    private result: string[] | null = null;
    constructor(app: App, private readonly paths: string[], private readonly finish: (result: string[] | null) => void) {super(app);}
    onOpen(): void {
        this.setTitle('Browse stills');
        this.modalEl.addClass('library-shots-modal');
        const grid = this.contentEl.createDiv({cls: 'library-shots-grid'});
        const actions = this.contentEl.createDiv({cls: 'modal-button-container'});
        actions.createEl('button', {text: 'Cancel', attr: {type: 'button'}}).addEventListener('click', () => this.close());
        const save = actions.createEl('button', {text: 'Add stills', cls: 'mod-cta', attr: {type: 'button'}});
        save.disabled = true;
        save.addEventListener('click', () => {
            if (!this.selectedPaths.length) return;
            this.result = [...this.selectedPaths];
            this.close();
        });
        const tiles = this.paths.map((path, index) => {
            const tile = grid.createEl('button', {cls: 'library-shot-tile', attr: {type: 'button', 'aria-pressed': 'false', 'aria-label': 'Still ' + (index + 1)}});
            const img = tile.createEl('img', {attr: {src: imageUrl(path, 300), alt: '', loading: 'lazy', decoding: 'async'}});
            img.addEventListener('load', () => tile.addClass('is-loaded'), {once: true});
            const badge = tile.createSpan({cls: 'library-shot-order'});
            tile.addEventListener('click', () => {
                this.selectedPaths = this.selectedPaths.includes(path) ? this.selectedPaths.filter(selected => selected !== path) : [...this.selectedPaths, path];
                save.disabled = !this.selectedPaths.length;
                for (const item of tiles) {
                    const position = this.selectedPaths.indexOf(item.path) + 1;
                    item.tile.setAttr('aria-pressed', String(position > 0));
                    item.tile.toggleClass('is-picked', position > 0);
                    item.badge.setText(position ? String(position) : '');
                }
            });
            return {path, tile, badge};
        });
    }
    onClose(): void {this.contentEl.empty(); this.finish(this.result);}
}

export async function browseMovieStills(app: App, edits: ProductionEdits, file: TFile, check: (source?: string) => void,
    provider: MovieMetadataProvider): Promise<void> {
    const note = await captureNativeTitle(app, file, check);
    const id = titleProviderId(note.fm, 'movie');
    if (id === undefined) throw new Error('This film has no TMDB ID. Update its info first.');
    let images: Awaited<ReturnType<MovieMetadataProvider['images']>>;
    try {images = await provider.images(id);} catch {throw new Error('Couldn’t get stills from TMDB. Check Library settings and try again.');}
    await note.verify();
    const paths = [...new Set((images.backdrops ?? []).map(row => row.file_path).filter(path => imagePath.test(path) && !note.body.includes(imageUrl(path, 1280))))];
    if (!paths.length) {new Notice('There are no new stills from TMDB.'); return;}
    const selected = await new Promise<string[] | null>(resolve => new MovieStillsPicker(app, paths, resolve).open());
    if (!selected?.length) return;
    const after = appendMovieStills(note.before, selected);
    if (after !== note.before) await note.replace(edits, after, file.basename + ' · Stills added');
}
