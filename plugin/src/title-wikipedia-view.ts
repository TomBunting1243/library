import {motionClass} from './motion-runtime';
import {Menu, Notice, setIcon, type Component, type TFile} from 'obsidian';
import {ArticlePicker} from './reference-names';
import {bindOwnedRoot} from './mobile-sheet';
import {searchArticles, type WikiChoice, type WikiRequest} from './reference-wiki';
import {wikipediaRequest} from './wikipedia-request';
import {IndexedDbProviderCache} from './providers/cache';
import type {Json} from './providers/types';
import {showToast} from './undo-toast';
import {button as kitButton, actions, type ButtonKind} from './kit/button';
import {checkCurrentBookFolder, isScopedBookNote} from './book-folder-scope';
import {splitMediaFrontmatter} from './media-frontmatter';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {openBookFolderNote, readBookCandidateFrontmatter, readScopedBookBytes, replaceScopedBook} from './book-folder-replacement';
import {withoutBom} from './note-bom';
import {articleFromLinks, articleIdentity, articleURL, keptSection, parseArticle, parseFullArticle, type WikiArticle} from './title-wikipedia';
import {canReadWikipedia, captureTitleWikipediaTarget, onArticleChange, type TitleWikipediaDeps, type TitleWikipediaTarget} from './title-wikipedia-row';

