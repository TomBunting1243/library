import {ProviderError, type ProviderName} from './transport';
import type {Json} from './types';
export function input(provider: ProviderName, value: string, max = 500): string {if (typeof value !== 'string' || !value.trim() || value.length > max || [...value].some(char => char.charCodeAt(0) < 32)) throw new ProviderError(provider,'input'); return value.trim();}
export function positive(provider: ProviderName, value: number, max = Number.MAX_SAFE_INTEGER, minimum = 1): number {if (!Number.isInteger(value) || value < minimum || value > max) throw new ProviderError(provider,'input'); return value;}
export function object(provider: ProviderName, value: unknown): {[key: string]: Json} {if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ProviderError(provider,'payload'); return value as {[key: string]: Json};}
export function rows(provider: ProviderName, value: Json | undefined): Json[] {if (!Array.isArray(value)) throw new ProviderError(provider,'payload'); return value;}
export function address(base: string, params: Record<string, string | number | boolean | undefined>): string {const url = new URL(base); for (const [name,value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(name,String(value)); return url.href;}
