import {isGameCreateDestination} from './game-note-eligibility';
import type {TFile} from 'obsidian';
import type LibraryPlugin from './main';
import type {HeaderDeps} from './page-header';
import {scopedTitleActions} from './scoped-title-actions';
import {folderLogOffers} from './folder-log-offer';
import {captureFolderPersonal} from './folder-personal';

/** Keep header actions separate from the editor and preview bridges. The
 * selection, current index and original direct child must all agree. */
export function captureTitleDisplay(plugin: LibraryPlugin, file: TFile) {
    if (!plugin.runtimeReady || !plugin.settings.productionHeader
        || plugin.settings.plainMarkdown || !plugin.index.isReady || !plugin.requiresScopedTitle(file)) return null;
    const access = captureFolderPersonal(plugin.app, file, () => plugin.readMediaFolderRevision(), () => !plugin.disposed);
    if (!access || access.kind === 'tv-show') return null;
    const {kind} = access;
    const current = () => plugin.runtimeReady && plugin.settings.productionHeader && !plugin.settings.plainMarkdown
        && plugin.index.isReady && access.active() && plugin.index.isScopedMember(kind, file);
    if (!current()) return null;
    const metadata = (owner: () => boolean) => {
        const reviewed = scopedTitleActions(plugin, file, access);
        const {updateInfo, favorite} = reviewed;
        const {ctime, mtime, size} = file.stat;
        const opening = () => owner() && current() && file.stat.ctime === ctime && file.stat.mtime === mtime && file.stat.size === size;
        const fields = () => plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        const frontmatter = fields(), status: unknown = frontmatter.Status;
        // Other Game search results only navigate to the note. Never advertise them as Play again.
        const mode = kind !== 'game' ? null : status === 'In Progress' ? 'session'
            : isGameCreateDestination(status) ? 'start' : null;
        const offer = (kind === 'movie' || mode) && current()
            ? folderLogOffers(plugin, () => !plugin.disposed, opening)(kind, {file, frontmatter}) : null;
        const personal = reviewed.folderPersonal === access && (kind === 'game' || !!offer?.choose);
        const allowed = (name: string, medium: string) => {
            if (medium !== kind || !current()) return false;
            if (name === 'update-info') return !!updateInfo && !!reviewed.supports?.(name, medium);
            if (name === 'favorite' || name === 'note:note') return personal && (kind === 'game' || !!offer?.active())
                && (name !== 'favorite' || !!favorite) && !!reviewed.supports?.(name, medium);
            return !!offer?.choose && offer.active() && (kind === 'movie' ? name === 'log'
                : name === 'game' && !!mode && fields().Status === status);
        };
        const check = (target: TFile, name: string) => {
            if (target !== file || !opening() || !allowed(name, kind)) throw Error('The title changed. Reopen the note.');
        };
        return {
            supports: allowed,
            updateInfo: updateInfo && (async (target: TFile) => {
                check(target, 'update-info');
                return updateInfo(file);
            }),
            ...mode && offer?.choose && {
                game: async (target: TFile, requested: 'session' | 'start') => {
                    check(target, 'game');
                    if (requested !== mode) throw Error('The title changed. Reopen the note.');
                    return offer.choose!();
                }
            },
            ...kind === 'movie' && offer?.choose && {
                log: async (target: TFile) => {
                    check(target, 'log');
                    return offer.choose!();
                }
            },
            ...personal && {
                folderPersonal: access,
                favorite: favorite && (async (target: TFile, on: boolean) => {
                    check(target, 'favorite');
                    return favorite(file, on);
                }),
                noteControls: async (target: TFile, mode: 'note' | 'progress' | 'finish' | 'reread', invoking?: HTMLElement) => {
                    check(target, 'note:' + mode);
                    return reviewed.noteControls(file, mode, invoking);
                }
            }
        };
    };
    return {kind, current, metadata};
}

/** No inherited preview actions, default-folder artwork fallback or automatic
 * remote lookups. Only an explicit local image path can supply an attachment. */
export function displayHeader(file: TFile, display: NonNullable<ReturnType<typeof captureTitleDisplay>>,
    deps: HeaderDeps): HeaderDeps {
    const {app} = deps;
    let owner = () => false;
    const refuse = (): never => {throw new Error('This action is unavailable for this title.');};
    const image = (value: unknown) => {
        if (typeof value !== 'string' || !display.current()) return '';
        const path = value.trim().replace(/^!?\[\[|\]\]$/gu, '').split('|')[0].trim();
        if (!/\.(?:png|jpe?g|webp|gif|avif)$/iu.test(path) || /(?:^|\/)\.|[:\\]/u.test(path)) return '';
        const target = app.vault.getFileByPath(path);
        return target && target.path === path ? app.vault.getResourcePath(target) : '';
    };
    return {
        app, allowDelete: false, displayCurrent: display.current, openLens: deps.openLens,
        bindDisplayOwner: current => {owner = current;},
        bindAppearance: root => deps.bindAppearance?.(root),
        bindTitle: (root, update) => deps.bindTitle?.(root, update),
        actions: {setStatus: refuse, rate: refuse, log: refuse, tv: refuse, change: refuse,
            addToPlaylist: refuse, deleteNote: refuse, noteControls: refuse, game: refuse, ...display.metadata(() => owner())},
        images: {display: image},
        pages: async () => {
            const model = await deps.pages();
            return {...model,
                kindOf: target => target === file && display.current() ? display.kind : '',
                sourceOf: () => file,
                coverCandidates: () => {
                    const fm = model.fmOf(file);
                    return [fm.display_cover, fm.Cover, fm.cover, fm.poster_url, fm.Image, fm.image].map(image).filter(Boolean);
                }};
        }
    };
}
