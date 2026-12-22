import {inspectMarkdown} from './markdown-regions';
import {documentSlots} from './review-order';

const regions = {standaloneDollar:true, standaloneDetailsClose:true};

/** Resolve the entire insertion before downloading attachments. A slot owns only its own heading. */
export function imageSection(body: string, title: 'Stills' | 'Screenshots', nl: string) {
    const name = title.toLowerCase(), heading = '## ' + title;
    const refuse = (): never => {throw Error('Library: check the ' + title + ' section before adding images.');};
    let slots: ReturnType<typeof documentSlots>;
    try {slots = documentSlots(body);} catch {return refuse();}
    const slot = slots.find(item => item.name === name);
    const candidate = new RegExp('^[ \\t]*#{1,6}[ \\t]+' + title + '(?:[ \\t]+#+)?[ \\t]*(?:$|<!--|%%)', 'iu');
    const marker = new RegExp('<!--\\s*/?\\s*folio-slot\\s*:\\s*' + name + '\\b', 'iu');
    let start: number | undefined, end: number | undefined, paragraph: number | undefined;
    const boundary = (at: number) => {
        if (slot && at >= slot.from && at < slot.to) refuse();
        if (start !== undefined) end ??= at;
    };
    const {fence, closing} = inspectMarkdown(body, (line, at, hidden) => {
        // An example, malformed marker or list continuation cannot authorize an EOF fallback.
        if (marker.test(line) && at !== slot?.start && at !== slot?.to) refuse();
        if (candidate.test(line)) {
            if (start !== undefined || hidden || line.trimEnd() !== heading) refuse();
            if (slot ? at < slot.from || at >= slot.to || body.slice(slot.from, at).trim()
                : slots.some(item => at >= item.from && at < item.to)) refuse();
            start = at;
        } else if (!hidden && /^ {0,3}(?:#{1,2}(?:[ \t]|$)|(?:```+|~~~+)[ \t]*library\b|<!--.*-->|%%.*%%|>\s*\[!(?:quick-note|summary)\]|- \[ \] Add Review of \[\[)/iu.test(line)) {
            boundary(at);
            paragraph = undefined;
            return;
        }
        // An underlined H1/H2 begins at the first line of the preceding paragraph.
        if (hidden || !line.trim() || /^ {0,3}#{1,6}(?:[ \t]|$)/u.test(line)) paragraph = undefined;
        else if (/^ {0,3}(?:=+|-+)[ \t]*$/u.test(line)) {
            if (paragraph !== undefined) {
                if (body.slice(paragraph, at).trim().toLowerCase() === name) refuse();
                boundary(paragraph);
            }
            paragraph = undefined;
        } else paragraph ??= at;
    }, regions);
    if (fence || closing) refuse();
    let prefix: string, suffix: string;
    if (start !== undefined) {
        const section = body.slice(0, slot?.to ?? end).replace(/(?:\r?\n)+$/u, '');
        prefix = section + (title === 'Stills' ? nl + nl : nl);
        suffix = body.slice(section.length) || nl;
    } else {
        if (slot && body.slice(slot.from, slot.to).trim()) refuse();
        const head = body.slice(0, slot?.to);
        const spacing = head.endsWith(nl + nl) || !head ? '' : head.endsWith(nl) ? nl : nl + nl;
        prefix = head + spacing + heading + nl + nl;
        suffix = slot ? nl + nl + body.slice(slot.to) : nl;
    }
    // An HTML block can still protect the next line after its final tag.
    inspectMarkdown(prefix + '![[image]]', (_line, at, hidden) => {if (at === prefix.length && hidden) refuse();}, regions);
    return (embeds: string) => {
        const result = prefix + embeds + suffix;
        if (slots.length) documentSlots(result);
        return result;
    };
}
