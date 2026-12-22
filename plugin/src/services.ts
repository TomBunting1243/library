export function serverUrl(value: string): string {
    try { const url = new URL(value); if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return ''; return url.toString().replace(/\/$/u, ''); }
    catch { return ''; }
}
