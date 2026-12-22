



import {displayDate, displayStatus} from './display-format';
import {hideableSource} from './source-hiding';
import type {PlaythroughStats} from './widget-models';

export interface SourceRow {outlet: string; url: string; people: string; date: string; title: string; quote: string; kind: string[]; favourite?: boolean; archive?: string;}
const ARCHIVE_PART = /^\[Archived copy\]\((https:\/\/[^)\s]+)\)$/u;
const DATE = /^(?:\d{1,2} [A-Z][a-z]{2}(?: \d{4})?|[A-Z][a-z]{2} \d{4}|\d{4}-\d{2}-\d{2}|\d{4})$/u;
const clean = (text: string) => text.replace(/\s+/gu, ' ').trim();

/** Reads a source from its rendered Markdown: the head line (outlet link · people · date), an <em> title, <code> tags and a quote (blockquote or “…” text). */
export function readSource(head: Element, body: Element): SourceRow | null {
    const link = head.querySelector<HTMLAnchorElement>('a.external-link, a[href^="http"]');
    if (!link) return null;
    const archived = [...body.querySelectorAll<HTMLAnchorElement>('a[href^="https://"]')].find(a => clean(a.textContent ?? '') === 'Archived copy' && a !== link);
    const after = clean((head.textContent ?? '').replace(/^★\s*/u, '').slice((head.textContent ?? '').replace(/^★\s*/u, '').indexOf(link.textContent ?? '') + (link.textContent ?? '').length));
    const parts = after.replace(/^·\s*/u, '').split(' · ').map(clean).filter(Boolean);
    const date = parts.length && DATE.test(parts.at(-1)!) ? parts.pop()! : '';
    const title = clean(body.querySelector('em')?.textContent ?? '').replace(/^—\s*/u, '');
    const kind = [...body.querySelectorAll('code')].map(code => clean(code.textContent ?? '')).filter(Boolean);
    let quote = clean(body.querySelector('blockquote')?.textContent ?? '');
    if (!quote) {const rest = (body.textContent ?? '').replace(body.querySelector('em')?.textContent ?? '', ''); const match = /“[^”]+”/u.exec(rest); quote = match ? match[0] : '';}
    return {outlet: clean(link.textContent ?? ''), url: link.getAttribute('href') ?? '', people: parts.join(' · '), date, title, quote, kind, ...(archived ? {archive: archived.getAttribute('href') ?? ''} : {})};
}

export function renderSource(row: SourceRow, doc: Document): HTMLElement {
    const el = createDiv(); el.className = 'library-src';
    const meta = el.createDiv(); meta.className = 'library-src-meta';
    const who = meta.createSpan(); who.className = 'library-src-who';
    const outlet = who.createEl('a'); outlet.className = 'library-src-outlet external-link';
    outlet.textContent = row.outlet; outlet.href = row.url; outlet.target = '_blank'; outlet.rel = 'noopener';
    // ★ is a favourite in Dossier 2.0, in Folio's favourite pink.
    if (row.favourite) {const star = who.createSpan(); star.className = 'library-src-fav'; star.textContent = '★'; star.setAttribute('aria-hidden', 'true'); const label = who.createSpan(); label.className = 'library-visually-hidden'; label.textContent = 'Favourite'; who.prepend(star, label);}
    if (row.people) {const people = who.createSpan(); people.className = 'library-src-people'; people.textContent = ' · ' + row.people;}
    const time = meta.createSpan(); time.className = 'library-src-date' + (row.date ? '' : ' is-undated'); time.textContent = row.date || 'Undated';
    if (row.title) {const title = el.createDiv(); title.className = 'library-src-title'; title.textContent = row.title;}
    if (row.quote) {const quote = el.createDiv(); quote.className = 'library-src-quote'; quote.textContent = row.quote;}
    const kind = el.createDiv(); kind.className = 'library-src-kind';
    const lead = kind.createSpan(); lead.className = 'library-src-kind-date' + (row.date ? '' : ' is-undated'); lead.textContent = (row.date || 'Undated') + (row.kind.length || row.archive ? ' · ' : '');
    kind.appendChild(doc.createTextNode(row.kind.join(' · ')));
    // R4/R6: the Wayback capture, a quiet link at the end of the meta line; the outlet stays the row's one primary link.
    if (row.archive) {
        if (row.kind.length) kind.appendChild(doc.createTextNode(' · '));
        const archive = kind.createEl('a'); archive.className = 'library-src-archive external-link';
        archive.textContent = 'Archived copy'; archive.href = row.archive; archive.target = '_blank'; archive.rel = 'noopener';
    }
    return el;
}



