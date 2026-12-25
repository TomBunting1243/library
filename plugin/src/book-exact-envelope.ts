import {bookProviderIdentities, canonicalOpenLibraryKey} from './book-provider-identities';

const decoder = new TextDecoder('utf-8', {fatal:true,ignoreBOM:true});
const encoder = new TextEncoder();
const legacyEnvelope = /^\uFEFF?---\r?\n([\s\S]*?)^---(?:\r?\n|$)/mu;

// Only exact LF/CRLF/EOF physical delimiter lines can end the envelope.
// Keep its entire original slice, including BOM and delimiter EOL. Never
// discover a closer by searching past a visually delimiter-like YAML line.
function exactClosing(text: string, from: number) {
    for (let start = from; start < text.length;) {
        const lf = text.indexOf('\n',start);
        const end = lf < 0 ? text.length : lf + 1;
        const lineEnd = lf < 0 ? end : text.charCodeAt(lf-1) === 13 ? lf-1 : lf;
        const line = text.slice(start,lineEnd);
        if (line === '---') return {start,end};
        if (/^---[ \t\r\u2028\u2029]/u.test(line)) return null;
        start = end;
    }
    return null;
}

// Only relevant to notes admitted by the new body-marker exception.
// Prevent an escaped YAML scalar or key from hiding a replacement marker
// in effective Properties. The unchanged strict parser still owns YAML.
export function hasEffectiveMarker(properties: Record<string, unknown>) {
    const seen = new WeakSet<object>(), values: unknown[] = [properties];
    while (values.length) {
        const next = values.pop();
        if (typeof next === 'string') {
            if (next.includes('\uFFFD')) return true;
        } else if (next && typeof next === 'object' && !seen.has(next)) {
            seen.add(next);
            for (const key of Object.keys(next)) {
                if (key.includes('\uFFFD')) return true;
                values.push((next as Record<string, unknown>)[key]);
            }
        }
    }
    return false;
}

/** Locate one physically exact Properties envelope in a binary-decoded image. */
export function markedBookHeader(text: string): string {
    if (decoder.decode(encoder.encode(text)) !== text) throw Error('Library: exact Book note bytes need review');
    const opener = /^\uFEFF?---\r?\n/u.exec(text);
    const closer = opener && exactClosing(text, opener[0].length);
    if (!closer) throw Error('Library: Book frontmatter unavailable');
    const original = text.slice(0, closer.end);
    const legacy = legacyEnvelope.exec(original);
    if (legacy?.index !== 0 || legacy[0] !== original) throw Error('Library: Book frontmatter needs review');
    return original;
}

// Only this selected target is being changed. Unlike duplicate matching,
// equal normalized spellings cannot excuse contradictory literal identity.
export function assertSelectedBookIdentity(fm: Record<string, unknown>): void {
    const fields = [
        ['Title','title'], ['Canonical Title','canonicalTitle'], ['Author','author','Authors','authors'],
        ['Subtitle','subtitle'], ['Google Books ID','google_books_id'], ['Open Library Key','open_library_key'],
        ['Readwise Book ID','readwise_book_id'], ['ISBN 10','ISBN10'], ['ISBN 13','ISBN13'],
    ];
    const invalid = () => Error('Library: selected Book identity needs review');
    for (const keys of fields) {
        const values = keys.filter(key => Object.hasOwn(fm, key)).map(key => fm[key]);
        if (values.some(value => !sameProperty(value, values[0]))) throw invalid();
    }
    const linkedIds = new Set<string>();
    for (const key of ['URL','Google Books URL','Open Library URL','release_date_source']) {
        const value = fm[key];
        if (value !== undefined && value !== null && typeof value !== 'string') throw invalid();
        if (typeof value !== 'string') continue;
        // Recognized links in these fields are refusal-only evidence, even
        // if the field is named for the other provider. Never grant authority.
        const openLibrary = canonicalOpenLibraryKey(value);
        if (openLibrary) linkedIds.add('openlibrary:' + openLibrary.split('/')[2]);
        // The ordinary identity reader intentionally ignores repeated id keys.
        // Reject competing IDs in a recognized Google Books link; preserve
        // equal repeats and leave unrelated URL parameters alone.
        if (!/^https?:\/\/(?:www\.)?books\.google\.com\/books\/?\?/iu.test(value.trim())) continue;
        const ids = new URL(value.trim()).searchParams.getAll('id').map(id => id.trim());
        if (new Set(ids).size > 1) throw invalid();
        if (ids[0] && (ids.length > 1 || /^[A-Za-z0-9_-]{1,128}$/u.test(ids[0]))) linkedIds.add('google:' + ids[0]);
    }
    // A work and an edition are distinct, compatible claims. A retired
    // Google identifier may coexist with an Open Library record as well.
    // Only mutually exclusive claims from the same namespace are ambiguous.
    const ids = new Set([...bookProviderIdentities(fm), ...bookProviderIdentities({URL: fm.release_date_source}), ...linkedIds]);
    for (const group of [/^google:/u, /^openlibrary:OL\d+W$/u, /^openlibrary:OL\d+M$/u]) {
        if ([...ids].filter(id => group.test(id)).length > 1) throw invalid();
    }
}

export function sameProperty(left: unknown, right: unknown): boolean {
    if (Object.is(left, right)) return true;
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) return false;
    const a = left as Record<string, unknown>, b = right as Record<string, unknown>;
    return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => Object.hasOwn(b,k) && sameProperty(a[k], b[k]));
}
