


import type {App, TFile} from 'obsidian';
import {personFileName} from './person-links';
import {undoHubCreation} from './native-hub-write';
import {resolveName} from './reference-resolve';
import {confirmAction} from './confirm-action';
import {changeReference} from './reference-undo';
import {editMediaFrontmatter} from './media-frontmatter';

export type ReferenceKind = 'person' | 'writer' | 'company' | 'outlet' | 'topic';
/** Where the name came from on the article. Subjects are mixed, so only they ask which kind. */
export type NameSource = 'Author' | 'Outlet' | 'Topic' | 'Subjects';

export const FOLDER: Record<ReferenceKind, string> = {person: 'Areas/People', writer: 'Areas/Media/People', company: 'Areas/Companies', outlet: 'Areas/Media', topic: 'Areas/Topics'};
const TYPE: Record<ReferenceKind, string> = {person: 'person', writer: 'person', company: 'company', outlet: 'outlet', topic: 'topic'};
const TAG: Record<ReferenceKind, string> = {person: 'Type/Person', writer: 'Type/Person', company: 'Type/Company', outlet: 'Type/Outlet', topic: 'Type/Topic'};
const SHELF: Record<ReferenceKind, string> = {person: 'People', writer: 'People', company: 'Companies', outlet: 'Outlets', topic: 'Topics'};
export const kindOfSource = (source: NameSource): ReferenceKind | null => source === 'Author' ? 'writer' : source === 'Outlet' ? 'outlet' : source === 'Topic' ? 'topic' : null;



const JUNK = new Set(['unknown', 'co', 'n/a', 'na', 'none', 'f24', 'now', 'lizza']);
export const isJunkName = (name: string): boolean => {const n = name.trim().toLowerCase(); return !n || JUNK.has(n) || /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(n);};

/** One property or several: the page's own name, or any of its aliases. Spike, 30 Oct: `link()` compares where a link
 *  resolves, so an alias's links count even when they lead somewhere else; `list()` keeps a page with no aliases working. */
const matches = (property: string) => [`${property}.contains(link(this.file.name))`, `'list(this.aliases).map(link(value)).filter(${property}.contains(value)).length > 0'`];
function base(name: string, type: string, properties: string[], columns: string[]): string {
    const lines = ['```base', 'filters:', '  and:', `    - Type == "${type}"`, '    - or:', ...properties.flatMap(matches).map(m => `        - ${m}`), 'views:', '  - type: table', `    name: ${JSON.stringify(name)}`, '    order:', '      - file.name', ...columns.map(c => `      - ${c}`), '    sort:', '      - property: Date Published', '        direction: DESC', '    rowHeight: tall', '```'];
    return lines.join('\n');
}
const SECTIONS: Record<ReferenceKind, Array<{title: string; type: string; properties: string[]; columns: string[]}>> = {
    person: [{title: 'Articles about', type: 'article', properties: ['Subjects'], columns: ['Date Published', 'Outlet']}, {title: 'Articles by', type: 'article', properties: ['Author'], columns: ['Date Published', 'Outlet']}, {title: 'Books', type: 'book', properties: ['Author'], columns: ['Publish Year', 'Status']}],
    writer: [{title: 'Articles by', type: 'article', properties: ['Author'], columns: ['Date Published', 'Outlet']}, {title: 'Articles about', type: 'article', properties: ['Subjects'], columns: ['Date Published', 'Outlet']}, {title: 'Books', type: 'book', properties: ['Author'], columns: ['Publish Year', 'Status']}],
    company: [{title: 'Articles about', type: 'article', properties: ['Subjects'], columns: ['Date Published', 'Outlet']}],
    outlet: [{title: 'Articles about', type: 'article', properties: ['Subjects'], columns: ['Date Published', 'Outlet']}, {title: 'Articles by', type: 'article', properties: ['Outlet'], columns: ['Date Published', 'Author']}],
    topic: [{title: 'Articles about', type: 'article', properties: ['Topic', 'Subjects'], columns: ['Date Published', 'Outlet']}],
};
/** The whole note. An alias is written only when the title couldn't be the name itself. */
export function referencePageText(name: string, kind: ReferenceKind, aliases: readonly string[] = []): string {
    const front = ['---', `Type: ${TYPE[kind]}`, 'tags:', `  - ${TAG[kind]}`, 'aliases:' + (aliases.length ? '' : ' []'), ...aliases.map(a => `  - ${JSON.stringify(a)}`), 'cssclasses:', '  - NoProps', '---'];
    return `${front.join('\n')}\n\n## Notes\n\n\n${SECTIONS[kind].map(s => `## ${s.title}\n${base(s.title, s.type, s.properties, s.columns)}`).join('\n\n')}\n`;
}

