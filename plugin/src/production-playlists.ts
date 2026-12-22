import {showFailure} from './failure-notice';
import {mobileSheet, MobileFuzzySuggestModal} from './mobile-sheet';





import {Notice,type App,type FuzzyMatch,type TFile} from 'obsidian';
import {splitMediaFrontmatter} from './media-frontmatter';
import type {ProductionEdits} from './production-edits';
import {matchesRetainedWriteKind} from './tracking-write-retired';
import {isLegacyAwardsPath, playlistDestinationRole, playlistTarget} from './playlist-target';
import {assertPlaylistSource, playlistDirectory, playlistSourceIssue} from './playlist-source';
import {checkCurrentBookFolder, type BookFolderScope} from './book-folder-scope';
import {protectedMediaFolderPath, validComponent} from './media-folders';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {planPlaylistMembership, playlistMembershipUpdate} from './playlist-add-membership';
export {playlistLink} from './playlist-add-membership';
export {playlistTarget} from './playlist-target';

export const PLAYLIST_ROOTS:Readonly<Record<string,string>>={movie:'Library/Movies/Playlists',book:'Library/Books/Playlists',game:'Library/Video Games/Playlists'};
export interface PlaylistRow {path:string;title:string;on:boolean;}
type FM=Record<string,unknown>;
// Read the valid strings in a mixed list. Writes require the whole list to be safe.
const list=(value:unknown):string[]=>(Array.isArray(value)?value:[value]).filter((v):v is string=>typeof v==='string').map(v=>v.trim()).filter(Boolean);
const front=(app:App,file:TFile):FM=>app.metadataCache.getFileCache(file)?.frontmatter??{};
function safeTitlePlaylistPath(path: string, medium: string, root: string) {
    if (medium !== 'movie' && medium !== 'game' && medium !== 'tv' && medium !== 'book') return false;
    const fixedBook = medium === 'book' && path.startsWith(PLAYLIST_ROOTS.book + '/');
    if (!root || (!fixedBook && !path.startsWith(root + '/')) || !path.endsWith('.md') || /\.md\.md$/iu.test(path)
        || /[[\]#^|]|%[\da-f]{2}/iu.test(path) || isResearchRunPath(path) || isTrackingPath(path)
        || isLegacyAwardsPath(path) || !path.split('/').every(part => validComponent(part) && part.toLowerCase() !== 'resume_session.md')) return false;
    if (!root.endsWith('/Playlists')) return false;
    if (medium === 'tv') return !path.slice(root.length + 1).includes('/');
    return medium === 'book' || root === PLAYLIST_ROOTS[medium];
}
export function isTitlePlaylist(path: string, medium: string, fm: FM, root = PLAYLIST_ROOTS[medium]): boolean {
    if (medium !== 'movie' && medium !== 'game' && medium !== 'tv' && medium !== 'book') return false;
    return safeTitlePlaylistPath(path, medium, root) && (medium !== 'tv' || fm['Media Type'] != null)
        && playlistDestinationRole(fm, medium) && !playlistSourceIssue({medium, root: root.slice(0, root.lastIndexOf('/')), path, fm});
}

/** Pin the offered handle and check the destination from disk before committing a title edit. */
export async function reviewTitlePlaylist(app: App, playlist: TFile, medium: string, path = playlist.path, books?: BookFolderScope) {
    if (medium !== 'movie' && medium !== 'game' && medium !== 'book') throw Error('Library: this playlist is unavailable');
    const directory = books ? playlistDirectory('book', books.path) : PLAYLIST_ROOTS[medium];
    const root = directory.slice(0, directory.lastIndexOf('/'));
    if (!safeTitlePlaylistPath(path, medium, directory) || protectedMediaFolderPath(path, app.vault.configDir)) throw Error('Library: this playlist is unavailable');
    const {mtime, ctime, size} = playlist.stat, parent = playlist.parent;
    const check = () => {
        if (books) checkCurrentBookFolder(app.vault, books);
        if (playlist.path !== path || app.vault.getFileByPath(path) !== playlist || playlist.stat.mtime !== mtime
            || playlist.stat.ctime !== ctime || playlist.stat.size !== size || playlist.parent !== parent
            || (books && (medium !== 'book' || !parent || parent.path !== path.slice(0, path.lastIndexOf('/'))
                || app.vault.getFolderByPath(parent.path) !== parent))
            || (!books && !isTitlePlaylist(path, medium, front(app, playlist), directory))) {
            throw Error('Library: the playlist changed. Reopen the picker.');
        }
    };
    check();
    const text = await app.vault.read(playlist);
    check();
    const {fm} = splitMediaFrontmatter(text);
    if (!playlistDestinationRole(fm, medium)) throw Error(books ? 'Library: this is no longer a Books playlist' : 'Library: the playlist changed. Reopen the picker.');
    const validate = () => {
        check();
        assertPlaylistSource({medium, root, path, fm, text, app, file: playlist});
    };
    validate();
    return Object.assign(validate, {verify: async () => {
        check();
        if (await app.vault.read(playlist) !== text) throw Error('Library: the playlist changed. Reopen the picker.');
        validate();
        return validate;
    }});
}
const title=(app:App,file:TFile)=>{const t=front(app,file).Title;return typeof t==='string'&&t.trim()?t.trim():file.basename;};

/** The playlist notes a title of this medium may join: Type Playlist or Folio Playlist under the medium's folder, never the
 *  Academy Awards years or an Annual list (both are drawn from the note's own fields, not from membership). */
export function playlistCandidates(app:App,medium:string,root=PLAYLIST_ROOTS[medium]):TFile[] {
 if(!root)return [];
 const directories = medium === 'book' ? [root, PLAYLIST_ROOTS.book] : [root];
 return app.vault.getMarkdownFiles().filter(file => directories.some(dir => file.path.startsWith(dir + '/'))
    && isTitlePlaylist(file.path, medium, front(app, file), root))
  .sort((a,b)=>title(app,a).localeCompare(title(app,b)));
}
/** The title's current memberships (resolved playlist notes only; a dangling link counts for nothing here). */
export function memberships(app:App,file:TFile,fm:FM=front(app,file)):TFile[] {
 const seen=new Set<TFile>();
 for(const link of list(fm.Playlists)){const t=playlistTarget(app,link,file.path);if(t)seen.add(t);}return [...seen];
}
/** The `Playlists` list with `playlist` added or removed; every other entry (dangling links included) stays in place and order. */
export function toggledPlaylists(app:App,file:TFile,playlist:TFile,on:boolean,fm:FM=front(app,file)):string[] {
 return planPlaylistMembership(app,file,playlist,fm,on?'add':'remove').links;
}
/** The sheet's rows: memberships first (on), in title order. */
export function playlistRows(app:App,file:TFile,medium?:string,root?:string):PlaylistRow[] {
 return memberships(app,file).filter(p=>!medium||isTitlePlaylist(p.path,medium,front(app,p),root)).map(p=>({path:p.path,title:title(app,p),on:true})).sort((a,b)=>a.title.localeCompare(b.title));
}

const NEW_PLAYLIST = 'New playlist…';
type PickerItem = TFile | {newPlaylist: true; suggestedName?: string};
type CreatePlaylist = (name?: string) => unknown;

function startPlaylistCreation(create: CreatePlaylist, name?: string): void {
    void Promise.resolve().then(() => create(name)).catch((error: unknown) => showFailure(error));
}
class PlaylistPicker extends MobileFuzzySuggestModal<PickerItem> {
    private createOnClose?: () => void;
    constructor(app: App, private readonly choices: TFile[], itemTitle: string, private readonly pick: (file: TFile) => void,
        private readonly create?: CreatePlaylist) {
        super(app);
        this.setPlaceholder(`Add ${itemTitle} to…`);
        this.inputEl?.setAttribute('aria-label', `Add ${itemTitle} to playlist`);
        this.emptyStateText = 'No playlists for this medium yet';
        this.modalEl.addClass('library-playlist-suggest', 'library-ui');
    }
    getItems(): TFile[] {return this.choices;}
    getSuggestions(query: string): FuzzyMatch<PickerItem>[] {
        if (!this.create) return super.getSuggestions(query);
        const name = query.trim();
        const matches = super.getSuggestions(name);
        const create: FuzzyMatch<PickerItem> = {item: {newPlaylist: true, suggestedName: name || undefined}, match: {score: 0, matches: []}};
        return name ? [...matches, create] : [create, ...matches];
    }
    getItemText(item: PickerItem): string {return 'newPlaylist' in item ? NEW_PLAYLIST : title(this.app, item);}
    renderSuggestion({item}: FuzzyMatch<PickerItem>, el: HTMLElement): void {
        el.addClass('mod-complex');
        const content = el.createDiv({cls: 'suggestion-content'});
        content.createDiv({cls: 'suggestion-title', text: this.getItemText(item)});
        if ('newPlaylist' in item) return;
        const folder = item.parent?.name ?? '';
        content.createDiv({cls: 'suggestion-note', text: this.choices.some(other => other !== item && title(this.app, other) === title(this.app, item))
            ? item.path : folder === 'Playlists' ? '' : folder});
    }
    onChooseItem(item: PickerItem): void {
        if (!('newPlaylist' in item)) {
            if (this.choices.includes(item)) this.pick(item);
            return;
        }
        const create = this.create;
        if (!create) return;
        const name = item.suggestedName;
        if (mobileSheet.owns(this)) {
            this.createOnClose = () => startPlaylistCreation(create, name);
        } else {
            startPlaylistCreation(create, name);
        }
    }
    onClose(): void {
        super.onClose();
        const create = this.createOnClose;
        this.createOnClose = undefined;
        create?.();
    }
}
function pinChoices(app: App, choices: TFile[], medium: string, root?: string) {
    const offered = new Map(choices.map(file => [file, {path: file.path, ...file.stat}]));
    return (file: TFile) => {
        const pin = offered.get(file);
        return pin && file.path === pin.path && app.vault.getFileByPath(pin.path) === file
            && pin.mtime === file.stat?.mtime && pin.ctime === file.stat?.ctime && pin.size === file.stat?.size
            && isTitlePlaylist(pin.path, medium, front(app, file), root);
    };
}

/** Only the owner of a guarded creation flow supplies New playlist. */
export function pickPlaylist(app: App, file: TFile, medium: string, write: (playlist: TFile) => Promise<unknown>,
    fm?: FM, root = PLAYLIST_ROOTS[medium], create?: CreatePlaylist): void {
    const already = new Set(memberships(app, file, fm));
    const choices = playlistCandidates(app, medium, root).filter(choice => !already.has(choice));
    if (create && !choices.length) {
        startPlaylistCreation(create);
        return;
    }
    const current = pinChoices(app, choices, medium, root);
    new PlaylistPicker(app, choices, title(app, file).replace(/\s*\(\d{4}\)$/u, ''), playlist => {
        void Promise.resolve().then(() => {
            if (!current(playlist)) throw Error('That playlist changed. Open the picker again.');
            return write(playlist);
        }).catch((error: unknown) => showFailure(error, 'Couldn’t add it · ' + (error instanceof Error ? error.message : 'try again')));
    }, create).open();
}

/** Header and command entry: reuse the Quick sheet's picker and the existing guarded writer, including Undo. */
export function addProductionPlaylist(app: App, file: TFile, medium: 'movie' | 'book' | 'game', edits: Pick<ProductionEdits, 'editMany'>, create?: CreatePlaylist): void {
    const path = file.path;
    const checkTarget = () => {
        if (file.path !== path || app.vault.getFileByPath(path) !== file) throw Error('Library: the note moved; reopen the playlist picker');
    };
    pickPlaylist(app, file, medium, async playlist => {
        const target = playlist.path;
        checkTarget();
        const before = await app.vault.read(file);
        checkTarget();
        const {fm} = splitMediaFrontmatter(before);
        if (fm.jack_preview_of || !matchesRetainedWriteKind(fm, medium)) throw Error('Library: the media type changed; reopen the playlist picker');
        const Playlists = playlistMembershipUpdate(app, file, playlist, fm, 'add');
        if (!Playlists) return;
        const checkPlaylist = await reviewTitlePlaylist(app, playlist, medium, target);
        checkTarget();
        const patch = {Playlists};
        const label = `${title(app, file).replace(/\s*\(\d{4}\)$/u, '')} → ${title(app, playlist)}`;
        return edits.editMany([{file, patch, expectedContent: before}], label, {preservePlaylists: true, validate: checkPlaylist});
    }, undefined, undefined, create);
}

export function pickPlaylists(app:App,files:readonly TFile[],medium:string,what:string,pick:(playlist:TFile)=>void,root=PLAYLIST_ROOTS[medium]):void {
 const inAll=(p:TFile)=>files.every(file=>memberships(app,file).includes(p));
 const options=playlistCandidates(app,medium,root).filter(p=>!inAll(p)),current=pinChoices(app,options,medium,root);
 new PlaylistPicker(app,options,what,file=>{
    if(!current(file)){new Notice('That playlist changed. Open the picker again.');return;}
    pick(file);
 }).open();
}
