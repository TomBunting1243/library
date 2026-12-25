import {pulseSavedReceipt} from './save-feedback';
import {finishIdentity} from './finish-identity';
import {attachQuickDates} from './quick-dates';
import {tvFinishPatch} from './tv-writer-core';
import {statusMirrors} from './status-change-core';
import {scrollLibraryElement} from './motion-runtime';
import addMediaScripts from '../vendor/add-media/index.js';
import createServices from '../vendor/add-media/JackMediaServices.js';
import type {App} from 'obsidian';
import {savedStore, type SavedLenses} from './saved-lenses';
import {reserveCreationPaths} from './creation-lease';
import {editMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {JackLens} from './lens';
import {api as schemas} from './media-lens-schemas';
import {
    comingDate, comingMonth, comingWindow,
    igdbComingFor, inComingWindow, sortComing, tmdbComingFor,
} from './media-coming-soon';
import {keepBom, sameNoteText, withoutBom} from './note-bom';
import {ProductionEdits, productionTarget} from './production-edits';

export {createTvAddHost} from './tv-add-host';
export {default as scopedTvAddLens} from '../vendor/add-media/scopedTvAddLens.js';

const addSchemas = {
    ...schemas, comingDate, comingMonth, comingWindow,
    igdbComingFor, inComingWindow, sortComing, tmdbComingFor,
};
Object.assign(addMediaScripts.movieAddLens, {attachQuickDates, finishIdentity});
Object.assign(addMediaScripts.mediaModalUIV2, {scrollLibraryElement});
export const bundledAddScripts = Object.assign(addMediaScripts, {
    // The bundled pickers use Library's schema and autocomplete even before the API is published.
    JackLens,
    MediaLensSchemas: Object.assign(() => addSchemas, addSchemas),
});
export function createBundledAddServices(app: App, obsidian: typeof import('obsidian'),
    bindAppearance?: (root: HTMLElement) => (() => void) | undefined) {
    const store = savedStore(app);
    // The bundled picker awaits each action and redraws from list(). Only its adapter consumes a failed write.
    return createServices(app, obsidian, {
        ready: () => store.ready(),
        all: async () => (await store.ready()).lenses,
        for(id: string): SavedLenses {
            const saved = store.for(id);
            return {
                list: () => saved.list(),
                save: (name, lens) => saved.save(name, lens).catch(() => { new obsidian.Notice('Couldn’t save the search'); }),
                remove: name => saved.remove(name).catch(() => { new obsidian.Notice('Couldn’t remove the search'); }),
            };
        },
    }, bindAppearance, pulseSavedReceipt);
}
export const bundledAddWriters = {
    statusMirrors,
    tvFinishPatch,
    reserveCreationPaths,
    editMediaFrontmatter,
    splitMediaFrontmatter,
    keepBom,
    sameNoteText,
    withoutBom,
    ProductionEdits,
    productionTarget,
};
