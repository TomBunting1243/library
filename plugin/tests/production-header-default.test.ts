import {describe, expect, it} from 'vitest';
import {normalizeSettings} from '../src/settings-model';
import {DEFAULT_SETTINGS} from '../src/settings';

describe('Bug 2: production header on by default', () => {
    it('defaults to on', () => {expect(DEFAULT_SETTINGS.productionHeader).toBe(true);});
    it('an install that never saved it gets the header', () => {expect(normalizeSettings({}).productionHeader).toBe(true);});
    it('respects an older saved false without a marker', () => {
        expect(normalizeSettings({productionHeader: false}).productionHeader).toBe(false);
    });
    it('a false the user chose is respected', () => {
        const settings = normalizeSettings({productionHeader: false, productionHeaderChosen: true});
        expect(settings.productionHeader).toBe(false);
        expect(settings.productionHeaderChosen).toBe(true);
    });
    it('a chosen true stays true', () => {
        expect(normalizeSettings({productionHeader: true, productionHeaderChosen: true}).productionHeader).toBe(true);
    });
});