/** Where a new page goes. A title that any note already answers to gets its kind after it: Obsidian would otherwise send
 *  that note's links to the new page (spike: a page called California took [[California]] from the book). */
export function referencePagePlan(app: App, rawName: string, kind: ReferenceKind): {path: string; title: string; aliases: string[]} | null {
    const name = personFileName(rawName);
    if (isJunkName(name)) return null;
    const taken = (title: string) => Boolean(app.metadataCache.getFirstLinkpathDest(title, '')) || Boolean(app.vault.getFileByPath(`${FOLDER[kind]}/${title}.md`));
    if (!taken(name)) return {path: `${FOLDER[kind]}/${name}.md`, title: name, aliases: rawName.trim() === name ? [] : [rawName.trim()]};
    const title = `${name} (${TYPE[kind]})`;
    return taken(title) ? null : {path: `${FOLDER[kind]}/${title}.md`, title, aliases: [rawName.trim()]};
}

export interface ReferenceDeps {app: App; notice(text: string, undo?: () => unknown, action?: string): void;}
const making = new Set<string>();
/** Makes the page and opens it in this tab. Undo goes back to the note the name was tapped on and trashes the page. */
export async function createReferencePage(deps: ReferenceDeps, rawName: string, kind: ReferenceKind, sourcePath?: string): Promise<TFile | null> {
    const identity = `${kind}:${rawName.trim().toLowerCase()}`;
    if (making.has(identity)) return null;
    const {app} = deps;
    making.add(identity);
    let reservedPath: string | undefined;
    try {
        // A menu may have stayed open while another action made (or aliased) this page.
        if (isJunkName(rawName)) return null;
        const resolve = () => resolveName(app, rawName, undefined, sourcePath);
        const found = resolve();
        if (found.state === 'page') {await app.workspace.getLeaf(false).openFile(found.file); return null;}
        const folder = FOLDER[kind], target = `${folder}/${personFileName(rawName)}.md`;
        if (found.state !== 'missing' || app.vault.getFileByPath(target)) {deps.notice(`Couldn’t make a page for ${rawName}`); return null;}
        const plan = referencePagePlan(app, rawName, kind);
        if (!plan) {deps.notice(`Couldn’t make a page for ${rawName}`); return null;}
        if (making.has(plan.path)) return null;
        reservedPath = plan.path; making.add(plan.path);
        if (!await confirmAction(app, {
            title: `Create ${kind === 'writer' ? 'author' : kind} page?`,
            body: `${plan.path}\n\nCreates a local note with lists of matching articles or books in this vault. No online lookup.`,
            cta: 'Create page',
        })) return null;
        const unchanged = () => resolve().state === 'missing' && !app.vault.getFileByPath(target) && referencePagePlan(app, rawName, kind)?.path === plan.path;
        const changed = () => {deps.notice('The destination changed. Try again.'); return null;};
        if (!unchanged()) return changed();
        if (!app.vault.getFolderByPath(folder)) {
            await app.vault.createFolder(folder);
            if (!unchanged()) return changed();
        }
        const snapshot = {path: plan.path, text: referencePageText(plan.title, kind, plan.aliases)};
        const file = await app.vault.create(snapshot.path, snapshot.text);
        const leaf = app.workspace.getLeaf(false), back = (leaf.view as {file?: TFile | null}).file ?? null;
        await leaf.openFile(file);
        deps.notice(`Added ${plan.title} to ${SHELF[kind]}`, () => undoHubCreation(app, file, snapshot.path, snapshot.text, leaf, back, () => true)());
        return file;
    } catch {
        deps.notice(`Couldn’t make a page for ${rawName}`);
        return null;
    } finally {if (reservedPath) making.delete(reservedPath); making.delete(identity);}
}

/** Adds `alias` to the page, with Undo. The article keeps its link; the page's Bases follow the alias. */
export async function addReferenceAlias(deps: ReferenceDeps, page: TFile, alias: string): Promise<void> {
    const undo = await changeReference(deps.app, page, text => editMediaFrontmatter(text, front => {
        const current: unknown[] = Array.isArray(front.aliases) ? front.aliases : front.aliases == null ? [] : [front.aliases];
        if (current.some(item => typeof item !== 'string')) throw new Error('Invalid aliases');
        if (!current.includes(alias)) front.aliases = [...current, alias];
    }), `Didn’t add ${alias} to ${page.basename} · its properties can’t be changed safely`);
    if (undo) deps.notice(`${alias} now counts as ${page.basename}`, undo);
}
