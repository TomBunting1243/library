import {inspectMarkdown} from './markdown-regions';

export const marginNoteLine = /^((?:>[ \t]?)?\*\*Note:[ \t]*)(.+?)(\*\*)?[ \t]*$/u;
export const marginFormatError = 'Keep the note in one paragraph. Check the Markdown and copy your draft before trying again.';
export const quotePrefix = (line: string) => /^>[ \t]?/u.exec(line)?.[0] ?? '';

// Only a whole, same-level paragraph owns its closing delimiter. An older
// unclosed Note still displays its first line but cannot authorize a splice.
const block = /^(?:#{1,6}(?:\s|$)|>|(?:[-+*]|\d+[.)])(?:\s|$)|[-=]+$|(?:[-_*]\s*){3,}|~{3,}|\x60{3,}|<|\||\*\*|\[!|\[[^\]]+\]:|\^[-\w]+$|(\*|_{1,2}|~~|==|\x60{1,2})\S.*\1$)/u;
function simpleInline(line: string): boolean {
    if (line.includes('\u0000') || /<!--|-->|%%|\$\$|[\r\u2028\u2029\uFFFD]|\*\*Note:/u.test(line)) return false;
    // Support paired inline emphasis, including a bold word at the end.
    // An earlier close followed by unrelated formatting isn't a pair.
    const plain = line.replace(/(\*{2,3})(?=[^\s*])[^*]*?[^\s*]\1/gu, '');
    return !plain.includes('**') && (!plain.endsWith('*') || /\*[^*]+\*$/u.test(plain));
}

export function marginSpan(lines: readonly string[], start: number) {
    const first = marginNoteLine.exec(lines[start]);
    if (!first) return;
    const prefix = first[1], quoted = prefix.startsWith('>'), parts: string[] = [];
    // A fence inside a quote has its own extent. Inspect only that run with
    // the quote prefix removed, leaving the literal lines in the passage.
    if (quoted) for (let i = start - 1; lines[i]?.startsWith('>'); i--) {
        if (!/\x60{3}|~~~|</u.test(lines[i])) continue;
        while (lines[i - 1]?.startsWith('>')) i--;
        const run = lines.slice(i, start + 1).map(line => line.slice(quotePrefix(line).length));
        let protectedLine = false;
        inspectMarkdown(run.join('\n'), (_line, _at, hidden) => {protectedLine = hidden;});
        if (protectedLine) return;
        break;
    }
    for (let i = start; i < lines.length; i++) {
        const raw = lines[i];
        if (raw.startsWith('>') !== quoted) break;
        const line = raw.slice(i === start ? prefix.length : quotePrefix(raw).length);
        const trimmed = line.trimEnd();
        // A complete inline pair can end the opening line before a soft break.
        const closed = trimmed.endsWith('**') && (i !== start || !simpleInline(trimmed));
        const body = closed ? trimmed.slice(0, -2) : line;
        if (!body.trim() || !simpleInline(body)) break;
        if (i !== start && (/^(?: {4}| *\t)/u.test(line) || block.test(body.trim()) || !closed && body.includes('**'))) break;
        parts.push(body);
        if (closed) {
            if (/[\s\\]$/u.test(body)) break;
            const next = lines[i + 1];
            if (next && next.startsWith('>') === quoted && /^ {0,3}(?:=+|-+)[ \t]*$/u.test(next.slice(quotePrefix(next).length))) break;
            return {end: i, note: parts.join('\n'), prefix, closed: true};
        }
    }
    return {end: start, note: first[2].trim(), prefix, closed: false};
}

/** Preserve quote lines on either side of annotations within the same run. */
export function passageText(lines: readonly string[], start = 0, end = lines.length - 1): string {
    const parts: string[] = [];
    for (let i = start; i <= end; i++) {
        const span = marginSpan(lines, i);
        if (span) i = span.end;
        else parts.push(lines[i].slice(quotePrefix(lines[i]).length));
    }
    return parts.join('\n');
}
