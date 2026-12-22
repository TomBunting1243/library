import {expect,it} from 'vitest';
import {bindDocumentDefaults,type DocumentDefaults} from '../src/document-defaults';
import {prepareNewNote,arrangeExisting} from '../src/document-layout';
import {exampleNote} from '../src/document-actions';
import {reconcileMarkdownGrade} from '../src/markdown-grade';
import {reviewBody,setReview} from '../src/review-order';
import {GRADES} from '../src/media-lens-schemas';
import {createMockApp} from './obsidian-mock';

const section = (grade: string) => '## Grade\n\n**' + grade + '** <!-- library-grade:v1 -->';
const front = (rating?: string) => '---\nType: movie\nTitle: Quiet\n' + (rating ? 'Rating: ' + rating + '\n' : '') + '---\n';
const lead = '> [!quick-note] Quick note\n> I liked it.\n\n> [!summary]\n> A long day.';
const tail = '\n\n## Review\n\nMy words.  \n\n## Notes\n\n[[Movie#Details|Title]]\n';
function setup(plain = true, enabled = true, defaults?: DocumentDefaults) {
    const {app} = createMockApp();
    const stop = bindDocumentDefaults(app,() => defaults,() => plain,() => enabled);
    return {app,stop,plain:(value: boolean) => {plain = value;},enable:(value: boolean) => {enabled = value;},
        run:(a: string,b = a,explicit = false) => reconcileMarkdownGrade(app,a,b,explicit)};
}

it.each(GRADES)('projects only the canonical personal grade %s below pinned sections',grade => {
    const {app} = setup();
    expect(prepareNewNote(app,'movie',front(grade)+lead+tail)).toBe(front(grade)+lead+'\n\n'+section(grade)+tail);
});
it.each([undefined,'8','4.5','"A plus"','"F-"'])('does not synthesize a grade for %s or a provider score',value => {
    const {app} = setup();
    const input = front(value).replace('Title: Quiet','Title: Quiet\nIMDb: 8.2\nJournal: A+') + lead + tail;
    expect(prepareNewNote(app,'movie',input)).toBe(input);
});
it('projects the normalized letter without rewriting the canonical lowercase property, BOM, CRLF, or authored bytes',() => {
    const {run} = setup(), crlf = (s: string) => '\uFEFF' + s.replaceAll('\n','\r\n');
    const old = front().replace('Title: Quiet','Title: "Quiet" # intact');
    const after = old.replace('---\nType','---\nrating: "A−" # old spelling\nType');
    expect(run(crlf(old+lead+tail),crlf(after+lead+tail))).toBe(crlf(after+lead+'\n\n'+section('A-')+tail));
});
it('explicit same-grade writes can enroll once; no enrolment on an unrelated write, inactive settings or unbound apps',() => {
    const f = setup(), source = front('A-') + lead + tail;
    const later = source.replace('My words.','Edited.');
    expect(f.run(source,later)).toBe(later);
    const projected = f.run(later,later,true);
    expect(projected).toContain(section('A-')); expect(f.run(projected,projected,true)).toBe(projected);
    f.plain(false); expect(f.run(later,later,true)).toBe(later);
    f.plain(true); f.enable(false); expect(f.run(later,later,true)).toBe(later);
    expect(f.run(projected,later.replace(lead,lead+'\n\n'+section('A-')))).toBe(projected);
    expect(f.run(projected,projected,true)).toBe(later);
    f.stop(); expect(f.run(projected,projected,true)).toBe(projected);
});
it.each(['',lead,lead+'\n','# Quiet\n\n'+lead+tail,'## Summary\n\nSynopsis.',lead+tail,'Free prose with **Grade:** A+\n','## Notes\n\nWords.\n'])(
    'edits and clears only the owned grade and its generated separators (%#)',body => {
        const f = setup(), original = front() + body;
        const graded = f.run(original,front('B+') + body);
        const update = f.run(graded,graded.replace('Rating: B+','Rating: A-'));
        expect(update).toBe(graded.replace('Rating: B+','Rating: A-').replace('**B+**','**A-**'));
        expect(f.run(update,update.replace('Rating: A-\n',''))).toBe(original);
    });
