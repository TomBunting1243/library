import {describe,it,expect} from 'vitest';
import {editMediaFrontmatter,preserveMediaFrontmatter,splitMediaFrontmatter} from '../src/media-frontmatter';
const content='---\n# top\nStatus: Queue # status annotation\ncustom: {a: 1, b: "two"} # inline custom\nquoted: "literal # text"\nblock: |\n  # literal content\n  Keep this exactly.\n# tail\n---\nBody words.  \n';
describe('small guarded YAML pair patcher',()=>{
 it('preserves every byte when semantic properties/body are unchanged',()=>{const {fm,body}=splitMediaFrontmatter(content);expect(preserveMediaFrontmatter(content,fm,body)).toBe(content);});
 it('changes one pair and preserves unrelated raw blocks/inline comments',()=>{const {fm,body}=splitMediaFrontmatter(content),out=preserveMediaFrontmatter(content,{...fm,Status:'Reading'},body);expect(out).toBe(content.replace('Status: Queue','Status: Reading'));});
 it('retains comments when deleting or canonicalizing owned pairs',()=>{const input=content.replace('Status: Queue # status annotation','Started: 2026-10-01 # status annotation'),{fm,body}=splitMediaFrontmatter(input);delete fm.Started;fm['Date Started']='2026-10-01';const out=preserveMediaFrontmatter(input,fm,body);expect(out).toContain('# status annotation');expect(out).not.toContain('Started: 2026-10-01 #');expect(out).toContain('Date Started: 2026-10-01');});
 it('preserves CRLF and quoted colon keys exactly',()=>{const input=content.replace('custom:', '"custom: label":').replace(/\n/gu,'\r\n'),{fm,body}=splitMediaFrontmatter(input);expect(preserveMediaFrontmatter(input,{...fm,Status:'Reading'},body)).toBe(input.replace('Status: Queue','Status: Reading'));});
 it('refuses root flow/complex/duplicate mapping ambiguity',()=>{for(const input of ['---\n{Status: Queue, custom: keep}\n---\nBody','---\n? [complex, key]\n: value\nStatus: Queue\n---\nBody']){const {fm,body}=splitMediaFrontmatter(input);expect(()=>preserveMediaFrontmatter(input,{...fm,Status:'Reading'},body)).toThrow('mapping needs review');}});
 it('refuses changing anchors still referenced by another human property',()=>{const input='---\nStatus: &s Queue\ncustom: *s\n---\nBody',{fm,body}=splitMediaFrontmatter(input);expect(()=>preserveMediaFrontmatter(input,{...fm,Status:'Reading'},body)).toThrow('references need review');});
 it('an edit that changes nothing returns the same bytes, and a deletion leaves the rest',()=>{
  expect(editMediaFrontmatter(content,()=>{})).toBe(content);
  const input='\uFEFF---\r\nCode: 007\r\nGone: x # bye\r\nKeep: "y"\r\n---\r\nBody';
  expect(editMediaFrontmatter(input,fm=>{delete fm.Gone;})).toBe('\uFEFF---\r\nCode: 007\r\n# bye\r\nKeep: "y"\r\n---\r\nBody');
 });
 it('a note with no properties, an empty block, or a comment-only block gains the new key in its own line ending',()=>{
  const add=(fm:Record<string,unknown>)=>{fm.Status='Queue';};
  expect(editMediaFrontmatter('Body\n',add)).toBe('---\nStatus: Queue\n---\nBody\n');
  expect(editMediaFrontmatter('\uFEFFBody\r\n',add)).toBe('\uFEFF---\r\nStatus: Queue\r\n---\r\nBody\r\n');
  expect(editMediaFrontmatter('---\r\n---\r\nBody',add)).toBe('---\r\nStatus: Queue\r\n---\r\nBody');
  expect(editMediaFrontmatter('---\n# only mine\n---\nBody',add)).toBe('---\n# only mine\nStatus: Queue\n---\nBody');
  expect(editMediaFrontmatter('---\n\n---\nBody',add)).toBe('---\n\nStatus: Queue\n---\nBody');
  expect(editMediaFrontmatter('Body\n',()=>{})).toBe('Body\n');
 });
 it('refuses a note that opens with a rule but has no properties block, rather than guess',()=>{expect(()=>editMediaFrontmatter('---\nNot properties',fm=>{fm.Status='Queue';})).toThrow('Media frontmatter unavailable');});
});
