import type {App, TFile} from 'obsidian';
import {playlistTarget, requireMembershipText} from './playlist-target';

/** The existing membership spelling uses the full path and the basename alias. */
export const playlistLink = (file: TFile): string => `[[${file.path.replace(/\.md$/u, '')}|${file.basename}]]`;

/** Plan an edit from the actual note. Trim only the lookup key. Blank,
 * unresolved and duplicate authored strings keep their exact values and order. */
export function planPlaylistMembership(app: App, file: TFile, playlist: TFile, fm: Record<string, unknown>, edit: 'add' | 'remove') {
    const value = fm.Playlists;
    const entries = value === undefined ? [] : Array.isArray(value) ? value : [value];
    const original: string[] = [], kept: string[] = [];
    let member = false;
    for (const link of entries) {
        requireMembershipText(link);
        original.push(link);
        const key = link.trim();
        if (key && playlistTarget(app, key, file.path) === playlist) member = true;
        else kept.push(link);
    }
    if (edit === 'remove') return {changed: member, links: kept};
    return {changed: !member, links: member ? original : [...kept, playlistLink(playlist)]};
}

/** An already satisfied request must not rewrite an authored scalar as an array. */
export function playlistMembershipUpdate(app: App, file: TFile, playlist: TFile, fm: Record<string, unknown>, edit: 'add' | 'remove'): string[] | null {
    const {changed, links} = planPlaylistMembership(app, file, playlist, fm, edit);
    return changed ? links : null;
}
