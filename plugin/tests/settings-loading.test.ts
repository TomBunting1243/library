import {afterEach,expect,it,vi} from 'vitest';
import {createMockApp,installObsidianDom} from './obsidian-mock';
import {LibrarySettingTab} from '../src/settings';

const loader = vi.hoisted(() => ({chunkNow:vi.fn(),loadChunk:vi.fn()}));
vi.mock('../src/module-loader',()=>loader);
afterEach(()=>{vi.unstubAllGlobals();vi.resetAllMocks();});

it.each(['cold','hot','refresh'])('reports %s load failure without diagnostics and permits retry',async mode=>{
    installObsidianDom();
    const host = createMockApp();
    const tab = new LibrarySettingTab(host.app,{} as never);
    vi.stubGlobal('DecompressionStream',mode==='cold'?undefined:class {});
    const broken = () => {throw Error('private diagnostics');};
    class SettingsPanel {
        display(){if (mode==='hot') broken();}
        refresh(){broken();}
        hide(){}
    }
    if(mode==='cold') loader.loadChunk.mockRejectedValue(new Error('private diagnostics'));
    else loader.chunkNow.mockReturnValue({SettingsPanel});
    tab.display();
    if(mode==='refresh') tab.refresh();
    await vi.waitFor(()=>expect(tab.containerEl.textContent).toBe(mode==='cold'
        ? 'This version of Obsidian can’t load Library settings. Update Obsidian and try again.'
        : 'Library settings couldn’t load. Close and reopen Settings to try again.'));
    tab.hide();
    loader.chunkNow.mockReturnValue({SettingsPanel:class {display(){tab.containerEl.setText('Recovered');}}});
    tab.display();
    expect(tab.containerEl.textContent).toBe('Recovered');
});
