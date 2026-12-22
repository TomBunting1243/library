import {describe,it,expect} from 'vitest';
import {watchDates} from '../src/watch-dates';
import {buildTimelineModel} from '../src/bases-timeline';
import {finishes,yearStats,filmHours,monthBars,type HomeRows} from '../src/home-model';
import {createMockApp} from './obsidian-mock';
import type {LibraryBaseEntry} from '../src/bases-model';

describe('film watch history',()=>{
    it('counts one watch without history and ignores invalid dates',()=>{
        expect(watchDates({'Date Completed':'2026-03-17'})).toEqual([{date:'2026-03-17',rewatch:false}]);
        expect(watchDates({'Date Completed':'bad',Rewatches:['2026-02-30','bad']})).toEqual([]);
    });
    it('excludes only the primary mirror, retaining real same-day watches',()=>{
        expect(watchDates({'Date Completed':'2026-03-17',Rewatches:['2026-03-17','2025-04-01','2026-03-17']})).toEqual([
            {date:'2025-04-01',rewatch:false},{date:'2026-03-17',rewatch:true},{date:'2026-03-17',rewatch:true},
        ]);
        expect(watchDates({'Date Completed':'2026-03-17',Rewatches:['2026-03-17','2026-03-17']})).toEqual([
            {date:'2026-03-17',rewatch:false},{date:'2026-03-17',rewatch:true},
        ]);
    });
    it('accepts scalar, month and ISO dates and preserves an unknown first watch',()=>{
        expect(watchDates({'Date Completed':'2026-03-17T12:00:00Z',Rewatches:'2025-04'})).toEqual([{date:'2025-04',rewatch:false},{date:'2026-03-17',rewatch:true}]);
        expect(watchDates({Rewatches:['2026-03-17'],TimesCompleted:2})).toEqual([{date:'2026-03-17',rewatch:true}]);
        expect(watchDates({Finished:'2026-03-17',Watches:['2026-03-17','2025-04-01']},'Finished','Watches')).toHaveLength(2);
    });
    it.each([
        ['2026-03-17','2025-04-01'],
        ['2026-03-17','2025-04-01','2026-03-17'],
    ])('feeds the same events to Home and the configured Watched timeline: %j',(...history)=>{
        const fm={'Date Completed':'2026-03-17',Rewatches:history,Runtime:120};
        const file=createMockApp().addFile('Film.md','');
        const row={file,title:'Film',frontmatter:fm};
        const rows={movie:[row],tv:[],book:[],game:[]} as unknown as HomeRows;
        const entry={file,title:'Film',medium:'movie',properties:fm} as unknown as LibraryBaseEntry;
        const home=finishes(rows),timeline=buildTimelineModel([entry],{dateProperties:{movie:'Date Completed'}}).months.flatMap(m=>m.rows);
        expect(home.map(({date,rewatch})=>({date,rewatch}))).toEqual(timeline.map(({date,rewatch})=>({date,rewatch})));
        expect(new Set(timeline.map(r=>r.key)).size).toBe(history.length);
        const today=new Date(2026,9,30),count=history.length-1;
        expect(yearStats(home,today)[0].count).toBe(count);
        expect(filmHours(home,today)).toBe(count*2);
        expect(monthBars(home,today).find(m=>m.key==='2026-03')?.counts.movie).toBe(count);
    });
});
