import {inspectMarkdown} from './markdown-regions';
import {documentSlots, reviewHeadings} from './review-order';
import {propertyRegistry} from './property-registry';

type Kind = 'book' | 'game' | 'movie';
type Properties = Record<string, unknown>;
type Field = [key: string, label: string, format?: 'list' | 'count' | 'rating' | 'usd'];
type Section = [title: string, fields: Field[]];
const schemas: Record<Kind, Section[]> = {
    book: [['Details', [
        ['Author','Author','list'], ['Publisher','Publisher'], ['Release Date','Publication date'],
        ['Pages','Pages','count'], ['ISBN 13','ISBN 13'], ['ISBN 10','ISBN 10'],
    ]]],
    game: [
        ['Details', [['Release Date','Release date'], ['Platforms','Platforms','list'], ['Genres','Genres','list']]],
        ['Credits', [['Developer','Developer','list'], ['Publisher','Publisher','list']]],
    ],
    movie: [
        ['Details', [
            ['Release Date','Release date'], ['release_date_type','US release type'], ['Runtime','Runtime (minutes)','count'],
            ['Genres','Genres','list'], ['tmdb_rating','TMDB rating','rating'],
        ]],
        ['Box office', [['production_budget_usd','Production budget','usd'], ['worldwide_gross_usd','Worldwide gross','usd']]],
    ],
};

function plain(value: unknown): value is string {
    return typeof value === 'string' && !!value && value.trim() === value
        && !/[\r\n\t[\]\\`*_~<>$]|%%|==|:\/\/|www\./iu.test(value);
}

// Match the scalar escaping and list joins used by the add writers. Never
// introduce inline Markdown, even if the provider supplied it as plain text.
function cell(value: unknown, format: Field[2], key: string) {
    if (key === 'Pages' && typeof value === 'string' && /^[1-9]\d*$/u.test(value)) value = Number(value);
    if (format === 'rating') return typeof value === 'number' && value >= 0 && value <= 10 ? value.toFixed(1) + '/10' : undefined;
    if (format === 'count' || format === 'usd') {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return;
        return format === 'usd' ? '$' + value.toLocaleString('en-US') : String(value);
    }
    if (format === 'list') {
        if (!Array.isArray(value) || !value.length || !value.every(plain)) return;
        value = value.join(', ');
    }
    if (plain(value)) return value.replace(/&/gu,'&amp;').replace(/\|/gu,'&#124;');
}

const normalize = (key: string) => key.toLowerCase().replace(/[\s_-]/gu,'');
const spellings = (key:string) => [key,...(propertyRegistry.find(p => p.key === key)?.aliases ?? [])];
function unique(fm: Properties, key: string) {
    const names = spellings(key).map(normalize);
    return Object.hasOwn(fm,key) && !Object.keys(fm).some(k => k !== key && names.includes(normalize(k)));
}

const regions = {standaloneDollar:true, standaloneDetailsClose:true};
function inventory(body: string) {
    const slots = documentSlots(body,regions);
    const heads = reviewHeadings(body,false,2,true,regions);
    const boundaries = slots.map(slot => slot.start);
    const visible = new Set<number>();
    const labels: Array<{at:number; label:string}> = [];
    const blocks = new Set(slots.map(slot => slot.name));
    inspectMarkdown(body,(line,at,hidden) => {
        if (hidden) return;
        visible.add(at);
        const first = /^ {0,3}\|?([^|]+)\|/u.exec(line);
        if (first) labels.push({at,label:normalize(first[1])});
        if (line !== '```library') return;
        const match = /^```library\r?\nview document-block \{"block":"([a-z-]+)"\}\r?\n```(?=\r?\n|$)/u.exec(body.slice(at));
        if (match) {
            boundaries.push(at);
            blocks.add(match[1]);
        }
    },regions);
    return {heads,slots,boundaries,blocks,labels,visible};
}

function candidateLabels(scan: ReturnType<typeof inventory>, title: string) {
    const heads = scan.heads.filter(h => normalize(h.title) === normalize(title));
    return new Set(scan.labels.filter(({at}) => heads.some(h => at >= h.after && at < h.end)).map(item => item.label));
}

