/** Transient completion-only context. Never frontmatter, a claimed day, or a writer. */
export type CompletionMedium = 'movie' | 'book' | 'game';
export interface CompletionMonth {readonly medium: CompletionMedium; readonly month: string; readonly label: string}
const monthParts = (value: string): number[] | null => {
    if (!/^[0-9]{4}-(?:0[1-9]|1[0-2])$/u.test(value) || value.startsWith('0000')) return null;
    return value.split('-').map(Number);
};
const daysIn = (year: number, month: number): number => month === 2 ? (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
const validDay = (value: string): boolean => {
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(value)) return false;
    const parts = monthParts(value.slice(0, 7)), day = Number(value.slice(8));
    return !!parts && day >= 1 && day <= daysIn(parts[0], parts[1]);
};
export function completionMonth(medium: string, month: string, label: string): CompletionMonth | null {
    if (!['movie', 'book', 'game'].includes(medium) || !monthParts(month) || !label.trim()) return null;
    return Object.freeze({medium: medium as CompletionMedium, month, label});
}
/** min/max are constraints only. Even a reused sheet/current month always starts blank. */
export function completionMonthDraft(context: CompletionMonth, today: string): {date: string; required: true; min: string; max: string} | null {
    const parts = monthParts(context.month);
    if (!parts || !validDay(today) || context.month > today.slice(0, 7)) return null;
    const end = `${context.month}-${daysIn(parts[0], parts[1])}`;
    return {date: '', required: true, min: `${context.month}-01`, max: end < today ? end : today};
}
export function completionMonthDate(context: CompletionMonth, date: string, today: string): {valid: true} | {valid: false; reason: 'required' | 'month' | 'future' | 'context'; message: string} {
    const message = `Choose a date in ${context.label}`;
    if (!completionMonthDraft(context, today)) return {valid: false, reason: 'context', message};
    if (!date) return {valid: false, reason: 'required', message};
    if (!validDay(date) || date.slice(0, 7) !== context.month) return {valid: false, reason: 'month', message};
    if (date > today) return {valid: false, reason: 'future', message: 'Choose a date no later than today'};
    return {valid: true};
}

/** Evidence must come from existing validated history/capability parsers, never Status alone.
 * `prior` includes a supported recorded undated first read. `none` means a genuine first completion. */
export type CompletionEvidence =
    | {medium: 'movie'; history: 'none' | 'prior' | 'invalid'}
    | {medium: 'book'; typed: boolean; status: string; history: 'none' | 'prior' | 'invalid'}
    | {medium: 'game'; monthCapable: boolean; activeRun: boolean};
export type CompletionCapability =
    | {kind: 'ready'; operation: 'watch' | 'rewatch'; services: false; theaterWrites: false; theaterCreation: true}
    | {kind: 'ready'; operation: 'finish-book' | 'reread-book' | 'finish-game' | 'complete-game'}
    | {kind: 'refuse'; reason: 'history' | 'unsupported' | 'medium'; message?: 'Rereads table needs review'}
    | {kind: 'retain-picker'; notice: 'This game can’t be logged from a month'};
export interface CompletionPickerState {readonly context: CompletionMonth; readonly query: string; readonly selection: string | null}
/** A routing decision only: no sheet, command, migration, history or service side effect. */
export function completionMonthChoice(picker: CompletionPickerState, evidence: CompletionEvidence): {picker: CompletionPickerState; capability: CompletionCapability} {
    let capability: CompletionCapability;
    if (evidence.medium !== picker.context.medium) capability = {kind: 'refuse', reason: 'medium'};
    else if (evidence.medium === 'movie') capability = evidence.history === 'invalid' ? {kind: 'refuse', reason: 'history'} : {kind: 'ready', operation: evidence.history === 'prior' ? 'rewatch' : 'watch', services: false, theaterWrites: false, theaterCreation: true};
    else if (evidence.medium === 'book') capability = evidence.history === 'invalid' || evidence.status === 'Completed' && evidence.history === 'none' ? {kind: 'refuse', reason: 'history', message: 'Rereads table needs review'} : !evidence.typed ? {kind: 'refuse', reason: 'unsupported'} : {kind: 'ready', operation: evidence.history === 'prior' ? 'reread-book' : 'finish-book'};
    else capability = !evidence.monthCapable ? {kind: 'retain-picker', notice: 'This game can’t be logged from a month'} : {kind: 'ready', operation: evidence.activeRun ? 'finish-game' : 'complete-game'};
    return {picker, capability};
}


/** Late-bound host lookup: Bases registration happens before EditorSurfaces exists. */
export function completionMonthEntry(host: () => {readonly completionMonthAvailable: boolean; openCompletionMonth?: (context: CompletionMonth) => void} | undefined, active: () => boolean): {readonly openCompletionMonth: ((context: CompletionMonth) => void) | undefined} {
    const open = (context: CompletionMonth) => {
        const snapshot = completionMonth(context.medium, context.month, context.label), current = host();
        if (snapshot && active() && current?.completionMonthAvailable) current.openCompletionMonth?.(snapshot);
    };
    return {get openCompletionMonth() {const current = host(); return active() && current?.completionMonthAvailable && current.openCompletionMonth ? open : undefined;}};
}

/** Preserve every existing sheet argument; an optional consumer option is appended, never shifted. */
export function completionMonthSheet<Args extends unknown[], Result>(open: (...args: Args) => Result, args: Args, options?: {completionMonth?: CompletionMonth}): Result {
    return options === undefined ? open(...args) : Reflect.apply(open, undefined, [...args, options]) as Result;
}


/** Only the latest still-owned lazy launch may publish a picker. */
export function completionMonthRequests(active: () => boolean): {begin: (context: CompletionMonth) => {context: CompletionMonth; isCurrent: () => boolean} | null; cancel: () => void} {
    let generation = 0;
    return {
        begin(context) {const snapshot = completionMonth(context.medium, context.month, context.label); if (!snapshot || !active()) return null; const request = ++generation; return {context: snapshot, isCurrent: () => request === generation && active()};},
        cancel() {generation++;},
    };
}
