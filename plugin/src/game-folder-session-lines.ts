import type {bodyLines} from './review-order';

type Lines = ReturnType<typeof bodyLines>;
export type EntryLine = {raw?: string; text: string};
export const gameLiteral = /<!--|%%|\$\$|^ {0,3}<(?:[a-z][\w-]*(?:[ \t/>]|$)|[!?/])/imu;

// Only unchanged, visible lines can be headings. A thought may also include the
// visible words around a comment or math span. Never join across a hidden line.
export function visibleSessionLines(lines: Lines): EntryLine[] {
    const result: EntryLine[] = [], closing: string[] = [];
    let complete = 0;
    for (const {text, fenced} of lines) {
        if (fenced) { result.push({text: ''}); continue; }
        const parts: string[] = [];
        let from = 0;
        for (const match of text.matchAll(/<!--|-->|%%|\$\$/gu)) {
            const token = match[0];
            if (token === '-->' && !closing.includes('-->')) continue; // A plain arrow in a thought.
            if (token === closing.at(-1)) closing.pop();
            else {
                const end = token === '<!--' ? '-->' : token;
                // A crossed delimiter or nested HTML comment has no reliable resume point.
                if (token === '-->' || closing.includes(end)) return result.slice(0, complete);
                if (!closing.length) parts.push(text.slice(from, match.index));
                closing.push(end);
            }
            from = match.index + token.length;
        }
        if (!closing.length && from) parts.push(text.slice(from));
        const raw = !closing.length && !from ? text : undefined;
        const visible = raw ?? parts.join('');
        if (gameLiteral.test(visible)) break;
        result.push({raw, text: visible});
        if (!closing.length) complete = result.length;
    }
    // An unfinished span also invalidates the line on which it opened.
    result.length = complete;
    return result;
}
