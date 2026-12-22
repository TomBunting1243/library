import {expect,it,vi} from 'vitest';
import {restoreReferenceBytes} from '../src/reference-undo';

it('restores exact bytes only inside the atomic callback, and says why when it cannot',async()=>{
 const file={path:'Areas/People/Ann.md'};let text='after';
 const read=vi.fn(),modify=vi.fn(),process=vi.fn(async(_:unknown,edit:(s:string)=>string)=>{text=edit(text);return text;});
 const app={vault:{getFileByPath:()=>file,read,modify,process}};
 await restoreReferenceBytes(app as never,file as never,'before','after');
 expect(text).toBe('before');expect(read).not.toHaveBeenCalled();expect(modify).not.toHaveBeenCalled();
 text='after';process.mockImplementationOnce(async(_,edit)=>{text='later edit';text=edit(text);return text;});
 await expect(restoreReferenceBytes(app as never,file as never,'before','after')).rejects.toThrow('Can’t undo, the note changed');expect(text).toBe('later edit');
});
it('preserves an identical-byte replacement, including replacement while waiting for the lock',async()=>{
 const original={path:'Areas/People/Ann.md'},replacement={...original};let current=original,text='after';
 const process=vi.fn(async(_:unknown,edit:(s:string)=>string)=>{current=replacement;text=edit(text);return text;});
 const app={vault:{getFileByPath:()=>current,process}};
 await expect(restoreReferenceBytes(app as never,original as never,'before','after')).rejects.toThrow('Can’t undo, the note changed');expect(text).toBe('after');
 process.mockClear();await expect(restoreReferenceBytes(app as never,original as never,'before','after')).rejects.toThrow('Can’t undo, the note changed');expect(process).not.toHaveBeenCalled();
});
