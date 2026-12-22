import type {App} from 'obsidian';
import {GRADES} from './media-lens-schemas';
import {displayGrade} from './display-format';
import {NotePicker, type PickerRow} from './note-picker';
import {undoNotice} from './production-edits';
import type {Episode} from './tv-model';
import {EpisodePicker} from './tv-season-sheets';

type EpisodeChange = {review: true} | {watched: boolean} | {grade: string | null} | {favorite: boolean};

export function chooseEpisodeAction(app: App, season: number, episodes: Episode[],
    aired: (episode: Episode) => boolean, verify: (episode: Episode) => Promise<void>,
    save: (episode: Episode, change: EpisodeChange) => Promise<unknown>) {
    const items = episodes.map(ep => ({...ep, code: `S${season} E${ep.n}`}));
    const byNumber = new Map(episodes.map(ep => [ep.n, ep]));
    const choose = (ep: Episode, next: () => unknown) => {
        void verify(ep).then(next).catch((error: unknown) => {
            const message = error instanceof Error ? error.message : 'Couldn’t update that episode';
            undoNotice(/\bchanged\b|closed|no longer available/iu.test(message) ? 'The TV episode changed · reopen Page actions' : message);
        });
    };
    new EpisodePicker(app, items, item => aired(byNumber.get(item.n)!), item => {
        const ep = byNumber.get(item.n)!;
        const title = item.code + ' · ' + ep.title;
        choose(ep, () => {
            const rows: PickerRow[] = [];
            if (aired(ep)) rows.push({value:'watch', label:ep.watched ? 'Mark unwatched' : 'Mark watched', on:false});
            if (aired(ep) || ep.grade) rows.push({value:'grade', label:'Grade…', on:false});
            if (aired(ep)) rows.push({value:'review', label:'Review…', on:false});
            rows.push({value:'favorite', label:ep.favorite ? 'Remove from favourites' : 'Add to favourites', on:false});
            new NotePicker(app, title, rows, row => choose(ep, () => {
                if (!rows.includes(row)) return;
                if (row.value === 'review') return save(ep, {review:true});
                if (row.value === 'watch') return save(ep, {watched:!ep.watched});
                if (row.value === 'favorite') return save(ep, {favorite:!ep.favorite});
                if (row.value !== 'grade') return;
                const grades: PickerRow[] = GRADES.map(value => ({value, label:displayGrade(value), on:ep.grade === value}));
                if (ep.grade) grades.push({value:undefined, label:'Clear grade', on:false});
                new NotePicker(app, 'Grade ' + title, grades, grade =>
                    choose(ep, () => grades.includes(grade) && save(ep, {grade:grade.value ?? null}))).open();
            })).open();
        });
    }, 'Choose an episode').open();
}
