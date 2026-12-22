import type {App, TFile} from 'obsidian';
import {inHighlightFolder, type HighlightFolder} from './highlight-folder';
import {pathKey} from './media-folders';
import {isTrackingFrontmatter} from './tracking-write-retired';

/** Only Obsidian's resolver can authorize an Open. A matching yet unresolved name can
 * withhold a Save while indexing, never confer ownership of a linked note. */
export function bookLinkState(app: App, book: TFile, from: string, link: string): 'resolved' | 'pending' | 'other' {
    const target = link.split('#', 1)[0].trim();
    if (!target) return 'other';
    const cache = app.metadataCache, dest = cache.getFirstLinkpathDest(target, from);
    if (dest === book) return cache.unresolvedLinks?.[from]?.[target] ? 'pending' : 'resolved';
    const name = pathKey(target).replace(/\.md$/u, '').replace(/^(?:\.\.?\/|\/)+/u, '');
    const source = pathKey(book.path);
    if (source === name + '.md' || (!dest && name && source.endsWith('/' + name + '.md'))) return 'pending';
    return 'other';
}

/** A cold index has no receipt for previous creates. Reuse the basename inventory only
 * during explicit Save. Never read an unlinked body to compensate for missing metadata. */
export function pendingBookLink(app: App, book: TFile, folder: HighlightFolder, file: TFile): boolean {
    const {path} = file;
    if (path === book.path || !inHighlightFolder(app, folder, path)) return false;
    const cache = app.metadataCache, data = cache.getFileCache(file), pending = cache.unresolvedLinks?.[path];
    if (isTrackingFrontmatter(data?.frontmatter)) return false;
    if (!data || (file.stat.size > 0 && !data.sections?.length && !data.links?.length && !cache.resolvedLinks[path] && !pending)) return true;
    const pointsHere = (target: string) => bookLinkState(app, book, path, target) !== 'other';
    return Object.keys(pending ?? {}).some(pointsHere) || !!data.links?.some(link => pointsHere(link.link));
}
