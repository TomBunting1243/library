import {readBookCandidateFrontmatter} from './book-folder-replacement';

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
function hasEffectiveMarker(properties: Record<string, unknown>) {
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

/** Only the hosted explicit Manual Add peer scan can use this exception.
 * Its caller passes the original string from the same fatal binary read; no
 * selected title, replacement or provider path is relaxed by this helper. */
export function readExplicitManualBookPeerFrontmatter(text: string): Record<string, unknown> {
    // Keep exact stock behavior for all clean peers, including its established
    // newline handling. A round trip of the full exceptional image is required.
    if (!text.includes('\uFFFD')) return readBookCandidateFrontmatter(text);
    if (decoder.decode(encoder.encode(text)) !== text) throw Error('Library: exact Book note bytes need review');
    const opener = /^\uFEFF?---\r?\n/u.exec(text);
    const closer = opener && exactClosing(text, opener[0].length);
    if (!closer) throw Error('Library: Book frontmatter unavailable');
    const original = text.slice(0, closer.end);
    const legacy = legacyEnvelope.exec(original);
    if (legacy?.index !== 0 || legacy[0] !== original) throw Error('Library: Book frontmatter needs review');
    const properties = readBookCandidateFrontmatter(original);
    if (hasEffectiveMarker(properties)) throw Error('Library: exact Book note bytes need review');
    return properties;
}
