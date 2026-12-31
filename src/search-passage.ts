/** FTS uses Unicode word prefixes; keep navigation consistent with those tokens. */
function foldedWord(word:string){return word.toLowerCase().replace(/\p{Script=Latin}/gu,letter=>letter.normalize('NFD').replace(/\p{M}/gu,''));}
export function searchTerms(query:string){return query.match(/[\p{L}\p{N}_]+/gu)?.slice(0,20).map(foldedWord)||[];}
export function passageMatch(text:string,terms:string[]){
 const words=[...text.matchAll(/[\p{L}\p{N}_]+/gu)];
 const hits=terms.map(term=>words.find(word=>foldedWord(word[0]).startsWith(term)));
 const first=hits.find(hit=>hit!==undefined);
 if(!first)return null;
 return {start:first.index,end:first.index+first[0].length,allTerms:hits.every(Boolean)};
}
