

import {Menu, type App, type TFile} from 'obsidian';
import {longPress} from './tv-page-widgets';

/** Opens `file`'s native file menu at a point, with `extra` items after Obsidian's and Library's own. */
export function showFileMenu(app: App, file: TFile, at: {x: number; y: number}, doc: Document, extra?: (menu: Menu) => void, lead?: (menu: Menu) => void | Promise<void>): void {
    const path = file.path, current = () => file.path === path && app.vault.getFileByPath(path) === file;
    if (!current()) return;
    const menu = new Menu();
    const show = () => {
        if (!current() || doc.defaultView?.closed) return;
        app.workspace.trigger('file-menu', menu, file, 'library');
        extra?.(menu);
        menu.showAtPosition(at, doc);
    };
    const leading = lead?.(menu);
    if (leading && typeof leading.then === 'function') void leading.then(() => {menu.addSeparator(); show();}, show); // A failed lazy lead keeps the native menu available.
    else {if (lead) menu.addSeparator(); show();}
}



export function attachFileMenu(app: App, el: HTMLElement, file: () => TFile | null, extra?: (menu: Menu) => void, hasExtra = () => Boolean(extra), lead?: (menu: Menu) => void | Promise<void>): void {
    const open = (at: {x: number; y: number}) => {
        const target = file();
        if (target && app.vault.getFileByPath(target.path) === target) showFileMenu(app, target, at, el.ownerDocument, extra, lead);
        else if (extra && hasExtra()) {const menu = new Menu(); extra(menu); menu.showAtPosition(at, el.ownerDocument);}
    };
    el.addEventListener('contextmenu', evt => {if (!file() && !hasExtra()) return; evt.preventDefault(); evt.stopPropagation(); open({x: evt.clientX, y: evt.clientY});});
    longPress(el, open);
}
