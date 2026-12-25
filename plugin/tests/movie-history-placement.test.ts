import {expect, it} from 'vitest';
import {prepareCreationSync} from '../src/media-creation-core';
import {bindDocumentDefaults} from '../src/document-defaults';
import {prepareNewNote} from '../src/document-layout';
import {planMovieFolderLog} from '../src/movie-folder-log-plan';
import {movieHistoryAnchor} from '../src/movie-history-placement';
import {parseHistory, renderHistory, withRewatchHistory} from '../src/movie-rewatch';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {historyDates} from '../src/page-rhythm';
import {createMockApp} from './obsidian-mock';

const first = '2024-02-03', second = '2024-03-05', today = '2024-06-01';
const original = {date:first,rating:'A-',theater:'-',notes:''};
const entry = {date:second,rating:'B+',theater:'-',notes:'A different ending this time.'};
const table = renderHistory([original]).slice(1);
const draft = {date:second,rating:entry.rating,viewingNotes:entry.notes};

function stock(plain: boolean, template?: string) {
    const {app} = createMockApp();
    bindDocumentDefaults(app,() => template ? {movie:{version:1,revision:1,body:template}} : undefined,() => plain);
    const {path, content} = prepareCreationSync({medium:'movie',metadata:{
        title:'A Quiet Picture',overview:'Two friends leave their hometown.',runtime:110,
        review:'The ending works.  ',notes:'My [[other note|reference]].',connections:true,
    },details:{quickNote:'See the last scene again.'},status:'Completed',today:first,
    finish:{date:first,rating:'A-',viewingMode:'',theater:[],viewingNotes:'',favorite:false,reviewText:''}},'production');
    return {path,before:prepareNewNote(app,'movie',content)};
}

const withVenue = (before: string) => withRewatchHistory({content:before, original, entry:{...entry,theater:'Local Cinema'},
    standalone:true, preserveUnknownTheaters:true});
const withLog = (before: string, path: string) => planMovieFolderLog(before,path,today).render(draft);
const writers = [{writer:'Log rewatch', apply:withLog},{writer:'Log rewatch with a venue',apply:withVenue}];

it.each([false,true])('real production movie creation → rewatch before catalog details (Markdown-only %s)',plain => {
    const {before,path} = stock(plain);
    for (const {apply} of writers) {
        const after = apply(before,path), parsed = parseHistory(after)!;
        const {fm,body} = splitMediaFrontmatter(after);
        const oldBody = splitMediaFrontmatter(before).body;
        expect(body.indexOf('## Notes')).toBeLessThan(body.indexOf('## Rewatches'));
        expect(body.indexOf('## Rewatches')).toBeLessThan(body.indexOf('## Details'));
        expect(body.slice(0,body.indexOf('## Rewatches'))+body.slice(body.indexOf('## Details'))).toBe(oldBody);
        expect(parsed.rows.map(r => [r.date,r.rating])).toEqual([[second,'B+'],[first,'A-']]);
        expect(fm.Rating).toBe('A-');
        expect(body.includes('library-grade:v1')).toBe(plain);
        expect(body.includes('view media-stacks')).toBe(!plain);
    }
});

it.each(writers)('$writer moves an exact legacy EOF table, keeps BOM, CRLF, prose and original rows intact',({apply}) => {
    const fixture = stock(false), crlf = (s: string) => s.replaceAll('\n','\r\n');
    const before = '\uFEFF' + crlf(fixture.before + '\n' + table);
    const oldBody = splitMediaFrontmatter(before).body, saved = apply(before,fixture.path);
    const {body} = splitMediaFrontmatter(saved), parsed = parseHistory(body)!;
    expect(parsed.start).toBeLessThan(body.indexOf('## Details'));
    expect(parsed.rows.map(r => r.rating)).toEqual(['B+','A-']);
    expect(body).toContain(crlf('| 2024-02-03 | A- | - |  |\n'));
    expect(body.slice(0,parsed.start)+body.slice(body.indexOf('## Details'))).toBe(oldBody.slice(0,oldBody.indexOf('## Rewatches')));
    expect(saved.startsWith('\uFEFF')).toBe(true);
    expect(saved.replaceAll('\r\n','')).not.toContain('\n');
});

it('fills the explicit template position after Details rather than the stock anchor; further logs stay there',() => {
    const template = ['quick-note','summary','notes','details','history','review','connections'].map(id=>'{{ block:'+id+' }}').join('\n\n');
    const {before,path} = stock(false,template);
    expect(before).toContain('view document-block {"block":"history"}');
    const once = withLog(before,path);
    const twice = planMovieFolderLog(once,path,today).render({...draft,date:today});
    for (const after of [once,twice]) {
        expect(after).not.toContain('view document-block {"block":"history"}');
        expect(after.indexOf('## Details')).toBeLessThan(after.indexOf('## Rewatches'));
        expect(after.indexOf('## Rewatches')).toBeLessThan(after.indexOf('## Review'));
    }
});

