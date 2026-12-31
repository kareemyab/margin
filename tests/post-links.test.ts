import {it,expect} from 'vitest';
import {postTextRuns} from '../src/post-links.ts';
it('shows verified destinations without changing source text or original offsets',()=>{
 const text='Read https://t.co/one. Keep this.',entities=[{shortUrl:'https://t.co/one',expandedUrl:'https://example.org/a-long-original-link'}];
 const runs=postTextRuns(text,entities);expect(runs.find(r=>r.href)).toMatchObject({start:5,end:21,text:entities[0].expandedUrl,href:entities[0].expandedUrl});expect(runs.map(r=>text.slice(r.start,r.end)).join('')).toBe(text);
 const start=text.indexOf('Keep'),note={id:'note',postId:'post',quote:'Keep',start,end:start+4,note:'Saved',createdAt:'2026-01-01'};expect(postTextRuns(text,entities,[note]).find(r=>r.note)?.text).toBe('Keep');
});
it('keeps URL tokens whole when old highlight boundaries fall inside them',()=>{const text='https://t.co/one';const note={id:'note',postId:'post',quote:'t.co',start:8,end:12,note:'',createdAt:'2026-01-01'};expect(postTextRuns(text,[{shortUrl:text,expandedUrl:'https://example.org/study'}],[note])).toHaveLength(1);expect(postTextRuns(text,[],[note])[0].note?.id).toBe('note');});
it('does not invent mappings and never renders unsafe destinations',()=>{const text='https://t.co/missing javascript:alert(1) https://safe.example/(page).';const runs=postTextRuns(text,[{shortUrl:'https://t.co/missing',expandedUrl:'javascript:alert(1)'}]);expect(runs.filter(r=>r.href).map(r=>r.href)).toEqual(['https://t.co/missing','https://safe.example/(page)']);});
it.each(['`','”',':','\uFFFC','\uFFFD','…','?'])('keeps closing punctuation %j outside a known shortened link',punctuation=>{
 const shortUrl='https://t.co/known',expandedUrl='https://example.org/original-resource',text=`Read ${shortUrl}${punctuation} Keep.`,start=text.indexOf('Keep');
 const runs=postTextRuns(text,[{shortUrl,expandedUrl}],[{id:'note',postId:'post',quote:'Keep',start,end:start+4,note:'Saved',createdAt:'2026-01-01'}]);
 expect(runs.find(run=>run.href)).toMatchObject({start:5,end:5+shortUrl.length,text:expandedUrl,href:expandedUrl});
 expect(runs.map(run=>run.text).join('')).toBe(`Read ${expandedUrl}${punctuation} Keep.`);
 expect(runs.map(run=>text.slice(run.start,run.end)).join('')).toBe(text);
 expect(runs.find(run=>run.note)?.text).toBe('Keep');
});
it('preserves longer unknown URLs and prefers an exact mapping over a punctuation boundary',()=>{
 const shortUrl='https://t.co/known',entities=[{shortUrl,expandedUrl:'https://example.org/original'}];
 for(const suffix of ['?ref=article','#section','/more','extra','-other']){const text=shortUrl+suffix;expect(postTextRuns(text,entities)[0]).toMatchObject({text,href:text});}
 const exact=shortUrl+':';expect(postTextRuns(exact,[...entities,{shortUrl:exact,expandedUrl:'https://example.org/exact'}])[0]).toMatchObject({text:'https://example.org/exact',href:'https://example.org/exact'});
});
