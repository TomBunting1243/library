import {expect, it} from 'vitest';
import {statusPatch} from '../src/status-change-core';
import {prepareCreationSync, type CreationRequest} from '../src/media-creation-core';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {updateBookProgress} from '../src/media-add-writer-core';
import {applyMovieLog} from '../src/movie-writer';
const today = '2026-11-10';
const common = {today, status: 'Index'};
const finish = {date: today, grade: ''};
const requests: CreationRequest[] = [
    {...common, medium: 'book', metadata: {id: 'fixture', title: 'Book', authors: []}, finish},
    {...common, medium: 'game', metadata: {id: 11, name: 'Game'}, finish},
    {...common, medium: 'movie', metadata: {id: 12, title: 'Film'}},
];
it.each(requests)('creates $medium without personal taxonomy', request => {
    const doc = prepareCreationSync(request, 'production');
    expect(splitMediaFrontmatter(doc.content).fm).not.toHaveProperty('tags');
});
it('preserves personal fields and tags on first watch', () => {
    const text = '---\nType: movie\nstatus: Queue\ntags: [Status/Loaned, Status/Queue, personal]\naliases: [Other]\n---\n';
    const after = applyMovieLog(text, {date: today, rating: '', viewingMode: 'Plex', theater: [], reviewText: '', viewingNotes: '', favorite: false}, {rewatch: false, today});
    expect(splitMediaFrontmatter(after).fm).toMatchObject({status: 'Completed', tags: ['Status/Loaned', 'Status/Completed', 'personal'], aliases: ['Other']});
});
it('preserves personal fields and tags when only alternate property names exist', () => {
    const extra = 'rating: private\ntitle: Other\npageCount: 300\ntags: [Status/Loaned]\n';
    const text = '---\nType: book\nstatus: Reading\n'+extra+'---\n';
    const after = updateBookProgress(text, {page: 10, date: today}, today);
    expect(after).toContain(extra);
    expect(splitMediaFrontmatter(after).fm.status).toBe('Reading');
});
it('preserves personal fields and tags on shared status changes', () => {
    const fm = {Type:'book',Status:'Reading',tags:['Status/Loaned','Status/Reading','Status/Personal','Shelf']};
    expect(statusPatch(fm,'Queue').tags).toEqual(['Status/Loaned','Status/Queue','Status/Personal','Shelf']);
    expect(statusPatch({...fm,Status:'Loaned'},'Queue')).not.toHaveProperty('tags');
    expect(() => statusPatch({...fm,status:'Personal'}, 'Queue')).toThrow();
});
