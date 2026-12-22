import type {TFile} from 'obsidian';

const latestAction = new WeakMap<TFile, WeakMap<TFile, symbol>>();

/** A write offer supersedes older Undo even when the write's acknowledgement is lost. */
export function playlistMembershipAction(playlist: TFile, title: TFile) {
    const actions = latestAction.get(playlist) ?? new WeakMap<TFile, symbol>();
    latestAction.set(playlist, actions);
    const reviewed = actions.get(title), generation = Symbol();
    return {
        unchanged: () => actions.get(title) === reviewed,
        claim: () => {actions.set(title, generation);},
        owns: () => actions.get(title) === generation,
    };
}
