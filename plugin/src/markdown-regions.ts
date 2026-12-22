const htmlBlankLine = /^[ \t]*$/u;
// Block and standalone tags hold Markdown until a blank line. Delimited forms below can span blanks.
const htmlBlockTag = /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[ \t]|\/?>|$)/iu;
const standaloneHtmlTag = /^(?:<\/[a-z][a-z0-9-]*[ \t]*>|<[a-z][a-z0-9-]*(?:[ \t]+[a-z_:][\w.:-]*(?:[ \t]*=[ \t]*(?:"[^"]*"|'[^']*'|[^ \t"'=<>\x60]+))?)*[ \t]*\/?>)[ \t]*$/iu;

// A physical line can close one protected region and immediately open another.
// Scan delimiters in order, leaving the enclosing block's blank-line rule independent.
const literalToken = /\x60+|\$\$|<!--|-->|%%|<!\[CDATA\[|\]\]>|<\?|\?>|<![a-z]|<\/?details(?=[ \t>]|$)|<\/(pre|script|style|textarea|xmp)[ \t]*>|<(pre|script|style|textarea|xmp)(?=[ \t>]|$)|>/giu;

// A code span ends at the next run of exactly the same length. Unmatched ticks are prose.
function codeEnds(text: string) {
    const next = new Map<number, number>(), ends = new Map<number, number>();
    for (const run of [...text.matchAll(/\x60+/gu)].reverse()) {
        const width = run[0].length, end = next.get(width);
        if (end != null) ends.set(run.index, end);
        next.set(width, run.index + width);
    }
    return ends;
}

function endOfLine(text: string, closing: string, block: boolean, visible?: string[], wrap?: (open: boolean, column: number) => void) {
    let markup = block || !!closing || /^ {0,3}</u.test(text);
    let code = 0, start = 0;
    let ends: Map<number, number> | undefined;
    for (const match of text.matchAll(literalToken)) {
        if (match.index < code) continue;
        const token = match[0].toLowerCase();
        if (closing) {
            if (token === closing || (closing === '>' && token.endsWith('>'))
                || (match[1] && closing === '</' + match[1].toLowerCase() + '>')) closing = '';
            if (!closing) start = match.index + token.length;
        } else if (!block && token[0] === '\x60') {
            let at = match.index;
            while (at && text[at - 1] === '\\') at--;
            if ((match.index - at) % 2) continue;
            code = (ends ??= codeEnds(text)).get(match.index) ?? 0;
            if (code) {
                visible?.push(text.slice(start, match.index));
                start = code;
            }
        } else if (token === '<!--' || token === '%%' || token === '$$') {
            visible?.push(text.slice(start, match.index));
            closing = token === '<!--' ? '-->' : token;
            markup = true;
        } else if (markup) {
            if (token === '<details' || token === '</details') wrap?.(token === '<details', match.index);
            else if (match[2]) closing = '</' + match[2].toLowerCase() + '>';
            else if (token === '<![cdata[') closing = ']]>';
            else if (token === '<?') closing = '?>';
            else if (token.startsWith('<!')) closing = '>';
            if (closing) visible?.push(text.slice(start, match.index));
        }
    }
    if (!closing) visible?.push(text.slice(start));
    return closing;
}

/** Separate runs so a link split by hidden markup cannot become a source. */
export function visibleInlineRuns(text: string): string[] {
    const runs: string[] = [];
    endOfLine(text, '', false, runs);
    return runs;
}

// List indentation belongs to the container. A closing fence may have three extra spaces.
function openFence(line: string) {
    let rest = line;
    for (;;) {
        const prefix = /^ {0,3}(?:[-+*]|\d{1,9}[.)])[ \t]{1,4}/u.exec(rest)?.[0];
        if (!prefix) break;
        rest = rest.slice(prefix.length);
    }
    const mark = /^ {0,3}(\x60{3,}|~{3,})(.*)$/u.exec(rest);
    if (mark && (mark[1][0] !== '\x60' || !mark[2].includes('\x60'))) {
        return {fence: mark[1], indent: line.length - rest.length};
    }
}


function htmlTagEnd(text: string, at: number, quote = ''): {end: number; quote: string} {
    for (; at < text.length; at++) {
        const char = text[at];
        if (quote) {
            if (char === quote) quote = '';
        } else if (char === '"' || char === "'") quote = char;
        else if (char === '>') return {end: at + 1, quote: ''};
    }
    return {end: -1, quote};
}

/** Authenticate details at their tag offsets, not in inline code or another tag's attributes. */
function detailsTokens(text: string) {
    const tokens = new Map<number, boolean>();
    const lexer = /\x60+|<!--|<!\[CDATA\[|<\?|\$\$|%%|<\/?([a-z][a-z0-9-]*)(?=[ \t/>]|$)/giu;
    const literalEnd = new Map([['<!--', '-->'], ['<![cdata[', ']]>'], ['<?', '?>'], ['$$', '$$'], ['%%', '%%']]);
    let code: ReturnType<typeof codeEnds> | undefined;
    let inLine = 0;
    for (let match = lexer.exec(text); match; match = lexer.exec(text)) {
        if (!match[1]) {
            if (match[0][0] === '\x60') lexer.lastIndex = (code ??= codeEnds(text)).get(match.index) ?? lexer.lastIndex;
            else {
                const close = literalEnd.get(match[0].toLowerCase())!;
                const end = text.indexOf(close, lexer.lastIndex);
                if (end < 0) break;
                lexer.lastIndex = end + close.length;
            }
            continue;
        }
        const {end, quote} = htmlTagEnd(text, lexer.lastIndex);
        const name = match[1].toLowerCase();
        if (name === 'details') {
            if (match[0][1] !== '/') {tokens.set(match.index, true); inLine++;}
            // A multiline disclosure needs its own close line. Also accept a
            // complete same-line disclosure whose opener was lexed on this line.
            else if (end > 0 && !text.slice(end).trim()
                && (inLine || /^ {0,3}$/u.test(text.slice(0, match.index)))) tokens.set(match.index, false);
        }
        if (end < 0) return {tokens, pending: {quote}};
        lexer.lastIndex = end;
        if (match[0][1] !== '/' && /^(?:pre|script|style|textarea|xmp)$/u.test(name)) {
            const close = new RegExp('</' + name + '[ \\t]*>', 'giu');
            close.lastIndex = end;
            if (!close.exec(text)) break;
            lexer.lastIndex = close.lastIndex;
        }
    }
    return {tokens, pending: undefined};
}

export interface MarkdownRegions {
    standaloneDollar?: boolean;
    standaloneDetailsClose?: boolean;
    transparentDetailsAt?: number;
    onTransparentDetailsClose?: (at: number) => void;
}

/** Inspect physical lines while keeping fenced examples and literal regions out of note edits. */
export function inspectMarkdown(body: string, visit: (text: string, at: number, protectedLine: boolean) => void, regions?: MarkdownRegions) {
    // Obsidian can render Markdown inside a disclosure after a blank line.
    // It is still inside the author's example. Never adopt it as a note section.
    let fence = '', closing = '', block = false, indent = 0, details = 0;
    let at = 0, transparentDetails = false;
    let tags: ReturnType<typeof detailsTokens> | undefined;
    let pendingTag: {quote: string} | undefined;
    const wrap = (open: boolean, column: number) => {
        if (regions?.standaloneDetailsClose && tags?.tokens.get(column) !== open) return;
        if (open) {
            if (!details && at === regions?.transparentDetailsAt) transparentDetails = true;
            details++;
        } else if (details && !--details && transparentDetails) {
            transparentDetails = false;
            regions?.onTransparentDetailsClose?.(at);
        }
    };
    for (const line of body.matchAll(/[^\n]*\n|[^\n]+$/gu)) {
        at = line.index;
        const text = line[0].replace(/\r?\n$/u, '');
        // An attribute can contain a physical line that looks exactly like a
        // closing tag or a field. The whole continuation belongs to its tag.
        if (pendingTag) {
            const {end, quote} = htmlTagEnd(text, 0, pendingTag.quote);
            pendingTag = end < 0 ? {quote} : undefined;
            visit(text, at, true);
            continue;
        }
        if (block && htmlBlankLine.test(text)) block = false;
        // Indented code can illustrate an opener without starting a literal
        // region. Still let existing fences and comments consume their closers.
        if (!closing && !fence && !block && /^(?: {4}| {0,3}\t)/u.test(text)) {
            visit(text, at, true);
            continue;
        }
        // Scope pasted standalone-dollar examples before looking for any
        // headings or HTML. Inline dollars never open this region.
        const dollar = regions?.standaloneDollar && /^ {0,3}\$[ \t]*$/u.test(text);
        if (closing === '$' || (dollar && !closing && !fence && !block)) {
            visit(text, at, true);
            if (dollar) closing = closing ? '' : '$';
            continue;
        }
        if (!closing && !fence) {
            const html = /^ {0,3}(<[^\n]*)$/u.exec(text)?.[1];
            const wrapper = at === regions?.transparentDetailsAt
                || (transparentDetails && details === 1 && /^ {0,3}<\/details[ \t]*>[ \t]*$/iu.test(text));
            if (html && !wrapper && !/^<(?:pre|script|style|textarea|xmp)(?=[ \t>]|$)/iu.test(html)
                && (htmlBlockTag.test(html) || standaloneHtmlTag.test(html))) block = true;
        }
        visit(text, at, Boolean(block || closing || fence || details > Number(transparentDetails)));
        if (fence) {
            const end = /^([ \t]*)(\x60{3,}|~{3,})[ \t]*$/u.exec(text);
            if (end && end[1].length >= indent && end[1].length <= indent + 3 && end[2].startsWith(fence)) fence = '';
        } else {
            const start = (!block || details) && !closing && openFence(text);
            if (start) ({fence, indent} = start);
            else {
                tags = regions?.standaloneDetailsClose && !closing && (details || /^ {0,3}</u.test(text)) ? detailsTokens(text) : undefined;
                pendingTag = tags?.pending;
                closing = endOfLine(text, closing, block, undefined, wrap);
            }
        }
    }
    return {fence, closing: closing || (pendingTag ? '>' : details ? '</details>' : '')};
}
