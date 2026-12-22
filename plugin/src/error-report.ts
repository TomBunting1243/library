/** Session diagnostics deliberately retain no messages, stacks, paths, payloads or credentials. */
export interface ReportedError {readonly sequence: number; readonly at: number; readonly area: string; readonly kind: string}
interface ErrorState {sequence: number; entries: ReportedError[]}
const symbol = Symbol.for('jack-library.session-errors');
const host = () => window as typeof window & {[key: symbol]: ErrorState | undefined};
const state = () => host()[symbol] ??= {sequence: 0, entries: []};
const areas = new Set(['note-rollback', 'chunk', 'providers', 'research', 'unhandled-rejection', 'writer', 'runtime']);
export function reportError(area: string, error: unknown): void {
    const current = state(), entries = current.entries;
    const kind = error instanceof TypeError ? 'TypeError' : error instanceof RangeError ? 'RangeError' : error instanceof Error ? 'Error' : 'Unknown';
    entries.push(Object.freeze({sequence: ++current.sequence, at: Date.now(), area: areas.has(area) ? area : 'runtime', kind}));
    if (entries.length > 50) entries.shift();
}
export function reportedErrors(): readonly ReportedError[] {return Object.freeze(state().entries.map(entry => Object.freeze({...entry})));}
/** Host-only reset for isolated tests; never exposed through API v1. */
export function clearReportedErrors(): void {state().entries.length = 0;}
export function installErrorReporting(target: Pick<Window, 'addEventListener' | 'removeEventListener'>): () => void {
    const listener = (event: PromiseRejectionEvent) => reportError('unhandled-rejection', event.reason);
    target.addEventListener('unhandledrejection', listener as EventListener);
    return () => {target.removeEventListener('unhandledrejection', listener as EventListener);};
}
