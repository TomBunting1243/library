import {splitMediaFrontmatter} from './media-frontmatter';

// A title match is a reason to compare. Only a bare record whose fields
// are already present verbatim in the chosen note can be discarded.
const simpleFields = new Set(['Type', 'Title', 'Year', 'Status', 'Rating', 'tmdb_id', 'IGDB ID', 'Google Books ID', 'ISBN 13']);
const knownType = /^(?:Movie|Book|Game|TV|TV Show)$/iu;

export function duplicateContent(text: string) {
    const {fm, body} = splitMediaFrontmatter(text);
    const rows = text.slice(0, text.length - body.length).trimEnd().split(/\r?\n/u)
        .slice(1, -1).filter(row => !/^[ \t]*$/u.test(row));
    const fields = new Set<string>();
    const bare = !/[^ \t\r\n]/u.test(body) && typeof fm.Type === 'string' && knownType.test(fm.Type)
        && typeof fm.Title === 'string' && !!fm.Title.trim() && rows.every(row => {
            const key = row.split(':', 1)[0], value = fm[key];
            if (!simpleFields.has(key) || fields.has(key) || row.includes('#')
                || (typeof value !== 'string' && typeof value !== 'number') || !String(value).trim()) return false;
            fields.add(key);
            return true;
        }) && fields.size === Object.keys(fm).length;
    return {fm, rows: new Set(rows), fields, bare};
}

type Content = ReturnType<typeof duplicateContent>;
export function redundantCheckupCopy(copy: Content, kept: Content): boolean {
    return copy.bare && [...copy.rows].every(row => kept.rows.has(row))
        && [...copy.fields].every(key => copy.fm[key] === kept.fm[key]);
}
