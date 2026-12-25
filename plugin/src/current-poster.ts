/** Only the current title's own raster poster, never a related note's or an arbitrary URL. */
export function currentPosterUrl(kind: string, fm: Record<string, unknown>): string | null {
    // A remote cover may be displayed without permission to retain it. Never
    // use a Google-owned (or ambiguously attributed) Book as an artwork source.
    if (kind === 'book' && hasGoogleSource(fm)) return null;
    const values = ['display_cover', 'Cover', 'cover', 'Poster', 'poster_url'].filter(key => Object.hasOwn(fm, key)).map(key => fm[key]);
    const url = values[0];
    if (!url || typeof url !== 'string' || values.some(value => value !== url)) return null;
    return allowedPoster(kind, url) ? url : null;
}

function hasGoogleSource(fm: Record<string, unknown>): boolean {
    const present = (value: unknown) => value != null && (typeof value !== 'string' || value.trim() !== '');
    const specific = ['Google Books ID', 'google_books_id', 'Google Books URL', 'google_books_url'];
    const generic = ['URL', 'release_date_source', 'Book Source', 'book_source', 'Source', 'source', 'Provider', 'provider'];
    return specific.some(key => present(fm[key])) || generic.some(key => {
        const raw = fm[key];
        return present(raw) && (typeof raw !== 'string' || /google(?:[. ]?books)?/iu.test(raw));
    });
}

function allowedPoster(kind: string, url: string): boolean {
    if (/\s/u.test(url)) return false;
    if (kind === 'movie' || kind === 'tv-show') return /^https:\/\/image\.tmdb\.org\/t\/p\/(?:original|w\d+)\/[\w-]+\.jpe?g$/u.test(url);
    if (kind === 'game') return /^https:\/\/images\.igdb\.com\/igdb\/image\/upload\/t_[\w-]+\/[\w-]+\.jpe?g$/u.test(url);
    return kind === 'book' && /^https:\/\/covers\.openlibrary\.org\/b\/(?:id\/[1-9]\d{0,9}|isbn\/[\dXx-]{10,18}|olid\/OL[1-9]\d*M)(?:-[SML])?\.jpg$/u.test(url);
}

const MAX_BYTES = 8 * 1024 * 1024, MAX_PIXELS = 16_000_000;
const invalid = () => new Error('This poster is not a supported JPEG.');

/** Check the frame before decoding; a small compressed file can still describe an oversized bitmap. */
function checkJpeg(bytes: Uint8Array): void {
    if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216 ||
        bytes.at(-2) !== 255 || bytes.at(-1) !== 217) throw invalid();
    for (let i = 2; i + 3 < bytes.length;) {
        if (bytes[i++] !== 255) throw invalid();
        while (bytes[i] === 255) i++;
        const marker = bytes[i++], size = bytes[i] * 256 + bytes[i + 1];
        if (size < 2 || i + size > bytes.length || marker === 218 || marker === 217) throw invalid();
        if (marker === 192 || marker === 193 || marker === 194) {
            if (size < 8) throw invalid();
            const height = bytes[i + 3] * 256 + bytes[i + 4], width = bytes[i + 5] * 256 + bytes[i + 6];
            if (!height || !width || width * height > MAX_PIXELS) throw invalid();
            return;
        }
        i += size;
    }
    throw invalid();
}

// Open Library serves ID covers from specific Internet Archive ZIP members.
function archiveMember(url: string, id: string, size: string): boolean {
    const digits = id.padStart(10, '0'), bucket = size.toLowerCase() + '_covers_' + digits.slice(0, 4);
    const zip = bucket + '_' + digits.slice(4, 6) + '.zip', file = digits + '-' + size + '.jpg';
    if (url === 'https://archive.org/download/' + bucket + '/' + zip + '/' + file) return true;
    try {
        const target = new URL(url);
        if (target.protocol !== 'https:' || target.username || target.password || target.port || target.hash
            || !/^ia[0-9]+(?:\.[a-z]{2})?\.archive\.org$/u.test(target.hostname) || target.pathname !== '/view_archive.php'
            || [...target.searchParams].length !== 2 || target.searchParams.get('file') !== file) return false;
        const path = target.searchParams.get('archive') ?? '';
        return /^\/[0-9]+\/items\//u.test(path) && path.replace(/^\/[0-9]+\/items\//u, '') === bucket + '/' + zip;
    } catch {return false;}
}

/** Public, credentialless requests. Only numeric Open Library IDs permit browser redirects;
 * the browser hides intermediate hops, so verify the final Archive member before reading its body. */
export async function downloadCurrentPoster(kind: string, url: string, get: typeof fetch): Promise<ArrayBuffer> {
    if (!allowedPoster(kind, url)) throw invalid();
    const controller = new AbortController(), timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
        const id = kind === 'book' && /^https:\/\/covers\.openlibrary\.org\/b\/id\/([1-9]\d{0,9})-([SML])\.jpg$/u.exec(url);
        const response = await get(url, {signal: controller.signal, credentials: 'omit', redirect: id ? 'follow' : 'error', referrerPolicy: 'no-referrer'});
        if (!response.ok || !response.body || (response.redirected || response.url && response.url !== url)
            && !(id && response.redirected && archiveMember(response.url, id[1], id[2]))) throw invalid();
        if (Number(response.headers.get('content-length')) > MAX_BYTES) throw invalid();
        const reader = response.body.getReader(), chunks: Uint8Array[] = [];
        let size = 0;
        try {
            for (;;) {
                const result = await reader.read();
                if (result.done) break;
                size += result.value.byteLength;
                if (size > MAX_BYTES) throw invalid();
                if (result.value.byteLength) chunks.push(result.value);
            }
        } finally {reader.releaseLock();}
        const joined = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {joined.set(chunk, offset); offset += chunk.length;}
        checkJpeg(joined);
        return joined.buffer;
    } finally {controller.abort(); window.clearTimeout(timeout);}
}
