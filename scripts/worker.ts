import { Store } from '../src/store.ts';
import { runOne } from '../src/jobs.ts';
const store=new Store();let stopping=false;process.on('SIGINT',()=>{stopping=true;});process.on('SIGTERM',()=>{stopping=true;});console.log('Margin preservation worker is running. Press Ctrl+C to stop.');
while(!stopping){const worked=await runOne(store);if(!worked)await new Promise(resolve=>setTimeout(resolve,2000));}store.close();
