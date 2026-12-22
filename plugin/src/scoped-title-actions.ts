import type {TFile} from 'obsidian';
import type LibraryPlugin from './main';
import {personalNoteActions, type FolderPersonal} from './folder-personal';
import type {HeaderActions} from './page-header';

/** Keep the personal actions. Only a selected, indexed title gets a provider review. */
export function scopedTitleActions(plugin: LibraryPlugin, file: TFile, personal: FolderPersonal): HeaderActions {
    const actions = personalNoteActions(file, personal);
    const {kind} = personal, providers = plugin.api?.providers;
    if (kind === 'tv-show') {
        const tv = plugin.tvLoggingBridge?.actions(actions, file);
        if (!tv) return actions;
        return {...actions, supports: (name, medium) => name === 'playlist'
            ? personal.active() && !!tv.supports?.(name, medium) : !!actions.supports?.(name, medium),
            addToPlaylist: target => tv.addToPlaylist(target), playlistMembership: tv.playlistMembership, tvPlaylistRoot: tv.tvPlaylistRoot};
    }
    if (!personal.saveReviewedTitle || !providers || /^index\.md$/iu.test(file.name)) return actions;
    const current = () => !plugin.disposed && plugin.runtimeReady && plugin.api?.providers === providers
        && personal.active() && plugin.index.isReady && plugin.index.isScopedMember(kind, file);
    if (!current()) return actions;
    const check = () => {
        if (!current()) throw new Error('The title changed. Reopen the note.');
    };
    return {
        ...actions,
        supports: (name, medium) => name === 'update-info' ? medium === kind && current() : !!actions.supports?.(name, medium),
        updateInfo: async target => {
            if (file !== target) throw new Error('The title changed. Reopen the note.');
            check();
            const {openTitleUpdate} = await import('./native-title-metadata');
            check();
            return openTitleUpdate(plugin.app, personal, file, check, kind === 'movie'
                ? {kind, provider: {
                    details: id => providers.tmdb.details('movie', id),
                    search: query => providers.tmdb.search('movie', query),
                    images: id => providers.tmdb.images('movie', id)
                }}
                : {kind, provider: providers.igdb}, current);
        }
    };
}
