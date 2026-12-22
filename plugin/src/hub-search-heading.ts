import {HUB_SECTIONS} from './hub-sections';
import {inspectMarkdown} from './markdown-regions';

// A user's own Search heading is never an implicit destination. Only the
// stock block on its matching index can supply the alternate spelling.
export function searchLine(path: string, source: string, name: 'Search' | 'Lenses'): number | undefined {
    const section = HUB_SECTIONS.find(item => item.key === 'lenses' && item.path === path);
    if (!section || !source.includes('## ' + name)) return;
    let found: number | undefined, count = 0, line = -1;
    inspectMarkdown(source, (text, at, hidden) => {
        line++;
        if (hidden || text !== '## ' + name) return;
        count++;
        const match = /^## (?:Search|Lenses)\r?\n\r?\n```library\r?\nview media-library-lens \{"medium": ?"(\w+)"\}\r?\n```(?:\r?\n|$)/u.exec(source.slice(at));
        if (match?.[1] === section.hub) found = line;
    }, {standaloneDollar: true, standaloneDetailsClose: true});
    return count === 1 ? found : undefined;
}

export function searchTarget(path: string, source: string, headings: readonly {heading: string; level: number; position: {start: {line: number}}}[]): string {
    const candidates = headings.filter(item => item.level === 2 && item.heading === 'Search');
    return !headings.some(item => item.heading === 'Lenses') && candidates.length === 1
        && searchLine(path, source, 'Search') === candidates[0].position.start.line ? 'Search' : 'Lenses';
}