interface Row {at: number; value: string; label: string}
function rowsOf(body: string, title: string, fields: Field[], scan: ReturnType<typeof inventory>) {
    const heads = scan.heads.filter(h => normalize(h.title) === normalize(title));
    const rows = new Map<string,Row>();
    if (!heads.length) return rows;
    const [head] = heads;
    if (heads.length !== 1 || scan.blocks.has(title.toLowerCase().replace(' ','-'))
        || scan.slots.some(s => head.at >= s.start && head.at < s.end)
        || body.slice(head.at,head.after).replace(/\r?\n$/u,'') !== '## ' + title) return;
    const end = scan.boundaries.reduce((stop, at) => at > head.at && at < stop ? at : stop,head.end);
    const section = body.slice(head.after,end);
    if (!section.includes('|')) return rows;
    const chart = title === 'Box office' ? /^(?:\r?\n)*```library\r?\nview media-chart\r?\n```\r?\n/u.exec(section)?.[0] : '';
    const offset = chart?.length ?? 0;
    const header = /^(?:\r?\n)+\| Property \| Value \|\r?\n\| --- \| --- \|\r?\n/u.exec(section.slice(offset));
    if (!header) return;
    // A generated header anchors candidate labels even if a comment hides a
    // later row. Those labels are for warnings only, never for authorizing edits.
    let safe = true;
    for (const line of header[0].matchAll(/^\|/gmu)) {
        if (!scan.visible.has(head.after + offset + line.index)) safe = false;
    }
    let cursor = offset + header[0].length;
    for (const line of section.slice(cursor).matchAll(/[^\n]*\n|[^\n]+$/gu)) {
        const text = line[0].replace(/\r?\n$/u,'');
        if (!text.trim()) {
            if (section.slice(cursor).includes('|')) return;
            break;
        }
        const at = head.after + cursor;
        if (!scan.visible.has(at)) {
            const first = /^\| ([^|]+) \|/u.exec(text);
            if (first) scan.labels.push({at,label:normalize(first[1])});
            safe = false;
        }
        // Multiline inline code and tag attributes can also span apparent cells.
        if (/[`<>]/u.test(text)) safe = false;
        const match = /^\| ([^|]+) \| ([^|]+) \|$/u.exec(text);
        if (!match) return;
        const [,label,value] = match;
        const field = fields.find(([key,name]) => name === label || (name === 'Publication date' && key === 'Release Date' && label === 'First published'));
        if (!field || rows.has(field[0])) return;
        rows.set(field[0],{label,value,at:head.after + cursor + label.length + 5});
        cursor += line[0].length;
    }
    return safe && rows.size ? rows : undefined;
}

/** Absence is intentional. Report only conflicts, never insert missing rows. */
export function syncGeneratedFacts(kind: Kind, body: string, before: Properties, after: Properties): {body:string; synced:string[]; skipped:string[]} {
    const synced: string[] = [], skipped: string[] = [];
    const edits: Array<{at:number; length:number; replacement:string}> = [];
    const version = kind[0].toUpperCase() + kind.slice(1) + ' Schema Version';
    const valid = [before,after].every(fm => fm.Type === kind && unique(fm,'Type') && fm[version] === 1 && unique(fm,version));
    let scan: ReturnType<typeof inventory> | undefined;
    try { scan = inventory(body); } catch { /* Unclosed or conflicting regions cannot establish ownership. */ }
    for (const [title,fields] of schemas[kind]) {
        const rows = scan && rowsOf(body,title,fields,scan);
        const candidates = scan && !rows ? candidateLabels(scan,title) : undefined;
        for (const [key,label,format] of fields) {
            if (rows && !rows.has(key)) continue;
            const publication = kind === 'book' && key === 'Release Date';
            if (candidates && !candidates.has(normalize(label)) && !(publication && candidates.has('firstpublished'))) continue;
            const equal = spellings(key).every(name => {
                const a = before[name], b = after[name];
                return a === b || Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v,i) => v === b[i]);
            });
            if (equal && (!publication || before.release_date_type === after.release_date_type)) continue;
            const row = rows?.get(key);
            const old = cell(before[key],format,key), replacement = cell(after[key],format,key);
            const sameMeaning = !publication || [before,after].every(fm => unique(fm,'release_date_type') &&
                fm.release_date_type === (row?.label === 'First published' ? 'First published' : 'Publication date (edition)'));
            if (!valid || !sameMeaning || !row || !unique(before,key) || !unique(after,key) || !replacement || row.value !== old) {
                skipped.push(key);
            } else if (old !== replacement) {
                edits.push({at:row.at,length:old.length,replacement});
                synced.push(key);
            }
        }
    }
    for (const edit of edits.sort((a,b) => b.at - a.at)) {
        body = body.slice(0,edit.at) + edit.replacement + body.slice(edit.at + edit.length);
    }
    return {body,synced,skipped};
}
