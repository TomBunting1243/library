/** Used only after an unpinned discovery request. The provider may live in a different lazy module. */
export function googleDiscoveryMayFallback(reason: unknown): boolean {
    if (!reason || typeof reason !== 'object') return false;
    const error = reason as {provider?:string;code?:string;status?:number};
    return error.provider === 'googleBooks' && (error.code === 'network'
        || error.code === 'rate-limit' && (error.status === 429 || error.status === 403)
        || error.code === 'http' && [408,500,502,503,504].includes(error.status ?? 0));
}
