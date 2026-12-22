import {inspectMarkdown} from './markdown-regions';
import {documentSlots} from './review-order';

const placement = /^\x60{3}library\r?\nview document-block \{"block":"[a-z-]+"\}\r?\n\x60{3}(?=\r?\n|$)/u;

/** A writing slot can contain an entire example episode guide. Hide its lines from
 * both readers while keeping every original string offset for surgical changes. */
export function tvGuideBoundaries(body: string) {
    const slots = documentSlots(body);
    const ends = new Set(slots.map(slot => slot.start));
    const inside = (at: number) => slots.some(slot => at >= slot.start && at < slot.end);
    if (body.includes('view document-block')) {
        inspectMarkdown(body, (line, at, hidden) => {
            if (!hidden && line === '```library' && !inside(at) && placement.test(body.slice(at))) ends.add(at);
        }, {standaloneDollar:true, standaloneDetailsClose:true});
    }
    return {inside, ends};
}
