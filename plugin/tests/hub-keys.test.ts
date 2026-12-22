import {describe,it,expect} from 'vitest';
import {hubKeyOf,nextCard} from '../src/hub-keys';

describe('hub keyboard navigation',()=>{
 const layout=[['a','b','c'],['d','e','f'],['g','h']];
 it('moves across rows and clamps vertical movement and edges',()=>{
  expect(nextCard(layout,'c','right')).toBe('d');expect(nextCard(layout,'d','left')).toBe('c');
  expect(nextCard(layout,'f','down')).toBe('h');expect(nextCard(layout,'h','up')).toBe('e');
  expect(nextCard(layout,'a','left')).toBe('a');expect(nextCard(layout,'a','up')).toBe('a');expect(nextCard(layout,'h','right')).toBe('h');expect(nextCard(layout,'h','down')).toBe('h');
  expect(nextCard(layout,'e','home')).toBe('d');expect(nextCard(layout,'e','end')).toBe('f');expect(nextCard(layout,'e','first')).toBe('a');expect(nextCard(layout,'e','last')).toBe('h');
 });
 it('skips headings represented by empty rows and handles small and unknown layouts',()=>{
  expect(nextCard([['a'],[],['b']],'a','down')).toBe('b');expect(nextCard([['a']],'a','end')).toBe('a');expect(nextCard([['a','b']],'b','up')).toBe('b');expect(nextCard(layout,'missing','first')).toBe('missing');expect(nextCard([],'missing','down')).toBe('missing');
 });
 const event=(key:string,mods:Partial<KeyboardEvent>={})=>({key,metaKey:false,ctrlKey:false,altKey:false,shiftKey:false,...mods});
 it('maps keys and rejects unrelated modifiers',()=>{
  for(const [key,move] of [['ArrowLeft','left'],['ArrowRight','right'],['ArrowUp','up'],['ArrowDown','down'],['Home','home'],['End','end']] as const)expect(hubKeyOf(event(key))).toEqual({move});
  expect(hubKeyOf(event('ArrowRight',{shiftKey:true}))).toEqual({move:'right',extend:true});expect(hubKeyOf(event('ArrowUp',{metaKey:true}))).toEqual({move:'first'});expect(hubKeyOf(event('ArrowDown',{metaKey:true}))).toEqual({move:'last'});
  expect(hubKeyOf(event('Enter'))).toEqual({open:'same'});expect(hubKeyOf(event('Enter',{metaKey:true}))).toEqual({open:'tab'});expect(hubKeyOf(event(' '))).toEqual({sheet:'plain'});expect(hubKeyOf(event('g'))).toEqual({sheet:'grade'});expect(hubKeyOf(event('s'))).toEqual({sheet:'status'});
  for(const e of [event('g',{metaKey:true}),event('s',{shiftKey:true}),event('ArrowUp',{altKey:true}),event('ArrowDown',{altKey:true,shiftKey:true}),event('Enter',{ctrlKey:true}),event('ArrowLeft',{metaKey:true}),event('Escape')])expect(hubKeyOf(e)).toBeNull();
 });
});
