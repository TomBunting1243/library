import type {TemplaterCompat} from '../src/templater-compat';
import type {createProviders} from '../src/providers';

/** Fakes supply only the provider methods under test. No ambient provider lookup. */
export function bindTestProviders(compat: TemplaterCompat, read: () => unknown) {
    compat.bindAddProviders(() => read() as ReturnType<typeof createProviders> | undefined);
}
