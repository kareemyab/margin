import { Store } from '../src/store.ts';
import { restoreDirectory } from '../src/portable.ts';
const path=process.argv[2];if(!path)throw new Error('Supply a portable backup directory');const store=new Store();try{console.log(JSON.stringify(restoreDirectory(store,path),null,2));}finally{store.close();}
