import {editorsAgree, UNSAVED_EDITOR} from './editor-write-guard';
import type {TFile} from 'obsidian';
import type {CreationRequest} from './media-creation';
import type {MoviePlaylist} from './playlist-movie-actions';
import type {PlaylistPageDeps} from './playlist-page';
import {currentItemsOrder} from './playlist-model';
import {createMoviePlaylistChoices} from './movie-add-playlists';
import {playlistLink} from './production-playlists';
import {tvToday} from './tv-writer';
export {reviewMoviePlaylist, type MovieOffer} from './playlist-movie-actions';

const changed = () => new Error('Library: the Movie or playlist changed; open Add titles again');
type MovieInput = Omit<Extract<CreationRequest, {medium: 'movie'}>, 'medium' | 'today'>;
export type MoviePlaylistWriter = ReturnType<typeof moviePlaylistWriter>;

/** Creation and membership share one queued operation. A successful user Undo
 * removes the membership only. A failed join returns the untouched creation to
 * the original writer for a byte-checked rollback before the job settles. */
export function moviePlaylistWriter({app, active, register}: Pick<PlaylistPageDeps, 'app' | 'active' | 'register'>, playlist: MoviePlaylist,
    join: (file: TFile, text: string) => Promise<void>) {
    const secondary = createMoviePlaylistChoices(app, playlist.scope, playlist.unchanged);
    const primary = playlistLink(playlist.list);
    return {
        /** Search and duplicate checks need all current offers, including
         * members hidden from the picker. This grants no write authority. */
        catalogue() {
            const check = () => {
                if (!active()) throw changed();
                playlist.unchanged();
            };
            check();
            const rows: Array<{file: TFile; ids: readonly string[]}> = [];
            for (const file of app.vault.getMarkdownFiles()) {
                const offer = playlist.offer(file);
                if (offer) rows.push({file, ids: offer.ids});
            }
            check();
            return rows;
        },
        playlistChoices() {
            // The header owns its Items and membership. Any other selection is
            // part of the new title itself, as in ordinary Movie Add.
            try {return secondary.choices().filter(choice => choice.value !== primary);}
            catch {return [];} // A stale sheet will also fail the independent publication check.
        },
        async add(request: MovieInput, label: string, options: {beforeCreate: () => void}) {
            const {MediaCreationWriter} = await import('./media-creation');
            const writer = new MediaCreationWriter(app, 'movie', 'production', active, undefined, playlist.scope);
            let retained = false;
            try {
                if (request.details?.playlistLinks?.includes(primary)) throw changed();
                const doc = await writer.prepare({...request, medium: 'movie', today: tvToday()}, secondary);
                await playlist.verify();
                const beforeCreate = () => {
                    options.beforeCreate(); playlist.unchanged();
                    if (!editorsAgree(app,playlist.list,playlist.before)) throw Error(UNSAVED_EDITOR);
                };
                const result = await writer.commit([doc], label, {silent: true, captureCreatedFile: true, beforeCreate});
                const file = result.createdFile;
                try {
                    if (!file || file.path !== doc.path || app.vault.getFileByPath(doc.path) !== file || !active()) throw changed();
                    await playlist.verify();
                    await join(file, result.createdText ?? doc.content);
                    return {files: [file], createdPath: doc.path, createdText: result.createdText ?? doc.content};
                } catch (cause) {
                    try {
                        // A foreign Items edit may have retained the new title.
                        if (!file || !result.undoable) throw changed();
                        if (app.vault.getFileByPath(playlist.path) === playlist.list) {
                            const text = await app.vault.adapter.read(playlist.path);
                            if (text !== playlist.before && currentItemsOrder(app, playlist.list, text).some(item => item.file === file)) throw changed();
                        }
                        await writer.undo(result.id);
                    } catch (error) {
                        throw Object.assign(new AggregateError([cause, error],
                            'Library: could not confirm playlist recovery · check ' + doc.path + ' and ' + playlist.path), {hasPartialWrites: true});
                    }
                    throw cause;
                }
            } catch (error) {
                // A failed creation rollback can leave a live, byte-checked Undo
                // on the creation queue. Keep just that receipt until unload.
                if (active() && error instanceof Error && 'undoId' in error && error.undoId) {
                    register(() => writer.dispose());
                    retained = true;
                }
                throw error;
            } finally {if (!retained) writer.dispose();}
        }
    };
}
