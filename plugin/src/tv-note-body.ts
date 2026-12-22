import type {DocumentBlock} from './document-derived';
import {Keymap, type TFile} from 'obsidian';
import {displayDate} from './display-format';
import {openEpisodeDetail} from './episode-detail';
import {button} from './kit/button';
import {row} from './kit/row';
import {resolveFrontmatter} from './props';
import {tvIdentity} from './tv-schema';
import {tvToday} from './tv-writer-core';
import {
    authoredSections, count, countLabel, join, labelOf, localContext, names, shownDate, tvContext, words,
    type Entry, type TvContext, type TvNoteOptions
} from './tv-note-body-model';

type Facts = [string, string][];
const mounts = new WeakMap<HTMLElement, AbortController>();

function facts(options: TvNoteOptions, data: TvContext): Facts {
    const {kind, fm, file} = options, {guides, me, series, show} = data;
    const list: Facts = [];
    const add = (label: string, value: string) => {if (value) list.push([label, value]);};
    const id = tvIdentity(fm, file.path);
    const guide = guides[0];
    if (kind === 'tv-show') {
        const first = guides.find(g => g.number === 1)?.entries.find(e => e.n === 1);
        add('First aired', shownDate(fm['First Aired']) || shownDate(fm['Release Date']) || shownDate(first?.aired));
        add('Last aired', shownDate(fm['Last Aired']));
        add('Airing status', words(fm['Airing Status']));
        const episodes = guides.every(g => g.total) ? guides.reduce((sum, g) => sum + g.total, 0) : 0;
        if (guides.length) add('In this guide', join(countLabel(guides.length, 'season'), countLabel(episodes, 'episode')));
        else add('Series', join(countLabel(count(fm['Total Seasons']), 'season'), countLabel(count(fm['Total Episodes']), 'episode')));
    } else {
        if (show) add('Series', words(series.Title) || show.basename);
        const season = id.seasonNumber === null ? '' : 'Season ' + id.seasonNumber;
        if (me) {
            const total = me.n && guide?.total >= me.n ? ' of ' + guide.total : '';
            add('Position', join(season, me.n ? 'Episode ' + me.n + total : ''));
            add('Air date', shownDate(me.aired || fm['Date Aired'] || fm.Aired));
            add('Runtime', me.runtime);
        } else {
            const total = count(fm.Episodes) || guide?.total;
            if (total) add(season || 'Episodes', countLabel(total, 'episode'));
            else if (season) add('Season', String(id.seasonNumber));
            const dates = data.rows.map(e => e.aired).filter(Boolean).sort();
            if (dates.length > 1 && dates.length === total && dates[0] !== dates.at(-1)) {
                add('Original run', displayDate(dates[0]) + ' – ' + displayDate(dates.at(-1)));
            } else add('First aired', shownDate(fm['Date Aired'] ?? fm.Aired) || shownDate(data.rows.find(e => e.n === 1)?.aired));
        }
    }
    if (!me) {
        add('Started', shownDate(fm['Date Started'] ?? fm['season-started'] ?? fm.SeriesStarted));
        add('Finished', shownDate(fm['Date Completed']));
    }
    for (const [key, label] of [['Network', 'Network'], ['Created By', 'Created by'], ['Genres', 'Genres']]) {
        add(label, names(Object.hasOwn(fm, key) ? fm[key] : series[key]).map(labelOf).join(', '));
    }
    return list;
}

function credits(options: TvNoteOptions, data: TvContext) {
    const result: {role: string; name: string; episodes: number[]; source: TFile}[] = [];
    const {kind, file, fm} = options;
    const roles = kind === 'tv-show' ? [['Starring', 'Series cast'], ['Created By', 'Creator']] : [];
    roles.push(['Director', 'Director'], ['Writer', 'Writer']);
    for (const [key, role] of roles) {
        const supplied = names(fm[key]);
        for (const name of supplied) result.push({role, name, episodes: [], source: file});
        if (kind !== 'tv-season' || supplied.length) continue;
        const byName = new Map<string, typeof result[number]>();
        for (const {ep, fields, n} of data.rows) {
            if (!ep?.note) continue;
            for (const name of names(fields[key])) {
                const credit = byName.get(name) ?? {role, name, episodes: [], source: ep.note};
                credit.episodes.push(n);
                byName.set(name, credit);
            }
        }
        result.push(...byName.values());
    }
    return result;
}

