import type {App} from 'obsidian';

export type FinishDateDefault = 'today' | 'release';

const bindings = new WeakMap<App, {read: () => FinishDateDefault}>();

export function bindFinishDateDefault(app: App, read: () => FinishDateDefault): () => void {
    const binding = {read};
    bindings.set(app, binding);
    return () => { if (bindings.get(app) === binding) bindings.delete(app); };
}

/** Require the entire calendar day. Round-trip to reject normalized dates such as February 30. */
export function validReleaseDay(value: unknown, today: string): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value) || value.startsWith('0000') || value > today) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function prefersReleaseDate(app: App): boolean {
    return bindings.get(app)?.read() === 'release';
}

/** Read once when creating a first-finish draft. The writer keeps the user's final choice. */
export function initialFinishDate(app: App, today: string, release: unknown, earliest?: string): string {
    if (!prefersReleaseDate(app) || !validReleaseDay(release, today)) return today;
    if (earliest && (!validReleaseDay(earliest, today) || release < earliest)) return today;
    return release;
}
