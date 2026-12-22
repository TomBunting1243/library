import {clean} from './dashboard-media-core';
import {splitUnescapedPipes} from './table-cells';

/** Shared read-only parsers; each caller keeps its existing read/cache lifetime. */
export function tableUnderText(text: string, heading: string): string[][] {
    const start = text.indexOf(heading);
    if (start < 0) return [];
    const rows: string[][] = [];
    for (const line of text.slice(start + heading.length).split('\n')) {
        if (/^#{1,6} /u.test(line)) break;
        if (!line.trim().startsWith('|') || /^\|\s*-/u.test(line.trim())) continue;
        rows.push(splitUnescapedPipes(line.trim().replace(/^\||\|$/gu, '')).map(clean));
    }
    return rows.slice(1);
}
export function countUnderText(text: string, heading: string, pattern: RegExp): number {
    const start = text.indexOf(heading);
    if (start < 0) return 0;
    const rest = text.slice(start + heading.length), end = rest.search(/^## /mu);
    return (end < 0 ? rest : rest.slice(0, end)).split('\n').filter(line => pattern.test(line)).length;
}
export function premiseProperty(fm: Record<string, unknown>): string {
    const direct = clean(fm.FullPlot ?? fm.Plot ?? fm.Summary ?? fm.Overview ?? fm.Description ?? fm.Synopsis);
    return direct && direct.toUpperCase() !== 'N/A' ? direct : '';
}
export function premiseText(text: string): string {
    const callout = text.match(/^> \[!attention\][^\n]*\n((?:>[^\n]*\n?)+)/mu);
    return callout ? clean(callout[1].split('\n').map(line => line.replace(/^>\s?/u, '')).filter(line => line && !/^!\[/u.test(line)).join(' ')) : '';
}
export function researchText(text: string): {date: string; items: number} | null {
    const match = text.match(/Researched (\d{4}-\d{2}-\d{2})[^\n]*?(\d+) items/u);
    return match ? {date: match[1], items: Number(match[2])} : null;
}
