import type {App} from 'obsidian';

// Only messages written for the template editor may appear in the dialog.
export class DocumentIssue extends Error {}

export const DOCUMENT_KINDS = {
    movie: 'Movie', book: 'Book', game: 'Game', 'tv-show': 'TV show', 'tv-season': 'TV season', 'tv-episode': 'TV episode',
    'movie-index': 'Movies index', 'tv-index': 'TV index', 'book-index': 'Books index', 'game-index': 'Games index',
} as const;
export type DocumentKind = keyof typeof DOCUMENT_KINDS;
export interface DocumentTemplate {version: 1; revision: number; body: string}
export type DocumentDefaults = Partial<Record<DocumentKind, DocumentTemplate>>;

export function readDocumentDefaults(raw: unknown): DocumentDefaults | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const result: DocumentDefaults = {};
    for (const kind of Object.keys(DOCUMENT_KINDS) as DocumentKind[]) {
        if (!Object.hasOwn(raw, kind)) continue;
        const value = (raw as Record<string, Partial<DocumentTemplate> | null>)[kind];
        // Reset removes only the three managed fields. Keep any remaining extension
        // options on disk without treating them as a template. An empty object or
        // even one managed field still requires validation, including future versions.
        if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0
            && !['version','revision','body'].some(key => Object.hasOwn(value, key))) continue;
        // Quarantine an unreadable default. Creating with a different layout would lose the user's choice.
        result[kind] = value?.version === 1 && Number.isSafeInteger(value.revision) && Number(value.revision) > 0
            && typeof value.body === 'string' && value.body.length <= 65536
            ? {version: 1, revision: value.revision!, body: value.body} : {version: 1, revision: 0, body: ''};
    }
    return Object.keys(result).length ? result : undefined;
}

// Bound once by this plugin instance. Detached writers and other vaults never inherit a default.
const readers = new WeakMap<App, {read: () => DocumentDefaults | undefined; plain: () => boolean; grade: () => boolean}>();
export function bindDocumentDefaults(app: App, read: () => DocumentDefaults | undefined, plain = () => false, grade = () => true): () => void {
    const binding = {read,plain,grade};
    readers.set(app, binding);
    return () => {if (readers.get(app) === binding) readers.delete(app);};
}
export function defaultFor(app: App, kind: DocumentKind): DocumentTemplate | undefined {
    const template = readers.get(app)?.read()?.[kind];
    if (template?.revision === 0) throw Error('Check the saved note template in Library settings.');
    return template;
}
export function writesPlainTitles(app: App): boolean {
    return readers.get(app)?.plain() === true;
}

/** Undefined means the writer is detached: do not enroll, update or remove projections. */
export function markdownGradeSetting(app: App): boolean | undefined {
    return readers.get(app)?.grade();
}
