/** Calendar dates from source notes, without accepting rollover dates such as February 30. */
export function validWatchDate(raw: unknown): boolean {
    const value = raw instanceof Date ? raw.toISOString().slice(0, 10) : typeof raw === 'string' ? raw : '', time = new Date(value + 'T12:00:00Z');
    return /^\d{4}-\d{2}-\d{2}$/u.test(value) && Number.isFinite(time.valueOf()) && time.toISOString().slice(0, 10) === value;
}
