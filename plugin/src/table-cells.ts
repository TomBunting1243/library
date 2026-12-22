/**
 * Split on every `|` that does not directly follow a backslash. Gives exactly the parts of
 * `text.split(/(?<!\\)\|/u)` without a regex lookbehind, which iOS before 16.4 cannot parse
 * (a lookbehind literal is a syntax error there and takes the whole plugin down).
 */
export function splitUnescapedPipes(text: string): string[] {
    const parts: string[] = [];
    let start = 0;
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '|' && (i === 0 || text[i - 1] !== '\\')) {
            parts.push(text.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(text.slice(start));
    return parts;
}
