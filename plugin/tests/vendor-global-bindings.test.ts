import {expect, it} from 'vitest';
import theaters from '../vendor/add-media/MovieTheaterUtils.js';

it('can load theater search and creation without constructing the retired modal', () => {
    const services = theaters({}, {obsidian: {}, user: {}}, undefined);
    expect(services.searchTheaters).toBeTypeOf('function');
    expect(services.createOrUpdateTheaterNote).toBeTypeOf('function');
    expect(services).not.toHaveProperty('syncMovieTheaterCounts');
    expect(services).not.toHaveProperty('planMovieTheaterCounts');
    expect(services).not.toHaveProperty('promptToCreateTheater');
});
