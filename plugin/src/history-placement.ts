import {inspectMarkdown} from './markdown-regions';
import {documentSlots} from './review-order';

const marker = /^```library\r?\nview document-block \{"block":"([a-z-]+)"\}\r?\n```(?=\r?\n|$)/u;

/** A real table takes over its generated placeholder. Adjacent writing and
 * other generated blocks must remain outside the table on later edits. */
export function historyPlacement(body: string, name: 'reading-log' | 'history') {
    const slots = documentSlots(body);
    const boundaries = slots.map(slot => slot.start);
    let target: {start: number; end: number} | undefined;
    const inside = (at: number) => slots.some(slot => slot.start <= at && at < slot.end);
    if (body.includes('view document-block')) inspectMarkdown(body, (line, start, hidden) => {
        if (hidden || line !== '```library' || inside(start)) return;
        const match = marker.exec(body.slice(start));
        if (!match) return;
        boundaries.push(start);
        if (match[1] !== name) return;
        if (target) throw Error('Duplicate history placement needs review.');
        target = {start,end:start + match[0].length};
    }, {standaloneDollar:true,standaloneDetailsClose:true});
    return {
        replace(table: string) {
            return target ? body.slice(0,target.start) + table + body.slice(target.end) : undefined;
        },
        end(at: number, stop: number) {
            if (inside(at) || target) throw Error('History placement needs review.');
            for (const boundary of boundaries) if (boundary > at && boundary < stop) stop = boundary;
            return stop;
        },
        fallback(at: number) {
            return slots.find(slot => slot.start < at && at < slot.end)?.end ?? at;
        }
    };
}
