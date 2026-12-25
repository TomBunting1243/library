import {readBookCandidateFrontmatter} from './book-folder-replacement';

import {hasEffectiveMarker, markedBookHeader} from './book-exact-envelope';

/** Only the hosted explicit Manual Add peer scan can use this exception.
 * Its caller passes the original string from the same fatal binary read; no
 * selected title, replacement or provider path is relaxed by this helper. */
export function readExplicitManualBookPeerFrontmatter(text: string): Record<string, unknown> {
    // Keep exact stock behavior for all clean peers, including its established
    // newline handling. A round trip of the full exceptional image is required.
    if (!text.includes('\uFFFD')) return readBookCandidateFrontmatter(text);
    const original = markedBookHeader(text);
    const properties = readBookCandidateFrontmatter(original);
    if (hasEffectiveMarker(properties)) throw Error('Library: exact Book note bytes need review');
    return properties;
}
