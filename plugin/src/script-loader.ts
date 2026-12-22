/** The compatibility registry accepts functions supplied by the plugin bundle. */
export type UserScriptFunction = (...args: unknown[]) => unknown;
export type UserScriptExport = UserScriptFunction | Record<string, UserScriptFunction>;
export type UserScriptRegistry = Record<string, UserScriptExport>;
