export type FolioAppearance = 'apple' | 'obsidian';
export type FolioAppearanceParticipant = 'jack-library' | 'folio-views';

type Release = () => void;
type Listener = (value: FolioAppearance) => void;

export interface FolioAppearanceConnection {
    current(): FolioAppearance;
    set(value: FolioAppearance): void;
    bind(element: Element): Release;
    subscribe(listener: Listener): Release;
    dispose(): void;
}

interface RootBinding {
    element: Element;
    previous: string | null;
    applied?: FolioAppearance;
    release: Release;
}

interface AppearanceState {
    value: FolioAppearance;
    explicit: boolean;
    connections: number;
    roots: Set<RootBinding>;
    listeners: Set<Listener>;
    pending: FolioAppearance[];
    publishing: boolean;
}

interface Registry {
    readonly version: 1;
    readonly hosts: WeakMap<object, AppearanceState>;
    readonly owners: WeakMap<Element, RootBinding>;
}

const slot = Symbol.for('folio.appearance.v1');
const attribute = 'data-folio-appearance';
const noop = () => {};
const makeRegistry = (): Registry => Object.freeze({version: 1, hosts: new WeakMap(), owners: new WeakMap()});
const localRegistry = makeRegistry();

function getRegistry(): Registry {
    // Anchor to the plugin renderer, even when its bound elements belong to popouts.
    if (typeof window === 'undefined') return localRegistry;
    const realm = window.globalThis;
    try {
        const descriptor = Object.getOwnPropertyDescriptor(realm, slot);
        if (descriptor) {
            const existing: unknown = descriptor.value;
            if (existing && typeof existing === 'object'
                && 'version' in existing && existing.version === 1
                && 'hosts' in existing && existing.hosts instanceof WeakMap
                && 'owners' in existing && existing.owners instanceof WeakMap) {
                return existing as Registry;
            }
        } else if (Reflect.defineProperty(realm, slot, {value: localRegistry, configurable: true, enumerable: false})) {
            return localRegistry;
        }
    } catch {
        // A conflicting descriptor cannot prevent this copy from operating by itself.
    }
    return localRegistry;
}

function validate(value: FolioAppearance): void {
    if (value !== 'apple' && value !== 'obsidian') throw new TypeError('Unknown Folio appearance');
}

function paint(registry: Registry, binding: RootBinding, value: FolioAppearance): void {
    const {element} = binding;
    if (registry.owners.get(element) !== binding) return;
    const current = element.getAttribute(attribute);
    // An outside change becomes the new preimage if a subsequent switch takes ownership again.
    if (binding.applied !== undefined && current !== binding.applied) binding.previous = current;
    binding.applied = value;
    if (current !== value) element.setAttribute(attribute, value);
}

function publish(registry: Registry, state: AppearanceState, value: FolioAppearance): void {
    state.pending.push(value);
    if (state.publishing) return;
    state.publishing = true;
    try {
        // Reentrant changes run after every still-enrolled observer has seen the current value.
        let next: FolioAppearance | undefined;
        while ((next = state.pending.shift()) !== undefined) {
            if (state.value === next) continue;
            state.value = next;
            const listeners = [...state.listeners];
            for (const root of [...state.roots]) paint(registry, root, next);
            for (const listener of listeners) {
                if (!state.listeners.has(listener)) continue;
                try { listener(next); }
                catch { /* A product's observer cannot prevent publication to the other product. */ }
            }
        }
    } finally {
        state.publishing = false;
    }
}

export function connectFolioAppearance(
    host: object,
    participant: FolioAppearanceParticipant,
    initial?: FolioAppearance,
): FolioAppearanceConnection {
    if (participant !== 'jack-library' && participant !== 'folio-views') throw new TypeError('Unknown Folio participant');
    if (initial !== undefined) validate(initial);

    const registry = getRegistry();
    let shared = registry.hosts.get(host);
    if (!shared) {
        shared = {
            value: 'obsidian', explicit: false, connections: 0,
            roots: new Set(), listeners: new Set(), pending: [], publishing: false,
        };
        registry.hosts.set(host, shared);
    }
    const state = shared;
    state.connections++;
    if (!state.explicit && initial !== undefined) {
        state.explicit = true;
        publish(registry, state, initial);
    } else if (!state.explicit && participant === 'jack-library' && initial === undefined && state.value === 'apple') {
        // Older FolioViews versions can create the shared registry first with an implicit Apple theme.
        publish(registry, state, 'obsidian');
    }

    const releases = new Set<Release>();
    let disposedAt: FolioAppearance | undefined;
    const track = (cleanup: Release): Release => {
        const release = () => {
            if (releases.delete(release)) cleanup();
        };
        releases.add(release);
        return release;
    };

    return {
        current: () => disposedAt ?? state.value,
        set(value) {
            validate(value);
            if (disposedAt !== undefined) return;
            state.explicit = true;
            publish(registry, state, value);
        },
        bind(element) {
            if (disposedAt !== undefined || element === host || element.localName === 'body'
                || element === element.ownerDocument.documentElement) return noop;

            const previousBinding = registry.owners.get(element);
            const current = element.getAttribute(attribute);
            const previous = previousBinding && previousBinding.applied === current ? previousBinding.previous : current;
            const binding: RootBinding = {
                element, previous,
                release: track(() => {
                    state.roots.delete(binding);
                    if (registry.owners.get(element) !== binding) return;
                    registry.owners.delete(element);
                    if (element.getAttribute(attribute) !== binding.applied) return;
                    if (binding.previous === null) element.removeAttribute(attribute);
                    else if (binding.previous !== binding.applied) element.setAttribute(attribute, binding.previous);
                }),
            };
            registry.owners.set(element, binding);
            state.roots.add(binding);
            previousBinding?.release();
            paint(registry, binding, state.value);
            return binding.release;
        },
        subscribe(listener) {
            if (disposedAt !== undefined) return noop;
            const notify: Listener = value => {
                if (disposedAt === undefined) listener(value);
            };
            state.listeners.add(notify);
            return track(() => { state.listeners.delete(notify); });
        },
        dispose() {
            if (disposedAt !== undefined) return;
            disposedAt = state.value;
            state.connections--;
            if (!state.connections) registry.hosts.delete(host);
            // Attribute restoration can call back into the protocol. This connection is already inert.
            for (const release of releases) release();
        },
    };
}
