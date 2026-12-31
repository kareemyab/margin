import { writeFileSync } from 'node:fs';
import { Store } from '../src/store.ts';
import { exportLibrary } from '../src/backup.ts';
import { exportDirectory } from '../src/portable.ts';
const directory=process.argv[2]==='--directory';const path=(directory?process.argv[3]:process.argv[2])||`margin-library-${new Date().toISOString().slice(0,10)}${directory?'':'.json'}`;const store=new Store();try{if(directory)console.log(JSON.stringify(exportDirectory(store,path)));else{writeFileSync(path,JSON.stringify(exportLibrary(store),null,2),{mode:0o600,flag:'wx'});console.log(`Library backed up to ${path}`);}}finally{store.close();}
