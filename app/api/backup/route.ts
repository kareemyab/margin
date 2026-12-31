import { withStore,json } from '@/src/http';
import { exportLibrary } from '@/src/backup';
import { exportDirectory } from '@/src/portable';
import { boundedBody } from '@/src/security';
import { mkdirSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
export const dynamic='force-dynamic';
export async function GET(request:Request){return withStore(request,false,store=>new Response(JSON.stringify(exportLibrary(store),null,2),{headers:{'Content-Type':'application/json','Content-Disposition':`attachment; filename="margin-library-${new Date().toISOString().slice(0,10)}.json"`,'Cache-Control':'no-store'}}));}
export async function POST(request:Request){return withStore(request,true,async store=>{z.object({directory:z.literal(true)}).strict().parse(JSON.parse((await boundedBody(request,1024)).toString()));const root=resolve(/* turbopackIgnore: true */ process.env.MARGIN_BACKUP_DIR||join(process.cwd(),'backups'));mkdirSync(root,{recursive:true,mode:0o700});return json(exportDirectory(store,join(root,`margin-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID().slice(0,8)}`)));});}
