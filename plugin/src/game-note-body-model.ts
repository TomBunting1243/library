import {displayDate, plainQuickNote} from './display-format';
import {END, parseGameRuns, START, validDate} from './game-edits-core';
import {gameTitleHistory} from './game-title-history';
import {inspectMarkdown} from './markdown-regions';
import {resolveFrontmatter} from './props';
import {reviewHeadings} from './review-order';
import {splitUnescapedPipes} from './table-cells';

type Fields = Record<string, unknown>;
export type GameFact = [string, string[]];
const bodyOf = (text: string) => text.replace(/^\uFEFF?---[ \t]*\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/u, '');
const word = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const normal = (s: string) => plainQuickNote(s).replace(/:$/u, '').trim().toLowerCase();
const empty = /^(?:unknown|none|n\/?a|tba|[-–—])?$/iu;
const day = (date: string) => !date.startsWith('0000-') && validDate(date);
const values = (raw: unknown) => [...new Set((Array.isArray(raw) ? raw : [raw]).map(word).filter(s => !empty.test(s)))];

function source(text: string) {
    const body = bodyOf(text);
    const sections = reviewHeadings(body, false, 2, false);
    const headings = new Set(sections.map(section => normal(section.title)));
    const has = (...keys: string[]) => keys.some(key => headings.has(normal(key)));
    const plays = sections.filter(s => normal(s.title) === 'playthroughs');
    const section = plays.length === 1 ? plays[0] : null;
    const history = section ? body.slice(section.after, section.end) : '';
    return {body, sections, headings, has, history, offset: text.length - body.length + (section?.after ?? 0)};
}

/** Only the title history reader decides which rows are real sessions. Its
 * shortened thought is deliberately unused. Obsidian owns all the prose. */
