import {inspectMarkdown} from './markdown-regions';
import {DERIVED_BLOCKS, type DocumentBlock} from './document-derived';

export interface DocumentBlockRange {
    block: DocumentBlock;
    legacyStacks?: boolean;
    headingPresent?: boolean;
    /** Zero-based opening line, including frontmatter. The fence is exactly three lines. */
    line: number;
}

const opener = '```library';
const closer = '```';
const directive = /^view document-block \{"block":"([a-z-]+)"\}$/u;

export function documentBlockId(source: string): string | undefined {
    const line = source.replace(/\r?\n$/u, '');
    if (line === 'view media-stacks') return 'connections';
    const match = directive.exec(line);
    return match?.[0] === line ? match[1] : undefined;
}

/** Match only unique, exact top-level fences in the same source used for rendering. */
export function placedDocumentBlocks(text: string, kind: string): ReadonlyMap<DocumentBlock, DocumentBlockRange> {
    const placed = new Map<DocumentBlock, DocumentBlockRange>();
    if (!Object.hasOwn(DERIVED_BLOCKS, kind) || !(text.includes('view document-block') || text.includes('view media-stacks'))) return placed;
    const allowed: readonly string[] = DERIVED_BLOCKS[kind as keyof typeof DERIVED_BLOCKS];
    const header = /^\uFEFF?---\r?\n(?:[^\n]*\n)*?---(?:\r?\n|$)/u.exec(text)?.[0] ?? '';
    const body = text.slice(header.length);
    const lines = body.split(/\r?\n/u);
    const duplicates = new Set<DocumentBlock>();
    let line = 0, heading = false, authored = false;
    let legacy: DocumentBlockRange | undefined;
    const headerLines = header.split('\n').length - 1;
    inspectMarkdown(body, (source, _offset, literal) => {
        const index = line++;
        if (literal) return;
        if (/^#{1,2} /u.test(source)) {
            heading = /^## Connections[ \t]*$/u.test(source);
            authored ||= heading;
        }
        if (source !== opener || lines[index + 2] !== closer) return;
        const id = documentBlockId(lines[index + 1]);
        if (!id || !allowed.includes(id)) return;
        const block = id as DocumentBlock;
        if (lines[index + 1] === 'view media-stacks') {
            if (legacy) duplicates.add(block);
            legacy = {block, line: headerLines + index, legacyStacks: true, headingPresent: heading};
            return;
        }
        if (placed.has(block)) duplicates.add(block);
        placed.set(block, {block, line: headerLines + index});
    }, {standaloneDollar: true, standaloneDetailsClose: true});
    // An authored section takes precedence over a manually inserted derived row.
    if (authored) placed.delete('connections');
    if (legacy) placed.set('connections', legacy);
    for (const block of duplicates) placed.delete(block);
    return placed;
}
