import {describe,it,expect} from 'vitest';
import {displayDate,displayGrade,plainQuickNote,gradeOffered} from '../src/display-format';
describe('shared display formatting',()=>{
 it('formats all twelve months without locale variability and optionally omits the year',()=>{for(const [i,m] of ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].entries())expect(displayDate(`2026-${String(i+1).padStart(2,'0')}-21`)).toBe(`21 ${m} 2026`);expect(displayDate('2026-09-20',false)).toBe('20 Sep');});
 it('refuses unknown and impossible dates, retains leap days',()=>{for(const x of ['',null,undefined,'2026-02-30','2026-13-01','today'])expect(displayDate(x)).toBe('');expect(displayDate('2024-02-29')).toBe('29 Feb 2024');});
 it('keeps stored grades unchanged and uses typographic minus only for display',()=>{const stored='A-';expect(displayGrade(stored)).toBe('A−');expect(stored).toBe('A-');expect(displayGrade('B+')).toBe('B+');});
 it('preserves note prose while displaying links and removing emphasis, with bounded blank runs',()=>{expect(plainQuickNote('**Love** [[Movies/Heat|the diner]] and _sound_.\n\n\nNext ==time==.')).toBe('Love the diner and sound.\n\nNext time.');expect(plainQuickNote(null)).toBe('');expect(plainQuickNote('A_B and x = y, ~roughly~')).toBe('A_B and x = y, ~roughly~');});
});

describe('grade eligibility',()=>{
 it.each(['movie','tv-show','tv-season','book','game'])('offers %s only when completed or already graded',kind=>{
  expect(gradeOffered(kind,'Backlog','',{})).toBe(false);
  expect(gradeOffered(kind,'Completed','',{})).toBe(true);
  expect(gradeOffered(kind,'Backlog','B+',{})).toBe(true);
 });
 it.each(['podcast-show','youtube-channel'])('keeps %s eligible without Completed',kind=>expect(gradeOffered(kind,'Lapsed','',{})).toBe(true));
 it('offers watched episodes by date or boolean, without treating a false string as true',()=>{
  expect(gradeOffered('tv-episode','','',{})).toBe(false);
  expect(gradeOffered('tv-episode','','',{'Date Watched':'2026-10-31'})).toBe(true);
  expect(gradeOffered('tv-episode','','',{Completed:true})).toBe(true);
  expect(gradeOffered('tv-episode','','',{Completed:'false'})).toBe(false);
 });
});
