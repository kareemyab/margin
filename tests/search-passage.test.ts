import { describe,it,expect } from 'vitest';
import { searchTerms,passageMatch } from '../src/search-passage';
describe('search passage navigation',()=>{
 it('matches FTS word prefixes without matching unrelated word interiors',()=>{
  expect(passageMatch('robotics is useful',searchTerms('robot'))).toEqual({start:0,end:8,allTerms:true});
  expect(passageMatch('microbot automation',searchTerms('robot'))).toBeNull();
 });
 it('preserves UTF-16 offsets through emoji and Arabic and tracks multi-term coverage',()=>{
  const text='🌹 مرحبا بالعالم — RECOVERY works';
  const match=passageMatch(text,searchTerms('مرح recovery'))!;
  expect(text.slice(match.start,match.end)).toBe('مرحبا');expect(match.allTerms).toBe(true);
  expect(passageMatch(text,searchTerms('recovery absent'))?.allTerms).toBe(false);
 });
 it('uses the same bounded safe terms as local search',()=>{
  expect(searchTerms('" *')).toEqual([]);
  expect(searchTerms(Array.from({length:40},(_,i)=>'term'+i).join(' '))).toHaveLength(20);
 });
 it('finds accented Latin words using SQLite’s accent-insensitive search spelling',()=>{
  const text='Meet at the CAFÉ afterwards.';const match=passageMatch(text,searchTerms('cafe'))!;
  expect(text.slice(match.start,match.end)).toBe('CAFÉ');expect(match.allTerms).toBe(true);
 });
});
