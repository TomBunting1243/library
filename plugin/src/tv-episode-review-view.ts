import {Notice, type Component, type TFile} from 'obsidian';
import {button} from './kit/button';
import {bindOwnedRoot} from './mobile-sheet';
import type LibraryPlugin from './main';
import {TvProductionBridge} from './production-bridge-tv';

type ReviewHost = Pick<LibraryPlugin, 'app' | 'api' | 'runtimeReady' | 'disposed' | 'productionBridge'>;

export function mountTvEpisodeReview(root: HTMLElement, season: TFile, scope: Component, input: unknown, plugin: ReviewHost): void {
    const n = input && typeof input === 'object' && 'episodeNumber' in input ? input.episodeNumber : undefined;
    const {app, api, productionBridge: bridge} = plugin;
    const path = season.path;
    const bound = bridge instanceof TvProductionBridge && bridge.bindSeasonReview(season);
    if (
        typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0 ||
        !bound || api?.pages.kindOf(season) !== 'tv-season' ||
        !(bridge instanceof TvProductionBridge)
    ) {
        root.createEl('p', {text: 'Episode review is unavailable.'});
        return;
    }

    const controller = new AbortController();
    scope.register(() => controller.abort());
    const owned = () => !controller.signal.aborted && !plugin.disposed && plugin.runtimeReady &&
        plugin.api === api && plugin.productionBridge === bridge && root.isConnected && root.contains(control);
    const currentSeason = () => season.path === path && app.vault.getFileByPath(path) === season &&
        app.workspace.getActiveFile() === season && api.pages.kindOf(season) === 'tv-season';

    const review = async () => {
        if (!owned() || control.disabled) return;
        if (!currentSeason()) {
            new Notice('Open this season note to review its episode.');
            return;
        }
        control.disabled = true;
        try {
            bound.check();
            const episode = (await api.pages.episodesOf(season)).find(entry => entry.n === n);
            if (!owned() || !currentSeason()) return;
            bound.check();
            if (episode) {
                if (bound.scoped) await bridge.reviewEpisode(season, episode, bound.check, () => owned() && currentSeason());
                else await bridge.reviewEpisode(season, episode);
            }
            else new Notice('This episode isn’t in its season’s guide.');
        } catch {
            if (owned() && currentSeason()) new Notice('Couldn’t open the episode review.');
        } finally {
            if (owned()) control.disabled = false;
        }
    };
    const control = button(root, {kind: 'secondary', label: 'Rate & review', signal: controller.signal, onClick: () => {void review();}});
    control.addClass('library-tv-episode-review');
    const release = bindOwnedRoot(app, control);
    if (release) scope.register(release);
}
