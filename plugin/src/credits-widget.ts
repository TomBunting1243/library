







import {paintPosterSignals, posterSignals} from './poster-signals';
import {Keymap, type App, type TFile, type Menu} from 'obsidian';
import {arrive} from './tv-page-widgets';
import {attachFileMenu} from './file-menu';
import type {PeopleMedium} from './people-history';
import {curationOf, dispatchCompanyConnectionMenu, type ConnectionsDeps} from './connections-core';

type Line = {label: string; nodes: Node[]};
const clean = (s: string) => s.replace(/\s+/gu, ' ').trim();


export function sentenceCase(label: string): string {
    const lower = (word: string) => word.replace(/(^|-)(\p{Lu})(?=\p{Ll})/gu, (_m, dash: string, c: string) => dash + c.toLowerCase());
    return label.split(' · ').map(part => part.split(' ').map((word, i) => /^[A-Z0-9]{2,}$/u.test(word) ? word : i === 0 ? word.slice(0, 1) + lower(word.slice(1)) : lower(word)).join(' ')).join(' · ');
}


export function creditSource(lines: readonly string[]): Array<{label: string; links: number; text: string}> {
    const out: Array<{label: string; links: number; text: string}> = [];
    for (const raw of lines) {
        const line = raw.replace(/\s+$/u, '');
        if (!line.trim() || /^#/u.test(line)) continue;
        const m = /^\*\*(.*?)\*\*\s*:?\s*(.*)$/u.exec(line);
        const label = m ? clean(m[1]).replace(/^:$/u, '').replace(/:$/u, '') : '', rest = m ? m[2] : line;
        const links = (rest.match(/\[\[[^\]]+\]\]/gu) ?? []).length;
        out.push({label, links, text: clean(rest.replace(/\[\[[^\]]+\]\]/gu, ''))});
    }
    return out;
}
/** Only transform complete credit lines. In particular, counting links is
 * insufficient: text immediately after a wiki link can be a personal aside. */
