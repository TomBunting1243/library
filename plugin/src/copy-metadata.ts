/** Copy plain indexed metadata without duplicating immutable string payloads.
 * Input is the index's structured-cloned data snapshot, never live getters or
 * TFiles. Cycles/aliases and array holes survive. Exotic values retain the
 * platform clone semantics by falling back for the entire graph.
 */
export function copyMetadata<T>(value: T): T {
    const seen = new Map<object, object>();
    const pending: Array<{input: object; output: object}> = [];
    let exotic = false;
    const allocate = (input: unknown): unknown => {
        if (input === null) return input;
        switch (typeof input) { case 'undefined': case 'string': case 'number': case 'boolean': case 'bigint': return input; }
        if (typeof input !== 'object') { exotic = true; return undefined; }
        const prototype = Object.getPrototypeOf(input) as unknown;
        if (!Array.isArray(input) && prototype !== Object.prototype && prototype !== null) { exotic = true; return undefined; }
        const prior = seen.get(input); if (prior) return prior;
        const output: object = Array.isArray(input) ? new Array<unknown>(input.length) : {};
        seen.set(input, output); pending.push({input, output}); return output;
    };
    const copy = allocate(value);
    while (pending.length && !exotic) {
        const {input, output} = pending.pop()!;
        for (const key of Object.keys(input)) {
            const next = allocate((input as Record<string, unknown>)[key]);
            if (exotic) break;
            if (key === '__proto__') Object.defineProperty(output, key, {value: next, enumerable: true, writable: true, configurable: true});
            else (output as Record<string, unknown>)[key] = next;
        }
    }
    return (exotic ? structuredClone(value) : copy) as T;
}
