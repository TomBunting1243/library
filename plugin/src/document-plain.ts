import {inspectMarkdown} from './markdown-regions';

// These are the controls emitted by renderMovie and the packaged TV importer.
// Match the complete generated commands only. A larger fence or a different
// command may contain writing, even when its language is also "library".
const control = /^```library\r?\nview (media-chart|media-stacks|tv-episode-review \{"episodeNumber":[1-9]\d*\})\r?\n```(?:\r?\n|$)/u;

/** Only for fresh title drafts. Keep Properties, history boundaries and prose byte-for-byte. */
export function plainNewTitle(source: string): string {
    if (!source.includes('```library')) return source;
    const header = /^\uFEFF?---\r?\n(?:[^\n]*\n)*?---(?:\r?\n|$)/u.exec(source)?.[0];
    if (!header && /^\uFEFF?---\r?\n/u.test(source)) return source;
    const body = source.slice(header?.length ?? 0);
    let output = header ?? '', cursor = 0;
    let connections: number | undefined;
    inspectMarkdown(body, (line, at, hidden) => {
        if (at < cursor) return;
        if (hidden) {
            connections = undefined;
            return;
        }
        if (line === '## Connections') {
            connections = at;
            return;
        }
        if (!line.trim()) return;
        const match = line === '```library' && control.exec(body.slice(at));
        if (match) {
            const after = at + match[0].length;
            const tail = body.slice(after);
            const empty = match[1] === 'media-stacks' && connections !== undefined
                && /^(?:[ \t]*\r?\n)*(?:#{1,2} |$)/u.test(tail);
            output += body.slice(cursor, empty ? connections : at);
            cursor = after + (/^\r?\n/u.exec(tail)?.[0].length ?? 0);
        }
        connections = undefined;
    }, {standaloneDollar:true});
    return output + body.slice(cursor);
}
