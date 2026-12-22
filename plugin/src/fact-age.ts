/** Only dates maintained by the corresponding Update writer describe fact age. */
export function factDateKey(kind: string): string {return kind === 'book' ? 'Metadata Checked At' : 'Updated';}

export function factAgeWords(kind: string, fm: Record<string, unknown>, now = new Date()): string {
    const raw = fm[factDateKey(kind)];
    if (typeof raw !== 'string') return '';
    const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/u.exec(raw.trim());
    if (!match) return '';
    const year = Number(match[1]), month = Number(match[2] ?? 1), day = Number(match[3] ?? 1);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
    const days = Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - date.getTime()) / 86400000);
    if (days >= 730) return ` · ${Math.floor(days / 365)} years old`;
    if (days >= 365) return ' · a year old';
    return ' · facts from ' + date.toLocaleDateString('en-US', {month: 'short', year: 'numeric', timeZone: 'UTC'});
}