/** A detached supplement commits once. The host owns its placement and removes
 * it in Source and Plain Markdown. There are no source replacements or writes. */
export async function mountTvNoteBody(root: HTMLElement, input: TvNoteOptions & {includes?: (block: DocumentBlock) => boolean}): Promise<void> {
    if (!input.current()) return;
    mounts.get(root)?.abort();
    if (!['tv-show', 'tv-season', 'tv-episode'].includes(input.kind) || /^RESUME_SESSION\.md$/iu.test(input.file.name)) return;
    const {app, file, kind, scope, showOf, seasonOfEpisode, includes = () => true} = input;
    const Controller = root.ownerDocument.defaultView?.AbortController ?? AbortController;
    const owner = new Controller(), signal = owner.signal;
    mounts.set(root, owner);
    const path = file.path, stamp = file.stat?.mtime;
    const current = () => !signal.aborted && input.current() && file.path === path && file.stat?.mtime === stamp
        && app.vault.getFileByPath(path) === file;
    const options = {...input, current, fm: resolveFrontmatter(input.fm)};
    const body = root.ownerDocument.createElement('div');
    body.className = 'library-tv-body library-kit fd';
    signal.addEventListener('abort', () => body.remove(), {once: true});
    scope.register(() => owner.abort());
    if (!current()) return;
    const today = tvToday();
    const data = await tvContext(options, today).catch(() => localContext(options, today));
    if (!current()) return;
    const {fm} = options, {guides, rows, me, next} = data;
    const has = authoredSections(input.text);
    const section = (label: string, record = false) => {
        const el = body.createEl('section', {cls: record ? 'tvb-record' : 'tvb-section'});
        el.createEl('h2', {text: label});
        return el.createDiv({cls: 'tvb-content'});
    };
    const pinned = (target: TFile) => {
        const initial = target.path, stamp = target.stat?.mtime;
        return () => current() && target.path === initial && target.stat?.mtime === stamp
            && app.vault.getFileByPath(initial) === target;
    };
    const showCurrent = data.show && pinned(data.show);
    const guidesCurrent = new Map(guides.map(g => [g.file, pinned(g.file)]));
    const linked = (guide: TFile) => guidesCurrent.get(guide)?.() && (!showCurrent || showCurrent())
        && (!showOf || showOf(guide) === data.show) && (!me || seasonOfEpisode?.(file) === guide);
    const open = (target: TFile, event: MouseEvent) => {
        void app.workspace.getLeaf(Keymap.isModEvent(event)).openFile(target);
    };
    const action = (item: Entry) => {
        const {ep, season} = item;
        if (!ep || !season || item === me) return undefined;
        const sameNote = ep.note && pinned(ep.note);
        return (event: MouseEvent) => {
            if (!linked(season)) return;
            if (ep.note) {
                if (sameNote?.() && (!seasonOfEpisode || seasonOfEpisode(ep.note) === season)) open(ep.note, event);
            } else {
                openEpisodeDetail(app, season, ep, event.currentTarget as HTMLElement, today);
            }
        };
    };
    const guideRow = (parent: HTMLElement, item: Entry, meta: string, adjacent = false, lifetime = signal) => {
        const el = row(parent, {title: item.title || item.code, meta, signal: lifetime, onClick: action(item)});
        if (adjacent) {
            el.addClass('tvb-adjacent');
            const thumb = el.createSpan({cls: 'tvb-thumb', attr: {'aria-hidden': 'true'}});
            const src = item.ep?.still ?? '';
            if (/^(?:app:\/\/local\/|capacitor:\/\/localhost\/|data:image\/(?:png|jpe?g|webp|avif);base64,)/iu.test(src)) {
                thumb.createEl('img', {attr: {src, alt: ''}});
            } else thumb.setText(item.code);
            el.prepend(thumb);
        }
        return el;
    };

    const guide = guides[0];
    const summary = words(fm.Summary) || words(me?.ep?.summary);
    const overviewMissing = !has('Summary', 'Synopsis', 'Overview', 'Season overview');
    if (includes('summary') && summary && overviewMissing) {
        const content = section(kind === 'tv-season' ? 'Season overview' : 'Summary');
        content.createEl('p', {text: summary});
    }

    if (includes('summary') && kind === 'tv-season' && !summary && overviewMissing && rows.length && rows.length === count(fm.Episodes)
        && rows.every((item, i) => item.n === i + 1 && item.aired && item.aired <= today && (!i || item.aired >= rows[i - 1].aired))) {
        const first = rows[0].aired, launch = rows.filter(e => e.aired === first).length, rest = rows.slice(launch);
        const weekly = rest.length > 1 && rest.every((e, i) => Date.parse(e.aired) - Date.parse(first) === 604800000 * (i + 1));
        const opening = launch === 1 ? 'The season opened on ' : (launch === 2 ? 'Two episodes' : countLabel(launch, 'episode')) + ' premiered together on ';
        const interval = weekly ? ' The next ' + rest.length + ' aired weekly through ' + displayDate(rest.at(-1)?.aired) + '.' : '';
        section('Season overview').createEl('p', {text: opening + displayDate(first) + '.' + interval});
    }
    if (includes('in-season') && me && guide && !has('In this season', 'Nearby episodes', 'Episode guide', 'Episodes')) {
        const context = section('In this season');
        for (const step of [-1, 1]) {
            const target = rows.find(e => e.n === me.n + step);
            if (target) guideRow(context, target, join(step < 0 ? 'Previous episode' : 'Next episode', target.code, target === next ? 'Up next' : ''), true);
        }
        button(context, {kind: 'link', label: join('Season ' + guide.number, countLabel(guide.total, 'episode')),
            icon: 'list', signal, onClick: e => {if (linked(guide.file)) open(guide.file, e);}});
    }
    // An authored guide keeps its own watch, grade, favourite and review controls.
    if (includes('seasons') && kind === 'tv-show' && guides.length && !has('Seasons', 'Season guide')) {
        const seasons = section('Seasons');
        for (const g of guides) row(seasons, {title: 'Season ' + g.number, meta: countLabel(g.total, 'episode'), signal,
            onClick: e => {if (linked(g.file)) open(g.file, e);}});
    }
    if (includes('episodes') && kind === 'tv-season' && rows.length && !has('Episodes', 'Episode guide')) {
        const entries = section('Episodes');
        for (const item of rows) guideRow(entries, item, join(item.code, displayDate(item.aired), item.runtime, item === next ? 'Up next' : ''), true);
    }
    const review = words(fm.Review) || words(me?.ep?.legacyText);
    if (includes('review') && me && review && !has('Review', 'Episode review', 'Series review', 'Season review')) {
        section('Review').createEl('p', {text: review});
    }

    const history = (me ? [me] : rows).filter(item => item.date).sort((a, b) => b.date.localeCompare(a.date) || b.n - a.n);
    if (includes('history') && history.length && !has('History', 'Watch history', 'Viewing history', 'Watched', 'Rewatches', 'Completion history')) {
        const table = section('History', true).createEl('table');
        const head = table.createEl('thead').createEl('tr'), log = table.createEl('tbody');
        const grades = history.some(item => item.grade);
        head.createEl('th', {text: 'Watched', attr: {scope: 'col'}});
        head.createEl('th', {text: 'Episode', attr: {scope: 'col'}});
        if (grades) head.createEl('th', {text: 'Grade', attr: {scope: 'col'}});
        for (const item of history) {
            const tr = log.createEl('tr');
            tr.createEl('td').createEl('time', {text: displayDate(item.date), attr: {datetime: item.date}});
            const title = tr.createEl('td'), label = join(item.code, item.title), onClick = action(item);
            if (onClick) button(title, {kind: 'link', label, signal, onClick});
            else title.setText(label || file.basename);
            if (grades) tr.createEl('td', {text: item.grade});
        }
    }
    const details = facts(options, data);
    if (includes('details') && details.length && !has('Details', 'Facts', 'Episode details', 'Season details', 'Series details')) {
        const dl = section('Details', true).createEl('dl', {cls: 'tvb-facts'});
        for (const [label, text] of details) {
            const pair = dl.createDiv();
            pair.createEl('dt', {text: label});
            pair.createEl('dd', {text});
        }
    }

    const dated = rows.filter(e => e.aired && (e.title || e.code)).sort((a, b) => a.aired.localeCompare(b.aired) || a.n - b.n);
    if (includes('air-dates') && dated.length && !has('Air dates', 'Air date', 'Calendar', 'Air calendar', 'Airing schedule', 'Original air dates')) {
        const calendar = section('Air dates', true);
        const months = [...new Set(dated.map(e => e.aired.slice(0, 7)))];
        const monthLabel = (month: string) => new Date(month + '-01T00:00:00Z').toLocaleDateString('en-US', {timeZone: 'UTC', month: 'long', year: 'numeric'});
        let rendered = new Controller();
        signal.addEventListener('abort', () => rendered.abort(), {once: true});
        const showMonth = (index: number, focus = false) => {
            if (!current()) return;
            rendered.abort();
            rendered = new Controller();
            calendar.empty();
            calendar.createEl('small', {text: join(guides.length === 1 ? 'Season ' + guide.number : '', 'Original air dates')});
            const bar = calendar.createDiv({cls: 'tvb-month'});
            const arrow = (step: number) => {
                const target = months[index + step];
                if (!target) {bar.createSpan(); return;}
                const control = button(bar, {kind: 'quiet', label: '', icon: step < 0 ? 'chevron-left' : 'chevron-right',
                    signal: rendered.signal, onClick: () => showMonth(index + step, true)});
                const name = join(step < 0 ? 'Previous month with air dates' : 'Next month with air dates', monthLabel(target));
                control.setAttribute('aria-label', name);
                control.setAttribute('title', name);
            };
            arrow(-1);
            const label = bar.createEl('h3', {text: monthLabel(months[index]), attr: {tabindex: '-1', 'aria-live': 'polite'}});
            arrow(1);
            let previous = '', list: HTMLElement;
            for (const item of dated) {
                if (!item.aired.startsWith(months[index])) continue;
                if (previous !== item.aired) {
                    const group = calendar.createDiv({cls: 'tvb-day'});
                    group.createEl('time', {text: displayDate(item.aired, false), attr: {datetime: item.aired}});
                    list = group.createDiv();
                    previous = item.aired;
                }
                const el = guideRow(list!, item, join(item.runtime, item === next ? 'Up next' : item.watched ? 'Watched' : ''), false, rendered.signal);
                if (item.code) {
                    const code = el.createSpan({cls: 'tvb-code', text: item.code});
                    el.prepend(code);
                }
                if (item === me) el.setAttribute('aria-current', 'page');
            }
            if (focus) label.focus({preventScroll: true});
        };
        const preferred = me?.aired || next?.aired || dated[0].aired;
        showMonth(Math.max(0, months.indexOf(preferred.slice(0, 7))));
    }

    const people = credits(options, data);
    if (includes('credits') && people.length && !has('Credits', 'Cast and crew', 'Cast & crew', 'Cast', 'Crew', 'Production', 'Episode credits')) {
        const dl = section('Credits').createEl('dl', {cls: 'tvb-credits'});
        let last = '';
        for (const {role, name, episodes, source} of people) {
            const pair = dl.createDiv();
            const title = pair.createEl('dt', {text: role});
            if (role === last) title.addClass('library-visually-hidden');
            last = role;
            const value = pair.createEl('dd'), label = labelOf(name);
            const target = /^\[\[([^#|\]]+)(?:\|[^\]]+)?\]\]$/u.exec(name)?.[1];
            const note = target && app.metadataCache.getFirstLinkpathDest(target, source.path);
            if (note && note.extension === 'md' && note !== file && !/^RESUME_SESSION\.md$/iu.test(note.name)) {
                const live = pinned(note);
                button(value, {kind: 'link', label, signal, onClick: e => {if (live()) open(note, e);}});
            } else value.append(label);
            if (episodes.length) value.createEl('small', {text: 'E ' + episodes.join(', ')});
        }
    }
    if (current() && body.childElementCount) root.append(body);
}
