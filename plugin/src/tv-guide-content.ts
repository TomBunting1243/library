import type {NoteLines} from './page-rhythm';

interface Guide {
    count: number;
    // Inclusive source lines, coalesced only across blank lines.
    runs: {first: number; last: number}[];
}
interface Guides {
    kind: string;
    headings: Map<number, Guide>;
    managed: Set<number>;
}
const cache = new WeakMap<NoteLines, Guides>();
const caption = /^> \[!(?:success|todo|done)\][-+]? \*\*(.+)\*\*$/u;
const still = /^> !(?:\[[^\]]*\]\(.+\)|\[\[.+\]\])$/u;
const timing = /^> \*(?:TBA|\d{4}-\d\d-\d\d)(?: • \d+ ?(?:m|min))?\*$/u;
const totals = /^> \*(?:TBA|\d{4}) • \d+ Episodes?\*$/u;

/** Read only the slots emitted by tv-render and the older linked-title guide.
 * A numbered heading alone is not permission to hide its body. The first
 * quoted synopsis after the date belongs to the protected row, never to a
 * following Review, paragraph, link list or example. */
export function tvGuides(note: NoteLines, kind: string): Guides {
    const known = cache.get(note);
    if (known?.kind === kind) return known;
    const headings = new Map<number, Guide>(), managed = new Set<number>();
    const result = {kind, headings, managed};
    cache.set(note, result);
    const episode = kind === 'tv-season', label = episode ? 'Episodes' : 'Seasons';
    const entry = episode ? /^### Episode (\d+)(?:: (.+))?$/u : /^### Season (\d+)$/u;
    const date = episode ? timing : totals;
    const {lines} = note;
    let frontmatter = lines[0]?.trim() === '---';
    let guide: Guide | undefined, title = '', start = -1;
    for (let i = 0; i < lines.length; i++) {
        if (frontmatter) {
            if (i && /^(?:---|\.\.\.)\s*$/u.test(lines[i])) frontmatter = false;
            continue;
        }
        if (note.edges.has(i)) {guide = undefined; start = -1; continue;}
        if (note.protected.has(i)) continue;
        const line = lines[i].trimEnd();
        if (/^ {0,3}#{1,6}(?:[ \t]|$)/u.test(line)) {
            start = -1;
            if (/^ {0,3}#{1,2}(?:[ \t]|$)/u.test(line)) {
                guide = line === '## ' + label ? {count: 0, runs: []} : undefined;
                if (guide) headings.set(i, guide);
            } else if (guide) {
                const match = entry.exec(line);
                if (match) {
                    start = i;
                    title = match[2] ?? line.slice(4);
                }
            }
            continue;
        }
        if (!guide) continue;
        if (line === '\x60\x60\x60library' && lines[i + 1]?.trimEnd() === 'view tv-' + label.toLowerCase()
            && lines[i + 2]?.trimEnd() === '\x60\x60\x60') {
            managed.add(i).add(i + 1).add(i + 2);
            i += 2;
            continue;
        }
        if (line === (episode ? '_No episode data available yet._' : '_No season notes generated yet._')) managed.add(i);
        if (start < 0) continue;
        // Never treat an italic date in a personal callout as guide data.
        if (/^>\s*\[!/u.test(line) && !caption.test(line)) {
            while (lines[i + 1]?.startsWith('>')) i++;
            continue;
        }
        const token = caption.exec(line)?.[1];
        const same = !managed.has(start) && (token === title || token && /^\[\[[^\]|]+\|([^\]]+)\]\]$/u.exec(token)?.[1] === title);
        if (!same && !date.test(line)) continue;
        if (!managed.has(start)) {
            // A date can also stand alone in a compact guide. If an edited
            // heading and the callout disagree, retain both native titles.
            if (same || !title.includes('[') && lines.slice(start + 1, i).every(l => !l.trim())) managed.add(start);
            else if (caption.test(lines[i - 2] ?? '') && (still.test(lines[i - 1]) || /^>\s*$/u.test(lines[i - 1]))) managed.add(i - 1);
            guide.count++;
        }
        managed.add(i);
        if (same) {
            if (still.test(lines[i + 1]?.trimEnd() ?? '') || /^>\s*$/u.test(lines[i + 1] ?? '')) managed.add(++i);
            continue;
        }
        start = -1;
        if (/^>\s*$/u.test(lines[i + 1] ?? '')) managed.add(++i);
        if (/^> (?!\[|!\[|#{1,6} |[-+*] |\x60{3}|~~~)\S/u.test(lines[i + 1] ?? '')) managed.add(++i);
        if (/^>\s*$/u.test(lines[i + 1] ?? '')) managed.add(++i);
    }
    let run: Guide['runs'][number] | undefined;
    guide = undefined;
    for (let i = 0; i < lines.length; i++) {
        if (headings.has(i)) guide = headings.get(i);
        if (!lines[i].trim()) continue;
        if (!guide || !managed.has(i)) {run = undefined; continue;}
        if (!run) guide.runs.push(run = {first: i, last: i});
        else run.last = i;
    }
    return result;
}

// A soft break can keep a personal link in the same paragraph as the
// synopsis. Isolate only the verified prefix, leaving the link node intact.
const prefixes = new WeakSet<Element>();
function synopsisPrefix(p: HTMLElement, source: string): HTMLElement | undefined {
    const first = p.firstElementChild;
    if (first && prefixes.has(first)) return first as HTMLElement;
    const summary = source.slice(2).trim().replace(/\\\|/gu, '|');
    if (!summary) return;
    for (const node of p.childNodes) {
        if (node.nodeType !== 3) continue;
        const text = node.textContent ?? '', at = text.indexOf(summary);
        if (at === -1 || text.slice(0, at).trim()) continue;
        const range = p.ownerDocument.createRange();
        range.setStart(p, 0);
        range.setEnd(node, at + summary.length);
        const prefix = p.ownerDocument.createElement('span');
        range.surroundContents(prefix);
        prefixes.add(prefix);
        return prefix;
    }
}

/** Obsidian normally delivers one heading or callout per section. A host
 * that also owns authored blocks must stay visible. Fold only its matching
 * generated children, keeping the native nodes and their handlers intact. */
export function tvGuideOriginals(el: HTMLElement, note: NoteLines, guides: Guides, first: number, last: number): HTMLElement[] {
    let generated = false, mixed = false;
    for (let i = first; i <= last; i++) {
        if (!note.lines[i]?.trim()) continue;
        if (guides.managed.has(i)) generated = true;
        else mixed = true;
    }
    if (!generated) return [];
    if (!mixed) return [el];
    const originals: HTMLElement[] = [], {lines} = note;
    const headings = el.querySelectorAll<HTMLElement>(':scope > h3');
    const quotes = el.querySelectorAll<HTMLElement>(':scope > .callout, :scope > blockquote');
    let h = 0, q = 0;
    for (let i = first; i <= last; i++) {
        if (note.protected.has(i)) continue;
        if (/^### /u.test(lines[i])) {
            const node = headings[h++];
            if (node && guides.managed.has(i) && (node.dataset.heading ?? node.textContent?.trim()) === lines[i].slice(4).trimEnd()) originals.push(node);
        }
        if (!lines[i]?.startsWith('>') || i > first && lines[i - 1].startsWith('>')) continue;
        const quote = quotes[q++];
        const keepTitle = !guides.managed.has(i);
        if (!quote || keepTitle && (!caption.test(lines[i]) || !guides.managed.has(i + 1))) continue;
        let end = keepTitle ? i + 1 : i;
        while (end <= last && lines[end].startsWith('>') && guides.managed.has(end)) end++;
        if (end > last || !lines[end].trim() || !lines[end].startsWith('>') && quote.nextElementSibling) {
            const content = keepTitle ? quote.querySelector<HTMLElement>(':scope > .callout-content') : quote;
            if (content) originals.push(content);
            continue;
        }
        // A quoted paragraph added after the generated synopsis is still in
        // this callout. Keep the callout and its personal paragraphs native.
        const title = quote.querySelector<HTMLElement>(':scope > .callout-title');
        if (title && !keepTitle) originals.push(title);
        const paragraphs = quote.querySelectorAll<HTMLElement>(':scope > .callout-content > p, :scope > p');
        let paragraph = 0;
        for (let j = i + (title ? 1 : 0); j < end; j++) {
            if (/^>\s*$/u.test(lines[j])) continue;
            while (j + 1 < end && !/^>\s*$/u.test(lines[j + 1])) j++;
            const p = paragraphs[paragraph++];
            if (!p) break;
            const covered = j + 1 < end ? p : synopsisPrefix(p, lines[j]);
            if (covered) originals.push(covered);
        }
    }
    return originals;
}
