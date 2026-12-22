import {inspectMarkdown} from './markdown-regions';

export function editorHubHeadings(source: string) {
    const front = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?^---[ \t]*(?:\r?\n|$)/mu.exec(source);
    const start = front?.index === 0 ? front[0].length : 0;
    let line = (source.slice(0, start).match(/\n/gu)?.length ?? 0) - 1;
    const headings: Array<{heading: string; level: number; position: {start: {line: number}}}> = [];
    inspectMarkdown(source.slice(start), (text, _at, hidden) => {
        line++;
        const match = !hidden && /^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/u.exec(text);
        if (match) headings.push({heading: match[2], level: match[1].length, position: {start: {line}}});
    }, {standaloneDollar: true, standaloneDetailsClose: true});
    return headings;
}
