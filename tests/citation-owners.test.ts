import {it,expect} from 'vitest';
import {citationOwners,type CitationRecord} from '../src/citation-owners.ts';
const row=(id:string,extra:Partial<CitationRecord>={}):CitationRecord=>({id,authorId:null,replyTo:null,inferredReplyTo:null,quoteId:null,embeddedIds:[],links:[],capturedFor:[],...extra});
it('follows explicit parent citations and same-author connections while keeping provenance terminal',()=>{
 const owners=citationOwners([row('source',{authorId:'a'}),row('continuation',{authorId:'a',replyTo:'source'}),row('root',{quoteId:'source'}),row('higher',{quoteId:'root'}),row('fragment',{capturedFor:['root']}),row('outside',{authorId:'b',replyTo:'source'}),row('inconsistent',{authorId:'a',replyTo:'missing',inferredReplyTo:'source'})],new Set(['root','higher','outside','inconsistent']));
 expect(owners('continuation').sort()).toEqual(['higher','outside','root']);expect(owners('fragment')).toEqual(['root']);expect(owners('source')).toContain('outside');expect(owners('outside')).toEqual(['outside']);expect(owners('source')).not.toContain('inconsistent');
});
it('retains explicit parent references without inventing author connections or lookalike citations',()=>{
 const owners=citationOwners([row('42'),row('unknown',{replyTo:'42'}),row('linked',{links:['https://x.com/author/status/42/video/1'],quoteId:'linked'}),row('lookalike',{links:['https://example.org/status/42']})],new Set(['unknown','linked','lookalike']));
 expect(owners('42').sort()).toEqual(['linked','unknown']);expect(owners('unknown')).toEqual(['unknown']);expect(owners('linked')).toEqual(['linked']);
});
it('limits the number of traversed sources for an oversized connected graph',()=>{
 const records=Array.from({length:5003},(_,i)=>row(`n${i}`,{quoteId:i?`n${i-1}`:null}));
 expect(citationOwners(records,new Set(records.map(r=>r.id)))('n0')).toHaveLength(5001);
});
