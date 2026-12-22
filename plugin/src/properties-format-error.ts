import {TFile, type App} from 'obsidian';
import {splitMediaFrontmatter} from './media-frontmatter';
/** A properties refusal carries location and cause without copying the parser's note excerpt. */
export class PropertiesFormatError extends Error {
    constructor(readonly title: string, readonly line: number | null, cause: unknown) {
        super('Properties formatting error', {cause}); this.name = 'PropertiesFormatError';
    }
}
/** Parser locations are relative to YAML; the opening fence adds one editor line. */
export function toPropertiesFormatError(error: unknown, {title, lineOffset}: {title: string; lineOffset: number}): PropertiesFormatError | null {
    if (!error || typeof error !== 'object') return null;
    const issue = error as {name?: unknown; message?: unknown; linePos?: {line: number}[]; mark?: {line: number}};
    if (issue.name !== 'YAMLParseError' && issue.name !== 'YAMLException' && !(typeof issue.message === 'string' && issue.message.startsWith('Media frontmatter '))) return null;
    const parserLine = issue.linePos?.[0]?.line ?? (Number.isInteger(issue.mark?.line) ? issue.mark!.line + 1 : null);
    const line = Number.isInteger(parserLine) && parserLine! > 0 ? parserLine! + lineOffset : null;
    return new PropertiesFormatError(title, line, error);
}
const KIND_GUARD = /^Not a (?:movie|book|game) note$/u;
/** A bridge's kind guard runs before the writer, so a note whose broken properties emptied the metadata cache is refused as
 *  "Not a <kind> note". Captain ruling, 11 Nov: at the shared bridge-actions boundary, reclassify ONLY when the error is that
 *  guard, the file is a Library note with no cached frontmatter, and its bytes fail the writer's own frontmatter parse.
 *  Otherwise the original error is rethrown unchanged. */
export function formatAwareActions<T extends object>(app: App, actions: T): T {
    const reclassify = (file: unknown, error: unknown): unknown => {
        if (!(error instanceof Error) || !KIND_GUARD.test(error.message) || !(file instanceof TFile) || !file.path.startsWith('Library/') || app.metadataCache.getFileCache(file)?.frontmatter) throw error;
        const note = file;
        return app.vault.read(note).then(text => {try {splitMediaFrontmatter(text);} catch (cause) {throw toPropertiesFormatError(cause, {title: note.basename, lineOffset: 1}) ?? error;} throw error;}, () => {throw error;});
    };
    return Object.fromEntries(Object.entries(actions).map(([key, value]) => [key, typeof value !== 'function' || key === 'supports' ? value : (...args: unknown[]) => {
        let result: unknown;
        try {result = (value as (...a: unknown[]) => unknown).apply(actions, args);} catch (error) {return reclassify(args[0], error);}
        return result instanceof Promise ? result.catch((error: unknown) => reclassify(args[0], error)) : result;
    }])) as T;
}
