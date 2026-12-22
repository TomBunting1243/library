import type {App} from 'obsidian';
import {glyph} from './dashboard-ui';

type Section = 'counts' | 'lengths' | 'attention' | 'now';
const preferences = new WeakMap<App, Map<string, boolean>>();
let bodySequence = 0;

/** Both full hubs and individually arranged blocks use the same vault-local preference. */
export function hubDisclosures(app: App, root: HTMLElement, path: string, medium: string) {
    const focused = root.querySelector<HTMLElement>('.fp-hub-disclosure:focus')?.dataset.hubSection;
    const memory = preferences.get(app) ?? new Map<string, boolean>();
    preferences.set(app, memory);

    return (section: Section, title: string, before: HTMLElement, bodies = [before], count?: string,
        visibility?: (expanded: boolean) => void) => {
        if (!bodies.length) return;
        const key = 'library.hub.collapsed.' + JSON.stringify([path, medium, section]);
        let collapsed = memory.get(key);
        if (collapsed === undefined) {
            try { collapsed = app.loadLocalStorage?.(key) === true; }
            catch { collapsed = false; }
        }
        const ids = bodies.map(body => {
            body.addClass('fp-hub-body');
            return body.id ||= 'library-hub-body-' + ++bodySequence;
        });
        const toggle = before.parentElement!.createEl('button', {cls: 'fp-hub-disclosure', attr: {
            type: 'button', 'data-hub-section': section, 'aria-controls': ids.join(' '),
        }});
        before.before(toggle);
        if (section === 'now') toggle.addClass('fp-hub-now-head');
        if (section === 'lengths') toggle.addClass('fp-hub-length-heading');
        toggle.createSpan({cls: section === 'now' ? 'fp-card-title' : 'fp-hub-disclosure-title', text: title});
        if (count) toggle.createSpan({cls: section === 'now' ? 'fp-card-sub' : 'fp-hub-length-total', text: count});
        glyph(toggle, 'chevron-right', 'fp-hub-chevron');
        const paint = () => {
            toggle.setAttribute('aria-expanded', String(!collapsed));
            // Read the shelf offset before hiding it, and restore only after layout is available.
            if (collapsed) visibility?.(false);
            for (const body of bodies) body.hidden = !!collapsed;
            if (!collapsed) visibility?.(true);
        };
        paint();
        if (focused === section) toggle.focus({preventScroll: true});
        toggle.addEventListener('click', () => {
            collapsed = !collapsed;
            memory.set(key, collapsed);
            try { app.saveLocalStorage?.(key, collapsed); }
            catch { /* Retain this session's preference when local storage is unavailable. */ }
            paint();
        });
    };
}
