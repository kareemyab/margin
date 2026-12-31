import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withStore,json } from '@/src/http';
import { parseImport } from '@/src/importers';
export async function POST(request:Request){return withStore(request,true,store=>{const parsed=parseImport(readFileSync(join(process.cwd(),'fixtures/demo.json'),'utf8'),'Synthetic sample library');const image=store.saveAsset(readFileSync(join(process.cwd(),'fixtures/feedback.png')),'image/png');const video=store.saveAsset(readFileSync(join(process.cwd(),'fixtures/reading-progress.mp4')),'video/mp4');parsed.posts=parsed.posts.map(p=>p.id==='demo-3'?{...p,media:[{type:'image',hash:image,mime:'image/png',alt:'Synthetic feedback loop diagram'}]}:p.id==='demo-8'?{...p,media:[{type:'video',hash:video,mime:'video/mp4',alt:'Synthetic two-second reading progress animation'}]}:p);return json(store.import(parsed,'Synthetic sample library'));});}