it.each([
    ['extra authored tail', (s: string) => s+'\nRemember the light here.  \n'],
    ['custom table spelling', (s: string) => s.replace('| Date | Grade | Theater | Notes |','| Date | Rating | Theater | Notes |')],
    ['custom section', (s: string) => s.replace('## Details','## Awards ballot\n\nDo not move this.\n\n## Details')],
    ['custom order of otherwise stock sections', (s: string) => s.replace('## Details','## Stills\n\nMy writing.\n\n## Details')],
    ['explicit writing slot', (s: string) => s.replace('## Details','<!-- folio-slot:notes -->\n\n## Notes\n\nA new paragraph.\n\n<!-- /folio-slot:notes -->\n\n## Details')],
] as const)('preserves the table position on %s',(_name, edit) => {
    const {before,path} = stock(false);
    const bytes = edit(before+'\n'+table);
    const after = withLog(bytes,path);
    const body = splitMediaFrontmatter(bytes).body, updated = splitMediaFrontmatter(after).body;
    const oldTable = parseHistory(body)!, logged = parseHistory(updated)!;
    expect(logged.rows[0].rating).toBe('B+');
    expect(updated.slice(0,logged.start)).toBe(body.slice(0,oldTable.start));
    expect(updated.slice(logged.end)).toBe(body.slice(oldTable.end));
});

it('logs in place when old stock and custom end-of-note Markdown are indistinguishable',() => {
    const {before,path} = stock(true);
    // Plain-note generation cannot prove an old EOF placement was not chosen in a template.
    const old = before+'\n'+table, after = withLog(old,path);
    expect(after.indexOf('## Rewatches')).toBeGreaterThan(after.indexOf('## Details'));
    expect(parseHistory(after)?.rows[0].rating).toBe('B+');
});

it('keeps a filled, explicitly last template section even without Review or Notes slot markers',() => {
    const app = createMockApp().app;
    const template = ['quick-note','summary','details','connections','history'].map(id=>'{{ block:'+id+' }}').join('\n\n');
    bindDocumentDefaults(app,() => ({movie:{version:1,revision:1,body:template}}));
    const raw = prepareCreationSync({medium:'movie',metadata:{title:'A Small Film',runtime:100,connections:true},
        status:'Index',today:first},'production');
    const fresh = prepareNewNote(app,'movie',raw.content);
    const before = planMovieFolderLog(fresh,raw.path,first).render({date:first,rating:'A-',viewingNotes:''});
    expect(before).not.toContain('folio-slot:');
    expect(before).not.toContain('jack-movie-log');
    const firstRewatch = withLog(before,raw.path);
    expect(firstRewatch).toContain('## Rewatches\n\n| Date');
    expect(parseHistory(firstRewatch)?.end).toBe(firstRewatch.length);
    const secondRewatch = planMovieFolderLog(firstRewatch,raw.path,today).render({...draft,date:today});
    expect(secondRewatch.indexOf('## Rewatches')).toBeGreaterThan(secondRewatch.indexOf('## Details'));
    expect(parseHistory(secondRewatch)?.end).toBe(secondRewatch.length);
    expect(parseHistory(secondRewatch)?.rows.map(row=>row.date)).toEqual([today,second,first]);
});

it('skips examples, HTML containers, and ambiguous callouts as placement hints',() => {
    const examples = ['~~~md\n## Details\n~~~','$$\n## Details\n$$','> ## Details','    ## Details',
        '<div>\n\n## Details\n\n</div>', '<!--\n## Details\n-->'];
    for (const body of examples) expect(movieHistoryAnchor(body)).toBeUndefined();
    expect(movieHistoryAnchor('> [!quick-note] Quick note\n> A\n\n> [!quick-note] Quick note\n> B\n\n## Details')).toBeUndefined();
});

it('enhances the stock table without replacing grade, theater link, or notes; leaves custom columns alone',() => {
    const table = document.createElement('table'), head = table.createTHead().insertRow();
    for (const s of ['Date','Grade','Theater','Notes']) head.appendChild(document.createElement('th')).textContent = s;
    const rows = table.createTBody();
    const makeRow = (values: string[]) => {
        const row = rows.insertRow();
        for (const text of values) row.insertCell().textContent = text;
        return row;
    };
    const full = makeRow([second,'B+','','My own words.']), blank = makeRow([first,'A-','-','']);
    const link = full.cells[2].appendChild(document.createElement('a'));
    link.href = 'https://example.invalid/venue'; link.textContent = 'Local cinema';
    historyDates(table,true);
    expect(table.classList.contains('library-rewatches')).toBe(true);
    expect(full.cells[1].textContent).toBe('B+');
    expect(full.cells[2].firstChild).toBe(link);
    expect(full.cells[3].textContent).toBe('My own words.');
    expect(full.querySelector('.library-watch-empty')).toBeNull();
    expect(blank.querySelectorAll('.library-watch-empty[role=cell]')).toHaveLength(2);
    const custom = table.cloneNode(true) as HTMLTableElement;
    custom.classList.remove('library-rewatches');
    custom.tHead!.rows[0].cells[2].textContent = 'My own column';
    historyDates(custom,true);
    expect(custom.classList.contains('library-rewatches')).toBe(false);
});
