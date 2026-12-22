/** Check the destination before assigning an image or handing it to a native request. */
export function catalogImageUrl(raw: unknown): string {
 if (typeof raw !== 'string' || !/^https?:\/\//iu.test(raw)) return '';
 let url: URL;
 try {url = new URL(raw);} catch {return '';}
 if (url.username || url.password || url.port) return '';
 url.protocol = 'https:';
 const {hostname, pathname} = url;
 if (hostname === 'image.tmdb.org' && /^\/t\/p\/(?:original|[wh]\d+)\/[\w.-]+\.(?:jpe?g|png|webp|svg)$/iu.test(pathname)
  || hostname === 'images.igdb.com' && /^\/igdb\/image\/upload\/t_[\w-]+\/[\w-]+\.(?:jpe?g|png|webp)$/iu.test(pathname)
  || hostname === 'covers.openlibrary.org' && /^\/(?:b|a)\/(?:id|isbn|olid|oclc|lccn)\/[\w-]+\.jpg$/iu.test(pathname)
  || /^is\d+-ssl\.mzstatic\.com$/u.test(hostname) && /^\/image\/thumb\/.+\.(?:jpe?g|png|webp|avif)$/iu.test(pathname)) return url.href;
 return '';
}

/** A picker also receives already resolved local resources from the app. */
export function pickerImageUrl(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    if (/^(?:app:\/\/(?:local|[a-f\d-]{32,36})\/|capacitor:\/\/localhost\/)/iu.test(raw)) return raw;
    return catalogImageUrl(raw);
}
