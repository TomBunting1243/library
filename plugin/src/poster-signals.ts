import {setIcon} from 'obsidian';
import {displayGrade,plainQuickNote} from './display-format';
import {statusToneOf} from './status-tone';

type Medium='movie'|'tv'|'book'|'game'|'other';
export function isDownloaded(fm:Record<string,unknown>,medium:Medium):boolean {
    return (medium==='movie'||medium==='tv'||medium==='book'||medium==='game')&&fm.Downloaded===true;
}
/** The Quick note as one plain line for a card ("Rewatch with Sam"): links read as their names, markup goes. */
export function quickNoteLine(fm:Record<string,unknown>):string {return plainQuickNote(fm['Quick Note']).replace(/\s+/gu,' ').trim();}
/** Downloaded titles first, each side keeping its own order. */
export function downloadedFirst<T>(items:readonly T[],downloaded:(item:T)=>boolean):T[] {const yes:T[]=[],no:T[]=[];for(const item of items)(downloaded(item)?yes:no).push(item);return [...yes,...no];}
const GRADES=new Set(['A+','A','A-','B+','B','B-','C+','C','C-','D+','D','D-','F']);
const DONE=/^(?:Completed|Complete|Watched|Done|Finished)$/iu;
/** A finished title reads the way its medium's hub says it. */
const doneWord=(medium:string):string=>medium==='movie'?'Watched':'Finished';
/** Every poster's signals, one reading of the note: its status word, grade, favourite and downloaded. */
export interface PosterSignals {word:string;tone:string;done:boolean;grade:string;favorite:boolean;downloaded:boolean}
/** `status:false` keeps the word off a surface that already says it (a Watching strip, a uniform section): a done title keeps its check. */
export function posterSignals(fm:Record<string,unknown>,medium:string,options:{status?:boolean}={}):PosterSignals {
    const status=typeof fm.Status==='string'?fm.Status.trim():'',rating=typeof fm.Rating==='string'?fm.Rating.trim().replace(/−/gu,'-'):'';
    const done=DONE.test(status),word=done?doneWord(medium):medium==='game'&&status==='In Progress'?'Playing':status;
    return {word:options.status===false?'':word,tone:statusToneOf(status),done,grade:GRADES.has(rating)?rating:'',favorite:fm.Favorite===true,downloaded:isDownloaded(fm,medium as Medium)};
}
function glyph(parent:HTMLElement,cls:string,icon:string,label:string):void {const mark=parent.createSpan({cls});setIcon(mark,icon);mark.querySelector('svg')?.setAttribute('aria-hidden','true');mark.createSpan({cls:'library-visually-hidden',text:label});}
/** The one signal row along the foot of a cover: the status pill on the left (a check when done, the grade, the word),
 *  favourite and downloaded on the right. Absolute, so it never moves the page; narrow covers shed words in CSS. */
export function paintPosterSignals(cover:HTMLElement,signals:PosterSignals):void {
    cover.querySelector(':scope>.library-cover-signals')?.remove();
    const {word,tone,done,grade,favorite,downloaded}=signals;if(!word&&!grade&&!favorite&&!downloaded&&!done)return;
    const row=cover.createDiv({cls:'library-cover-signals'});row.toggleClass('is-done',done);row.toggleClass('is-graded',Boolean(grade));
    if(word||grade||done){const pill=row.createSpan({cls:'library-status library-status-'+tone});
        if(done){const check=pill.createSpan({cls:'library-cover-check'});setIcon(check,'check');check.querySelector('svg')?.setAttribute('aria-hidden','true');}
        if(grade)pill.createSpan({cls:'library-cover-grade',text:displayGrade(grade)});
        // A grade says a done title was finished, so the word stays for screen readers alone; otherwise the grade leads, so a short pill trims the word.
        if(word)pill.createSpan({cls:done&&grade?'library-visually-hidden':'library-cover-word',text:grade&&!done?' · '+word:word});
        else if(done)pill.createSpan({cls:'library-visually-hidden',text:'Done'});}
    if(favorite||downloaded){const glyphs=row.createSpan({cls:'library-cover-glyphs'});if(favorite)glyph(glyphs,'library-cover-glyph is-favorite','heart','Favourite');if(downloaded)glyph(glyphs,'library-cover-glyph is-downloaded','download','Downloaded');}
}
/** A list row's thumbnail is too small to carry signals: favourite and downloaded lead its meta line instead. */
export function paintRowGlyphs(parent:HTMLElement,signals:Pick<PosterSignals,'favorite'|'downloaded'>):void {
    if(signals.favorite)glyph(parent,'library-row-glyph is-favorite','heart','Favourite');if(signals.downloaded)glyph(parent,'library-row-glyph is-downloaded','download','Downloaded');
}
