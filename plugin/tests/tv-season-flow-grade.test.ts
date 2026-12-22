import {expect,it,vi} from 'vitest';
import {createMockApp,installObsidianDom} from './obsidian-mock';
import {bindDocumentDefaults} from '../src/document-defaults';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {ProductionEdits} from '../src/production-edits';
import {TvProductionBridge} from '../src/production-bridge-tv';
import {SeasonFlowSheet,type SeasonFlowOptions} from '../src/tv-season-sheets';

it('Season Flow updates the actual lowercase Episode grade; stale choices and the Season guide remain untouched',async()=>{
    installObsidianDom();
    const h=createMockApp(), root='Library/TV/';
    const original='\uFEFF---\r\nCode: S01E01\r\nrating: B\r\nCompleted: true\r\n---\r\n## Review\r\n\r\nMy [[review]].  \r\n';
    const guide='---\nShow: "[[Show]]"\nSeason: 1\nStatus: Completed\nep-1-rating: D\n---\n# Guide\n';
    const episodePath=h.addFile(root+'Episode.md',original).path, guidePath=h.addFile(root+'Show (Season 1).md',guide).path;
    const episode=h.app.vault.getFileByPath(episodePath)!, season=h.app.vault.getFileByPath(guidePath)!;
    const bytes=()=>h.texts.get(episodePath)!;
    h.raw.metadataCache.getFileCache=file=>({frontmatter:splitMediaFrontmatter(h.texts.get(file.path)!).fm});
    bindDocumentDefaults(h.app,()=>undefined,()=>true);
    const notice=vi.fn(),bridge=new TvProductionBridge({app:h.app,edits:new ProductionEdits(h.app,notice),
        kindOf:()=> 'tv-season',showOf:()=>null,seasonNumber:()=>1,isAired:()=>true,
        episodesOf:()=>[{n:1,note:episode,code:'S01E01',title:'Pilot',watched:true,grade:splitMediaFrontmatter(bytes()).fm.rating}],
    } as never);
    let options!: SeasonFlowOptions;
    const modal=vi.spyOn(SeasonFlowSheet.prototype,'open').mockImplementation(function(this:SeasonFlowSheet){options=(this as unknown as {options:SeasonFlowOptions}).options;});
    try {
        const pending=bridge.actions({} as never,season).tv('season-finish',season);
        const rows=await options.episodes(season);expect(rows[0].grade).toBe('B');
        await options.rate(season,1,'A-',()=>true,'B');
        const graded=bytes();expect(graded).toContain('rating: A-\r\n');expect(graded).toContain('**A-** <!-- library-grade:v1 -->');
        expect(splitMediaFrontmatter(graded).fm).not.toHaveProperty('Rating');
        await expect(options.rate(season,1,undefined,()=>true,'B')).rejects.toThrow(/changed/iu);
        expect(bytes()).toBe(graded);
        await notice.mock.calls[0][1]();expect(bytes()).toBe(original);
        await options.rate(season,1,'A-',()=>true,'B');
        await options.rate(season,1,undefined,()=>true,'A-');
        expect(splitMediaFrontmatter(bytes()).body).toBe(splitMediaFrontmatter(original).body);
        expect(splitMediaFrontmatter(bytes()).fm).not.toHaveProperty('rating');
        await notice.mock.calls[2][1]();expect(bytes()).toBe(graded);
        expect(h.texts.get(guidePath)).toBe(guide);
        options.done(null);await pending;
    } finally {modal.mockRestore();}
});
