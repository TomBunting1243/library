/** A platform value's display name: a wikilink's alias or last path segment, or the plain name. */
export function platformName(value: unknown): string {
    const raw: unknown = (Array.isArray(value) ? (value as unknown[])[0] : value) ?? '';
    const text = (typeof raw === 'string' ? raw : typeof raw === 'number' ? String(raw) : '').trim(), m = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/u.exec(text);
    return m ? (m[2] ?? m[1].split('/').pop() ?? m[1]).trim() : text;
}
