import {validComponent} from './media-folders';
import {type App} from 'obsidian';
import {MobileFuzzySuggestModal} from './mobile-sheet';
import {editMediaFrontmatter, preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import type {TmdbPerson, TmdbPersonCredit, TmdbPersonMatch} from './providers/types';

const clean = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const day = (value: unknown): string | undefined => /^\d{4}-\d{2}-\d{2}$/u.test(clean(value)) ? clean(value) : undefined;
const integer = (value: unknown): number | undefined => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;

class PersonPicker extends MobileFuzzySuggestModal<TmdbPersonMatch> {
    constructor(app: App, private choices: TmdbPersonMatch[], private select: (person: TmdbPersonMatch | null) => void) {
        super(app);
        this.modalEl.addClass('library-person-picker', 'library-ui');
        this.setPlaceholder('Choose a person from TMDB');
    }
    getItems() {return this.choices;}
    getItemText(person: TmdbPersonMatch) {return [person.name, clean(person.known_for_department), `TMDB ${person.id}`].filter(Boolean).join(' · ');}
    onChooseItem(person: TmdbPersonMatch) {this.select(person);}
    onClose() {super.onClose(); queueMicrotask(() => this.select(null));}
}

export function chooseTmdbPerson(app: App, people: TmdbPersonMatch[]): Promise<TmdbPersonMatch | null> {
    if (people.length < 2) return Promise.resolve(people[0] ?? null);
    return new Promise(resolve => new PersonPicker(app, people.slice(0, 20), resolve).open());
}

export function tmdbPersonId(value: unknown): number | undefined {
    return integer(typeof value === 'string' && /^[1-9]\d*$/u.test(value.trim()) ? Number(value) : value);
}

function profileFields(person: TmdbPerson) {
    const image = clean(person.profile_path), imdb = clean(person.imdb_id);
    return {
        Born: day(person.birthday),
        Died: day(person.deathday),
        PlaceOfBirth: clean(person.place_of_birth) || undefined,
        KnownFor: clean(person.known_for_department) || undefined,
        Gender: ({1: 'Female', 2: 'Male', 3: 'Non-binary'} as Record<number, string>)[integer(person.gender) ?? 0],
        Popularity: typeof person.popularity === 'number' && Number.isFinite(person.popularity) ? Math.round(person.popularity) : undefined,
        tmdb_id: person.id,
        imdb_id: /^nm\d+$/u.test(imdb) ? imdb : undefined,
        display_cover: /^\/[\w.-]+$/u.test(image) ? 'https://image.tmdb.org/t/p/w342' + image : undefined,
    };
}

const cell = (value: unknown): string => clean(value).replace(/[|\r\n]/gu, ' ').replace(/[<>[\]{}]/gu, '');
const creditDate = (credit: TmdbPersonCredit): string => day(credit.release_date) ?? day(credit.first_air_date) ?? '';
export type CreditRoots = Partial<Record<'movie' | 'tv', string>>;
function creditLink(credit: TmdbPersonCredit, medium: 'movie' | 'tv', year: string, roots: CreditRoots): string {
    const label = cell(credit.title ?? credit.name);
    const title = label.replace(/[\\/:*?"#^]/gu, '-').trim();
    const root = roots[medium];
    if (!root || !validComponent(title) || !integer(credit.id)) return label;
    const path = medium === 'movie' ? `${root}/${title} (${year})` : `${root}/${title}/${title}`;
    return `[[${path}\\|${label}]]`;
}
function creditTable(heading: string, credits: TmdbPersonCredit[], role: 'character' | 'job', roots: CreditRoots): string {
    return (['movie', 'tv'] as const).map(medium => {
        const entries = credits.filter(credit => credit.media_type === medium).sort((a, b) => creditDate(b).localeCompare(creditDate(a)));
        if (!entries.length) return '';
        const rows = entries.map(credit => {
            const year = creditDate(credit).slice(0, 4) || 'TBA';
            const rating = typeof credit.vote_average === 'number' && credit.vote_average > 0 ? credit.vote_average.toFixed(1) : '–';
            return `| ${year} | ${creditLink(credit, medium, year, roots)} | ${cell(credit[role])} | ${rating} |`;
        });
        return [`### ${heading} (${medium === 'movie' ? 'Movies' : 'TV'})`, '', `| Year | Title | ${role === 'character' ? 'Character' : 'Job'} | TMDB |`, '| --- | --- | --- | --- |', ...rows].join('\n');
    }).filter(Boolean).join('\n\n');
}

function libraryCredits(roots: CreditRoots): string {
    const filters = Object.values(roots).map(path => '        - ' + JSON.stringify('file.inFolder(' + JSON.stringify(path) + ')'));
    return filters.length ? ['```base', 'filters:', '  and:', '    - file.hasLink(this.file)', '    - or:', ...filters,
        'views:', '  - type: table', '    name: All credits', '    order: [file.name, Status, Year]', '```'].join('\n') : '';
}

function biography(person: TmdbPerson): string {
    if (typeof person.biography !== 'string') return '';
    return person.biography.trim().split(/\r?\n/u)
        .map(line => line ? `> ${line.replace(/[<>&[\]{}`]/gu, character => `&#${character.charCodeAt(0)};`)}` : '>').join('\n');
}

function filmography(person: TmdbPerson, roots: CreditRoots): string {
    const departments = ['Directing', 'Writing', 'Production'];
    return [creditTable('Acting', person.combined_credits.cast, 'character', roots),
        ...departments.map(department => creditTable(department, person.combined_credits.crew.filter(credit => credit.department === department), 'job', roots))]
        .filter(Boolean).join('\n\n');
}

type ProfileSection = 'biography' | 'filmography' | 'library';
async function sectionDigest(text: string): Promise<string> {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text.replace(/\r\n/gu, '\n')));
    return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function profileSection(name: ProfileSection, text: string, nl = '\n'): Promise<string> {
    const start = `<!-- library-person ${name} ${await sectionDigest(text)} -->`;
    return [start, text.replace(/\r?\n/gu, nl), `<!-- /library-person ${name} -->`].join(nl);
}

async function refreshSection(body: string, section: ProfileSection, nextText: string): Promise<string> {
    const start = new RegExp(`^<!-- library-person ${section} ([0-9a-f]{64}) -->\\r?\\n`, 'gmu');
    const end = new RegExp(`^<!-- /library-person ${section} -->$`, 'gmu');
    const opening = [...body.matchAll(start)], closing = [...body.matchAll(end)];
    if (opening.length !== 1 || closing.length !== 1) return body;
    const [first] = opening, [last] = closing;
    const from = first.index + first[0].length, to = last.index;
    if (to < from) return body;
    const original = body.slice(from, to).replace(/\r?\n$/u, '');
    if (await sectionDigest(original) !== first[1]) return body;
    const eol = first[0].endsWith('\r\n') ? '\r\n' : '\n';
    return body.slice(0, first.index) + await profileSection(section, nextText, eol) + body.slice(to + last[0].length);
}

/** New pages have native Markdown and Bases, and the reference header provides Refresh. */
export async function personPageText(person: TmdbPerson, roots: CreditRoots): Promise<string> {
    const bio = await profileSection('biography', biography(person)), credits = await profileSection('filmography', filmography(person, roots));
    const body = ['', `[Wikipedia search](https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(person.name)})`, '', bio, '', '## Notes', '', '## In My Library', '', await profileSection('library', libraryCredits(roots)), '', '## Filmography', '', credits, ''].join('\n');
    return editMediaFrontmatter(body, fm => {Object.assign(fm, {Type: 'person', ...profileFields(person)});});
}

/** Legacy prose and any edited generated region stay byte-for-byte intact. */
export async function refreshPersonText(text: string, person: TmdbPerson, roots: CreditRoots): Promise<string> {
    const properties = editMediaFrontmatter(text, fm => {
        for (const [key, value] of Object.entries(profileFields(person))) {
            if (value !== undefined) fm[key] = value;
        }
    });
    const {fm, body} = splitMediaFrontmatter(properties);
    let next = await refreshSection(body, 'biography', biography(person));
    next = await refreshSection(next, 'library', libraryCredits(roots));
    next = await refreshSection(next, 'filmography', filmography(person, roots));
    return next === body ? properties : preserveMediaFrontmatter(properties, fm, next);
}
