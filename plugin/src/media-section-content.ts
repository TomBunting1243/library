import {supportedBookLines} from './book-highlight-ranges';
import type {NoteLines} from './page-rhythm';
import {passageLines} from './slotbox-note';

// Only complete sections can use the whole-note browser. Other Books
// retain native blocks around independently verified passage ranges.
const books = new WeakMap<NoteLines, Set<number>>();
export function bookSections(note: NoteLines): ReadonlySet<number> {
    const known = books.get(note);
    if (known) return known;
    const lines = passageLines(note.text), sections = new Set<number>();
    const single = lines.filter(line => /^##\s+.*highlights/iu.test(line)).length === 1;
    for (let i = 0; i < lines.length; i++) {
        if (!/^## Highlights\s*$/iu.test(lines[i])) continue;
        let end = i + 1;
        while (end < lines.length && !/^#{1,2}\s/u.test(lines[end])) end++;
        if (single && supportedBookLines(lines, i + 1, end)) sections.add(i);
    }
    books.set(note, sections);
    return sections;
}

// Some templates print just the name from a linked company field. Match
// plain text to the exact label the shelf displays. A link in the body must
// still agree in full, including its path and alias.
function companyLabel(value: string, field: unknown): boolean {
    if (field === value) return true;
    if (typeof field !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'’&,+()!-]*$/u.test(value)) return false;
    const link = /^\[\[([^[\]|#\r\n]+)(?:\|([^[\]|\r\n]+))?\]\]$/u.exec(field);
    return !!link && value === (link[2] ?? link[1].trim().replace(/\.md$/u, '').split('/').pop())?.trim();
}

export function companyRows(lines: readonly string[], start: number, fields?: Record<string, unknown>, through = start, role = ''): boolean {
    let rows = 0, i = start;
    for (; i < lines.length && !/^#{1,2}\s/u.test(lines[i]); i++) {
        const line = lines[i].trimEnd();
        if (!line) continue;
        const heading = /^### (Developer|Publisher)s$/u.exec(line);
        if (heading) {
            if (role ? !rows || role !== 'Developer' || heading[1] !== 'Publisher' : heading[1] !== 'Developer') return false;
            role = heading[1];
            rows = 0;
            continue;
        }
        const label = '**' + role + '**: ';
        const value = line.startsWith('- ') ? line.slice(2) : line.startsWith(label) ? line.slice(label.length) : '';
        if (!role || !value || fields && !companyLabel(value, [fields[role]].flat()[rows])) return false;
        if (rows && (!lines[i - 1].trim() || line.startsWith('- ') !== lines[i - 1].startsWith('- '))) return false;
        rows++;
    }
    return rows > 0 && i > through;
}