const cache = new IndexedDbProviderCache(indexedDB, 'jack-library-wikipedia-v2', 1500, 256);
const YEAR = 365 * 86400000;
const flights = new Map<string, Promise<WikiArticle>>();
const rendered = new Map<string, {key: string; article: WikiArticle}>();
/** One read per article, shared across both note surfaces; failures never poison retries. */
export async function fetchArticle(title: string, refresh = false, request: WikiRequest = wikipediaRequest): Promise<WikiArticle> {
    if (!refresh) {
        const saved = await cache.get(title, Date.now()).catch(() => null);
        if (saved && typeof saved === 'object' && !Array.isArray(saved) && typeof saved.title === 'string' && saved.url === articleURL(saved.title) && articleIdentity(saved.url) && typeof saved.lead === 'string' && Array.isArray(saved.sections)) return saved as unknown as WikiArticle;
    }
    const pending = flights.get(title); if (pending) return pending;
    const promise = (async () => {
        const data = await request(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&prop=extracts&explaintext=1&exsectionformat=wiki&redirects=1&origin=*&titles=${encodeURIComponent(title)}`) as {query?: {pages?: Array<{title?: string; extract?: string; missing?: boolean}>}};
        const page = data.query?.pages?.[0];
        if (!page?.title || !articleIdentity(articleURL(page.title)) || typeof page.extract !== 'string' || page.missing) throw new Error('Wikipedia article unavailable');
        const article = parseArticle(page.title, articleURL(page.title), page.extract, new Date().toISOString());
        await cache.set({key: title, expiresAt: Date.now() + YEAR, value: article as unknown as Json}).catch(() => undefined); // expected: device cache failure must not block the loaded article
        return article;
    })();
    flights.set(title, promise);
    try {return await promise;} finally {flights.delete(title);}
}
async function fullArticle(title: string, request: WikiRequest): Promise<WikiArticle> {
    const url = 'https://en.wikipedia.org/w/api.php?action=parse&format=json&formatversion=2&prop=text%7Crevid&disableeditsection=1&disabletoc=1&origin=*&page=';
    const data = await request(url + encodeURIComponent(title)) as {parse?: {title?: string; text?: string; revid?: number}};
    if (data.parse?.title !== title || typeof data.parse.text !== 'string') throw new Error('Article unavailable');
    return parseFullArticle(title, data.parse.text, new Date().toISOString(), data.parse.revid);
}
async function titleSearch(query: string, request: WikiRequest = wikipediaRequest): Promise<WikiChoice[]> {
    let failed = false;
    const choices = await searchArticles(async url => {try {return await request(url);} catch (error) {failed = true; throw error;}}, query);
    if (failed) throw new Error('Wikipedia search unavailable');
    return choices.filter(choice => articleIdentity(articleURL(choice.title)));
}
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
async function resolvedArticle(file: TFile, deps: TitleWikipediaDeps, text: string): Promise<string | null> {
    const fm = deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {}, request = deps.request ?? wikipediaRequest;
    const direct = articleFromLinks(fm, text); if (direct) return direct;
    const saved = [...deps.store.keys(file.path)].find(key => key.startsWith('article:'));
    if (saved && articleIdentity(articleURL(saved.slice(8)))) return saved.slice(8);
    const providers = deps.providers(), kind = deps.kindOf(file);
    if ((kind === 'movie' || kind === 'tv-show') && Number(fm.tmdb_id) > 0 && providers) {
        // Provider errors fall through to the explicit picker. Public Wikidata failures stay retryable.
        const details = await providers.tmdb.details(kind === 'movie' ? 'movie' : 'tv', Number(fm.tmdb_id)).catch(() => null);
        const id = record(record(details).external_ids).wikidata_id;
        if (typeof id === 'string' && /^Q\d+$/u.test(id)) {
            const data = record(await request(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(id)}&props=sitelinks&sitefilter=enwiki&format=json&origin=*`));
            const title = record(record(record(record(data.entities)[id]).sitelinks).enwiki).title;
            if (typeof title === 'string' && articleIdentity(articleURL(title))) return title;
        }
    }
    if (kind === 'game' && Number(fm['IGDB ID']) > 0 && providers) {
        const details = record(await providers.igdb.details(Number(fm['IGDB ID'])).catch(() => null));
        for (const site of Array.isArray(details.websites) ? details.websites : []) {const row = record(site); if (row.category === 3) {const title = articleIdentity(row.url); if (title) return title;}}
    }
    return null;
}
const visible = (text: string) => withoutBom(text).replace(/\r\n/gu, '\n');
const receipts = new WeakMap<TFile, object>();
/** Compare inside the file lock. A failed acknowledgement never owns an automatic restore. */
export async function keepArticle(file: TFile, deps: TitleWikipediaDeps, article: WikiArticle,
    target = captureTitleWikipediaTarget(file, deps), mounted = () => true, displayed?: string): Promise<() => Promise<void>> {
    const {app} = deps, {vault} = app, {path, kind, book} = target;
    const session = () => deps.active?.() !== false;
    const changed = () => new Error('That note has changed');
    const uncertain = (cause: unknown) => Object.assign(new Error('Couldn’t confirm the Wikipedia edit. Check the note.', {cause}),
        {hasPartialWrites: true, uncertainPaths: [path]});
    const checkTarget = () => {
        if (!session() || !target.original() || !target.current()) throw changed();
        if (book) checkCurrentBookFolder(vault, book);
    };
    // The edit itself may retire its chooser before the vault acknowledges the write.
    const checkForward = () => {
        checkTarget();
        if (!mounted()) throw changed();
    };
    const insert = (before: string) => {
        if (displayed !== undefined && visible(before) !== visible(displayed)) throw changed();
        return keptSection(before, article, kind === 'tv-show' ? 'credits' : 'details');
    };
    checkForward();
    if (vault.getFileByPath(path) !== file || isTrackingPath(path) || isResearchRunPath(path) || !['movie', 'game', 'book', 'tv-show'].includes(kind)) throw changed();
    if (book) {
        const note = await openBookFolderNote(app, file, path, book, session);
        if (!target.current(note.frontmatter)) throw changed();
        const after = insert(note.before);
        const undo = await replaceScopedBook(app, book, {file, path, before: note.before, after}, session, checkForward, session);
        const checkPublished = () => {
            if (!target.publishedBookRole) {checkTarget(); return 'current';}
            if (!session() || !target.original()) throw changed();
            checkCurrentBookFolder(vault, book);
            undo.checkCurrentReceipt?.();
            const role = target.publishedBookRole(readBookCandidateFrontmatter(after));
            if (!role) throw changed();
            return role;
        };
        let role;
        try {role = checkPublished();}
        catch (error) {
            try {
                await undo.rollback(() => {if (!target.original()) throw changed();});
            } catch (failure) {throw uncertain(failure);}
            throw error;
        }
        if (role === 'uncached') {
            // Live Preview can invalidate metadata as it retires the chooser. Verify
            // the acknowledged image again without overwriting a concurrent edit.
            try {
                const {mtime, ctime, size} = file.stat;
                const image = await readScopedBookBytes(vault, file);
                if (image !== after || file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size) throw changed();
                checkPublished();
            } catch (error) {throw uncertain(error);}
        }
        // Undo follows the original parent even if the selected Books folder changes.
        // Recheck inside the writer's process callback after its asynchronous reads.
        const verifyOriginal = () => {
            if (!session() || !target.original()) throw new Error('Can’t undo, the note changed');
        };
        return async () => {
            verifyOriginal();
            await undo(verifyOriginal);
        };
    }
    const read = async () => {
        if (!target.original()) throw changed();
        const {mtime, ctime, size} = file.stat;
        const value = vault.readBinary ? new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(await vault.readBinary(file)) : await vault.adapter.read(path);
        if (!target.original() || file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size) throw changed();
        return value;
    };
    const before = await read();
    checkForward();
    const fieldsOf = (value: string) => /^\uFEFF?---\r?\n(?!---(?:\r?\n|$))/u.test(value) ? splitMediaFrontmatter(value).fm : {};
    const fm = fieldsOf(before);
    if (!target.current(fm) || isScopedBookNote(fm) || isTrackingFrontmatter(fm)) throw changed();
    const after = insert(before), receipt = {};
    const publish = async (from: string, to: string, check: () => void) => {
        let offered = false;
        try {
            const result = await vault.process(file, current => {
                check();
                if (!target.original() || current !== from) throw changed();
                offered = true;
                return to;
            });
            if (!offered || result !== to || await read() !== to) throw changed();
        } catch (error) {
            if (!offered) throw error;
            throw uncertain(error);
        }
    };
    await publish(before, after, checkForward);
    const checkPublished = () => {
        if (!target.publishedMediaRole) {checkTarget(); return 'current';}
        if (!session() || !target.original()) throw changed();
        const role = target.publishedMediaRole(fieldsOf(after));
        if (!role) throw changed();
        return role;
    };
    let role;
    try {role = checkPublished();}
    catch (error) {
        // A changed folder preference can still be recovered on the original
        // file. A retired plugin instance must never initiate or supply a restore.
        const checkRecovery = () => {if (!session() || !target.original()) throw changed();};
        try {
            checkRecovery();
            await publish(after, before, checkRecovery);
        } catch (failure) {throw uncertain(failure);}
        throw error;
    }
    if (role === 'uncached') {
        // Do not roll back over work that arrives while checking a missing cache.
        const owner = receipts.get(file);
        try {
            if (await read() !== after || receipts.get(file) !== owner) throw changed();
            checkPublished();
        } catch (error) {throw uncertain(error);}
    }
    receipts.set(file, receipt);
    return async () => {
        const verify = () => {
            if (!session() || !target.original() || receipts.get(file) !== receipt) throw new Error('Can’t undo, the note changed');
        };
        verify();
        if (await read() !== after) throw new Error('Can’t undo, the note changed');
        await publish(after, before, verify);
        receipts.delete(file);
    };
}
// Only the title menu's replacement action owns this prompt. Reference pages share ArticlePicker.
class TitleArticlePicker extends ArticlePicker {
    private releaseLook?: () => void;
    onOpen(): void {
        void super.onOpen();
        this.modalEl.addClass('library-title-wiki-picker');
        this.releaseLook ??= bindOwnedRoot(this.app, this.modalEl);
    }
    onClose(): void {
        this.releaseLook?.(); this.releaseLook = undefined;
        super.onClose();
    }
}

