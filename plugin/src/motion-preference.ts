import type {App, Workspace} from 'obsidian';

type Storage = Partial<Pick<App, 'loadLocalStorage' | 'saveLocalStorage'>>;
type Listener = (reduced: boolean) => void;
const key = 'jack-library.no-animations.v1';
const attribute = 'data-library-reduced-motion';
const query = '(prefers-reduced-motion: reduce)';
const documents = new WeakMap<Document, {current: () => boolean; listeners: Set<Listener>}>();

function owner(target: Document | Element): Document {
    return target.ownerDocument ?? target;
}

export function libraryMotionReduced(target: Document | Element): boolean {
    const doc = owner(target);
    return documents.get(doc)?.current() ??
        (doc.documentElement?.hasAttribute(attribute) || !!doc.defaultView?.matchMedia?.(query)?.matches);
}

export function onLibraryMotionChange(target: Document | Element, listener: Listener): () => void {
    const doc = owner(target);
    const state = documents.get(doc);
    if (state) {
        state.listeners.add(listener);
        return () => state.listeners.delete(listener);
    }
    // Standalone previews can run without the plugin's window registration.
    const media = doc.defaultView?.matchMedia?.(query);
    const change = () => listener(libraryMotionReduced(doc));
    media?.addEventListener?.('change', change);
    return () => media?.removeEventListener?.('change', change);
}

function read(app: Storage): unknown {
    try {return app.loadLocalStorage?.(key);}
    catch {return undefined;}
}

export function connectLibraryMotion(app: Storage, workspace: Workspace) {
    let enabled = read(app) === true;
    let unsaved = false;
    let disposed = false;
    const windows = new Map<Document, {workspace: boolean; panels: number; refresh: () => void; release: () => void}>();
    const attach = (doc?: Document, workspaceOwner = true) => {
        if (!doc || disposed) return;
        const existing = windows.get(doc);
        if (existing) {
            if (workspaceOwner) existing.workspace = true;
            return;
        }
        const win = doc.defaultView;
        if (!win) return;
        const media = win.matchMedia?.(query);
        const current = () => enabled || !!media?.matches;
        const listeners = new Set<Listener>();
        const state = {current, listeners};
        documents.set(doc, state);
        let previous: boolean | undefined;
        const refresh = () => {
            const reduced = current();
            if (previous === reduced || documents.get(doc) !== state) return;
            previous = reduced;
            doc.documentElement.toggleAttribute(attribute, reduced);
            for (const listener of [...listeners]) listener(reduced);
        };
        media?.addEventListener?.('change', refresh);
        windows.set(doc, {workspace: workspaceOwner, panels: 0, refresh, release() {
            media?.removeEventListener?.('change', refresh);
            listeners.clear();
            if (documents.get(doc) === state) {
                documents.delete(doc);
                doc.documentElement.removeAttribute(attribute);
            }
            windows.delete(doc);
        }});
        refresh();
    };
    attach(workspace.containerEl.ownerDocument);
    workspace.iterateAllLeaves(leaf => attach(leaf.getContainer?.()?.doc));
    const opened = workspace.on('window-open', ({doc}) => attach(doc));
    const closed = workspace.on('window-close', ({doc}) => {
        const entry = windows.get(doc);
        if (!entry) return;
        entry.workspace = false;
        if (!entry.panels) entry.release();
    });
    return {
        get enabled() {return enabled;},
        get unsaved() {return unsaved;},
        // Desktop Settings can use a separate window without a workspace leaf.
        bindSettings(doc: Document) {
            attach(doc, false);
            const entry = windows.get(doc);
            if (entry) entry.panels++;
            let released = false;
            return () => {
                if (released || !entry || windows.get(doc) !== entry) return;
                released = true;
                entry.panels--;
                if (!entry.panels && !entry.workspace) entry.release();
            };
        },
        choose(value: boolean) {
            if (disposed) return;
            enabled = value;
            try {
                app.saveLocalStorage?.(key, value);
                unsaved = !app.saveLocalStorage || read(app) !== value;
            } catch {unsaved = true;}
            for (const entry of windows.values()) entry.refresh();
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            workspace.offref(opened);
            workspace.offref(closed);
            for (const entry of windows.values()) entry.release();
        },
    };
}

export type LibraryMotionPreference = ReturnType<typeof connectLibraryMotion>;
