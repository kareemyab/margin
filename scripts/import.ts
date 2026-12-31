import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { Store } from '../src/store.ts';
import { parseImport } from '../src/importers.ts';
const path=process.argv[2];if(!path)throw new Error('Usage: npm run import -- /path/to/export.json');const store=new Store();try{console.log(JSON.stringify(store.import(parseImport(readFileSync(path,'utf8'),basename(path)),basename(path)),null,2));}finally{store.close();}
