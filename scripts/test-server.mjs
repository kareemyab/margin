import { spawn } from 'node:child_process';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir=mkdtempSync(join(tmpdir(),'margin-browser-test-'));
const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3211'],{stdio:'inherit',env:{...process.env,MARGIN_DATA_DIR:dir,MARGIN_BACKUP_DIR:join(dir,'backups'),NEXT_TELEMETRY_DISABLED:'1'}});
const stop=()=>child.kill('SIGTERM');process.on('SIGINT',stop);process.on('SIGTERM',stop);child.on('exit',code=>{rmSync(dir,{recursive:true,force:true});process.exit(code||0);});
