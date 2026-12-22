import type {App, TFile} from 'obsidian';
import {propertyRegistry} from './property-registry';
import {copyMetadata} from './copy-metadata';

type Frontmatter = Record<string, unknown>;
export interface PropertyInspection {
    key: string;
    spelling: string | undefined;
    present: string[];
    value: unknown;
    conflict?: 'empty-canonical';
}
// Display keys are reader aliases only. The shared registry also canonicalizes writes;
// adding these there would recreate Pretty Properties fields in migrated notes.
const imageReadAliases: Record<string, readonly string[]> = {Cover: ['display_cover'], Banner: ['display_banner']};
const entries = new Map<string, {key: string; aliases: readonly string[]}>();
for (const definition of propertyRegistry) {
    const entry = {key: definition.key, aliases: [...(imageReadAliases[definition.key] ?? []), ...definition.aliases]};
    for (const spelling of [entry.key, ...entry.aliases]) {
        if (entries.has(spelling)) throw new Error('Library: ambiguous property registry');
        entries.set(spelling, entry);
    }
}

/** Scalars already have value semantics; preserve clone errors for unsupported values. */
function copyValue(value: unknown): unknown {
    return value === null || ['undefined', 'string', 'number', 'boolean', 'bigint'].includes(typeof value) ? value : structuredClone(value);
}
function propertyValue(fm: Frontmatter, key: string): unknown {
    const entry = entries.get(key), canonical = entry?.key ?? key;
    if (Object.hasOwn(fm, canonical)) return copyValue(fm[canonical]);
    for (const alias of entry?.aliases ?? []) if (Object.hasOwn(fm, alias)) return copyValue(fm[alias]);
    return undefined;
}

function isEmptyPropertyValue(value: unknown): boolean {
    return value === undefined || value === null ||
        typeof value === 'string' && value.trim() === '' ||
        Array.isArray(value) && value.length === 0;
}

/** Transitional read-only property facade. Canonical presence wins, including null/false/empty. */
export function resolveProperty(fm: Frontmatter, key: string): PropertyInspection {
    const entry = entries.get(key);
    const canonical = entry?.key ?? key;
    const present = [canonical, ...(entry?.aliases ?? [])].filter(spelling => Object.hasOwn(fm, spelling));
    const spelling = present[0];
    const inspection: PropertyInspection = {key: canonical, spelling, present: [...present], value: spelling === undefined ? undefined : copyValue(fm[spelling])};
    if (spelling === canonical && isEmptyPropertyValue(fm[canonical]) &&
        present.some(alias => alias !== canonical && !isEmptyPropertyValue(fm[alias]))) {
        inspection.conflict = 'empty-canonical';
    }
    return inspection;
}

/** Preserve unknown keys and all original spellings; add resolved canonical fields in a defensive copy. */
export function resolveFrontmatter(fm: Frontmatter): Frontmatter {
    const copy = copyMetadata(fm);
    for (const spelling of Object.keys(fm)) {
        const entry = entries.get(spelling);
        if (entry && !Object.hasOwn(copy, entry.key)) copy[entry.key] = resolveProperty(fm, entry.key).value;
    }
    return copy;
}

export function createProps(app: App) {
    const raw = (file: TFile | null): Frontmatter => file ? (app.metadataCache.getFileCache(file)?.frontmatter ?? {}) : {};
    return {
        get: (file: TFile | null, key: string) => propertyValue(raw(file), key),
        inspect: (file: TFile | null, key: string) => resolveProperty(raw(file), key),
        frontmatter: (file: TFile | null) => resolveFrontmatter(raw(file)),
    };
}
