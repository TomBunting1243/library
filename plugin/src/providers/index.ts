import {createGoogleBooks} from './google-books';
export {googleDiscoveryMayFallback} from './google-books';
import {input, positive, object, rows, address} from './validation';
import type {SecretId} from '../keys';
import {ProviderError, ProviderTransport} from './transport';
import type {ProviderRequest, TransportOptions, ProviderName} from './transport';
import type {Json, Page, TmdbItem, TmdbDetails, TmdbSeason, IgdbGame, OpenLibraryEdition, OpenLibrarySearch, OpenLibraryWork, OpenLibraryBook, TmdbEndpoint, TmdbResponse, IgdbQueryRow} from './types';
export * from './types';
import type {TmdbImage, TmdbPerson, TmdbPersonMatch, WatchProviders} from './types';
export {ProviderError, ProviderTransport} from './transport';
export {IndexedDbProviderCache, MemoryProviderCache} from './cache';
export type {ProviderCache} from './cache';
export interface ProviderKeys {get(id: SecretId): string | null;}
export interface ProviderSettings {cacheMinutes: {metadata: number};}
export type ProviderOptions = Omit<TransportOptions,'cacheMinutes'>;
function key(keys: ProviderKeys, provider: ProviderName, id: SecretId): string {try {const value = keys.get(id)?.trim() ?? ''; if (!value) throw new ProviderError(provider,'credentials'); return value;} catch {throw new ProviderError(provider,'credentials');}}
function numericRows(provider: ProviderName, values: Json[]): void {for (const value of values) {const id = object(provider,value).id; if (typeof id !== 'number') throw new ProviderError(provider,'payload'); positive(provider,id);}}
function tmdbKind(kind: string): asserts kind is 'movie' | 'tv' {if (!['movie','tv'].includes(kind)) throw new ProviderError('tmdb','input');}
const tmdbParameters = new Set(['page','language','region','query','include_adult','year','primary_release_year','first_air_date_year','sort_by','with_genres','without_genres','with_original_language','primary_release_date.gte','primary_release_date.lte','release_date.gte','release_date.lte','with_release_type','first_air_date.gte','first_air_date.lte','vote_average.gte','vote_average.lte','vote_count.gte','vote_count.lte','with_runtime.gte','with_runtime.lte','append_to_response','external_source']);
function tmdbEndpoint(endpoint: string): void {
    if (/^(?:genre\/(?:movie|tv)\/list|(?:search|discover)\/(?:movie|tv)|trending\/(?:movie|tv)\/week|(?:movie|tv)\/[1-9]\d*|find\/tt\d+)$/u.test(endpoint)) {const id = /^(?:movie|tv)\/(\d+)$/u.exec(endpoint)?.[1]; if (id) positive('tmdb',Number(id)); return;}
    throw new ProviderError('tmdb','input');
}
function validateWatch(value:Json):void {
 const data=object('tmdb',value);
            const regions=object('tmdb',data.results);
            for(const region of Object.values(regions)){
                const data=object('tmdb',region);
                if(data.link!==undefined&&(typeof data.link!=='string'||!/^https:\/\//u.test(data.link)))throw new ProviderError('tmdb','payload');
                for(const group of ['flatrate','free','ads'])if(data[group]!==undefined)for(const item of rows('tmdb',data[group])){const row=object('tmdb',item);if(typeof row.provider_name!=='string'||typeof row.display_priority!=='number'||!Number.isFinite(row.display_priority))throw new ProviderError('tmdb','payload');}
            }
}
export function createProviders(keys: ProviderKeys, settings: () => ProviderSettings, options: ProviderOptions = {}) {
    const transport = new ProviderTransport({...options,cacheMinutes: () => settings().cacheMinutes.metadata});
    const now = options.now ?? Date.now;
    let disposed = false, oauth: {token: string; expiresAt: number; clientId: string; clientSecret: string} | null = null, oauthFlight: {identity: string; promise: Promise<string>} | null = null;
    const active = (provider: ProviderName) => {if (disposed) throw new ProviderError(provider,'disposed');};
    // Validate before persistence. Joined callers decode their own copies since only
    // the first request supplies the validator for a shared cache or network read.
    async function checked<T>(request: ProviderRequest, decode: (raw: Json) => T): Promise<T> {
        let result: {value: T} | undefined;
        const payload = await transport.request({...request, validate(raw) {result = {value: decode(raw)};}});
        return result ? result.value : decode(payload);
    }
    function readObject<T>(request: ProviderRequest, decode: (value: Record<string, Json>) => T): Promise<T> {
        return checked(request, raw => decode(object(request.provider, raw)));
    }
    function tmdbCall(identity: string, route: string, params: Record<string,string | number | boolean | undefined> = {}, onCacheHit?:()=>void): ProviderRequest {
        active('tmdb');
        const secret = key(keys,'tmdb','jack-library-tmdb');
        return {provider:'tmdb',identity,url:address('https://api.themoviedb.org/3/' + route,{...params,api_key:secret}),secrets:[secret],onCacheHit};
    }
    const tmdb = {
        async searchPeople(name: string): Promise<TmdbPersonMatch[]> {
            const query = input('tmdb', name);
            return readObject(tmdbCall('people:' + query, 'search/person', {query, include_adult: false}), data => {
                const people = rows('tmdb', data.results);
                numericRows('tmdb', people);
                for (const raw of people) {
                    const person = object('tmdb', raw);
                    if (typeof person.name !== 'string') throw new ProviderError('tmdb', 'payload');
                }
                return people as unknown as TmdbPersonMatch[];
            });
        },
        async person(id: number): Promise<TmdbPerson> {
            positive('tmdb', id);
            return readObject(tmdbCall('person:' + id, 'person/' + id, {append_to_response: 'combined_credits'}), data => {
                if (data.id !== id || typeof data.name !== 'string') throw new ProviderError('tmdb', 'payload');
                const credits = object('tmdb', data.combined_credits);
                numericRows('tmdb', rows('tmdb', credits.cast));
                numericRows('tmdb', rows('tmdb', credits.crew));
                return data as unknown as TmdbPerson;
            });
        },
        async images(kind: 'movie' | 'tv', id: number, season?: number): Promise<{posters?: TmdbImage[]; backdrops?: TmdbImage[]}> {
            tmdbKind(kind); positive('tmdb', id);
            if (season !== undefined) {if (kind !== 'tv') throw new ProviderError('tmdb', 'input'); positive('tmdb', season, 1000, 0);}
            const route = `${kind}/${id}${season === undefined ? '' : `/season/${season}`}/images`;
            return readObject(tmdbCall(`images:${route}`, route), value => {
                for (const name of ['posters', 'backdrops']) if (value[name] !== undefined) for (const image of rows('tmdb', value[name])) {
                    const row = object('tmdb', image);
                    if (typeof row.file_path !== 'string' || !/^\/[\w.-]+$/u.test(row.file_path) || row.iso_639_1 !== null && typeof row.iso_639_1 !== 'string' || !['vote_average', 'width', 'height'].every(key => typeof row[key] === 'number' && Number.isFinite(row[key]))) throw new ProviderError('tmdb', 'payload');
                }
                return value;
            });
        },
        async request(endpoint: TmdbEndpoint, params: Record<string,string | number | boolean | undefined> = {}): Promise<TmdbResponse> {
            tmdbEndpoint(endpoint); const accepted: Record<string,string | number | boolean | undefined> = {};
            for (const [name,value] of Object.entries(params)) {
                if (!tmdbParameters.has(name) || value !== undefined && (typeof value !== 'string' && typeof value !== 'boolean' && typeof value !== 'number' || typeof value === 'number' && !Number.isFinite(value) || typeof value === 'string' && (value.length > 2000 || [...value].some(char => char.charCodeAt(0) < 32)))) throw new ProviderError('tmdb','input');
                if (name === 'page' && value !== undefined) positive('tmdb',Number(value),500);
                accepted[name] = value;
            }
            if (endpoint.startsWith('find/') && accepted.external_source !== 'imdb_id') throw new ProviderError('tmdb','input');
            return readObject(tmdbCall('request:' + endpoint + JSON.stringify(accepted),endpoint,accepted), value => {
                if (endpoint.startsWith('genre/')) {for (const genre of rows('tmdb',value.genres)) {const row = object('tmdb',genre); if (typeof row.id !== 'number' || typeof row.name !== 'string') throw new ProviderError('tmdb','payload');}}
                else if (endpoint.startsWith('find/')) {numericRows('tmdb',rows('tmdb',value.movie_results)); numericRows('tmdb',rows('tmdb',value.tv_results));}
                else if (/^(?:movie|tv)\//u.test(endpoint)) {if (value.id !== Number(endpoint.split('/')[1])) throw new ProviderError('tmdb','payload');}
                else {numericRows('tmdb',rows('tmdb',value.results)); if (typeof value.page !== 'number' || typeof value.total_pages !== 'number' || typeof value.total_results !== 'number') throw new ProviderError('tmdb','payload');}
                return value as unknown as TmdbResponse;
            });
        },
        async search(kind: 'movie' | 'tv', query: string, {page = 1, year, language = 'en-US'}: {page?: number; year?: number; language?: string} = {}): Promise<Page<TmdbItem>> {
            tmdbKind(kind); query = input('tmdb',query); positive('tmdb',page,500); if (year !== undefined) positive('tmdb',year,3000,1000); language = input('tmdb',language,20);
            const params = {query,page,language,include_adult:false,...(kind === 'movie' ? {year} : {first_air_date_year:year})};
            return readObject(tmdbCall('search:' + JSON.stringify({kind,...params}),'search/' + kind,params), value => {
                numericRows('tmdb',rows('tmdb',value.results));
                if (typeof value.page !== 'number' || typeof value.total_pages !== 'number' || typeof value.total_results !== 'number') throw new ProviderError('tmdb','payload'); return value as unknown as Page<TmdbItem>;
            });
        },
        async details(kind: 'movie' | 'tv', id: number): Promise<TmdbDetails> {tmdbKind(kind); positive('tmdb',id);
            return readObject(tmdbCall(`details:${kind}:${id}`,`${kind}/${id}`,{append_to_response:'credits,external_ids'}), value => {
                if (value.id !== id) throw new ProviderError('tmdb','payload'); return value as unknown as TmdbDetails;
            });
        },
        async recommendations(kind: 'movie' | 'tv', id: number): Promise<TmdbItem[]> {
            tmdbKind(kind); positive('tmdb', id);
            return readObject(tmdbCall(`recommendations:${kind}:${id}`, `${kind}/${id}`, {append_to_response: 'recommendations'}), value => {
                if (value.id !== id) throw new ProviderError('tmdb', 'payload');
                if (value.recommendations === undefined) return [];
                const results = rows('tmdb', object('tmdb', value.recommendations).results); numericRows('tmdb', results);
                return results as unknown as TmdbItem[];
            });
        },
        async watchProviders(kind:'movie'|'tv',id:number,onCacheHit?:()=>void):Promise<WatchProviders>{
            tmdbKind(kind);positive('tmdb',id);
            return readObject(tmdbCall('watch:'+kind+':'+id,kind+'/'+id+'/watch/providers',{},onCacheHit), value => {
                validateWatch(value);
                return value as unknown as WatchProviders;
            });
        },
        async season(showId: number, season: number): Promise<TmdbSeason> {positive('tmdb',showId); positive('tmdb',season,1000,0);
            return readObject(tmdbCall(`season:${showId}:${season}`,`tv/${showId}/season/${season}`), value => {
                if (value.season_number !== season) throw new ProviderError('tmdb','payload'); numericRows('tmdb',rows('tmdb',value.episodes)); return value as unknown as TmdbSeason;
            });
        },
    };
    async function igdbToken(clientId: string, clientSecret: string): Promise<string> {
        active('igdb'); if (oauth?.clientId === clientId && oauth.clientSecret === clientSecret && oauth.expiresAt > now()) return oauth.token;
        const identity = clientId + '\0' + clientSecret;
        if (oauthFlight?.identity === identity) return oauthFlight.promise;
        const promise = (async () => {
            const value = object('igdb',await transport.request({provider:'igdb',identity:'oauth',url:'https://id.twitch.tv/oauth2/token',method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,grant_type:'client_credentials'}).toString(),secrets:[clientId,clientSecret],cache:false,tokenResponse:true}));
            if (typeof value.access_token !== 'string' || !value.access_token || typeof value.expires_in !== 'number' || !Number.isFinite(value.expires_in) || value.expires_in <= 0 || value.token_type !== undefined && (typeof value.token_type !== 'string' || value.token_type.toLowerCase() !== 'bearer')) throw new ProviderError('igdb','payload');
            active('igdb'); oauth = {clientId,clientSecret,token:value.access_token,expiresAt:now() + Math.max(0,value.expires_in * 1000 - Math.min(30000,value.expires_in * 100))}; return oauth.token;
        })();
        oauthFlight = {identity,promise}; try {return await promise;} finally {if (oauthFlight?.promise === promise) oauthFlight = null;}
    }
    const gameFields = 'id,name,summary,storyline,first_release_date,rating,total_rating,cover.image_id,cover.url,genres.name,platforms.name,involved_companies.company.name,involved_companies.developer,involved_companies.publisher,websites.url,websites.category';
    async function igdbQuery<T>(endpoint: 'games' | 'external_games', identity: string, body: string, decode: (items: IgdbQueryRow[]) => T): Promise<T> {
        active('igdb'); const clientId = key(keys,'igdb','jack-library-igdb-client-id'), clientSecret = key(keys,'igdb','jack-library-igdb-client-secret'), token = await igdbToken(clientId,clientSecret);
        try {
            return await checked({provider:'igdb',identity,url:'https://api.igdb.com/v4/' + endpoint,method:'POST',headers:{'Client-ID':clientId,Authorization:'Bearer ' + token,'Content-Type':'text/plain'},body,secrets:[clientId,clientSecret,token]}, raw => {
                const value = rows('igdb', raw);
                numericRows('igdb', value);
                return decode(value as unknown as IgdbQueryRow[]);
            });
        } catch (error) {
            // A late 401 for an earlier session must not discard a replacement token.
            if (error instanceof ProviderError && error.status === 401 && oauth?.token === token && oauth.clientId === clientId && oauth.clientSecret === clientSecret) oauth = null;
            throw error;
        }
    }
    function igdbCall(identity: string, body: string, expected?: number): Promise<IgdbGame[]> {
        return igdbQuery('games', identity, body, result => {
            for (const item of result) if (typeof item.name !== 'string') throw new ProviderError('igdb','payload');
            if (expected !== undefined && result[0] && result[0].id !== expected) throw new ProviderError('igdb','payload');
            return result as IgdbGame[];
        });
    }
    const igdb = {
        async art(id: number): Promise<{cover: string; artworks: string[]}> {
            positive('igdb', id);
            return igdbQuery('games', `art:${id}`, `fields cover.image_id,artworks.image_id; where id = ${id}; limit 1;`, result => {
                if (result[0] && result[0].id !== id) throw new ProviderError('igdb', 'payload');
                const row = result[0] as {cover?: {image_id?: string}; artworks?: Array<{image_id?: string}>} | undefined;
                const ids = [row?.cover?.image_id, ...(row?.artworks ?? []).map(art => art.image_id)].filter((id): id is string => id !== undefined);
                if (ids.some(id => typeof id !== 'string' || !/^[\w-]+$/u.test(id))) throw new ProviderError('igdb', 'payload');
                return {cover: row?.cover?.image_id ?? '', artworks: (row?.artworks ?? []).flatMap(art => art.image_id ? [art.image_id] : [])};
            });
        },
        async request(endpoint: 'games' | 'external_games', body: string): Promise<IgdbQueryRow[]> {
            active('igdb'); if (!['games','external_games'].includes(endpoint) || typeof body !== 'string' || !body.trim() || body.length > 20000 || [...body].some(char => char.charCodeAt(0) < 32 && !['\n','\r','\t'].includes(char))) throw new ProviderError('igdb','input');
            return igdbQuery(endpoint,'request:' + endpoint + ':' + body,body, result => result);
        },
        async search(query: string, {limit = 20, offset = 0}: {limit?: number; offset?: number} = {}): Promise<IgdbGame[]> {query = input('igdb',query); positive('igdb',limit,50); positive('igdb',offset,10000,0); const quoted = query.replace(/\\/gu,'\\\\').replace(/"/gu,'\\"'); return igdbCall('search:' + JSON.stringify({query,limit,offset}),`search "${quoted}"; fields ${gameFields}; limit ${limit}; offset ${offset};`);},
        async similar(id: number): Promise<IgdbGame[]> {
            positive('igdb', id);
            return igdbQuery('games', 'similar:' + id, `fields similar_games.id,similar_games.name,similar_games.first_release_date,similar_games.cover.image_id; where id = ${id}; limit 1;`, result => {
                if (!result.length) return [];
                if (result[0].id !== id) throw new ProviderError('igdb', 'payload');
                const value = object('igdb', result[0]), games = value.similar_games === undefined ? [] : rows('igdb', value.similar_games);
                numericRows('igdb', games);
                for (const game of games) if (typeof object('igdb', game).name !== 'string') throw new ProviderError('igdb', 'payload');
                return games as unknown as IgdbGame[];
            });
        },
        async details(id: number): Promise<IgdbGame | null> {positive('igdb',id); const result = await igdbCall('details:' + id,`fields ${gameFields}; where id = ${id}; limit 1;`, id); return result[0] ?? null;},
    };
    const openLibrary = {
        async searchCovers(title: string, author: string): Promise<number[]> {
            active('openLibrary');
            const params = {title: input('openLibrary', title), author: author.trim() ? input('openLibrary', author) : '', limit: 12};
            return readObject({provider:'openLibrary', identity:'covers:' + JSON.stringify(params), url:address('https://openlibrary.org/search.json', params)}, value =>
                rows('openLibrary', value.docs).map(doc => object('openLibrary', doc).cover_i).filter((id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0));
        },
        async document(key: string): Promise<OpenLibraryWork | OpenLibraryEdition> {
            active('openLibrary'); if (!/^\/(?:works\/OL\d+W|books\/OL\d+M)$/u.test(key)) throw new ProviderError('openLibrary','input');
            return readObject({provider:'openLibrary',identity:'document:'+key,url:'https://openlibrary.org'+key+'.json'}, value => {
                if(value.key!==key||typeof value.title!=='string')throw new ProviderError('openLibrary','payload');
                return value as unknown as OpenLibraryWork | OpenLibraryEdition;
            });
        },
        async search(query: string, {page = 1, limit = 20}: {page?: number; limit?: number} = {}): Promise<OpenLibrarySearch> {active('openLibrary'); query = input('openLibrary',query); positive('openLibrary',page,500); positive('openLibrary',limit,100); const params = {q:query,page,limit,fields:"key,title,subtitle,author_name,first_publish_year,publish_date,isbn,cover_i,cover_edition_key,publisher,number_of_pages_median,subject"};
            return readObject({provider:'openLibrary',identity:'search:' + JSON.stringify(params),url:address('https://openlibrary.org/search.json',params)}, value => {
                if (typeof value.numFound !== 'number' || typeof value.start !== 'number') throw new ProviderError('openLibrary','payload');
                for (const item of rows('openLibrary',value.docs)) {
                    const doc = object('openLibrary',item);
                    if (typeof doc.key !== 'string' || !/^\/works\/OL\d+W$/u.test(doc.key) || typeof doc.title !== 'string' || !doc.title.trim()) throw new ProviderError('openLibrary','payload');
                }
                return value as unknown as OpenLibrarySearch;
            });
        },
        async details(work: string): Promise<OpenLibraryWork> {active('openLibrary'); if (!/^\/works\/OL\d+W$/u.test(work)) throw new ProviderError('openLibrary','input');
            return readObject({provider:'openLibrary',identity:'work:' + work,url:'https://openlibrary.org' + work + '.json'}, value => {
                if (value.key !== work || typeof value.title !== 'string') throw new ProviderError('openLibrary','payload'); return value as unknown as OpenLibraryWork;
            });
        },
        async isbn(isbn: string): Promise<OpenLibraryBook | null> {active('openLibrary'); isbn = input('openLibrary',isbn,20).replace(/[- ]/gu,'').toUpperCase(); if (!/^(?:\d{9}[\dX]|\d{13})$/u.test(isbn)) throw new ProviderError('openLibrary','input');
            return readObject({provider:'openLibrary',identity:'isbn:' + isbn,url:address('https://openlibrary.org/api/books',{bibkeys:'ISBN:' + isbn,format:'json',jscmd:'data'})}, value => {
                const book = value['ISBN:' + isbn]; if (book === undefined) return null;
                const edition = object('openLibrary',book);
                if (typeof edition.title !== 'string' || !edition.title.trim() || (edition.key !== undefined && (typeof edition.key !== 'string' || !/^\/books\/OL\d+M$/u.test(edition.key)))) throw new ProviderError('openLibrary','payload');
                return edition as unknown as OpenLibraryBook;
            });
        },
    };
    const googleBooks = createGoogleBooks(transport, () => keys.get('jack-library-google-books'), () => active('googleBooks'));
    return {tmdb,igdb,openLibrary,googleBooks,clearCache: () => transport.clearCache(),dispose() {disposed = true; oauth = null; oauthFlight = null; transport.dispose();}};
}
export type Providers = ReturnType<typeof createProviders>;
