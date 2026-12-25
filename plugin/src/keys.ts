import {App} from 'obsidian';
export const SECRET_IDS = ['jack-library-tmdb','jack-library-omdb','jack-library-google-books','jack-library-igdb-client-id','jack-library-igdb-client-secret','jack-library-plex-token','jack-library-radarr','jack-library-sonarr'] as const;
export type SecretId = typeof SECRET_IDS[number];
// Keep only Obsidian's secret identifier on this device. An explicit unlink
// must not silently reactivate the old fixed slot on the next launch.
// Google Books is opt-in again; ignore both retired v1 references and the old fixed slot.
const googleBooks = 'jack-library-google-books';
const linkKey = (id: SecretId) => (id === googleBooks ? 'jack-library.secret-link.v2.' : 'jack-library.secret-link.v1.') + id;
// Obsidian can read an empty stored string as absent. Keep the disabled
// state distinct from a never-linked installation and every valid secret ID.
const unlinked = '!unlinked';
const metadata = new Set<SecretId>(['jack-library-tmdb','jack-library-omdb','jack-library-google-books','jack-library-igdb-client-id','jack-library-igdb-client-secret']);
export function explicitLink(app: App, id: SecretId): string | undefined {
    if (!metadata.has(id)) return;
    const selected: unknown = app.loadLocalStorage?.(linkKey(id));
    if (selected == null) return;
    if (selected === unlinked) return '';
    if (typeof selected !== 'string' || !/^[a-z0-9-]*$/u.test(selected)) throw new Error('Invalid Library secret link');
    return selected;
}

export function linkedSecret(app: App, id: SecretId): string {
    return explicitLink(app, id) ?? (id === googleBooks ? '' : id);
}

export function linkSecret(app: App, id: SecretId, selected: string): void {
    if (!metadata.has(id) || !/^[a-z0-9-]*$/u.test(selected) || (selected && !app.secretStorage.getSecret(selected)?.trim())) {
        throw new Error('Unavailable Library secret');
    }
    app.saveLocalStorage(linkKey(id), selected || unlinked);
    if (explicitLink(app, id) !== selected) throw new Error('Unconfirmed Library secret link');
}

export function createKeys(app: App) {
    const get = (id: SecretId): string | null => {
        if (!(SECRET_IDS as readonly string[]).includes(id)) throw new Error('Library: unknown secret ID');
        const selected = linkedSecret(app, id);
        if (!selected) return null;
        const value = app.secretStorage.getSecret(selected);
        if (id === googleBooks && !value?.trim()) throw new Error('Unavailable linked Library secret');
        return value;
    };
    return {
        get,
        has(id: SecretId) { return Boolean(this.get(id)); },
    };
}