interface SectionDraft {key: string; value: WikiArticle; checked: boolean[]; pane: Node;}
const drafts = new WeakMap<TitleWikipediaTarget, SectionDraft>();

export function mountTitleWikipediaBody(root: HTMLDetailsElement, file: TFile, deps: TitleWikipediaDeps, scope: Component, text: string,
    target: TitleWikipediaTarget = captureTitleWikipediaTarget(file, deps), resume?: TitleWikipediaTarget): void {
    const request = deps.request ?? wikipediaRequest;
    const summary = root.querySelector('summary')!, body = root.createDiv({cls: 'library-title-wiki-body'});
    const options = summary.createEl('button', {cls: 'clickable-icon library-title-wiki-options', attr: {type: 'button'}});
    setIcon(options, 'more-horizontal'); options.createSpan({cls: 'library-visually-hidden', text: 'Wikipedia options'});
    let alive = true, generation = 0, article: WikiArticle | null = null, title = '', choices: WikiChoice[] = [], fade = !rendered.has(file.path), choosing = false;
    let draft: SectionDraft | undefined;
    const pane = () => root.closest('.workspace-leaf') ?? root.ownerDocument;
    const fingerprint = () => JSON.stringify([text, deps.app.metadataCache.getFileCache(file)?.frontmatter, [...deps.store.keys(file.path)]]);
    const name = () => {const fm = deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {}; return typeof fm.Title === 'string' ? fm.Title : file.basename.replace(/ \(\d{4}\)$/u, '');};
    const present = () => alive && canReadWikipedia(deps, target);
    const controller = () => new root.ownerDocument.defaultView!.AbortController();
    let controls = controller();
    const reset = () => {draft = undefined; controls.abort(); controls = controller(); body.empty();};
    scope.register(() => {
        alive = false; generation++; controls.abort();
        // A synchronous widget rebuild can reclaim the choices. Never persist the full article.
        const win = root.ownerDocument.defaultView;
        if (win && draft && root.open && !root.hidden) {
            drafts.set(target, draft);
            win.setTimeout(() => drafts.delete(target), 0);
        }
        draft = undefined;
    });
    const button = (label: string, run: () => Promise<void> | void, host: HTMLElement = body, kind: ButtonKind = 'secondary') => {
        const el = kitButton(host, {label, kind, signal: controls.signal, onClick: event => {
            event.stopPropagation();
            if (!body.contains(el)) return;
            const work = run();
            if (!work) return;
            el.disabled = true;
            void work.catch((error: unknown) => {
                const uncertain = error instanceof Error && 'hasPartialWrites' in error;
                new Notice(uncertain ? 'Couldn’t confirm the edit. Check the note.' : 'Couldn’t finish. Reopen the note and try again.');
            }).finally(() => {el.disabled = false;});
        }});
        return el;
    };
    const remember = async (answer: string) => {
        const previous = [...deps.store.keys(file.path)], undo: Array<() => Promise<void>> = [];
        choosing = true;
        try {
            for (const key of previous) undo.push(await deps.store.set(file.path, key, false));
            undo.push(await deps.store.set(file.path, answer, true));
        } finally {choosing = false;}
        showToast(`${name()} · ${answer === 'none' ? 'no Wikipedia section' : 'Wikipedia article chosen'}`, [{text: 'Undo', run: async () => {
            choosing = true;
            try {for (const restore of [...undo].reverse()) await restore();} finally {choosing = false;}
            if (present()) {title = ''; await load(false);}
        }}]);
    };
    const choose = (Picker: typeof ArticlePicker = ArticlePicker) => {
        const fm = deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {}, name = typeof fm.Title === 'string' ? fm.Title : file.basename.replace(/ \(\d{4}\)$/u, '');
        new Picker(deps.app, name, choices, choice => {
            if (!present()) return;
            void remember(choice.title ? `article:${choice.title}` : 'none').then(() => {if (choice.title && present()) {title = choice.title; return load(false);}}).catch(() => new Notice(['Couldn’t reach', 'Wikipedia'].join(' ')));
        }).open();
    };
    const paragraphs = (host: HTMLElement, value: string) => {
        const parts = value.split(/\n\s*\n/u).filter(Boolean), shown = deps.isMobile() || root.ownerDocument.defaultView!.innerWidth < 600 ? 2 : 3;
        parts.forEach((part, i) => {
            const p = host.createEl('p', {cls: `library-wiki-p${i >= shown ? ' is-more' : ''}`});
            if (/^\*\*.+\*\*$/u.test(part)) p.createEl('strong', {text: part.slice(2, -2)}); else p.textContent = part;
        });
        if (parts.length > shown) {
            const more = host.createEl('button', {cls: 'library-wiki-more library-lede-more', text: `Show all ${parts.length} paragraphs`, attr: {type: 'button'}});
            scope.registerDomEvent(more, 'click', () => {const expanded = host.classList.toggle('is-open'); more.textContent = expanded ? 'Show less' : `Show all ${parts.length} paragraphs`;});
        }
    };
    const source = (value: WikiArticle) => {
        const foot = body.createDiv({cls: 'library-wiki-foot'});
        foot.createEl('a', {cls: 'external-link library-wiki-source', text: 'Wikipedia', href: value.url, attr: {target: '_blank', rel: 'noopener'}});
        foot.createSpan({cls: 'library-wiki-licence', text: ['CC', 'BY-SA'].join(' ')});
        foot.createSpan({cls: 'library-title-wiki-fetched', text: 'Fetched ' + new Date(value.fetched).toLocaleDateString('en-GB', {day: 'numeric', month: 'short'})});
    };
    const loading = () => {
        reset(); body.removeClass('is-first-load');
        const lines = body.createDiv({cls: 'library-title-wiki-loading'}); lines.createSpan({cls: 'library-visually-hidden', text: 'Loading'});
        for (let i = 0; i < 3; i++) lines.createDiv();
    };
    const sections = async (summary: WikiArticle, key: string, prior?: SectionDraft) => {
        const run = ++generation;
        const current = () => present() && run === generation && !root.hidden && root.isConnected && key === fingerprint();
        if (!current()) throw new Error('That note has changed');
        loading();
        const cancel = () => {
            if (current()) render(summary);
            else if (present()) {title = ''; void load(false);}
        };
        let value: WikiArticle;
        try {value = prior?.value ?? await fullArticle(summary.title, request);}
        catch {
            if (present() && run === generation) {
                reset();
                body.createEl('p', {text: 'Couldn’t load the full article'});
                button('Try again', () => sections(summary, key));
                button('Cancel', cancel, body, 'quiet');
            }
            return;
        }
        if (!current()) {
            if (present() && run === generation) {reset(); button('Try again', () => load(false));}
            return;
        }
        reset();
        const chooser = body.createDiv({cls: 'library-title-wiki-sections'});
        chooser.createEl('strong', {text: value.title});
        const tools = actions(chooser), count = chooser.createDiv({cls: 'library-wiki-label', attr: {'aria-live': 'polite'}});
        const list = chooser.createDiv();
        const rows = [{heading: 'Lead', level: 1, text: value.lead, group: undefined}, ...value.sections];
        const inputs = rows.map((part, index) => {
            const label = list.createEl('label', {cls: 'level-' + part.level});
            const input = label.createEl('input', {attr: {type: 'checkbox'}});
            input.checked = prior?.checked[index] ?? (index === 0 ? !!part.text : !!part.group);
            input.disabled = !part.text && !index;
            label.createSpan({text: part.heading});
            return input;
        });
        const chosen = (index: number) => inputs[index].checked;
        const footer = actions(chooser);
        const preview = chooser.createDiv({cls: 'library-title-wiki-preview'});
        const show = button('Preview', () => {
            preview.empty();
            rows.forEach((row, i) => {
                if (!chosen(i)) return;
                const block = preview.createDiv({cls: 'library-wiki'});
                block.createDiv({cls: 'library-wiki-label', text: row.heading});
                block.createEl('p', {cls: 'library-wiki-p', text: row.text});
            });
        }, footer);
        button('Cancel', cancel, footer, 'quiet');
        let selection = 0;
        const keep = button('Keep in note', async () => {
            const revision = selection;
            const selected = {...value, lead: chosen(0) ? value.lead : '', sections: value.sections.filter((_, i) => chosen(i + 1))};
            const undo = await keepArticle(file, deps, selected, target, () => current() && body.contains(keep) && selection === revision, text);
            if (alive && root.isConnected && body.contains(keep)) {root.hidden = true; reset();}
            showToast(name() + ' · Wikipedia kept', [{text: 'Undo', run: async () => {
                await undo();
                if (present()) {root.hidden = deps.store.keys(file.path).has('none'); if (!root.hidden) cancel();}
            }}], {active: () => deps.active?.() !== false, doc: root.ownerDocument});
        }, footer, 'primary');
        keep.addClass('library-title-wiki-keep');
        const update = (all?: boolean) => {
            selection++;
            if (all !== undefined) for (const input of inputs) if (!input.disabled) input.checked = all;
            draft = {key, value, checked: inputs.map(input => input.checked), pane: pane()};
            const n = draft.checked.filter(Boolean).length;
            count.textContent = n + ' of ' + inputs.length + ' selected';
            show.disabled = keep.disabled = !n;
            preview.empty();
        };
        button(target.kind === 'tv-show' ? 'Select all' : 'Select all, including spoilers', () => update(true), tools, 'link');
        button('Clear', () => update(false), tools, 'link');
        list.addEventListener('change', () => update(), {signal: controls.signal});
        update();
        source(value);
        if (!prior) inputs.find(input => !input.disabled)?.focus();
    };
    const render = (value: WikiArticle) => {
        const key = fingerprint();
        rendered.delete(file.path); rendered.set(file.path, {key, article: value});
        if (rendered.size > 256) rendered.delete(rendered.keys().next().value!);
        reset(); if (fade) motionClass(body, 'is-first-load', 160); else body.removeClass('is-first-load'); fade = false;
        if (value.lead) paragraphs(body.createDiv({cls: 'library-wiki'}), value.lead);
        for (const section of value.sections) {const block = body.createDiv({cls: 'library-wiki'}); block.createDiv({cls: 'library-wiki-label', text: section.heading}); paragraphs(block, section.text);}
        source(value);
        if (target.current()) button('Choose sections…', () => sections(value, key)).addClass('library-title-wiki-choose');
    };
    const load = async (refresh: boolean) => {
        if (!present()) return;
        const run = ++generation, key = fingerprint();
        loading();
        try {
            const resolved = title || await resolvedArticle(file, deps, text);
            if (!present() || run !== generation) return;
            title = resolved ?? '';
            if (!title) {
                const fm = deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {}, name = typeof fm.Title === 'string' ? fm.Title : file.basename.replace(/ \(\d{4}\)$/u, ''), word = {'movie': 'film', 'tv-show': 'TV series', 'book': 'novel', 'game': 'video game'}[deps.kindOf(file)] ?? '';
                choices = await titleSearch(`${name} ${String(fm.Year ?? '')} ${word}`.trim(), request);
                if (!present() || run !== generation) return;
                reset(); body.createEl('p', {cls: 'library-title-wiki-choosing', text: choices.length ? `Which article is ${name}?` : 'No article found'});
                if (!choices.length) choices = await titleSearch(name, request);
                if (present() && run === generation) button('Choose article…', choose);
                return;
            }
            const value = await fetchArticle(title, refresh, request);
            if (!present() || run !== generation) return;
            if (key !== fingerprint()) {title = ''; throw new Error('That note has changed');}
            article = value; render(value);
        } catch {
            if (!present() || run !== generation) return;
            reset(); body.createEl('p', {text: root.ownerDocument.defaultView!.navigator.onLine === false ? 'Wikipedia isn’t available offline' : 'Couldn’t reach Wikipedia'}); button('Try again', () => load(false));
        }
    };
    scope.registerDomEvent(options, 'click', event => {
        event.preventDefault(); event.stopPropagation();
        if (!present()) return;
        const menu = new Menu();
        menu.addItem(item => item.setTitle('Refresh').onClick(() => {void load(true);}));
        menu.addItem(item => item.setTitle('Choose a different article…').onClick(() => {
            if (!present()) return;
            void titleSearch(file.basename, request).then(found => {if (present()) {choices = found; choose(TitleArticlePicker);}}).catch(() => new Notice(['Couldn’t reach', 'Wikipedia'].join(' ')));
        }));
        menu.addSeparator(); menu.addItem(item => item.setTitle(['Open in', 'Wikipedia'].join(' ')).setDisabled(!article).onClick(() => {if (article) window.open(article.url, '_blank', 'noopener');}));
        const box = options.getBoundingClientRect(); menu.showAtPosition({x: box.left, y: box.bottom}, root.ownerDocument);
    });
    scope.register(onArticleChange(deps.store, target.path, () => {
        if (!choosing && present()) {title = ''; if (!root.hidden) void load(false); else {generation++; reset();}}
    }));
    const prior = rendered.get(file.path);
    if (prior?.key === fingerprint()) {
        article = prior.article; title = article.title;
        const saved = resume && drafts.get(resume);
        if (saved?.key === prior.key && saved.value.title === title && saved.pane === pane() && root.isConnected && !root.hidden && present()) {
            void sections(article, prior.key, saved);
        } else render(article);
    } else void load(false);
}
