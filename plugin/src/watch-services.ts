import type {App} from 'obsidian';
import {serviceName} from './watch-source';

type Store = Pick<App, 'loadLocalStorage' | 'saveLocalStorage'>;
const key = 'jack-library.watch-services.v1';
const fold = (text: string) => text.normalize('NFC').toLowerCase();

function read(app: Store): string[] | null {
    try {
        const raw: unknown = app.loadLocalStorage(key);
        if (raw == null) return [];
        if (!Array.isArray(raw)) return null;
        const names = new Map<string, string>();
        for (const item of raw) {
            if (typeof item !== 'string') return null;
            const name = serviceName(item);
            if (name && !names.has(fold(name))) names.set(fold(name), name);
        }
        return [...names.values()];
    } catch { return null; }
}

// Read the latest list at the point of change. An unavailable store must never
// turn an already saved watch into a failure or overwrite an unreadable list.
function update(app: Store, name: string, forget: boolean): void {
    const names = read(app);
    if (!names) return;
    const id = fold(name);
    const next = names.filter(item => fold(item) !== id);
    if (forget && names.length === next.length) return;
    if (!forget) next.unshift(name);
    try { app.saveLocalStorage(key, next); }
    catch { /* A preference failure is independent of the watch. */ }
}

/** Only the caller that confirmed a service/format watch may remember the name. */
export function rememberWatchService(app: Store, value: string): void {
    const name = serviceName(value);
    if (name) update(app, name, false);
}

export function describeTheaterAction(button: HTMLButtonElement): void {
    button.title = 'Find a theater and save it as a separate note.';
    button.setAttribute('aria-description', button.title);
}

const bindings = new WeakMap<HTMLInputElement, () => void>();

/** Keep the native text control and its draft handler. Tab reaches both buttons
 * even after focus leaves the input. No list selection is implicit on submit. */
export function bindWatchServices(app: Store, input: HTMLInputElement, signal?: AbortSignal): () => void {
    bindings.get(input)?.();
    const doc = input.ownerDocument, win = doc.defaultView;
    if (!win || signal?.aborted || !input.parentElement) return () => {};
    input.title = 'Names are remembered in this vault on this device after you save.';
    input.setAttribute('aria-description', input.title);
    const EventCtor = win.Event;
    const group = doc.createElement('div');
    group.className = 'library-watch-services';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Recent services and formats');
    group.onkeydown = event => {
        // Native buttons activate on Enter or Space. Don't also confirm the enclosing sheet.
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    };
    input.after(group);
    const active = () => group.isConnected && input.isConnected && !input.matches(':disabled, .is-hidden')
        && !input.readOnly && !input.closest('[inert],[hidden],[aria-disabled="true"],[aria-hidden="true"]');
    function render() {
        const query = fold(input.value.trim());
        const matches = (read(app) ?? []).filter(name => fold(name).includes(query)).slice(0, 3);
        group.replaceChildren();
        group.hidden = !matches.length;
        matches.forEach((name, index) => {
            const row = doc.createElement('div');
            const fill = doc.createElement('button'), forget = doc.createElement('button');
            fill.type = forget.type = 'button';
            fill.textContent = name;
            fill.title = 'Use this name. You can edit it before saving.';
            fill.setAttribute('aria-description', fill.title);
            forget.textContent = '×';
            forget.title = 'Forget ' + name;
            forget.setAttribute('aria-label', forget.title);
            forget.setAttribute('aria-description', 'Remove this suggestion on this device. Saved viewings stay the same.');
            row.append(fill, forget);
            group.append(row);
            fill.onclick = () => {
                if (!active() || !group.contains(row)) return;
                input.focus();
                input.value = name;
                input.dispatchEvent(new EventCtor('input', {bubbles: true}));
            };
            forget.onclick = () => {
                if (!active() || !group.contains(row)) return;
                update(app, name, true);
                render();
                const next = group.children.item(index)?.querySelector('button');
                (next ?? input).focus();
            };
        });
    }
    function dispose() {
        if (bindings.get(input) !== dispose) return;
        bindings.delete(input);
        signal?.removeEventListener('abort', dispose);
        input.removeEventListener('input', render);
        input.removeEventListener('focus', render);
        group.remove();
    }
    bindings.set(input, dispose);
    signal?.addEventListener('abort', dispose, {once: true});
    input.addEventListener('input', render);
    input.addEventListener('focus', render);
    render();
    return dispose;
}
