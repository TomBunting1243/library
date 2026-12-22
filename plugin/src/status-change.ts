import type {App, TFile} from 'obsidian';
import {editorMedia, editorMediaFromFrontmatter} from './editor-media';
import {assertWishlistDestination} from './wishlist';
import {roleOf} from './media-edit-scope';
import {isTrackingPath} from './tracking-fence';
import type {ProductionPatch} from './production-edits';

import {statusPatch} from './status-change-core';
export {statusPatch} from './status-change-core';

type FM = Record<string, unknown>;
// Use saved metadata for writes. A confirmed playthrough transition owns its own history.
export function checkWishlistStatus(app: App, file: TFile, fm: FM, batch = false): 'book' | 'game' {
    const role = roleOf(file.path, fm);
    const medium = role === 'game' ? 'game' : role === null && editorMediaFromFrontmatter(file, fm)?.medium === 'book' ? 'book' : undefined;
    if (!medium || Object.hasOwn(fm, 'jack_preview_of') || isTrackingPath(file.path)) throw Error('Wishlist is only available for books and games.');
    if (Object.hasOwn(fm, 'Status') && Object.hasOwn(fm, 'status') && fm.Status !== fm.status) throw Error('Conflicting Status and status properties need review.');
    const status = fm.Status ?? fm.status;
    if (status != null && typeof status !== 'string') throw Error('Check the Status property before changing it.');
    assertWishlistDestination(app, medium, 'Wishlist', status === 'Wishlist' ? status : '');
    if (batch && medium === 'game' && typeof status === 'string' && status.replace(/["*]/gu, '').split('·')[0].trim() === 'In Progress') {
        throw Error('Finish or abandon the active playthrough first.');
    }
    return medium;
}

const allocated = new Map<string, number>();
/** Session reservations survive Undo; unload starts a new allocation session. */
export function resetQueueAllocations(): void {allocated.clear();}
/** One action's queue tails. Lazily scans once, then allocates in the caller's selection order. */
export function statusChanges(app: App): (file: TFile, fm: FM, value: string) => ProductionPatch {
    let tails: Map<string, number> | undefined;
    const medium = (file: TFile): string | undefined => {
        if (file.path.split('/').some(part => part.toLowerCase() === 'resume_session.md') || file.path.includes('/Playlists/')) return undefined;
        if (file.path.startsWith('Library/Movies/')) return 'movie';
        if (file.path.startsWith('Library/Books/')) return 'book';
        if (file.path.startsWith('Library/Video Games/')) return 'game';
        if (file.path.startsWith('Library/TV/')) return 'tv';
        return file.path.startsWith('Projects/Library System/') ? editorMedia(app, file)?.medium : undefined;
    };
    const valid = (value: unknown): number | undefined => {
        if (value === null || value === undefined || value === '') return undefined;
        const n = Number(value); return Number.isFinite(n) ? n : undefined;
    };
    return (file, fm, value) => {
        if (value === 'Wishlist') checkWishlistStatus(app, file, fm);
        const patch = statusPatch(fm, value), key = medium(file);
        if (value !== 'Queue' || !key || (fm.Status ?? fm.status) === 'Queue' && valid(fm['Queue Position']) !== undefined) return patch;
        if (!tails) {
            tails = new Map();
            for (const other of app.vault.getMarkdownFiles()) {
                const group = medium(other);if (!group) continue;
                const ofm = app.metadataCache.getFileCache(other)?.frontmatter ?? {};
                if ( (ofm.Status ?? ofm.status) === 'Queue') tails.set(group, Math.max(tails.get(group) ?? 0, valid(ofm['Queue Position']) ?? 0));
            }
        }
        const last = Math.max(tails.get(key) ?? 0, allocated.get(key) ?? 0), next = last + 1;
        if (!Number.isFinite(next) || next <= last) throw new Error('order needs tidying');
        tails.set(key, next); allocated.set(key, next); patch['Queue Position'] = next;
        return patch;
    };
}
export function statusChange(app: App, file: TFile, fm: FM, value: string): ProductionPatch {
    return statusChanges(app)(file, fm, value);
}
