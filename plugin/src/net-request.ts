import {Notice, Platform, requestUrl, type RequestUrlParam, type RequestUrlResponse} from 'obsidian';

/** One implementation classifies the rejection before notification can consume any time. */
async function request(param: RequestUrlParam, stopped?: () => void): Promise<RequestUrlResponse> {
    const start = performance.now();
    try {return await requestUrl(param);} catch (error) {
        const message = (error as {message?: unknown} | null)?.message;
        if (Platform.isDesktop && typeof message === 'string' && message.includes('net::ERR_FAILED') && performance.now() - start <= 250) {
            stopped?.();
            const vaultWindow = window as Window & {__libraryNetworkStopped?: boolean};
            if (!vaultWindow.__libraryNetworkStopped) {
                vaultWindow.__libraryNetworkStopped = true;
                new Notice('Obsidian’s network stopped · quit and reopen Obsidian to fix it', 0);
            }
        }
        throw error;
    }
}

/** Writes and LAN reads keep Obsidian's route, but explain its dead desktop connection. */
export const libraryRequestUrl: (param: RequestUrlParam) => Promise<RequestUrlResponse> = request;

/** A desktop GET bridge only for the fast, known network-service failure. Never retries a write. */
export async function readRequestUrl(
    param: RequestUrlParam,
    scheduleFallback?: (start: () => Promise<RequestUrlResponse>) => Promise<RequestUrlResponse>,
): Promise<RequestUrlResponse> {
    let stopped = false;
    // `request` is the same function exported as libraryRequestUrl; the callback retains this call's classification.
    try {return await request(param, () => {stopped = true;});} catch (error) {
        if (!stopped || param.method !== undefined && param.method !== 'GET') throw error;
        const fallback = async (): Promise<RequestUrlResponse> => {
            const controller = new AbortController(), timer = window.setTimeout(() => controller.abort(), 15000);
            let response: Response, arrayBuffer: ArrayBuffer;
            try {
                response = await activeWindow.fetch(param.url, {headers: param.headers, signal: controller.signal});
                arrayBuffer = await response.arrayBuffer();
            } catch {throw error;} finally {window.clearTimeout(timer);}
            if (param.throw !== false && response.status >= 400) throw new Error(`Request failed, status ${response.status}`);
            const text = new TextDecoder().decode(arrayBuffer);
            // Fetch's Headers iterator normalizes names to lowercase.
            return {status: response.status, headers: Object.fromEntries(response.headers), text, arrayBuffer, get json(): unknown {return JSON.parse(text) as unknown;}};
        };
        return scheduleFallback ? scheduleFallback(fallback) : fallback();
    }
}
