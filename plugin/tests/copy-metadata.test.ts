import {expect,it} from 'vitest';
import {copyMetadata} from '../src/copy-metadata';
it('preserves plain graph aliases, cycles, own proto keys and sparse arrays without leaking objects',()=>{
 const shared={items:['original']},sparse=new Array(3);sparse[2]=shared;
 const original:Record<string,unknown>={first:shared,second:shared,sparse};original.self=original;
 Object.defineProperty(original,'__proto__',{value:{safe:true},enumerable:true});
 const copy=copyMetadata(original);expect(copy).toEqual(structuredClone(original));expect(copy.self).toBe(copy);expect(copy.first).toBe(copy.second);
 expect(0 in (copy.sparse as unknown[])).toBe(false);expect(copy.first).not.toBe(shared);(copy.first as typeof shared).items.push('changed');expect(shared.items).toEqual(['original']);expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
});
it('uses platform semantics for exotic graphs and preserves aliases across them',()=>{
 const shared={value:1},date=new Date('2026-01-01'),input={shared,date,map:new Map([['shared',shared]]),bytes:new Uint8Array([1,2])};
 const copy=copyMetadata(input);expect(copy).toEqual(structuredClone(input));expect(copy.map.get('shared')).toBe(copy.shared);expect(copy.date).not.toBe(date);copy.bytes[0]=9;expect(input.bytes[0]).toBe(1);
 expect(()=>copyMetadata({bad:Symbol('unsupported')})).toThrow();
});