function sourceLines(p: HTMLElement, source: readonly string[]): Line[] {
    const lines = source.filter(line => line.trim());
    if (!lines.length || p.querySelector('img, .internal-embed, mark, code, del, sub, sup, input')) return [];
    const parsed = creditSource(lines), anchors = [...p.querySelectorAll('a')];
    if (parsed.length !== lines.length) return [];
    let at = 0;
    const result: Line[] = [];
    for (const [index, line] of parsed.entries()) {
        const match = /^\*\*([^*[\]<>~_]*)\*\*\s*(:?)\s*(.+?)\s*$/u.exec(lines[index]);
        if (!match || !(match[2] || match[1].endsWith(':'))) return [];
        const nodes: Node[] = [];
        if (line.links) {
            const names = match[3].split(/\s*,\s*(?=\[\[)/u);
            if (names.length !== line.links || names.some(name => !/^\[\[[^[\]]+\]\]$/u.test(name))) return [];
            for (let i = 0; i < names.length; i++) {
                if (nodes.length) nodes.push(p.ownerDocument.createTextNode(', '));
                if (!anchors[at]) return [];
                nodes.push(anchors[at++]);
            }
        } else {
            if (!line.text || /[[\]<>*~_\x60\\]|(?:https?|mailto):/iu.test(match[3])) return [];
            // Some renderers linkify a plain name. Keep that exact anchor.
            if (anchors[at] && clean(anchors[at].textContent ?? '') === line.text) nodes.push(anchors[at++]);
            else nodes.push(p.ownerDocument.createTextNode(line.text));
        }
        result.push({label: line.label, nodes});
    }
    if (at !== anchors.length) return [];
    // A renderer may have merged additional lines into the paragraph.
    // Tolerate the literal asterisks emitted for an empty role ("****:").
    const compact = (value: string) => value.replace(/[\s*:]/gu, '');
    const rebuilt = result.map(line => line.label + line.nodes.map(n => n.textContent).join('')).join('');
    return compact(p.textContent ?? '') === compact(rebuilt) ? result : [];
}

/** The paragraph's lines (split at <br> and soft breaks): the bold label and the nodes after its colon. */
export function creditLines(p: HTMLElement): Line[] {
    const lines: Node[][] = [[]];
    for (const node of [...p.childNodes]) {
        if (node.nodeName === 'BR') {lines.push([]); continue;}
        if (node.nodeType === 3 && (node.textContent ?? '').includes('\n')) {
            const parts = (node.textContent ?? '').split('\n');
            parts.forEach((part, i) => {if (i) lines.push([]); if (part) lines[lines.length - 1].push(p.ownerDocument.createTextNode(part));});
            continue;
        }
        lines[lines.length - 1].push(node);
    }
    return lines.flatMap(nodes => {
        const strong = nodes.find((n): n is HTMLElement => n.nodeName === 'STRONG');
        if (!strong) return [];
        const rest = nodes.slice(nodes.indexOf(strong) + 1);
        // "**Role**: name" and "**Role:** name": drop the colon either way.
        const first = rest[0];
        if (first?.nodeType === 3) first.textContent = (first.textContent ?? '').replace(/^\s*:\s*/u, '');
        const kept = rest.filter(n => n.nodeType !== 3 || clean(n.textContent ?? '') !== '');
        return kept.length ? [{label: clean(strong.textContent ?? '').replace(/:$/u, ''), nodes: kept}] : [];
    });
}



export function coversCutOff(strip: HTMLElement): boolean {
    const box = strip.getBoundingClientRect(), last = strip.lastElementChild?.getBoundingClientRect();
    return box.width > 0 && last !== undefined && last.right > box.right + 1;
}


export function seeAll(parent: HTMLElement, count: number, toggle: (open: boolean) => void): HTMLButtonElement {
    const button = parent.createEl('button', {cls: 'library-see-all library-credits-more', text: `See all ${count}`, attr: {type: 'button', 'aria-expanded': 'false'}});
    button.addEventListener('click', () => {
        const open = button.getAttribute('aria-expanded') !== 'true';
        toggle(open); button.setText(open ? 'Show less' : `See all ${count}`); button.setAttr('aria-expanded', String(open));
        if (!open) button.scrollIntoView({block: 'nearest'});
    });
    return button;
}

/** Cast grid. With the section's source lines (`source`), roles and names come from them, not from the rendered text.
 *  Returns 1 when the paragraph was replaced. */
export function enhanceCast(el: HTMLElement, compact: boolean, source?: readonly string[]): number {
    const p = el.querySelector<HTMLElement>(':scope > p');
    if (!p || el.querySelector('.library-credits-cast')) return 0;
    const lines = source ? sourceLines(p, source) : creditLines(p);
    if (lines.length < 2) return 0;
    const grid = createDiv({cls: 'library-credits-cast library-ui'});

    const limit = lines.length - (compact ? 4 : 6) >= 3 ? (compact ? 4 : 6) : lines.length;
    lines.forEach((line, i) => {
        const item = grid.createDiv({cls: 'library-credit' + (i >= limit ? ' is-hidden' : '')});
        const name = item.createDiv({cls: 'library-credit-name'});
        for (const node of line.nodes) name.appendChild(node);
        if (line.label) item.createDiv({cls: 'library-credit-role', text: line.label});
    });
    p.replaceWith(grid);
    if (lines.length > limit) grid.after(seeAll(createDiv(), lines.length, open => grid.querySelectorAll<HTMLElement>('.library-credit').forEach((n, i) => n.toggleClass('is-hidden', !open && i >= limit))));
    return 1;
}

/** Crew (and Production) as a definition list; repeated roles share one row. */
export function enhanceCrew(el: HTMLElement, source?: readonly string[]): number {
    const p = el.querySelector<HTMLElement>(':scope > p');
    if (!p || el.querySelector('.library-credits-crew')) return 0;
    const lines = source ? sourceLines(p, source) : creditLines(p);
    if (!lines.length) return 0;
    const dl = createEl('dl', {cls: 'library-credits-crew library-ui'});
    const rows = new Map<string, HTMLElement>();
    for (const line of lines) {
        const label = sentenceCase(line.label);
        let dd = rows.get(label);
        if (!dd) {const row = dl.createDiv({cls: 'library-credits-row'}); row.createEl('dt', {text: label}); dd = row.createEl('dd'); rows.set(label, dd);}
        else dd.append(', ');
        for (const node of line.nodes) dd.appendChild(node);
    }
    p.replaceWith(dl);
    return 1;
}

export type CompanyMedium = 'game' | 'movie';

const COMPANY_FIELDS: Record<CompanyMedium, Array<[string, string]>> = {game: [['Developer', 'Developer'], ['Publisher', 'Publisher']], movie: [['Production Companies', 'Production'], ['Distributor', 'Distribution']]};
const COMPANY_ROOT: Record<CompanyMedium, string> = {game: 'Library/Video Games/', movie: 'Library/Movies/'};
/** A property's company entries: links stay links; a plain "A, B" list splits on commas. */
const companyEntries = (value: unknown): string[] => [value].flat().flatMap(v => typeof v === 'string' ? (/^\[\[/u.test(v.trim()) ? [v.trim()] : v.split(/,\s*/u)) : []).map(v => v.trim()).filter(Boolean);


const STUDIOS: ReadonlyArray<[RegExp, string]> = [
    [/^a24\b/iu, 'A24'], [/^neon$/iu, 'Neon'], [/^focus features/iu, 'Focus Features'], [/^(?:fox )?searchlight/iu, 'Searchlight'],
    [/^sony pictures classics/iu, 'Sony Pictures Classics'], [/^annapurna/iu, 'Annapurna'], [/^mubi\b/iu, 'Mubi'], [/^ifc films/iu, 'IFC Films'],
    [/^magnolia pictures/iu, 'Magnolia'], [/^blumhouse/iu, 'Blumhouse'], [/^studio ghibli/iu, 'Studio Ghibli'], [/^pixar/iu, 'Pixar'],
    [/^marvel studios/iu, 'Marvel Studios'], [/^lucasfilm/iu, 'Lucasfilm'], [/^walt disney (?:pictures|productions|feature animation|animation studios)/iu, 'Disney'],
    [/^dreamworks/iu, 'DreamWorks'], [/^warner bros/iu, 'Warner Bros.'], [/^new line cinema/iu, 'New Line'], [/^columbia pictures/iu, 'Columbia'],
    [/^tri-?star pictures/iu, 'TriStar'], [/^sony pictures/iu, 'Sony Pictures'], [/^paramount/iu, 'Paramount'], [/^universal pictures/iu, 'Universal'],
    [/^(?:20th|twentieth) century fox/iu, '20th Century Fox'], [/^20th century studios/iu, '20th Century Studios'], [/^buena vista pictures distribution$/iu, 'Buena Vista'], [/^walt disney studios motion pictures$/iu, 'Disney'], [/^rko radio pictures$/iu, 'RKO'], [/^(?:metro-goldwyn-mayer|mgm)\b/iu, 'MGM'], [/^united artists/iu, 'United Artists'],
    [/^lions ?gate/iu, 'Lionsgate'], [/^miramax/iu, 'Miramax'], [/^orion pictures/iu, 'Orion'], [/^netflix/iu, 'Netflix'], [/^apple (?:studios|original films)/iu, 'Apple'],
    [/^amazon (?:mgm )?studios/iu, 'Amazon MGM'], [/^touchstone pictures/iu, 'Touchstone'], [/^legendary (?:pictures|entertainment)/iu, 'Legendary'],
    [/^toho\b/iu, 'Toho'], [/^studiocanal/iu, 'StudioCanal'], [/^working title/iu, 'Working Title'], [/^amblin entertainment/iu, 'Amblin'],
];
/** A company's short name: a known studio's own, else its name without "Pictures", "Productions" and the like ("Film4 Productions" → "Film4"). */
export function studioLabel(name: string): string {
    const known = STUDIOS.find(([pattern]) => pattern.test(name));
    if (known) return known[1];
    let label = name.trim();
    for (let i = 0; i < 2; i++) {const next = label.replace(/,?\s+(?:pictures|productions?|films?|entertainment|studios?|company|ltd\.?|inc\.?|llc)$/iu, ''); if (next.length < 2 || next === label) break; label = next;}
    return label;
}
/** Companies across the Library: a company (its link target, or its plain name, lower-cased) → the titles that list it. */
export class CompanyIndex {
    private maps = new Map<CompanyMedium, Map<string, TFile[]>>();
    constructor(private app: App) {}
    invalidate(): void {this.maps.clear();}
    /** A company entry: its key (the link target or the name, so companies without a note still match), its note if any, its name. */
    targetOf(raw: unknown, from: string): {key: string; path: string; name: string} | null {
        const text = typeof raw === 'string' ? raw.trim() : '';
        const m = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/u.exec(text);
        if (!m) return text && !text.includes('[[') ? {key: text.toLowerCase(), path: this.app.metadataCache.getFirstLinkpathDest(text, from)?.path ?? '', name: text} : null;
        const target = m[1].trim().replace(/\.md$/u, ''), dest = this.app.metadataCache.getFirstLinkpathDest(target, from);
        const name = (m[2] ?? target.split('/').pop() ?? '').trim();
        return {key: (target.split('/').pop() ?? target).toLowerCase(), path: dest?.path ?? '', name};
    }
    titlesOf(companyKey: string, medium: CompanyMedium = 'game'): TFile[] {
        let map = this.maps.get(medium);
        if (!map) {
            map = new Map();
            for (const file of this.app.vault.getMarkdownFiles()) {
                if (!file.path.startsWith(COMPANY_ROOT[medium])) continue;
                const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
                if (!fm || String(fm.Type ?? '').toLowerCase() !== medium) continue;
                const seen = new Set<string>();
                for (const [field] of COMPANY_FIELDS[medium]) for (const raw of companyEntries(fm[field])) {
                    const t = this.targetOf(raw, file.path);
                    if (!t?.key || seen.has(t.key)) continue;
                    seen.add(t.key);
                    map.set(t.key, [...(map.get(t.key) ?? []), file]);
                }
            }
            this.maps.set(medium, map);
        }
        return map.get(companyKey) ?? [];
    }

    studioOf(file: TFile): {name: string; label: string} | null {
        const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        const name = this.targetOf(companyEntries(fm.Distributor)[0], file.path)?.name ?? '';
        return name ? {name, label: studioLabel(name)} : null;
    }
}

export interface CompanyDeps {app: App; index: CompanyIndex; cover(file: TFile): string; compact: boolean; connections?: ConnectionsDeps;}



export function renderCompanies(el: HTMLElement, file: TFile, deps: CompanyDeps, medium: CompanyMedium = 'game', only?: 'Developer' | 'Publisher'): number {
    // The company lines are a paragraph in some game notes and a bulleted list in others (149 of 329 games).
    const p = medium === 'game' ? el.querySelector<HTMLElement>(':scope > p, :scope > ul') : null;
    if ((medium === 'game' && !p) || el.querySelector('.library-companies')) return 0;
    const fm = deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const rows = new Map<string, {key: string; path: string; name: string; roles: string[]}>();
    for (const [key, role] of COMPANY_FIELDS[medium]) {
        if (only && key !== only) continue;
        for (const raw of companyEntries(fm[key])) {
            const t = deps.index.targetOf(raw, file.path);
            const name = t?.name || clean(raw.replace(/^\[\[|\]\]$/gu, ''));
            if (!name) continue;
            const id = t?.key || name.toLowerCase();
            const row = rows.get(id) ?? {key: id, path: t?.path ?? '', name, roles: []};
            if (!row.roles.includes(role)) row.roles.push(role);
            rows.set(id, row);
        }
    }
    if (!rows.size) return 0;
    const noun = medium === 'game' ? 'games' : 'movies';
    const list = createDiv({cls: 'library-companies library-ui' + (deps.compact ? ' is-compact' : '')});
    for (const row of rows.values()) {
        const item = list.createDiv({cls: 'library-company'});


        const head = item.createDiv({cls: 'library-company-head'});
        const title = head.createDiv({cls: 'library-company-title'});
        if (row.path) {const a = title.createEl('a', {cls: 'internal-link library-company-name', text: row.name, href: row.path}); a.dataset.href = row.path;}
        else title.createSpan({cls: 'library-company-name', text: row.name});
        title.createSpan({cls: 'library-company-roles', text: row.roles.join(' · ')});
        const others = deps.index.titlesOf(row.key, medium).filter(f => f.path !== file.path);
        if (!others.length) {head.createDiv({cls: 'library-company-count', text: `No other ${noun} in Library`}); continue;}
        const connections = deps.connections, sourcePath = file.path;
        coverShelf(item, head, others, deps, medium, undefined, {lead: connections ? (menu, target) => dispatchCompanyConnectionMenu(menu, file, target, {
            ...connections,
            canCurate: source => source === file && file.path === sourcePath && item.isConnected && connections.canCurate?.(source) !== false,
        }) : undefined});
        syncCompanyHides(list, new Set(curationOf(deps.app, file).hidden.map(f => f.path)));
    }
    if (p) p.replaceWith(list); else el.appendChild(list);
    return 1;
}

/** The existing company cover strip, also used for people. */
export function coverShelf(item: HTMLElement, head: HTMLElement, titles: readonly TFile[], deps: Pick<CompanyDeps, 'app' | 'cover'>, medium: CompanyMedium | PeopleMedium, register?: (cleanup: () => void) => void, options: {limit?: number; downloaded?: false; canOpenMenu?: (file: TFile) => boolean; lead?: (menu: Menu, file: TFile) => void | Promise<void>} = {}): void {
        // App Store shelf: one row of covers, and "See all" (only when the row can't show them all) expands it in place.
        const strip = item.createDiv({cls: 'library-company-strip'});

        const all = seeAll(head, titles.length, open => {strip.toggleClass('is-expanded', open); strip.querySelectorAll<HTMLElement>('.library-company-cover').forEach((tile, i) => tile.hidden = !open && i >= (options.limit ?? Infinity)); if (open) arrive(strip);});
        all.removeClass('library-credits-more'); all.addClass('library-company-all');
        const win = item.ownerDocument.defaultView;


        const fits = () => item.toggleClass('has-more', strip.hasClass('is-expanded') || titles.length > (options.limit ?? Infinity) || coversCutOff(strip));
        if (win && typeof win.ResizeObserver === 'function') {const observer = new win.ResizeObserver(fits); observer.observe(strip); register?.(() => observer.disconnect());}
        for (const [i, title] of titles.entries()) {

            const tile = strip.createEl('a', {cls: 'library-company-cover', href: title.path});

            tile.dataset.path = title.path; tile.hidden = i >= (options.limit ?? Infinity);
            const src = deps.cover(title), name = String(deps.app.metadataCache.getFileCache(title)?.frontmatter?.Title ?? title.basename).replace(/\s*\(\d{4}\)\s*$/u, '');
            const art = tile.createDiv({cls: 'library-company-art'});
            if (src) art.createEl('img', {attr: {src, alt: name, loading: 'lazy', draggable: 'false'}});
            const fm = deps.app.metadataCache.getFileCache(title)?.frontmatter ?? {};
            const ownMedium = title.path.startsWith('Library/Books/') ? 'book' : title.path.startsWith('Library/Video Games/') ? 'game' : title.path.startsWith('Library/TV/') ? 'tv' : medium;
            paintPosterSignals(art, {...posterSignals(fm, ownMedium), ...(options.downloaded === false ? {downloaded: false} : {})});
            tile.createDiv({cls: 'library-company-cover-title', text: name});
            tile.addEventListener('click', event => {event.preventDefault(); void deps.app.workspace.getLeaf(Keymap.isModEvent(event)).openFile(title);});
            // A touch hold can outlive this paint. Revalidate at delivery, before the native menu is built.
            const menuFile = () => !options.canOpenMenu || (tile.isConnected && options.canOpenMenu(title)) ? title : null;
            attachFileMenu(deps.app, tile, menuFile, undefined, undefined, options.lead ? menu => options.lead!(menu, title) : undefined);
        }
}


/** Synchronize only this rendered note view; the shelf's menu delegates to its Connections owner. */
export function syncCompanyHides(root: HTMLElement, hidden: ReadonlySet<string>): void {
    root.querySelectorAll<HTMLElement>('.library-companies .library-company, :scope.library-companies > .library-company').forEach(shelf => {
        const tiles = [...shelf.querySelectorAll<HTMLElement>('.library-company-cover')];
        for (const tile of tiles) tile.hidden = hidden.has(tile.dataset.path ?? '');
        const count = tiles.filter(tile => !tile.hidden).length;
        const all = shelf.querySelector<HTMLButtonElement>('.library-company-all');
        if (all && all.getAttribute('aria-expanded') !== 'true') all.setText(`See all ${count}`);
        let empty = shelf.querySelector<HTMLElement>('.library-company-count');
        if (!count && tiles.length) {empty ??= shelf.querySelector('.library-company-head')!.createDiv({cls: 'library-company-count'}); empty.setText('All hidden here');}
        else if (tiles.length) empty?.remove();
        shelf.toggleClass('has-more', count > 0 && !!shelf.querySelector('.library-company-strip') && coversCutOff(shelf.querySelector<HTMLElement>('.library-company-strip')!));
    });
}
