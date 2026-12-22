import type {MediaRow} from './library-index';

export type LikeMedium = 'movie' | 'tv' | 'game';
export interface LikeSource {id: number; title: string; year: string; cover: string;}
export type LikeItem = LikeSource & {key: string; medium: LikeMedium; row: MediaRow | null};
const EXCLUDED = new Set(['C', 'C-', 'D+', 'D', 'D-', 'F']);
const grade = (value: unknown): string => typeof value === 'string' ? value.trim().replace(/−/gu, '-') : '';
export {qualifies} from './more-like-this-qualifies';
export function mergeLikes(sources: LikeSource[], medium: LikeMedium, selfId: number, rows: readonly MediaRow[], hidden: ReadonlySet<string>): LikeItem[] {
    const byId = new Map<number, MediaRow>(), excluded = new Set<number>();
    for (const row of rows) {
        const id = Number(row.frontmatter[medium === 'game' ? 'IGDB ID' : 'tmdb_id']);
        if (!byId.has(id)) byId.set(id, row);
        if (EXCLUDED.has(grade(row.frontmatter.Rating))) excluded.add(id);
    }
    const out: LikeItem[] = [], seen = new Set<number>();
    for (const source of sources) {
        const key = `${medium === 'game' ? 'igdb' : 'tmdb'}:${source.id}`, row = byId.get(source.id) ?? null;
        if (source.id === selfId || seen.has(source.id) || hidden.has(key) || excluded.has(source.id)) continue;
        seen.add(source.id); out.push({...source, key, medium, row});
        if (out.length === 12) break;
    }
    return out;
}

export function titlesBack(count: number): string {return count === 1 ? '1 title back' : `${count} titles back`;}