it.each(['```library\nview any\n```','~~~base\nfilters: {}\n~~~','- ```library\n  view x\n  ```','> ```library\n> view x\n> ```','1. > ~~~base\n   > x\n   > ~~~','1. Container\n\n    ```library\n    view x\n    ```'])('does not enroll existing interactive notes',block => {
    const f = setup(), old = front()+lead+tail+block;
    expect(f.run(old,old.replace('Type: movie','Type: movie\nRating: A'))).not.toContain(section('A'));
});
it.each(['## Grade\n\nA legacy A+','Grade\n-----\n\nMy opinion','## Grade ###\n\n**A**','**Grade:** B','Grade: A-','**Grade**: D'])('never adopts an unmarked heading',body => {
    const f = setup(), old = front('A')+body;
    expect(f.run(old,old,true)).toBe(old);
});
it.each(['```md\n'+section('F')+'\n```','> '+section('F').split('\n').join('\n> '),
    ...['header','fieldset','figcaption','custom-panel'].map(tag => '<'+tag+' title="🎬</'+tag+'>">\n\n'+section('F')+'\n\n</'+tag+'>'),
    '<div>\n\n'+section('F')+'\n\n</div>','<pre>\n'+section('F')+'\n</pre>','<details>\n\n'+section('F')+'\n\n</details>','<!--\n'+
        '## Grade\n\n**A**\n-->'])('leaves literal grade examples intact (%#)',example => {
    const f = setup(), body = lead+tail+example;
    expect(f.run(front()+body,front('A')+body)).toBe(front('A')+lead+'\n\n'+section('A')+tail+example);
});
it.each([section('C'),section('B')+' trailing author text',section('B')+'\n\n'+section('B'),
    section('B').replace('v1','v3'),section('B').replace('## Grade','## My grade')])('refuses conflicting ownership atomically without blocking unrelated edits (%#)',bad => {
    const f = setup(), old = front('B')+bad+tail;
    expect(() => f.run(old,old.replace('Rating: B','Rating: C'))).toThrow(/Grade section/);
    expect(f.run(old,old.replace('My words.','Other words.'))).toBe(old.replace('My words.','Other words.'));
});
it('rejects an overlapping writer that silently removes or changes the existing projection',() => {
    const f = setup(), old = front('B')+section('B')+tail;
    expect(() => f.run(old,front('C')+tail)).toThrow(/Grade/);
    expect(() => f.run(old,front('C')+section('C')+tail)).toThrow(/Grade/);
});
it('projects a saved template after compilation, shows it in the synthetic preview, and never swallows it in an adjacent review',() => {
    const template = '{{ block:quick-note }}\n\n{{ block:summary }}\n\n{{ block:review }}\n\n{{ block:notes }}';
    const f = setup(true,true,{movie:{version:1,revision:1,body:template}});
    const result = prepareNewNote(f.app,'movie',front('B+')+lead+tail);
    expect(result).toBe(front('B+')+lead+'\n\n'+section('B+')+tail);
    expect(exampleNote('movie',template,true,f.app).content).toContain(section('B+'));
    const swapped = arrangeExisting('movie',template.replace('block:review','block:swap').replace('block:notes','block:review').replace('block:swap','block:notes'),result);
    expect(swapped.indexOf(section('B+'))).toBe(result.indexOf(section('B+')));
    expect(setReview(swapped,'New review.','Quiet.md')).toContain(section('B+'));
    f.enable(false); expect(prepareNewNote(f.app,'movie',front('B+')+lead+tail)).not.toContain('library-grade');
});

it('updates a manually relocated, uniquely marked section in place; clear keeps every neighboring byte',() => {
    const f = setup(), prefix = lead + tail, suffix = '\n\nAn authored paragraph.  \n';
    const old = front('A') + prefix + section('A') + suffix;
    expect(f.run(old,old.replace('Rating: A','Rating: B'))).toBe(front('B') + prefix + section('B')+suffix);
    expect(f.run(old,old.replace('Rating: A\n',''))).toBe(front() + prefix + '## Grade' + suffix);
});

it('does not reparent a free introduction or its nested writing during first enrollment',() => {
    const f = setup(), intro = 'A free introduction.  \n\n### Story\n\n[[My words]].  ';
    const a = front() + intro + tail;
    const b = f.run(a,front('A') + intro + tail);
    expect(b).toBe(front('A') + intro + '\n\n' + section('A') + tail);
    expect(f.run(b,b.replace('Rating: A\n',''))).toBe(a);
});
it('clearing a moved grade preserves the boundary of the following prose through a later review edit',() => {
    const f = setup(), intro = '## Review\n\nPrevious review.\n\n';
    const personal = '\n\nA private paragraph.\n\n### Journal\n\n[[Second note]].\n';
    const a = front('A') + intro + section('A') + personal, clear = f.run(a,a.replace('Rating: A\n',''));
    expect(clear).toBe(front() + intro + '## Grade' + personal);
    expect(reviewBody(clear)).toBe('Previous review.');
    expect(setReview(clear,'Replacement review.','Quiet.md')).toContain('## Grade' + personal);
});
it('keeps an already-owned grade up to date in a title that gained a quoted Library block',() => {
    const f = setup(), a = front('B') + section('B') + tail + '> ```library\n> view x\n> ```';
    expect(f.run(a,a.replace('Rating: B','Rating: A'))).toBe(a.replace('Rating: B','Rating: A').replace('**B**','**A**'));
});

it.each([1,3])('an angle escaped with %i backslashes cannot hide a relocated real Grade',n => {
    const f = setup(), body = '## Notes\n\nType '+'\\'.repeat(n)+'<div> literally.\n\n'+section('B');
    const old = front('B')+body;
    expect(f.run(old,old.replace('Rating: B','Rating: A'))).toBe(front('A')+body.replace('**B**','**A**'));
});
it.each(['<div>','\\\\<fieldset>','<section>\n\nA literal \\</section>'])('refuses a possibly real grade hidden by an unclosed element (%#)',opener => {
    const f = setup(), body = '## Notes\n\n'+opener+'\n\n'+section('B');
    const old = front('B')+body;
    expect(() => f.run(old,old.replace('Rating: B','Rating: A'))).toThrow(/Grade section/);
    expect(f.run(old,old.replace('## Notes','## Other'))).toBe(old.replace('## Notes','## Other'));
});
