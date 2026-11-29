#!/usr/bin/env node
// A real loopback SSH fixture, explicitly labeled as a local test. No demo server output.
import {spawn} from 'node:child_process';
import {sshFixture,root} from '../tests/integration/ssh-fixture.mjs';
import {join} from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
const fixture=await sshFixture();
await writeFile(fixture.connection.config,(await readFile(fixture.connection.config,'utf8')).replace('Host wash-test','Host local-test'));
fixture.connection.target='local-test';
const shell=join(fixture.directory,'shell.sh');
await writeFile(shell,(await readFile(shell,'utf8')).replace('exec /bin/bash',"printf '%s\\n' 'WASH local SSH test (127.0.0.1).' 'Temporary test home; removed on Quit.' 'Try Copy/Paste, middle click, tabs or Split.'\nexec /bin/bash"));
const mode=process.argv.includes('--grid')?'grid':'single';
const app=spawn(join(root,'bin/wash-ssh'),['-F',fixture.connection.config,'--layout',mode,fixture.connection.target],{stdio:'inherit',env:{...process.env,WASH_LOCAL_TEST:'1',WASH_CONFIG_DIR:join(fixture.directory,'private-wash-config')}});
for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.on(signal,()=>app.kill(signal));
try {process.exitCode=await new Promise((resolve,reject)=>{app.once('error',reject);app.once('close',(code)=>resolve(code??1));});}
finally {await fixture.close();}