export function sessionCaptions(text: string, fields: Fields) {
    const {body, history, has, offset} = source(text);
    const captions = new Map<string, {date: string; detail: string; count: number}>();
    if (history.includes(END)) {
        for (const row of gameTitleHistory(resolveFrontmatter(fields), body)) {
            if (row.label !== 'Played' || !row.detail) continue;
            const [run, hours] = row.detail.split(' · ');
            const key = [run, row.date, 'Session', hours].join(' · ');
            captions.set(key, {date: row.date, detail: row.detail, count: (captions.get(key)?.count ?? 0) + 1});
        }
    }
    // A copied heading in the same block must not borrow a valid entry's
    // identity. Keep repeated genuine saves, even with the same date and hours.
    const seen = new Map<string, number[]>();
    let labelled = has('Journal', 'Session journal', 'Sessions');
    inspectMarkdown(history, (line, at, hidden) => {
        if (hidden) return;
        if (/^ {0,3}#{3,6}\s+(?:session journal|sessions|journal)\s*#*\s*$/iu.test(line)) labelled = true;
        if (!line.startsWith('#### ')) return;
        const key = line.slice(5);
        if (!captions.has(key)) return;
        if (!seen.has(key)) seen.set(key, []);
        seen.get(key)?.push(offset + at);
    });
    for (const [key, value] of captions) if (value.count !== seen.get(key)?.length) captions.delete(key);
    const first = labelled ? undefined : [...seen.keys()].find(key => captions.has(key));
    const firstLine = first && text.slice(0, seen.get(first)?.[0]).split('\n').length - 1;
    return {captions, first, firstLine};
}

function decimal(value: unknown) {
    const s = typeof value === 'number' ? String(value) : word(value);
    return /^\d+(?:\.\d{1,2})?$/u.test(s) && Number.isSafeInteger(Math.round(Number(s) * 100)) ? Number(s) : null;
}

/** The table below Playthroughs already owns the individual runs. Never use
 * parseGameRuns' fallback run number for a note with status properties alone. */
function activeRun(history: string, fm: Fields, total: number | null) {
    if (!history.trimStart().startsWith(START) || !history.includes(END)) return;
    try {
        const run = parseGameRuns(history, fm, '').at(-1);
        if (run?.status !== 'In Progress' || run.ended || !day(run.started)
            || (fm.Status != null && fm.Status !== run.status)
            || (fm['Date Started'] != null && fm['Date Started'] !== run.started)
            || (fm['In Progress Count'] != null && fm['In Progress Count'] !== run.id)
            || (fm['Time Played'] != null && (total === null || total < (run.hours ?? 0)))) return;
        return run;
    } catch {
        // An unsupported or ambiguous table stays native.
        return;
    }
}

function release(fm: Fields): string {
    const raw = fm['Original Release'] ?? fm['Original release'] ?? fm['Release Date'] ?? fm['Release Year'];
    const date = typeof raw === 'number' ? String(raw) : word(raw);
    if (/^[1-9]\d{3}$/u.test(date)) return date;
    return day(date) || /^[1-9]\d{3}-\d{2}$/u.test(date) ? displayDate(date) : '';
}

/** Compare the actual company values, not just a Developer heading. Empty
 * template labels and a personal paragraph are not themselves credits. */
function missingCompanies(fm: Fields, body: string, sections: ReturnType<typeof reviewHeadings>): GameFact[] {
    const known = new Set<string>();
    const labels = (item: string) => {
        const names = [normal(item)];
        for (const match of item.matchAll(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu)) {
            names.push(normal(match[1].split('/').pop()?.replace(/\.md$/iu, '') ?? ''));
            if (match[2]) names.push(normal(match[2]));
        }
        return names.filter(Boolean);
    };
    const relevant = sections.filter(s => /^(?:credits|companies|details|game and copy|developers?|publishers?)$/u.test(normal(s.title)));
    for (const section of relevant) {
        inspectMarkdown(body.slice(section.after, section.end), (line, _at, hidden) => {
            if (hidden || !line.trim()) return;
            const text = line.trim().replace(/^[-+*]\s+/u, '').replace(/^\*{0,2}(?:developers?|publishers?|developer and publisher)\*{0,2}::?\s*/iu, '');
            for (const cell of splitUnescapedPipes(text.replace(/\[\[.*?\]\]/gu, s => s.replace(/\\?\|/gu, '\\|')))) {
                const value = cell.replace(/\\\|/gu, '|');
                for (const name of labels(value)) {
                    known.add(name);
                    for (const part of name.split(/\s*(?:,|;|·)\s*/u)) known.add(part);
                }
            }
        });
    }
    const missing = (raw: unknown) => values(raw).filter(item => !labels(item).some(name => known.has(name)));
    const developers = missing(fm.Developer), publishers = missing(fm.Publisher);
    const credits: GameFact[] = [];
    if (developers.length && developers.length === publishers.length && developers.every(d => publishers.includes(d))) {
        return [['Developer and publisher', developers]];
    }
    if (developers.length) credits.push(['Developer', developers]);
    if (publishers.length) credits.push(['Publisher', publishers]);
    return credits;
}

/** Supplement facts only where the note has no corresponding label. The
 * platform catalogue and the played-date ledger cannot identify an edition. */
export function gameBodyFacts(text: string, fields: Fields) {
    const fm = resolveFrontmatter(fields);
    const {body, sections, history, has, headings} = source(text);
    const progress: GameFact[] = [], details: GameFact[] = [];
    const supplied = new Set(headings);
    inspectMarkdown(body, (line, _at, hidden) => {
        if (hidden) return;
        const field = /^ {0,3}(?:[-*+] )?([^:|]+?)\*{0,2}::?\s*\**\s*(.+)$/u.exec(line);
        const [label, value] = splitUnescapedPipes(line.trim().replace(/^\|/u, ''));
        if (value && !empty.test(value.trim())) supplied.add(normal(label));
        if (field && !empty.test(field[2].trim())) supplied.add(normal(field[1]));
        const sub = /^ {0,3}#{3,6}\s+(.+?)\s*#*\s*$/u.exec(line);
        if (sub) supplied.add(normal(sub[1]));
    });
    const add = (group: GameFact[], label: string, value: unknown, ...aliases: string[]) => {
        const items = values(value);
        if (items.length && ![label, ...aliases].some(key => supplied.has(normal(key)))) group.push([label, items]);
    };
    if (!has('Progress', 'My progress')) {
        const total = decimal(fm['Time Played']), run = activeRun(history, fm, total);
        if (run && run.hours !== null) {
            const combined = total !== null && total > run.hours ? ' · ' + total + ' h in all' : '';
            add(progress, 'Playthrough ' + run.id, run.hours + ' h' + combined, 'Current run', 'Current playthrough');
        } else if (total && Math.round(total * 10) / 10 !== total) {
            // The header rounds to tenths. Retain a more precise recorded total.
            add(progress, 'Time played', total + ' h in all', 'Hours played');
        }
        const percent = decimal(fm['Completion Percentage']);
        // A replay can still carry the preceding completion's 100%.
        if (percent !== null && percent < 100 && fm.Status === 'In Progress') {
            add(progress, 'Completion', percent + '%', 'Completion percentage', 'Progress');
        }
        const last = word(fm['Last Session Date']);
        if (day(last) && (!history || gameTitleHistory(fm, body).some(row => row.label === 'Played' && row.date === last))) {
            add(progress, 'Last session', displayDate(last), 'Last session date');
        }
    }
    if (!has('Game and copy')) {
        add(details, 'Original release', release(fm), 'Release date', 'Release year', 'Released');
        const first = fm['First Platform'] ?? fm['First platform'], copy = fm['My Copy'] ?? fm['My copy'];
        add(details, 'First platform', first, 'Original platform');
        add(details, 'My copy', copy);
        add(details, 'Edition', fm.Edition);
        // The header already owns the hardware picker. Repeat its value only
        // when comparing hardware with a supplied edition or original platform.
        if ([first, copy, fm.Edition].some(v => values(v).length)) {
            add(details, 'Played on', fm['Primary Platform'], 'Primary platform', 'Playing on');
        }
        add(details, 'Owned platforms', fm['Owned Platforms']);
        add(details, 'Platforms', fm.Platforms, 'Available platforms');
        if (values(fm.Genres).length > 2) add(details, 'Genres', fm.Genres, 'Genre');
    }
    const companies = missingCompanies(fm, body, sections);
    const title = !has('Details') ? 'Details' : !has('Game and copy') ? 'Game and copy' : 'Companies';
    return {progress, details, companies, title};
}
