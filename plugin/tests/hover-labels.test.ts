import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {installObsidianDom} from './obsidian-mock';
import {field} from '../src/kit/field';
import {segmented} from '../src/kit/segmented';

beforeEach(() => installObsidianDom());
afterEach(() => document.body.replaceChildren());

it('keeps accessible names but suppresses duplicate filter hints', () => {
    const signal = new AbortController().signal, onInput = vi.fn();
    const repeated = field(document.body, {name: 'Search', placeholder: 'Search', signal, onInput});
    expect(repeated.getAttribute('aria-label')).toBe('Search');
    expect(repeated.style.getPropertyValue('--no-tooltip')).toBe('true');
    const informative = field(document.body, {name: 'Filter titles', placeholder: 'Type a title', signal, onInput});
    expect(informative.getAttribute('aria-label')).toBe('Filter titles');
    expect(informative.style.getPropertyValue('--no-tooltip')).toBe('');
});

it('suppresses the segment group hover label without changing radio names or keyboard behavior', () => {
    const signal = new AbortController().signal, onChange = vi.fn();
    const group = segmented(document.body, {name: 'View', value: 'list', options: [{value: 'list', label: 'List'}, {value: 'grid', label: 'Posters'}], signal, onChange});
    expect(group.element.getAttribute('aria-label')).toBe('View');
    expect(group.element.style.getPropertyValue('--no-tooltip')).toBe('true');
    const [list, posters] = group.element.querySelectorAll('button');
    expect(list.textContent).toBe('List');
    expect(posters.textContent).toBe('Posters');
    list.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('grid');
    expect(posters.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(posters);
});
