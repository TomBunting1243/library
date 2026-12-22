import {afterEach,describe,expect,it,vi} from 'vitest';
import {attachHubKeys} from '../src/hub-keys-view';
import type {HubSelection} from '../src/hub-selection';

afterEach(()=>{document.body.replaceChildren();document.body.className='';});
describe('hub keyboard integration',()=>{
 it('starts selection with Shift-arrow and opens the sheet with S',()=>{
  const root=document.createElement('div'),scroll=document.createElement('div'),row=document.createElement('div');scroll.className='library-bases-scroll';root.append(scroll);scroll.append(row);document.body.append(root);
  const nodes=['a','b'].map(path=>{const card=document.createElement('a');card.className='library-poster';card.href='#';card.dataset.path=path;row.append(card);return card;});
  const chosen=new Set<string>(),selection={get size(){return chosen.size;},get active(){return chosen.size>0;},toggle(path:string){chosen.add(path);},extend(path:string,order:string[]){for(const item of order.slice(0,order.indexOf(path)+1))chosen.add(item);},clear(){chosen.clear();}} as unknown as HubSelection;
  const sheet=vi.fn(),keys=attachHubKeys(root,{layout:()=>[['a','b']],order:()=>['a','b'],node:path=>nodes.find(node=>node.dataset.path===path)??null,reveal:()=>{},open:()=>{},sheet,selection:()=>selection,canSelect:()=>true,stopKey:()=>''});
  nodes[0].focus();nodes[0].dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',shiftKey:true,bubbles:true,cancelable:true}));
  expect([...chosen]).toEqual(['a','b']);expect(document.activeElement).toBe(nodes[1]);
  selection.overlayOwnsEscape=()=>true;
  nodes[1].dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  expect([...chosen]).toEqual(['a','b']);delete selection.overlayOwnsEscape;
  const editor=vi.fn((event:KeyboardEvent)=>{if(!event.defaultPrevented)throw new Error('Key reached editor');});document.body.addEventListener('keydown',editor);const escape=new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});nodes[1].dispatchEvent(escape);expect(escape.defaultPrevented).toBe(true);expect(editor).not.toHaveBeenCalled();expect(chosen.size).toBe(0);expect(document.activeElement).toBe(nodes[1]);
  nodes[1].dispatchEvent(new KeyboardEvent('keydown',{key:'s',bubbles:true,cancelable:true}));expect(sheet).toHaveBeenCalledWith('b','status',expect.any(Function));expect(document.activeElement).toBe(nodes[1]);document.body.removeEventListener('keydown',editor);keys.dispose();
 });
});
