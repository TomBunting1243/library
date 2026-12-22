import type {TFile, TFolder} from 'obsidian';
import {GAME_STATUS_ORDER} from './media-lens-schemas';
import {tvNoteKind} from './tv-schema';
import {isResearchRunPath} from './tracking-fence';
import {LEGACY_MEDIA_FOLDERS} from './media-folders';

type GameFolder = {readonly path: string; readonly folder: TFolder};

export function isScopedGameChild(file: TFile, scope: GameFolder): boolean {
    return file.extension === 'md' && !tvNoteKind({}, file.path) && file.parent === scope.folder && file.path.slice(0, file.path.lastIndexOf('/')) === scope.path;
}

export function isScopedGameCreationCandidate(file: TFile, scope: GameFolder): boolean {
    return isScopedGameChild(file, scope) && file.name.toLowerCase() !== 'resume_session.md'
        && !isResearchRunPath(file.path);
}

/** Only older games in the original folder may lack a type. The ID and status
 * must agree on a game before a title, collision or edit can use that fallback. */
export function hasGameIdentity(fm: Record<string, unknown>, root: string): boolean {
    if (Object.hasOwn(fm, 'jack_preview_of') || fm.Season !== undefined || tvNoteKind(fm)) return false;
    const types = Object.keys(fm).filter(key => key.toLowerCase() === 'type');
    if (types.length) {
        const value = fm.Type ?? fm.type;
        return typeof value === 'string' && /^(?:game|video game)$/iu.test(value.trim())
            && types.every(key => (key === 'Type' || key === 'type') && fm[key] === value);
    }
    const status = fm.Status ?? fm.status;
    return root === LEGACY_MEDIA_FOLDERS.game && !!scopedGameProviderId(fm['IGDB ID'])
        && typeof status === 'string' && GAME_STATUS_ORDER.includes(status)
        && (!Object.hasOwn(fm, 'status') || fm.status === status)
        && (!Object.hasOwn(fm, 'Status') || fm.Status === status);
}

export function isScopedGameNote(fm: Record<string, unknown>, root: string): boolean {
    const status = fm.Status ?? fm.status;
    return typeof status === 'string' && !!status.trim() && hasGameIdentity(fm, root);
}

export const GAME_CREATE_DESTINATIONS = ['Queue', 'Backlog', 'Wishlist', 'Index'] as const;
export function isGameCreateDestination(status: unknown): boolean {
    return GAME_CREATE_DESTINATIONS.some(destination => destination === status);
}

export function scopedGameProviderId(value: unknown): string | undefined {
    const text = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
    const id = Number(text);
    if (/^\d+$/u.test(text) && Number.isSafeInteger(id) && id > 0) return 'igdb:' + id;
}
