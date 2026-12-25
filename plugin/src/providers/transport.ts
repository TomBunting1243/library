import {readRequestUrl} from '../net-request';
import type {RequestUrlParam, RequestUrlResponse} from 'obsidian';
import {IndexedDbProviderCache} from './cache';
import type {ProviderCache} from './cache';
import type {Json} from './types';
export type ProviderName = 'tmdb' | 'igdb' | 'openLibrary' | 'readwise';
export class ProviderError extends Error {
    constructor(public readonly provider: ProviderName, public readonly code: 'credentials' | 'network' | 'http' | 'rate-limit' | 'busy' | 'payload' | 'input' | 'disposed', public readonly status?: number, public readonly retryAfterMs?: number) {super(`Library: ${provider} ${code}${status === undefined ? '' : ' (HTTP ' + status + ')'}`); this.name = 'ProviderError';}
}
export interface TransportOptions {request?: (request: RequestUrlParam) => Promise<RequestUrlResponse>; cache?: ProviderCache; cacheMinutes: () => number; now?: () => number; sleep?: (ms: number) => Promise<void>; hash?: (text: string) => Promise<string>; maxRetries?: number; maxRetryDelayMs?: number; timeoutMs?: number;}
export interface ProviderRequest {validate?:(value:Json)=>void;onCacheHit?:()=>void;provider: ProviderName; identity: string; url: string; method?: 'GET' | 'POST' | 'PATCH'; headers?: Record<string, string>; body?: string; secrets?: string[]; cache?: boolean; tokenResponse?: boolean;}
const secretField = /^(?:api_?key|access_token|client_secret|client_id|authorization|token|password)$/iu;
/** Response links can echo credential query parameters; do not persist them or key strings. */
export function sanitizePayload(value: unknown, secrets: readonly string[]): Json {
    if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
        let text = value;
        for (const secret of secrets.filter(Boolean)) {text = text.split(secret).join('[redacted]'); text = text.split(encodeURIComponent(secret)).join('[redacted]');}
        return text.replace(/https?:\/\/[^\s<>"']+/gu, raw => {try {const url = new URL(raw); url.username = ''; url.password = ''; for (const key of [...url.searchParams.keys()]) if (secretField.test(key) || /^(?:key|secret|auth|credential)$/iu.test(key)) url.searchParams.delete(key); return url.toString();} catch {return '[invalid URL]';}});
    }
    if (Array.isArray(value)) return value.map(item => sanitizePayload(item, secrets));
    if (value && typeof value === 'object') {const result: {[key: string]: Json} = {}; for (const [key, item] of Object.entries(value)) if (!secretField.test(key) && !['__proto__','prototype','constructor'].includes(key)) result[key] = sanitizePayload(item, secrets); return result;}
    return null;
}
export function retryDelay(headers: Record<string, string>, attempt: number, now: number, maximum: number): number {
    const raw = Object.entries(headers).find(([key]) => key.toLowerCase() === 'retry-after')?.[1];
    const seconds = raw === undefined || raw.trim() === '' ? NaN : Number(raw), date = raw !== undefined && /^[A-Za-z]{3,9}[,\s]/u.test(raw.trim()) ? Date.parse(raw) : NaN;
    const delay = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : Number.isFinite(date) ? Math.max(0, date - now) : 500 * 2 ** attempt;
    return Math.min(maximum, delay);
}
/** A server deadline is not the interactive retry budget. Never schedule a very long timer. */
function bookRetryAfter(headers: Record<string, string>, now: number, attempt: number): number {
    const raw = Object.entries(headers).find(([k]) => k.toLowerCase() === 'retry-after')?.[1]?.trim() ?? '';
    if (/^\d+(?:\.\d+)?$/u.test(raw)) return Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(Number(raw) * 1000));
    const date = /^[A-Za-z]{3,9}[,\s]/u.test(raw) ? Date.parse(raw) : NaN;
    return Number.isFinite(date) ? Math.max(0, date - now) : 500 * 2 ** attempt;
}
const origins: Partial<Record<ProviderName, readonly string[]>> = {tmdb: ['https://api.themoviedb.org'], igdb: ['https://api.igdb.com','https://id.twitch.tv'], openLibrary: ['https://openlibrary.org']};
export class ProviderTransport {
    private inflight = new Map<string, Promise<[Json,boolean]>>();
    private readonly cache: ProviderCache; private disposed = false;
    private readonly now: () => number; private readonly sleep: (ms: number) => Promise<void>;
    private readonly retries: number; private readonly maxDelay: number; private readonly timeout: number;
    constructor(private readonly options: TransportOptions) {
        this.cache = options.cache ?? new IndexedDbProviderCache(); this.now = options.now ?? Date.now; this.sleep = options.sleep ?? (ms => new Promise(resolve => window.setTimeout(resolve, ms)));
        this.retries = options.maxRetries ?? 2; this.maxDelay = options.maxRetryDelayMs ?? 5000; this.timeout = options.timeoutMs ?? 15000;
        if (!Number.isInteger(this.retries) || this.retries < 0 || this.retries > 4 || !Number.isFinite(this.maxDelay) || this.maxDelay < 0 || this.maxDelay > 10000 || !Number.isFinite(this.timeout) || this.timeout < 100 || this.timeout > 30000) throw new Error('Invalid bounded provider transport');
    }
    private check(provider: ProviderName): void {if (this.disposed) throw new ProviderError(provider, 'disposed');}
    protected acceptsOrigin(provider: ProviderName, url: URL): boolean {
        return Object.hasOwn(origins, provider) && (origins[provider]?.includes(url.origin) ?? false);
    }
    protected requestMode(input: ProviderRequest, url: URL): 'shared' | 'separate' | null {
        const method = input.method ?? 'GET';
        if (method === 'GET') return 'shared';
        if (method !== 'POST' || input.provider !== 'igdb') return null;
        const token = url.href === 'https://id.twitch.tv/oauth2/token';
        const query = url.origin === 'https://api.igdb.com' && ['/v4/games', '/v4/external_games'].includes(url.pathname);
        return token || query ? 'shared' : null;
    }
    private readonly books = {tail: Promise.resolve(), waiting: 0, next: 0, open: 0, interval: 1000, limit: 8};
    private readonly games = {tail: Promise.resolve(), waiting: 0, next: 0, open: 0, interval: 250, limit: 8};

