import {parseYaml, type App, type TFile} from 'obsidian';
import {isTrackingPath} from './tracking-fence';

const trackingKinds: ReadonlySet<string> = new Set([
    'article', 'podcast', 'podcast-show', 'podcast-episode', 'youtube-channel', 'youtube-video'
]);

export function isTrackingKind(value: unknown): boolean {
    return typeof value === 'string' && trackingKinds.has(value.trim().toLowerCase());
}

export function isTrackingFrontmatter(fm: unknown): boolean {
    if (!fm || typeof fm !== 'object') return false;
    const props = fm as Record<string, unknown>;
    return isTrackingKind(props.Type) || isTrackingKind(props.type);
}

/** The original paths short-circuit before any metadata access. Moved notes retain their declared type. */
export function isTrackingNote(app: App, file: TFile): boolean {
    return isTrackingPath(file.path) || isTrackingFrontmatter(app?.metadataCache?.getFileCache?.(file)?.frontmatter);
}

export function hasTrackingSource(source: string): boolean {
    const yaml = /^\uFEFF?---\r?\n([\s\S]*?)^---(?:\r?\n|$)/mu.exec(source);
    if (yaml?.index !== 0) return false;
    try {
        return isTrackingFrontmatter(parseYaml(yaml[1]));
    } catch {return false; /* malformed source stays subject to the metadata and path checks */}
}

/** Ordinary Library note actions never acquire a tracking writer. The legacy Article Base has its own route. */
export function trackingWriteRetired(app: App, file: TFile, kind: string): boolean {
    if (isTrackingKind(kind)) return true;
    return isTrackingNote(app, file);
}

/** A delayed action may keep the admitted kind for an older untyped note. */
export function matchesRetainedWriteKind(fm: Record<string, unknown>, kind: 'movie' | 'book' | 'game'): boolean {
    return [fm.Type, fm.type].every(value => {
        if (value == null) return true;
        if (typeof value !== 'string') return false;
        const declared = value.trim().toLowerCase();
        return declared === '' || declared === kind || (kind === 'game' && declared === 'video game');
    });
}