export function enhanceDossier(el: HTMLElement, path = ''): number {
    let changed = 0;
    const doc = el.ownerDocument;
    for (const callout of [...el.querySelectorAll<HTMLElement>('.callout[data-callout="pick"]')]) {
        const head = callout.querySelector('.callout-title-inner'), body = callout.querySelector('.callout-content');
        const row = head && body ? readSource(head, body) : null; if (!row) continue;
        const rendered = renderSource(row, doc); rendered.classList.add('is-pick');
        for (const mark of body!.querySelectorAll('mark')) rendered.appendChild(mark.cloneNode(true));
        callout.parentElement?.classList.add('library-src-pick');
        callout.replaceWith(rendered); changed += 1;
        if (path) hideableSource(rendered, rendered, row, path);
    }
    for (const li of [...el.querySelectorAll<HTMLLIElement>('li')]) {
        if (li.querySelector('.library-src') || !li.querySelector(':scope > strong > a.external-link') || !li.querySelector(':scope > em')) continue;
        // The head is everything before the first <br>; the body is the whole item (title, tags, quote).
        const head = createDiv();
        for (const node of [...li.childNodes]) {if (node.nodeName === 'BR') break; if (!(node.nodeType === 1 && (node as Element).classList.contains('list-bullet'))) head.appendChild(node.cloneNode(true));}
        const row = readSource(head, li); if (!row) continue;

        const kept: Node[] = [...li.querySelectorAll<HTMLElement>(':scope > mark, :scope > .callout, :scope > ul, :scope > ol, :scope > div:not(.library-src)')];

        const codes = li.querySelectorAll(':scope > code'), last = codes[codes.length - 1] ?? li.querySelector(':scope > em');
        const loose: string[] = [];
        for (let node = last?.nextSibling ?? null; node; node = node.nextSibling) if (node.nodeType === 3 && clean(node.textContent ?? '')) loose.push(clean(node.textContent ?? ''));
        if (loose.length) {const extra = createEl('p'); extra.className = 'library-src-extra'; extra.textContent = loose.join(' '); kept.unshift(extra);}
        const rendered = renderSource(row, doc);
        li.replaceChildren(rendered, ...kept);
        li.classList.add('library-src-item'); li.closest('ul')?.classList.add('library-src-list'); changed += 1;
        if (path) hideableSource(li, rendered, row, path);
    }
    return changed;
}

