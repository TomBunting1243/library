import {it, expect} from 'vitest';
import {prepareCreationSync} from '../src/media-creation-core';
import {splitMovie} from '../src/movie-writer';
import {planMovieAddRewatch} from '../src/movie-add-watch';

const today = '2026-09-02';
const finish = {date: today, rating: '', viewingMode: '' as const, theater: [], favorite:false, reviewText:'', viewingNotes:''};

it('creates a completed film with an identification year but no made-up date, grade or service', () => {
    const doc = prepareCreationSync({medium:'movie',status:'Completed',today,finish,metadata:{id:45,title:'Film',catalogYear:'2004'}},'production');
    expect(doc.path).toBe('Library/Movies/Film (2004).md');
    const {fm} = splitMovie(doc.content);
    expect(fm).toMatchObject({Year:'2004',Status:'Completed','Date Completed':today});
    for (const key of ['Release Date','Theater','Rating','tags']) expect(fm).not.toHaveProperty(key);
});

it('retains the original source and prior grade on a rewatch with only a date', () => {
    const path = 'Films/Film.md';
    const source = '---\nType: movie\nTitle: Film\nStatus: Completed\nDate Completed: 2026-08-31\nRating: A\nTheater: [Disc]\n---\nMy notes\n';
    const plan = planMovieAddRewatch(source,path,{dateCompleted:today,theater:[]},today)!;
    expect(splitMovie(plan.content).fm).toMatchObject({Theater:['Disc'], Rating:'A'});
    expect(plan.content).toContain('My notes');
    expect(plan.content).not.toContain('Plex');
    plan.verify(plan.content);
    expect(() => planMovieAddRewatch(source,path,{dateCompleted:today,theater:['a','b']},today)).toThrow();
});
