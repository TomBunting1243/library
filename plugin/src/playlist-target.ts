import type {App, TFile} from 'obsidian';

export const isLegacyAwardsPath = (path: string): boolean =>
    /^library\/movies\/playlists\/academy awards(?:\/|$)/iu.test(path);

/** A backlink in prose must not turn plain text in Playlists into membership. */
function membershipPath(value: string): string | undefined {
    const match = /^\[\[([^[\]|\r\n]+)(?:\|[^[\]|\r\n]+)?\]\]$/u.exec(value.trim());
    return match?.[1].trim().replace(/\.md$/iu, '') || undefined;
}

/** Preserve blank and unresolved wikilinks. Never rewrite prose or infer a missing link. */
export function requireMembershipText(value: unknown): asserts value is string {
    if (typeof value !== 'string' || (value.trim() && !membershipPath(value))) {
        throw new Error('Library: check Playlists in the title note. Use one [[playlist link]] per entry, then try again.');
    }
}

export function playlistTarget(app: App, link: string, from: string): TFile | null {
    const target = membershipPath(link);
    if (!target) return null;
    return app.vault.getFileByPath(target + '.md') ?? app.metadataCache.getFirstLinkpathDest(target, from) ?? null;
}

const word = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';

/** Collection documents remain openable but have no work-playlist membership header. */
export function playlistDestinationRole(fm: Record<string, unknown> | undefined, medium: string): boolean {
    if (!fm || fm.jack_preview_of) return false;
    const types = ['Type', 'type'].filter(key => Object.hasOwn(fm, key)).map(key => word(fm[key]));
    if (!['playlist', 'folio playlist'].includes(types[0]) || types.some(type => type !== types[0])) return false;
    const kind = fm['Playlist Kind'];
    return (kind == null || typeof kind === 'string' && !['annual', 'editorial source'].includes(word(kind)))
        && (fm['Media Type'] == null || word(fm['Media Type']) === medium);
}
