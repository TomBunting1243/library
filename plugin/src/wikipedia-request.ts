import {readRequestUrl} from './net-request';

export const WIKI_HOSTS: ReadonlySet<string> = new Set(['en.wikipedia.org', 'www.wikidata.org']);

/** Public Wikipedia and Wikidata reads use the shared route, bounded even if requestUrl stalls. */
export async function wikipediaRequest(url: string): Promise<unknown> {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !WIKI_HOSTS.has(parsed.host)) throw new Error('Wikipedia URL is not allowed');
    let timer: number | undefined;
    try {
        const response = await Promise.race([
            readRequestUrl({url, throw: false}),
            new Promise<never>((_, reject) => {timer = window.setTimeout(() => reject(new Error('Wikipedia request timed out')), 15000);}),
        ]);
        if (response.status < 200 || response.status >= 300) throw new Error(`Wikipedia answered ${response.status}`);
        return response.json as unknown;
    } finally {window.clearTimeout(timer);}
}
