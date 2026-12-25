import {reviewHeadings} from './review-order';

const personal = /^(?:Quick note|Summary|Overview|Synopsis|Grade|Review|Notes)$/iu;
const stockOrder = ['grade', 'review', 'notes', 'details', 'connections', 'box office', 'awards', 'credits', 'stills', 'readwise', 'supporting material'];
const reference = /^(?:Details|Connections|More like this|Box office|Awards|Credits|Cast|Crew|Stills|Readwise|Supporting material|Additional information)$/iu;

/** Use a real standalone section boundary. Don't infer an anchor in an HTML example,
 * a custom layout, or a note whose author put personal sections after catalog data. */
export function movieHistoryAnchor(body: string, stockOnly = false): number | undefined {
    if (/folio-slot:|view document-block|<\/?[a-z][a-z0-9-]*(?=[\s/>])/iu.test(body)) return;
    let sections: ReturnType<typeof reviewHeadings>;
    try {
        sections = reviewHeadings(body, false, 2, false, {standaloneDollar:true, standaloneDetailsClose:true});
    } catch {
        // Multiple Quick note callouts have no unambiguous default layout.
        return;
    }
    const heads = sections.filter(h => h.level > 0);
    const anchor = heads.find(h => h.level === 2 && reference.test(h.title) && body.startsWith('## ', h.at));
    if (!anchor || heads.some(h => h.at > anchor.at && personal.test(h.title))) return;
    if (stockOnly) {
        // Only the untouched writer's layout qualifies for legacy EOF relocation.
        // It opens with the generated Quick note, then its sections occur once in order.
        if (!/^> \[!quick-note(?:\|folio-hidden(?:-auto)?)?\] Quick note(?:\r?\n|$)/u.test(body)) return;
        // Saved interactive templates wrap Review and Notes in slots; saved plain
        // templates have no executable widgets. Reject layouts that could be either.
        if (!heads.some(h => h.title === 'Review' || h.title === 'Notes') ||
            !heads.some(h => (h.title === 'Connections' || h.title === 'Box office') &&
                /^(?:\r?\n)*\x60\x60\x60library\r?\nview (?:media-stacks|media-chart)\r?\n\x60\x60\x60(?:\r?\n|$)/u.test(body.slice(h.after,h.end)))) return;
        let previous = -1;
        for (const h of heads) {
            const index = stockOrder.indexOf(h.title.toLowerCase());
            if (h.level !== 2 || !body.startsWith('## ', h.at) || index <= previous) return;
            previous = index;
        }
    }
    return anchor.at;
}

/** Only insert; every original byte on both sides survives, including hard breaks. */
export function placeMovieHistory(body: string, table: string, nl: string, at = movieHistoryAnchor(body)): string | undefined {
    if (at === undefined) return;
    const head = body.slice(0,at);
    const gap = !head || head.endsWith(nl + nl) ? '' : head.endsWith(nl) ? nl : nl + nl;
    return head + gap + table + nl + nl + body.slice(at);
}
