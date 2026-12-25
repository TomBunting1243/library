import type {TFile} from 'obsidian';
import type {HeaderActions} from './page-header';
import {stringValue} from './lens';
import {factAgeWords} from './fact-age';

export interface PageItem {
    id: string;
    label: string;
    icon: string;
    run: () => unknown;
    warning?: boolean;
}
interface PageOptions {
    file: TFile;
    kind: string;
    status: string;
    fm: Record<string, unknown>;
    actions: HeaderActions;
    current: () => boolean;
    downloadPoster?: () => Promise<void>;
    art?: (role: 'poster' | 'banner') => unknown;
    stills?: string;
    jump?: (heading: string) => unknown;
    reread: boolean;
    primary?: string;
    seasonDone?: boolean;
    /** Palette TV operations are individually bound at open time. */
    picker?: boolean;
    /** Only writable Game headers offer the chooser in More. */
    gameScreenshots?: boolean;
    tv?: (action: string) => (() => Promise<unknown>) | null;
}
export const mediaPage = (kind: string) => ['movie','game','book','tv-show','tv-season','tv-episode'].includes(kind);

/** More and the keyboard picker share the same ordering and bridge operations.
 * Each renderer supplies its own navigation, lifetime and mounted-view context. */
export function pageGroups(options: PageOptions): PageItem[][] {
    const {file,kind,status,fm,actions,current,art,stills,jump,primary,tv} = options;
    const can = (name: string) => !actions.supports || actions.supports(name,kind);
    const runs: PageItem[] = [], history: PageItem[] = [], images: PageItem[] = [];
    if (!options.picker && kind === 'tv-show' && actions.supports?.('playlist', kind))
        runs.push({id:'note-add-to-playlist',label:'Add to playlist…',icon:'list-plus',run:()=>actions.addToPlaylist(file)});
    const play = actions.playthrough;
    if (kind === 'game' && status === 'In Progress' && play && can('playthrough')) {
        for (const [action,label,icon] of [
            ['finish','Finish playthrough…','check-circle'], ['dates','Edit playthrough dates…','calendar'],
            ['abandon','Abandon playthrough…','x-circle'], ['discard','Discard playthrough…','trash-2']
        ] as const) runs.push({id: action,label,icon,warning: action === 'discard',run: () => play(file,action)});
    }
    if (options.reread && status === 'Completed' && can('note:finish'))
        history.push({id:'edit-finish',label:'Edit finish…',icon:'calendar',run:()=>actions.noteControls(file,'finish')});
    function television(group: PageItem[], action: string, label: string, icon: string) {
        const run = tv ? tv(action === 'review-pick' ? 'review' : action)
            : can('tv:'+action) ? () => actions.tv(action,file,...(action.startsWith('review') || action === 'episode-actions' ? [current] : [])) : null;
        if (run) group.push({id:action,label,icon,run});
    }
    if (actions.supports || tv) {
        if (kind === 'tv-season') {
            television(history,'review-pick','Review episode…','notebook-pen');
            television(history,'episode-actions','Episode actions…','list');
            if (primary !== 'Mark season watched…' && !options.seasonDone && !(options.picker && status === 'Completed'))
                television(history,'season-watched','Mark season watched…','check-check');
        }
        if (kind === 'tv-show' && !/^Review (?:next episode|S\d+ E\d+)…$/u.test(primary ?? ''))
            television(history,'review-next','Review next episode…','notebook-pen');
        if (kind === 'tv-season' || kind === 'tv-show') television(history,'dates','Edit dates…','calendar');
    }
    if (options.downloadPoster) images.push({id:'download-poster',label:'Download current poster',icon:'download',run:options.downloadPoster});
    if (art) {
        images.push({id:'poster',label:'Change poster…',icon:'image',run:()=>art('poster')});
        if (kind === 'movie' || kind === 'tv-show') images.push({id:'banner',label:'Change banner…',icon:'image',run:()=>art('banner')});
    }
    const gameScreenshots = kind === 'game' && (options.picker || options.gameScreenshots)
        && /^\d+$/u.test(stringValue(fm['IGDB ID'] ?? '').trim());
    if ((gameScreenshots || (options.picker && kind === 'movie')) && actions.stills && can('stills'))
        images.push({id:'choose-stills',label:kind==='game'?'Choose screenshots…':'Browse stills…',icon:'images',run:()=>actions.stills!(file)});
    if (kind === 'tv-show' || kind === 'tv-season')
        television(images,kind==='tv-show'?'update-series':'update-season',(kind==='tv-show'?'Update series…':'Update season…')+factAgeWords(kind,fm),'refresh-cw');
    if (['movie','game','book'].includes(kind) && actions.updateInfo && can('update-info'))
        images.push({id:'note-update-info',label:'Update info…'+factAgeWords(kind,fm),icon:'refresh-cw',run:()=>actions.updateInfo!(file)});
    if (stills && kind !== 'game' && jump) images.push({id:'stills',label:stills,icon:'image',run:()=>jump(stills)});
    if (kind === 'tv-season') television(images,'season-abandoned','Mark season abandoned','circle-slash');
    return [runs,history,images];
}
