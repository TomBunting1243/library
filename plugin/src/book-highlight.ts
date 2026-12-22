import {inspectMarkdown} from './markdown-regions';
import {highlightsIn, keyOf, marginNoteLine, plainQuote} from './slotbox-note';
import {marginsIn} from './margins-model';

function review(): never {throw new Error('Check the Highlights section in this Book before adding a passage.');}

// A decorated heading is evidence of an existing section, never an insertion point.
function highlightsLabel(text: string) {
    const label = plainQuote(text).replace(/<[^>]*>/gu, '').replace(/[*_~=\x60]/gu, '')
        .replace(/[ \t]+\^[a-z0-9-]+[ \t]*$/iu, '').trim();
    return /^highlights$/iu.test(label);
}

function location(before: string) {
    const front = /^\uFEFF?---(\r?\n)[\s\S]*?^---(?:\r?\n|$)/mu.exec(before);
    if (!front || front.index !== 0) return review();
    const start = front[0].length, nl = front[1];
    let at: number | undefined, previous = '';
    const {fence, closing} = inspectMarkdown(before.slice(start), (line, offset, hidden) => {
        if (/^ {0,3}(?:=+|-+)[ \t]*$/u.test(line) && highlightsLabel(previous)) review();
        previous = line;
        const heading = /^ {0,3}#{1,6}[ \t]+(.+)$/u.exec(line);
        if (!heading || !highlightsLabel(heading[1].replace(/[ \t]+#+[ \t]*$/u, ''))) return;
        if (hidden || at != null || !/^##[ \t]+Highlights[ \t]*$/iu.test(line)) review();
        at = start + offset + line.length;
    });
    if (fence || closing) review();
    return {nl, at};
}

/** Insert once, then prove the new quotation and its optional annotation with the same
 * readers used by linked notes and Margins. Never reserialize a Book or its properties. */
export function addBookHighlight(before: string, passage: string, thought: string): string {
    const quote = passage.replace(/\r\n?/gu, '\n').trim(), note = thought.trim();
    const lines = quote.split('\n');
    if (!quote || /[\r\n]/u.test(note) || lines.some(line => marginNoteLine.test(line))
        || (quote + note).includes('\u0000') || /(?:<!--|-->|%%|\$\$|\uFFFD|^\[!)/imu.test(quote + '\n' + note)) {
        throw new Error('Use a plain passage and a separate, single-line note.');
    }
    const {nl, at} = location(before);
    const existing = highlightsIn(before);
    const key = keyOf({quote, readwise: null});
    // The same passage may already have a Readwise ID. Compare text only for
    // insertion in this Book, keeping IDs and original link targets for lookup.
    if (existing.some(row => keyOf({quote: row.quote, readwise: null}) === key)) throw new Error('This passage is already in Highlights.');
    const block = lines.map(line => '> ' + line).join(nl) + (note ? nl + nl + '**Note: ' + note + '**' : '');
    const prefix = at == null ? before + (before.endsWith('\n\n') || before.endsWith('\r\n\r\n') ? '' : before.endsWith('\n') ? nl : nl + nl) + '## Highlights' : before.slice(0, at);
    const suffix = at == null ? '' : before.slice(at);
    const after = prefix + nl + nl + block + (/^\r?\n[ \t]*\r?\n/u.test(suffix) ? '' : nl) + suffix;
    const rows = highlightsIn(after), inserted = rows.find(row => keyOf(row) === key);
    if (rows.length !== existing.length + 1 || !inserted || inserted.readwise || inserted.lineEnd - inserted.lineStart + 1 !== lines.length) review();
    const old = marginsIn(before, existing), next = marginsIn(after, rows);
    const prior = next.filter(row => row.highlight !== inserted);
    if (prior.length !== old.length || next.length !== old.length + Number(Boolean(note))
        || note && !next.some(row => row.highlight === inserted && row.note === note)) review();
    if (prior.some((row, i) => row.note !== old[i].note || row.quote !== old[i].quote
        || (row.highlight && keyOf(row.highlight)) !== (old[i].highlight && keyOf(old[i].highlight)))) review();
    return after;
}
