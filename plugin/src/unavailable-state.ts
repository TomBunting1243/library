import {setIcon} from 'obsidian';

/** Local, read-only failure state for a Library section whose host refused readiness. */
export function renderLibraryUnavailable(host: HTMLElement, focused = false): HTMLElement {
    host.replaceChildren();
    const region = host.createDiv({cls: 'library-unavailable', attr: {'aria-busy': 'false'}});
    const icon = region.createSpan({cls: 'library-unavailable-icon'});
    setIcon(icon, 'library'); icon.setAttribute('aria-hidden', 'true');
    region.createEl('h3', {text: 'Library is unavailable'});
    region.createEl('p', {text: 'Let Obsidian Sync finish, then fully close and reopen Obsidian.'});
    region.tabIndex = -1;
    if (focused) region.focus({preventScroll: true});
    return region;
}
