import {motionClass} from './motion-runtime';
import {Menu, Notice, setIcon, type App, type TFile} from 'obsidian';
import type {MediaRow} from './library-index';
import type {HiddenStore} from './hidden-store';
import type {Providers} from './providers';
import {mergeLikes, titlesBack, type LikeItem, type LikeMedium, type LikeSource} from './more-like-this';
import {paintPosterSignals, posterSignals} from './poster-signals';
import {undoToast} from './undo-toast';

export interface MoreLikeDeps {
    app: App;
    kindOf(file: TFile): string;
    providers: Pick<Providers, 'tmdb' | 'igdb'>;
    rows(medium: LikeMedium): readonly MediaRow[];
    hidden: HiddenStore;
    cover(file: TFile): string;
    openAdd(medium: LikeMedium, title: string): Promise<void>;
    retained?: {held: boolean};
    session: {sources: Map<string, LikeSource[]>; pending: Map<string, Promise<LikeSource[]>>; empty: Set<string>; painted: Set<string>};
}
export function mountMoreLikeThis(host: HTMLElement, file: TFile, deps: MoreLikeDeps): {destroy(): void} {
    const win = host.ownerDocument.defaultView!, medium: LikeMedium = deps.kindOf(file) === 'tv-show' ? 'tv' : deps.kindOf(file) === 'game' ? 'game' : 'movie';
    const fm = deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {}, id = Number(fm[medium === 'game' ? 'IGDB ID' : 'tmdb_id']);
    const identity = `${medium}:${id}`, session = deps.session, cached = session.sources.get(identity);
    let alive = true, loaded = false, sources = cached ?? [], items: LikeItem[] = [];
    const destroyers: Array<() => void> = [];
    let cardTimers: Array<() => void> = [];
    const clearCards = () => {for (const clear of cardTimers) clear(); cardTimers = [];};
    destroyers.push(clearCards);
    const destroy = () => {alive = false; for (const fn of destroyers) fn();};
    if (!Number.isSafeInteger(id) || id <= 0 || (session.empty.has(file.path) && !deps.retained) || win.navigator.onLine === false && !cached) {host.remove(); return {destroy};}
    host.addClass('library-more-like', 'library-ui');
    if (deps.retained?.held && !cached) {host.addClass('is-empty'); return {destroy};}
    const row = host.createDiv({cls: 'library-more-like-heading'});
    row.createDiv({cls: 'library-more-like-title', text: 'More like this', attr: {role: 'heading', 'aria-level': '2'}});
    const count = row.createSpan({cls: 'library-more-like-count'});
    const options = row.createEl('button', {cls: 'clickable-icon library-more-like-options', attr: {type: 'button'}});
    options.setAttribute('aria-disabled', 'true');
    setIcon(options, 'more-horizontal'); options.createSpan({cls: 'library-visually-hidden', text: 'More like this options'});
    const scroller = host.createDiv({cls: 'library-more-like-scroller'});
    for (let i = 0; i < 12; i++) scroller.createDiv({cls: 'library-more-like-cover is-placeholder'});
    const visible = () => {const box = host.getBoundingClientRect(); const pane = host.closest('.markdown-preview-view, .cm-scroller')?.getBoundingClientRect(); return box.bottom > Math.max(0, pane?.top ?? 0) && box.top < Math.min(win.innerHeight, pane?.bottom ?? win.innerHeight);};
    const empty = (remember: boolean) => {if (remember) session.empty.add(file.path); if (!visible() && !deps.retained?.held) host.remove(); else {if (deps.retained) deps.retained.held = true; host.addClass('is-empty');}};
    const mutate = async (item?: LikeItem) => {
        try {
            const path = file.path, before = [...deps.hidden.keys(path)];
            let undo: () => Promise<void>;
            if (item) undo = await deps.hidden.set(path, item.key, true);
            else {
                // HiddenStore owns every settings write and notification. Undo restores the exact key set.
                const undos: Array<() => Promise<void>> = [];
                for (const key of before) undos.push(await deps.hidden.set(path, key, false));
                undo = async () => {for (const restore of undos.reverse()) await restore();};
            }
            undoToast(item ? `${item.title} hidden here` : titlesBack(before.length), undo);
        } catch {new Notice('Couldn’t save that · try again');}
    };
    const menu = (event: MouseEvent, item?: LikeItem) => {
        const menu = new Menu();
        if (item) menu.addItem(entry => entry.setTitle('Hide here').onClick(() => {void mutate(item);}));
        else {
            for (const current of items) menu.addItem(entry => entry.setTitle(`Hide ${current.title}`).onClick(() => {void mutate(current);}));
            const hidden = deps.hidden.keys(file.path);
            if (hidden.size) {menu.addSeparator(); menu.addItem(entry => entry.setTitle(`Show ${hidden.size} hidden`).onClick(() => {void mutate();}));}
        }
        menu.showAtMouseEvent(event);
    };
    options.addEventListener('click', event => {if (loaded) menu(event);});
    const paint = () => {
        if (!alive || !loaded) return;
        items = mergeLikes(sources, medium, id, deps.rows(medium), deps.hidden.keys(file.path));
        if (!items.length) {empty(true); return;}
        clearCards();
        session.empty.delete(file.path); host.removeClass('is-empty'); options.removeAttribute('aria-disabled'); count.setText(String(items.length)); scroller.empty();
        for (const item of items) {
            const button = scroller.createEl('button', {cls: 'library-more-like-card', attr: {type: 'button'}});
            const cover = button.createSpan({cls: 'library-more-like-cover'}), glyph = cover.createSpan({cls: 'library-more-like-fallback'});
            setIcon(glyph, medium === 'game' ? 'gamepad-2' : medium === 'tv' ? 'tv' : 'film');
            const url = item.row ? deps.cover(item.row.file) : item.cover;
            if (url) {
                const image = cover.createEl('img', {attr: {src: url, alt: '', loading: 'lazy'}});
                const first = !session.painted.has(`${file.path}:${item.key}`);
                image.addEventListener('load', () => {if (!alive) return; if (first && !session.painted.has(`${file.path}:${item.key}`)) motionClass(image, 'is-first-load', 120); session.painted.add(`${file.path}:${item.key}`);});
                image.addEventListener('error', () => image.remove());
            }
            if (item.row) paintPosterSignals(cover, posterSignals(item.row.frontmatter, medium));
            else {const plus = cover.createSpan({cls: 'library-more-like-add'}); setIcon(plus, 'plus'); plus.createSpan({cls: 'library-visually-hidden', text: `Add ${item.title}`});}
            button.createSpan({cls: 'library-more-like-name', text: item.title});
            button.createSpan({cls: 'library-more-like-year', text: item.year});
            button.addEventListener('click', () => {if (item.row) void deps.app.workspace.getLeaf('tab').openFile(item.row.file); else void deps.openAdd(medium, item.title);});
            button.addEventListener('contextmenu', event => {event.preventDefault(); menu(event, item);});
            let timer: number | undefined, pressed = false, x = 0, y = 0;
            button.addEventListener('pointerdown', event => {if (event.pointerType === 'mouse') return; pressed = false; x = event.clientX; y = event.clientY; win.clearTimeout(timer); timer = win.setTimeout(() => {pressed = true; menu(new MouseEvent('contextmenu', {clientX: event.clientX, clientY: event.clientY}), item);}, 500);});
            const clear = () => {win.clearTimeout(timer);};
            button.addEventListener('pointerup', clear); button.addEventListener('pointercancel', clear); button.addEventListener('pointermove', event => {if (Math.hypot(event.clientX - x, event.clientY - y) > 8) clear();});
            button.addEventListener('click', event => {if (pressed) {event.preventDefault(); event.stopImmediatePropagation(); pressed = false;}}, {capture: true});
            cardTimers.push(clear);
        }
    };
    destroyers.push(deps.hidden.subscribe(paint));
    const fetch = async () => {
        try {
            let pending = session.pending.get(identity);
            if (!cached && !pending) {
                pending = (medium === 'game' ? deps.providers.igdb.similar(id).then(games => games.map(game => ({id: game.id, title: game.name, year: game.first_release_date ? String(new Date(game.first_release_date * 1000).getUTCFullYear()) : '', cover: game.cover?.image_id ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${game.cover.image_id}.jpg` : ''}))) : deps.providers.tmdb.recommendations(medium, id).then(titles => titles.map(title => ({id: title.id, title: title.title ?? title.name ?? '', year: (title.release_date ?? title.first_air_date ?? '').slice(0, 4), cover: title.poster_path ? `https://image.tmdb.org/t/p/w342${title.poster_path}` : ''})))).then(value => {session.sources.set(identity, value); return value;}).finally(() => session.pending.delete(identity));
                session.pending.set(identity, pending);
            }
            sources = cached ?? await pending!;
            if (alive) {loaded = true; paint();}
        } catch {if (alive) empty(false);}
    };
    if (cached) void fetch();
    else {
        const observer = new win.IntersectionObserver(entries => {if (entries.some(entry => entry.isIntersecting)) {observer.disconnect(); void fetch();}}, {rootMargin: '400px 0px'});
        observer.observe(host); destroyers.push(() => observer.disconnect());
    }
    return {destroy};
}
