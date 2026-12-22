/** Device-local paths only; no note or plugin-data writes. */
export const RECENT_KEY = 'library-recent-titles', RECENT_CAP = 20;
export function recordRecent(list: readonly string[], path: string): string[] {
    return [path, ...list.filter(item => item !== path)].slice(0, RECENT_CAP);
}
export function renameRecent(list: readonly string[], from: string, to: string): string[] {
    return [...new Set(list.map(path => path === from ? to : path))].slice(0, RECENT_CAP);
}
export function recentPaths(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((path): path is string => typeof path === 'string') : [];
}
