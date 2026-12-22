import {setIcon} from 'obsidian';
import {passageText} from './margin-note-span';
import {quoteLink, type Highlight} from './slotbox-note';

/** Use the physical lines for display. The identity string has already lost
 * bold markers and the Readwise destination, and the search text is flattened. */
export function bookPassage(lines: readonly string[], highlight: Readonly<Highlight>): string {
    const passage = passageText(lines, highlight.lineStart, highlight.lineEnd);
    const tail = /\(?\[View Highlight\]\(https:\/\/read\.readwise\.io\/read\/[\w-]+\)\)?\*\*\s*$/iu;
    if (!tail.test(passage)) return passage;
    // Some exports have only the closing delimiter after the Reader link.
    const withoutTail = passage.replace(/\*\*\s*$/u, '');
    return withoutTail.startsWith('**') && !withoutTail.slice(2).includes('**') ? withoutTail.slice(2) : withoutTail;
}

const marks: Record<string, 'strong' | 'em' | 's' | 'mark' | 'code'> = {
    '**': 'strong', '__': 'strong', '*': 'em', '_': 'em', '~~': 's', '==': 'mark', '`': 'code'
};
function inline(parent: HTMLElement, source: string) {
    let at = 0;
    for (const mark of source.matchAll(/(\*\*|__|~~|==|\x60|\*|_)(?=\S)([^\n]*?\S)\1/gu)) {
        const before = source[mark.index - 1], after = source[mark.index + mark[0].length];
        if (before === '\\' || mark[1].startsWith('_') && /[\p{L}\p{N}]/u.test((before ?? '') + (after ?? ''))) continue;
        parent.append(source.slice(at, mark.index));
        parent.createEl(marks[mark[1]], {text: mark[2]});
        at = mark.index + mark[0].length;
    }
    parent.append(source.slice(at));
}

export function drawBookPassage(parent: HTMLElement, source: string): void {
    let at = 0;
    for (const match of source.matchAll(quoteLink)) {
        const reader = /^View Highlight$/iu.test(match[1]) && /^https:\/\/read\.readwise\.io\/read\/[\w-]+$/u.test(match[2]);
        const end = match.index + match[0].length;
        const wrapped = reader && source[match.index - 1] === '(' && source[end] === ')';
        inline(parent, source.slice(at, match.index - Number(wrapped)));
        const link = parent.createEl('a', {cls: 'external-link', attr: {href: match[2], target: '_blank', rel: 'noopener noreferrer'}});
        if (reader) {
            link.addClass('library-view-highlight');
            setIcon(link.createSpan({cls: 'library-view-highlight-icon'}), 'external-link');
            link.createSpan({cls: 'library-visually-hidden', text: 'View highlight'});
        } else inline(link, match[1]);
        at = end + Number(wrapped);
    }
    inline(parent, source.slice(at));
}
