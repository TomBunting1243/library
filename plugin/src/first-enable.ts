import type {App} from 'obsidian';

const marker = 'jack-library-first-enable-v1';

// Verification populates this record even for installations with no data.json.
// Capture its presence before starting verification, never afterwards.
export function previousRuntime(app: App): boolean {
    try {
        return app.loadLocalStorage('jack-library-runtime-digests') !== null;
    } catch {
        return true;
    }
}

/** Only an explicit enable can reserve an attempt. A failed launch may retry on
 * one subsequent explicit enable, even if verification has since cached digests. */
export async function reserveSetup(app: App, previous: boolean, current: () => boolean) {
    try {
        const prior: unknown = app.loadLocalStorage(marker);
        if (prior !== 'pending' && (prior !== null || previous)) return;
        const path = `${app.vault.configDir}/plugins/jack-library/data.json`;
        if (await app.vault.adapter.exists(path) || !current() || app.loadLocalStorage(marker) !== prior) return;
        const attempt = prior === 'pending' ? 'retrying' : 'pending';
        app.saveLocalStorage(marker, attempt);
        const owned = () => current() && app.loadLocalStorage(marker) === attempt;
        if (!owned()) return;
        return {
            async eligible() {
                try { return owned() && !await app.vault.adapter.exists(path) && owned(); }
                catch { return false; }
            },
            shown() {
                // Losing storage after showModal must not orphan the open dialog.
                try { if (owned()) app.saveLocalStorage(marker, 'shown'); }
                catch { /* The reservation still bounds any later retry. */ }
            }
        };
    } catch {
        // Unknown installation history must never cause a surprise dialog.
        return;
    }
}

interface SettingsWindow {
    activeTab?: {containerEl?: HTMLElement};
    modalEl?: HTMLElement;
    containerEl?: HTMLElement;
    close?: () => void;
}

/** The outer container can remain in the workspace after Settings moves to a popout. */
export function visibleSettings(app: App) {
    const setting = (app as App & {setting?: SettingsWindow}).setting;
    if (!setting) return;
    for (const element of [setting.activeTab?.containerEl, setting.modalEl, setting.containerEl]) {
        const view = element?.ownerDocument.defaultView;
        if (!element?.isConnected || !view || view.closed || element.closest('[hidden], [aria-hidden="true"]')) continue;
        let hidden = false;
        for (let node: HTMLElement | null = element; node; node = node.parentElement) {
            const style = view.getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
                hidden = true;
                break;
            }
        }
        if (!hidden) return {setting, element};
    }
}

// Resolve after the lazy import so closing Settings while Library loads falls back to the workspace.
export function enableDocument(app: App): Document {
    const panel = visibleSettings(app);
    if (panel) return panel.element.ownerDocument;
    if (typeof activeDocument !== 'undefined' && activeDocument.body?.isConnected && activeDocument.defaultView && !activeDocument.defaultView.closed)
        return activeDocument;
    return app.workspace.containerEl.ownerDocument;
}