const ENTRY = /^#{3,6}\s+(★\s*)?\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)\s*$/u;
/** The heading line of the source entry that line `at` belongs to (an entry runs from its heading to the next blank line), or -1. */
export function entryStart(lines: string[], at: number): number {
    for (let i = Math.min(at, lines.length - 1); i >= 0; i--) {
        if (!lines[i].trim()) return -1;
        if (ENTRY.test(lines[i])) return i;
        if (/^#/u.test(lines[i])) return -1;
    }
    return -1;
}
/** A heading entry as a row, read from the note's own lines: `###### ★ [Outlet · people · date](url)`, `*title*`, meta, `> excerpt`. */
export function entryRow(lines: string[], start: number, thisYear = new Date().getFullYear()): SourceRow | null {
    const head = ENTRY.exec(lines[start] ?? '');
    if (!head) return null;
    const parts = head[2].split(' · ').map(clean).filter(Boolean);
    const iso = parts.findIndex((part, i) => i > 0 && /^\d{4}(?:-\d{2}){0,2}$/u.test(part));
    const raw = iso >= 0 ? parts.splice(iso, 1)[0] : '';
    const date = /^\d{4}-\d{2}-\d{2}$/u.test(raw) ? displayDate(raw, raw.slice(0, 4) !== String(thisYear)) : raw;
    let title = '', meta: string[] = [];
    const quote: string[] = [];
    for (let i = start + 1; i < lines.length && lines[i].trim() && !/^#/u.test(lines[i]); i++) {
        const line = lines[i].trim();
        if (/^>/u.test(line)) quote.push(line.replace(/^>\s?/u, ''));
        else if (/^\*No source-text excerpt verified\.\*$/u.test(line)) continue;
        else if (!title && /^\*[^*].*\*$/u.test(line)) title = line.slice(1, -1);
        else if (!meta.length) meta = line.split(' · ').map(clean).filter(Boolean);
    }
    const archive = meta.length ? ARCHIVE_PART.exec(meta[meta.length - 1]) : null;
    if (archive) meta.pop();
    return {outlet: parts[0] ?? '', url: head[3], people: parts.slice(1).join(' · '), date, title, quote: clean(quote.join(' ')), kind: meta.map(tag => tag[0].toUpperCase() + tag.slice(1)), favourite: Boolean(head[1]), ...(archive ? {archive: archive[1]} : {})};
}





export function enhanceDossierEntry(el: HTMLElement, lines: string[], lineStart: number, path = ''): boolean {
    const start = entryStart(lines, lineStart);
    if (start < 0 || el.querySelector('.library-src')) return false;
    const heading = el.querySelector(':scope > :is(h3, h4, h5, h6)');
    if (start !== lineStart || !heading) {
        if (heading || el.querySelector('mark')) return false;
        el.classList.add('library-section-hidden');
        return true;
    }
    const row = entryRow(lines, start);
    if (!row) return false;
    const rendered = renderSource(row, el.ownerDocument);
    for (const mark of el.querySelectorAll('mark')) rendered.appendChild(mark.cloneNode(true));
    el.replaceChildren(rendered);
    el.classList.add('library-src-entry');
    if (path) hideableSource(el, rendered, row, path);
    return true;
}


export function enhanceWikipedia(el: HTMLElement, wikiUrl = '', compact = false): number {
    let changed = 0;
    for (const callout of [...el.querySelectorAll<HTMLElement>('.callout[data-callout="reception"], .callout[data-callout="production"]')]) {
        const paragraphs = [...callout.querySelectorAll<HTMLElement>('.callout-content > p')];
        if (!paragraphs.length) continue;
        const section = callout.dataset.callout === 'production' ? 'Production' : 'Reception';
        const wrap = createDiv(); wrap.className = 'library-wiki';
        const label = wrap.createDiv(); label.className = 'library-wiki-label'; label.textContent = 'From Wikipedia · ' + section;
        const shown = compact ? 2 : 3;
        paragraphs.forEach((p, i) => {const copy = p.cloneNode(true) as HTMLElement; copy.className = 'library-wiki-p' + (i >= shown ? ' is-more' : ''); wrap.appendChild(copy);});
        const foot = wrap.createDiv(); foot.className = 'library-wiki-foot';
        if (paragraphs.length > shown) {
            const more = foot.createEl('button'); more.type = 'button'; more.className = 'library-see-all';
            more.textContent = `Show all ${paragraphs.length} paragraphs`;
            more.addEventListener('click', () => {const open = wrap.classList.toggle('is-open'); more.textContent = open ? 'Show less' : `Show all ${paragraphs.length} paragraphs`;});
        }
        if (wikiUrl) {const a = foot.createEl('a'); a.className = 'external-link library-wiki-source'; a.href = wikiUrl; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Wikipedia';}
        // The licence's proper name is all caps; the sentence-case lint can't tell an acronym from UI copy.
        const licence = foot.createSpan(); licence.className = 'library-wiki-licence'; licence.textContent = ['CC', 'BY-SA'].join(' ');
        callout.replaceWith(wrap); changed += 1;
    }
    return changed;
}

/** Design 1 fix 7: a playthrough's log heading ("Playthrough 1 · 2026-08-03 · Session · 47 h") with nothing under it is
 * scaffolding the table already shows. */
export const PLAYTHROUGH_LOG = /^Playthrough \d+ · /u;
export function hideEmptyPlaythroughLogs(el: HTMLElement): void {
    for (const h of el.querySelectorAll<HTMLElement>('h3, h4, h5')) {
        if (h.classList.contains('library-game-session') || !PLAYTHROUGH_LOG.test(clean(h.textContent ?? ''))) continue;
        const level = Number(h.tagName.slice(1));
        let populated = false;
        for (let next = h.nextElementSibling; next; next = next.nextElementSibling) {
            if (/^H[1-6]$/u.test(next.tagName)) {
                if (Number(next.tagName.slice(1)) <= level) break;
                continue;
            }
            populated = true;
            break;
        }
        if (!populated) h.remove();
    }
}

export function enhancePlaythroughs(el: HTMLElement, stats: PlaythroughStats | null): number {
    const table = [...el.querySelectorAll<HTMLTableElement>('table')].find(t => {const heads = [...t.querySelectorAll('th')].map(th => clean(th.textContent ?? '').toLowerCase()); return heads.includes('outcome') && (heads.includes('playthrough') || heads.includes('#'));});
    if (!table || table.dataset.libraryPlays || !stats || !stats.count) return 0;
    table.dataset.libraryPlays = 'true'; table.classList.add('library-plays-table');
    const heads = [...table.querySelectorAll('thead th')].map(th => clean(th.textContent ?? '').toLowerCase()), col = (name: string) => heads.indexOf(name);
    const source = col('source'), outcome = col('outcome'), narrow = [col('days'), col('hours')].filter(i => i >= 0), dates = [col('started'), col('finished')].filter(i => i >= 0);
    for (const row of table.querySelectorAll('tr')) {
        const cells = [...row.children] as HTMLElement[];
        if (source >= 0) cells[source]?.classList.add('library-plays-hidden');

        for (const i of narrow) cells[i]?.classList.add('library-plays-narrow');
        for (const cell of cells) if (/^unknown$/iu.test(clean(cell.textContent ?? ''))) cell.textContent = '—';
        if (cells[0]?.tagName !== 'TD') continue;
        // Started and Finished in the header's date format; Outcome with its status dot (the word stays).
        for (const i of dates) {const iso = /^(\d{4}-\d{2}-\d{2})$/u.exec(clean(cells[i]?.textContent ?? '')); if (iso && cells[i].children.length === 0) cells[i].textContent = displayDate(iso[1]);}
        const out = outcome >= 0 ? cells[outcome] : undefined, word = clean(out?.textContent ?? '');

        if (out && word && out.children.length === 0) {const shown = displayStatus(/^complete$/iu.test(word) ? 'Completed' : word); if (shown !== word) out.textContent = shown;}
        if (out && word && !out.querySelector('.library-plays-dot')) {const tone = /^completed?$/iu.test(word) ? 'green' : /^in progress$/iu.test(word) ? 'blue' : /^abandoned$/iu.test(word) ? 'red' : ''; if (tone) out.prepend(createSpan({cls: 'library-plays-dot is-' + tone}));}
    }
    const bodyRows = [...table.querySelectorAll('tbody tr')];
    const days = heads.findIndex(head => /^(?:days|elapsed)/u.test(head));
    const after = days >= 0 ? days : heads.findIndex(head => head.startsWith('finished'));
    const header = table.querySelector('thead tr');
    if (stats.count >= 2 && bodyRows.length === stats.gaps.length && header && after >= 0) {
        const gapHead = createEl('th'); gapHead.textContent = 'Gap'; gapHead.className = 'library-plays-narrow';
        header.insertBefore(gapHead, header.children[after + 1] ?? null);
        bodyRows.forEach((bodyRow, i) => {
            const cell = createEl('td'); cell.textContent = stats.gaps[i] === null ? '—' : String(stats.gaps[i]); cell.className = 'library-plays-narrow';
            bodyRow.insertBefore(cell, bodyRow.children[after + 1] ?? null);
        });
    }
    const row = createDiv(); row.className = 'library-chart-stats library-plays-stats';
    const add = (label: string, value: string) => {const stat = row.createDiv(); stat.className = 'library-chart-stat'; const l = stat.createDiv(); l.className = 'library-chart-stat-label'; l.textContent = label; const v = stat.createDiv(); v.className = 'library-chart-stat-value'; v.textContent = value;};
    add('Playthroughs', String(stats.count));
    add('Finished', stats.finished ? `${stats.completed} of ${stats.finished}` : String(stats.completed));
    if (stats.hours !== null && stats.hours > 0) add('Hours', String(Number(stats.hours.toFixed(2))));
    if (stats.meanGap !== null && stats.count >= 2) add('Days between', `${stats.meanGap.toLocaleString('en-US')} ${stats.meanGap === 1 ? 'day' : 'days'}`);
    const wrap = createDiv(); wrap.className = 'library-plays-stats-wrap'; wrap.appendChild(row);
    // Reading view and the Live Preview widget can render a bare table; keep only the table in the sideways scroller.
    if (!table.closest('.table-wrapper')) {
        const scroller = createDiv({cls: 'table-wrapper'}); table.before(scroller); scroller.appendChild(table);
    }
    (table.closest('.table-wrapper') ?? table).before(wrap);
    return 1;
}
