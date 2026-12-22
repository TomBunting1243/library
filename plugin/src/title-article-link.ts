export function articleURL(title: string): string {
    return `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /gu, '_')).replace(/[!'()*]/gu, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}
/** Only English article identities, never searches, namespaces, credentials or a different host. */
export function articleIdentity(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const raw = value.trim().replace(/^\[[^\]]*\]\((https:\/\/[^)]+)\)$/u, '$1');
    try {
        const url = new URL(raw);
        if (url.protocol !== 'https:' || url.hostname !== 'en.wikipedia.org' || url.port || url.username || url.password || url.search || !url.pathname.startsWith('/wiki/')) return null;
        const title = decodeURIComponent(url.pathname.slice(6)).replace(/_/gu, ' ').trim();
        return title && !/[:|<>{}[\]\p{Cc}]/u.test(title) ? title : null;
    } catch {return null;}
}
export function linkedArticle(fm: Record<string, unknown>): string | null {
    for (const key of ['Wikipedia', 'Wikipedia URL', 'wikipedia_url', 'wikipedia']) {const title = articleIdentity(fm[key]); if (title) return title;}
    return null;
}
