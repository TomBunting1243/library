import {placedDocumentBlocks} from './document-blocks';
import {splitMediaFrontmatter} from './media-frontmatter';
import {isTrackingFrontmatter, matchesRetainedWriteKind} from './tracking-write-retired';
import {tvNoteKind} from './tv-schema';

/** A quoted example or a source that the native fence cannot render must
 * never take the automatic shelf away from Details or Credits. */
export function connectionPlacement(text: string, kind: string, path: string) {
    if (!text.includes('"block":"connections"') && !text.includes('view media-stacks')) return;
    const range = placedDocumentBlocks(text, kind).get('connections');
    if (!range) return;
    try {
        const {fm} = splitMediaFrontmatter(text);
        if (isTrackingFrontmatter(fm) || Object.hasOwn(fm, 'jack_preview_of')) return;
        if (kind === 'movie' || kind === 'game' || kind === 'book'
            ? matchesRetainedWriteKind(fm, kind) : tvNoteKind(fm, path) === kind) return range;
    } catch {
        // The editor can contain incomplete frontmatter.
    }
}
