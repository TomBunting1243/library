


import type {NameSource} from './reference-page';

export type SubjectResolution = {state: 'page'; path: string; title: string} | {state: 'missing'} | {state: 'junk'};
/** `text` is what the chip says; `tap` is the name a tap resolves (it leads to the same page as `text`). */
export interface SubjectChip {text: string; tap: string; source: NameSource; state: 'page' | 'missing';}

export function displaySubjects(fields: ReadonlyArray<readonly [NameSource, readonly string[]]>, resolve: (name: string) => SubjectResolution): SubjectChip[] {
    const seen = new Set<string>(), out: SubjectChip[] = [];
    for (const [source, names] of fields) for (const name of names) {
        const found = resolve(name);
        if (found.state === 'junk') continue;
        const key = found.state === 'page' ? 'page:' + found.path : 'name:' + name.trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(found.state === 'page' ? {text: found.title, tap: name, source, state: 'page'} : {text: name, tap: name, source, state: 'missing'});
    }
    return out;
}
