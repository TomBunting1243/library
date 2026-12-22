/** An indented heading in an open list is part of that item. Blank lines
 * and protected examples do not reset its continuation indentation. */
export function listContent() {
    const scope = listScope();
    return (text: string, paragraph: boolean) => scope(text, paragraph) !== undefined;
}

/** A top-level item may be a Library fact; its children are authored content. */
export function listScope() {
    let required = 0;
    return (text: string, paragraph = false): 'nested' | 'item' | undefined => {
        const indent = /^[ \t]*/u.exec(text)![0].replace(/\t/gu, '    ').length;
        if (required && indent >= required) return 'nested';
        required = 0;
        if (paragraph && /^ {0,3}-[ \t]*$/u.test(text)) return;
        const item = /^ {0,3}(?:[-+*]|\d{1,9}[.)])([ \t]+|$)/u.exec(text);
        if (!item || /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,})$/u.test(text)) return;
        const space = item[1].length;
        required = item[0].length - space + (space && space <= 4 ? space : 1);
        return 'item';
    };
}
