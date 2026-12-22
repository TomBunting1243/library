import {expect, it} from 'vitest';
import {DEFAULT_SETTINGS} from '../src/settings';
import {editSettingsDocument, normalizeSettings, persistedSettings, settingsDocumentText} from '../src/settings-model';

it('offers Wishlist only after an explicit opt-in in this vault', () => {
    expect(DEFAULT_SETTINGS.wishlistEnabled).toBe(false);
    for (const value of [null, {}, Object.create({wishlistEnabled: true}), {wishlistEnabled: 'true'}, {wishlistEnabled: 1}, {wishlistEnabled: false}]) {
        const settings = normalizeSettings(value);
        expect(settings.wishlistEnabled).toBe(false);
        expect(persistedSettings(settings)).not.toHaveProperty('wishlistEnabled');
    }
    const enabled = normalizeSettings({wishlistEnabled: true});
    expect(enabled.wishlistEnabled).toBe(true);
    expect(persistedSettings(enabled).wishlistEnabled).toBe(true);
    expect(normalizeSettings({}).wishlistEnabled).toBe(false);
});

it('leaves the original Wishlist field intact through unrelated sparse changes', () => {
    for (const raw of [{}, {wishlistEnabled: false}, {wishlistEnabled: true}, {wishlistEnabled: 'future'}]) {
        const previous = normalizeSettings(raw);
        const next = editSettingsDocument(raw, previous, {...previous, hoverCards: false});
        expect(JSON.parse(settingsDocumentText(next))).toStrictEqual({...raw, hoverCards: false});
    }
});
