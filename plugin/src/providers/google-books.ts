import {ProviderError, type ProviderTransport} from './transport';
import type {GoogleVolume, GoogleVolumeInfo, Json} from './types';
import {address, input, object, positive} from './validation';

const provider = 'googleBooks';
const endpoint = 'https://www.googleapis.com/books/v1/volumes';
const fields = 'id,volumeInfo(title,subtitle,authors,publisher,publishedDate,description,pageCount,categories,language,industryIdentifiers,imageLinks(thumbnail,smallThumbnail))';
const volumeId = /^[A-Za-z0-9_-]{1,128}$/u;
const invalid = (): never => {throw new ProviderError(provider, 'payload');};

function nonempty(value: unknown, max: number): string {
    return typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : invalid();
}
function strings(raw: Json, limit: number): string[] {
    return Array.isArray(raw) && raw.length <= limit ? raw.map(x => nonempty(x, 2000)) : invalid();
}
function cover(value: unknown, id: string): string | undefined {
    if (typeof value !== 'string' || value.length > 4000) return;
    let url: URL;
    try {url = new URL(value);} catch {return;}
    if (!['http:', 'https:'].includes(url.protocol) || url.hostname !== 'books.google.com' || url.port
        || url.username || url.password || url.hash || !['/books/content', '/books/publisher/content'].includes(url.pathname)
        || url.searchParams.getAll('id').length !== 1 || url.searchParams.get('id') !== id || url.searchParams.get('img') !== '1') return;
    // Providers sometimes return HTTP. Construct an HTTPS URL without tracking, credentials, or arbitrary parameters.
    const zoom = url.searchParams.get('zoom') ?? '';
    return address('https://books.google.com' + url.pathname, {id, img: 1, zoom: /^[1-9]$/u.test(zoom) ? zoom : undefined});
}
function volume(raw: Json, expected?: string): GoogleVolume {
    const row = object(provider, raw), id = row.id, info = object(provider, row.volumeInfo);
    if (typeof id !== 'string' || !volumeId.test(id) || (expected !== undefined && id !== expected)) return invalid();
    const result: GoogleVolumeInfo = {title: nonempty(info.title, 4000)};
    for (const field of ['subtitle', 'publisher', 'publishedDate', 'description', 'language'] as const) {
        if (info[field] !== undefined && info[field] !== '') result[field] = nonempty(info[field], field === 'description' ? 100000 : 4000);
    }
    for (const field of ['authors', 'categories'] as const)
        if (info[field] !== undefined) result[field] = strings(info[field], 200);
    if (info.pageCount !== undefined) {
        if (typeof info.pageCount !== 'number' || !Number.isSafeInteger(info.pageCount) || info.pageCount < 0) return invalid();
        result.pageCount = info.pageCount;
    }
    if (info.industryIdentifiers !== undefined) {
        if (!Array.isArray(info.industryIdentifiers) || info.industryIdentifiers.length > 100) return invalid();
        const identifiers: NonNullable<GoogleVolumeInfo['industryIdentifiers']> = [];
        for (const rawId of info.industryIdentifiers) {
            const entry = object(provider, rawId), type = nonempty(entry.type, 64);
            if (type === 'ISBN_10' || type === 'ISBN_13') {
                // Preserve every ISBN, including conflicting ones. Identity matching validates checksum and equivalence.
                identifiers.push({type, identifier: nonempty(entry.identifier, 128)});
            }
        }
        if (identifiers.length) result.industryIdentifiers = identifiers;
    }
    if (info.imageLinks !== undefined) {
        const images = object(provider, info.imageLinks), imageLinks: NonNullable<GoogleVolumeInfo['imageLinks']> = {};
        for (const field of ['thumbnail', 'smallThumbnail'] as const) {
            const url = cover(images[field], id);
            if (url) imageLinks[field] = url;
        }
        if (Object.keys(imageLinks).length) result.imageLinks = imageLinks;
    }
    return {source: provider, id, sourceUrl: address('https://books.google.com/books', {id}), volumeInfo: result};
}

export {googleDiscoveryMayFallback} from './google-discovery-policy';

export function createGoogleBooks(transport: ProviderTransport, lookup: () => string | null, active: () => void) {
    function configuredKey(): string | null {
        active();
        try {return lookup()?.trim() || null;} catch {throw new ProviderError(provider, 'credentials');}
    }
    async function read(url: string): Promise<Json> {
        const secret = configuredKey();
        if (!secret) throw new ProviderError(provider, 'credentials');
        // Metadata isn't persisted. In-flight coalescing is keyed by the transport digest including headers.
        return transport.request({provider, identity: 'volumes', url, headers: {'X-Goog-Api-Key': secret},
            secrets: [secret], cache: false});
    }
    return {
        // Async intentionally: the public bridge lazy-loads provider implementations.
        async configured(): Promise<boolean> {return configuredKey() !== null;},
        async search(query: string, {limit = 20}: {limit?: number} = {}): Promise<GoogleVolume[]> {
            const q = input(provider, query);
            positive(provider, limit, 40);
            const data = object(provider, await read(address(endpoint, {q, maxResults: limit, printType: 'books', fields: 'totalItems,items(' + fields + ')'})));
            if (typeof data.totalItems !== 'number' || !Number.isSafeInteger(data.totalItems) || data.totalItems < 0) return invalid();
            if (data.totalItems === 0 && data.items === undefined) return [];
            if (!Array.isArray(data.items) || data.items.length > limit || (data.items.length === 0) !== (data.totalItems === 0)) return invalid();
            const items = data.items.map(raw => volume(raw));
            if (new Set(items.map(item => item.id)).size !== items.length) return invalid();
            return items;
        },
        async volume(id: string): Promise<GoogleVolume> {
            if (typeof id !== 'string' || !volumeId.test(id)) throw new ProviderError(provider, 'input');
            return volume(await read(address(endpoint + '/' + id, {fields})), id);
        },
    };
}