    private bookNotBefore = 0;
    private clock(): number {return this.options.now && this.options.sleep ? this.now() : performance.now();}
    private bookWait(): number {return Math.max(0, this.bookNotBefore - this.clock());}
    private checkBookCooldown(provider: ProviderName): void {
        const wait = provider === 'openLibrary' ? this.bookWait() : 0;
        if (wait > 0) throw new ProviderError(provider, 'rate-limit', 429, wait);
    }

    /** Serialize starts so four list workers can share a lane with interactive reads. */
    private async dispatch(provider: ProviderName, params: RequestUrlParam, attempt = 0): Promise<RequestUrlResponse> {
        const lane = provider === 'openLibrary' ? this.books
            : provider === 'igdb' && new URL(params.url).origin === 'https://api.igdb.com' ? this.games : undefined;
        const start = () => new Promise<RequestUrlResponse>((resolve, reject) => {
            const fail = (error?: unknown) => reject(!this.disposed && provider === 'openLibrary' && error instanceof ProviderError && error.provider === provider
                && (error.code === 'rate-limit' || error.code === 'busy') ? error : new ProviderError(provider, this.disposed ? 'disposed' : 'network'));
            let expired = false;
            const timer = window.setTimeout(() => {expired = true; fail();}, this.timeout);
            // A caller timeout cannot abort requestUrl. Keep its slot until the actual request settles.
            const send = async () => {
                if (lane) lane.open++;
                try {
                    let response: RequestUrlResponse;
                    if (this.options.request) response = await this.options.request(params);
                    else if (provider !== 'openLibrary') response = await readRequestUrl(params);
                    else {
                        // The desktop bridge starts another physical GET in the original slot.
                        response = await readRequestUrl(params, fallback => this.paced(provider, this.books, () => {
                            if (expired) throw new ProviderError(provider, 'network');
                            return fallback();
                        }, true));
                    }
                    // Even a late 429 (after the caller timeout) applies to future physical reads.
                    if (!this.disposed && provider === 'openLibrary' && response.status === 429) {
                        const delay = bookRetryAfter(response.headers ?? {}, this.now(), attempt);
                        this.bookNotBefore = Math.max(this.bookNotBefore, this.clock() + delay);
                    }
                    return response;
                }
                finally {
                    if (lane) lane.open--;
                    window.clearTimeout(timer);
                }
            };
            void send().then(resolve, fail);
        });
        this.check(provider);
        if (!lane) {
            await Promise.resolve();
            this.check(provider);
            return start();
        }
        return this.paced(provider, lane, start);
    }
    private async paced(provider: ProviderName, lane: typeof this.books, start: () => Promise<RequestUrlResponse>, ownsSlot = false): Promise<RequestUrlResponse> {
        this.checkBookCooldown(provider);
        const busy = () => new ProviderError(provider, provider === 'openLibrary' ? 'busy' : 'rate-limit');
        const maxWait = 5000, deadline = this.clock() + maxWait;
        if (lane.waiting >= maxWait / lane.interval) throw busy();
        const previous = lane.tail;
        let release!: () => void;
        lane.tail = new Promise<void>(resolve => {release = resolve;});
        lane.waiting++;
        try {
            await previous;
            this.check(provider);
            // Recheck after early timer wakes. Never spin on a broken clock or dispatch a stale backlog.
            for (let wake = 0; wake < 3; wake++) {
                this.checkBookCooldown(provider);
                const now = this.clock();
                if (now > deadline || lane.next > deadline) break;
                if (now >= lane.next) {
                    if (!ownsSlot && lane.open >= lane.limit) break;
                    lane.next = now + lane.interval;
                    return start();
                }
                try {await this.sleep(Math.ceil(lane.next - now));}
                catch {throw new ProviderError(provider, 'network');}
                this.check(provider);
            }
            throw busy();
        } finally {
            lane.waiting--;
            release();
        }
    }
    private async digest(text: string): Promise<string> {if (this.options.hash) return this.options.hash(text); const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)); return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2,'0')).join('');}
    async request(input: ProviderRequest): Promise<Json> {
        this.check(input.provider);
        let url: URL; try {url = new URL(input.url);} catch {throw new ProviderError(input.provider,'input');}
        if (!this.acceptsOrigin(input.provider, url) || url.username || url.password || url.hash || input.tokenResponse && (input.provider !== 'igdb' || url.href !== 'https://id.twitch.tv/oauth2/token' || input.cache !== false)) throw new ProviderError(input.provider,'input');
        const mode = this.requestMode(input, url);
        if (mode === null) throw new ProviderError(input.provider, 'input');
        const method = input.method ?? 'GET';
        const minutes = this.options.cacheMinutes(); if (!Number.isFinite(minutes) || minutes <= 0) throw new ProviderError(input.provider,'input');
        const secrets = input.secrets ?? [], key = input.provider + ':' + await this.digest(JSON.stringify({identity: input.identity, method, url: input.url, body: input.body, headers: input.headers, tokenResponse: input.tokenResponse, secrets}));
        this.check(input.provider);
        if (mode === 'separate') return structuredClone((await this.fetch(input, key, minutes))[0]);
        let promise = this.inflight.get(key);
        if (!promise) {promise = this.fetch(input, key, minutes); this.inflight.set(key,promise); void promise.finally(() => {if (this.inflight.get(key) === promise) this.inflight.delete(key);}).catch(() => undefined);}
        const [value,hit]=await promise;
        if(hit)try{input.onCacheHit?.();}catch{/* expected: a cache observer cannot invalidate the provider result. */}
        return structuredClone(value);
    }
    private async fetch(input: ProviderRequest, key: string, minutes: number): Promise<[Json,boolean]> {
        if (input.cache !== false) {
            try {
                const cached = await this.cache.get(key, this.now(), minutes * 60000);
                if (cached !== null) {
                    this.check(input.provider);
                    const payload = sanitizePayload(cached, input.secrets ?? []);
                    input.validate?.(payload);
                    return [payload, true];
                }
            } catch {
                // Storage errors and malformed older entries are misses. The loop checks disposal again.
            }
        }
        for (let attempt = 0; attempt <= this.retries; attempt++) {
            this.check(input.provider);
            const response = await this.dispatch(input.provider, {url: input.url, method: input.method ?? 'GET', headers: input.headers, body: input.body, throw: false}, attempt);
            this.check(input.provider);
            if (response.status === 429 && input.provider === 'openLibrary') {
                const wait = this.bookWait();
                if (attempt === this.retries || wait > this.maxDelay) throw new ProviderError(input.provider, 'rate-limit', 429, wait);
                if (wait > 0) await this.sleep(Math.ceil(wait));
                continue;
            }
            if (response.status === 429) {if (attempt === this.retries) throw new ProviderError(input.provider,'rate-limit',429); await this.sleep(retryDelay(response.headers ?? {},attempt,this.now(),this.maxDelay)); continue;}
            if (response.status < 200 || response.status >= 300) throw new ProviderError(input.provider,'http',response.status);
            let payload: Json;
            try {payload = input.tokenResponse ? response.json as Json : sanitizePayload(response.json,input.secrets ?? []);} catch {throw new ProviderError(input.provider,'payload');}
            if (payload === undefined) throw new ProviderError(input.provider,'payload');
            input.validate?.(payload);
            if (input.cache !== false) {this.check(input.provider); try {const createdAt = this.now(); await this.cache.set({key,createdAt,expiresAt:createdAt + minutes * 60000,value:payload});} catch { /* Quota/unavailable cache: preserve read-only provider result. */ }}
            this.check(input.provider);return [payload,false];
        }
        throw new ProviderError(input.provider,'rate-limit',429);
    }


    async attempt(input: Omit<ProviderRequest, 'method' | 'body' | 'cache' | 'tokenResponse' | 'onCacheHit'>): Promise<{kind: 'ok'; payload: Json} | {kind: 'rate-limit'; retryAfterMs: number | null}> {
        this.check(input.provider);
        let url: URL; try {url = new URL(input.url);} catch {throw new ProviderError(input.provider,'input');}
        if (!this.acceptsOrigin(input.provider, url) || url.username || url.password || url.hash) throw new ProviderError(input.provider,'input');
        let response: RequestUrlResponse;
        try { response = await this.dispatch(input.provider, {url: input.url, method: 'GET', headers: input.headers, throw: false}); }
        catch (error) {
            if (input.provider === 'openLibrary' && error instanceof ProviderError && error.code === 'rate-limit' && error.status === 429)
                return {kind: 'rate-limit', retryAfterMs: error.retryAfterMs ?? null};
            throw error;
        }
        this.check(input.provider);
        if (response.status === 429) {
            if (input.provider === 'openLibrary') return {kind: 'rate-limit', retryAfterMs: this.bookWait()};
            const raw = Object.entries(response.headers ?? {}).find(([key]) => key.toLowerCase() === 'retry-after')?.[1]?.trim() ?? '';
            const seconds = raw === '' ? NaN : Number(raw), date = /^[A-Za-z]{3,9}[,\s]/u.test(raw) ? Date.parse(raw) : NaN;
            const wait = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : Number.isFinite(date) ? Math.max(0, date - this.now()) : NaN;
            return {kind: 'rate-limit', retryAfterMs: Number.isFinite(wait) ? wait : null};
        }
        if (response.status < 200 || response.status >= 300) throw new ProviderError(input.provider,'http',response.status);
        let payload: Json;
        try {payload = sanitizePayload(response.json,input.secrets ?? []);} catch {throw new ProviderError(input.provider,'payload');}
        if (payload === undefined) throw new ProviderError(input.provider,'payload');
        input.validate?.(payload);
        return {kind: 'ok', payload};
    }
    dispose(): void {this.disposed = true; this.inflight.clear(); this.cache.close?.();}
    clearCache(): Promise<void> {return this.cache.clear();}
}
