import {minutes, serialize, type LensToken} from './lens';
import {percent, schema, type Medium} from './media-lens-schemas';

const credits = {director:'movies directed by', creator:'shows created by', network:'shows from', author:'books by', developer:'games developed by'};
export type SearchField = keyof typeof credits | 'year' | 'runtime' | 'rt';

export function headerSearch(medium: Medium, key: SearchField, value: unknown) {
    const token = {key, negate:false, op:'='};
    let label: string, tokens: LensToken[];
    if (key === 'runtime') {
        if (typeof value !== 'number' && (typeof value !== 'string' || !/^(?:\d+|(?:\d+\s*h\s*)?\d+\s*m(?:in(?:utes?)?)?|\d+\s*h)$/iu.test(value.trim()))) return;
        const n = minutes(value);
        if (!n || n < 1 || !Number.isSafeInteger(n + 15)) return;
        const min = Math.max(1,n-15), max = n+15;
        label = `movies ${min}–${max} minutes long`;
        tokens = [{...token, op:'range', min, max}];
    } else if (key === 'rt') {
        const n = percent(value);
        if (n === null) return;
        const lower = Math.min(90, Math.floor(n/10)*10);
        label = 'movies with Rotten Tomatoes scores ' + (lower === 90 ? 'from 90% to 100%' : `from ${lower}% to under ${lower+10}%`);
        tokens = [{...token, op:'>=', value:lower}, {...token, op:lower===90?'<=':'<', value:lower+10}];
    } else if (key === 'year') {
        if (typeof value !== 'string' || !/^\d{4}$/u.test(value) || Number(value)<=1800) return;
        label = {movie:'movies released in ',tv:'shows that premiered in ',book:'books published in ',game:'games released in '}[medium]+value;
        tokens = [{...token, value:Number(value)}];
    } else {
        if (typeof value !== 'string' || !value.trim() || /^N\/A$/iu.test(value)) return;
        label = credits[key]+' '+value;
        tokens = [{...token, values:[value]}];
    }
    return {label:'Find '+label, query:()=> 'kind:'+medium+' '+serialize({tokens,text:''},schema(medium))};
}
