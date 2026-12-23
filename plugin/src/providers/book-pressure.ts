/** Only the observed upstream HTTP status, never a full local queue, indicates a rate limit. */
export function bookPressureMessage(error: unknown): string | undefined {
    if (!error || typeof error !== 'object' || !('provider' in error) || error.provider !== 'openLibrary' || !('code' in error)) return;
    if (error.code === 'busy') return 'Book lookup is busy. Try again in a moment.';
    if (error.code !== 'rate-limit' || !('status' in error) || error.status !== 429) return;
    const wait = 'retryAfterMs' in error ? error.retryAfterMs : undefined;
    const seconds = typeof wait === 'number' && Number.isFinite(wait) ? Math.ceil(wait / 1000) : 0;
    const minutes = Math.ceil(seconds / 60);
    const when = seconds >= 86400 ? 'later' : seconds >= 60 ? `in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
        : seconds > 0 ? `in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}` : 'in a moment';
    return `Open Library is rate limiting requests. Try again ${when}.`;
}
