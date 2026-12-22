import type {App, TFile} from 'obsidian';
import {isJunkName} from './reference-page';
import {isReferenceFile, isReferencePage, isReferencePath} from './reference-eligibility';

const key = (name: string) => name.trim().normalize('NFKC').toLowerCase();
/** Titles and aliases share a namespace. Keep a collision distinct from an available name. */
export function aliasIndex(app: App): Map<string, TFile | null> {
    const out = new Map<string, TFile | null>();
    for (const file of app.vault.getMarkdownFiles()) {
        if (!isReferencePath(file.path)) continue;
        const fm = app.metadataCache.getFileCache(file)?.frontmatter;
        if (!isReferencePage(file.path, fm)) continue;
        const raw = fm?.aliases as unknown;
        const aliases: unknown[] = Array.isArray(raw) ? raw : [raw];
        for (const value of [file.basename, ...aliases]) {
            if (typeof value !== 'string') continue;
            const name = key(value), prior = out.get(name);
            if (name) out.set(name, prior === undefined || prior === file ? file : null);
        }
    }
    return out;
}
export type Resolved = {state: 'page'; file: TFile} | {state: 'missing'} | {state: 'junk'} | {state: 'ambiguous'};
export function resolveName(app: App, name: string, aliases = aliasIndex(app), sourcePath = ''): Resolved {
    const link = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/u.exec(name.trim());
    if (link) {
        const file = app.metadataCache.getFirstLinkpathDest(link[1].split('#')[0], sourcePath);
        return file ? {state: 'page', file} : {state: 'ambiguous'};
    }
    if (isJunkName(name)) return {state: 'junk'};
    const file = aliases.get(key(name));
    if (file === null) return {state: 'ambiguous'};
    return file && isReferenceFile(app, file) ? {state: 'page', file} : {state: 'missing'};
}
