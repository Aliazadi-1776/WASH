import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {root} from './ssh-fixture.mjs';
const execute=promisify(execFile);
export const secretTool=process.env.WASH_SECRET_TOOL??join(root,'tools/secret-tool/usr/bin/secret-tool');

/** Private D-Bus and encrypted login keyring. Never reads the user's keyring. */
export async function secretFixture(t,{startDelayMs=0}={}){
 const directory=await mkdtemp(join(tmpdir(),'wash-vault-'));await mkdir(join(directory,'run'),{mode:0o700});await mkdir(join(directory,'control'),{mode:0o700});
 const bus=spawn('dbus-daemon',['--session','--nofork','--print-address=1'],{stdio:['ignore','pipe','ignore']});let daemon;
 let starting;
 t.after(async()=>{await starting;daemon?.kill('SIGTERM');bus.kill('SIGTERM');await delay(40);await rm(directory,{recursive:true,force:true});});
 const address=await new Promise((resolve,reject)=>{let data='';bus.stdout.on('data',chunk=>{data+=chunk;const i=data.indexOf('\n');if(i>=0)resolve(data.slice(0,i));});bus.once('error',reject);bus.once('exit',()=>reject(new Error('Private D-Bus failed.')));});
 const env={...process.env,DBUS_SESSION_BUS_ADDRESS:address,XDG_DATA_HOME:join(directory,'data'),XDG_CACHE_HOME:join(directory,'cache'),XDG_RUNTIME_DIR:join(directory,'run'),GNOME_KEYRING_CONTROL:join(directory,'control'),WASH_SECRET_TOOL:secretTool,WASH_CONFIG_DIR:join(directory,'wash')};
 starting=(async()=>{if(startDelayMs)await delay(startDelayMs);daemon=spawn('gnome-keyring-daemon',['--foreground','--unlock','--components=secrets','--control-directory',join(directory,'control')],{env,stdio:['pipe','ignore','ignore']});daemon.stdin.end(randomBytes(32).toString('hex'));})();
 const deadline=Date.now()+8000;let ready=false;while(Date.now()<deadline){try{
  // ReadAlias would auto-activate an unrelated daemon if our private daemon is
  // still starting. NameHasOwner is non-activating and closes that cold-start race.
  const owner=await execute('gdbus',['call','--session','--dest','org.freedesktop.DBus','--object-path','/org/freedesktop/DBus','--method','org.freedesktop.DBus.NameHasOwner','org.freedesktop.secrets'],{env,timeout:500});
  if(owner.stdout.includes('true')){const {stdout}=await execute('gdbus',['call','--session','--dest','org.freedesktop.secrets','--object-path','/org/freedesktop/secrets','--method','org.freedesktop.Secret.Service.ReadAlias','default'],{env,timeout:500});if(stdout.includes('/collection/login')){ready=true;break;}}
 }catch{}await delay(20);}
 if(!ready)throw new Error('Private encrypted keyring did not start.');
 return {directory,env,async lookup(profile,endpoint){const args=['lookup','application','wash-ssh','profile',profile,...(endpoint?['endpoint',endpoint]:[])];try{return (await execute(secretTool,args,{env,timeout:5000})).stdout.replace(/\n$/u,'');}catch{return null;}}};
}
export async function passwordPeer(t){
 const directory=await mkdtemp(join(tmpdir(),'wash-saved-peer-')),password=randomBytes(24).toString('hex');
 const server=spawn(process.env.WASH_TEST_PYTHON??join(root,'tools/password-tests/bin/python'),[join(root,'tests/integration/password-server.py')],{stdio:['pipe','pipe','ignore']});
 t.after(async()=>{server.kill('SIGTERM');await rm(directory,{recursive:true,force:true});});
 let attempts=0;const ready=new Promise((resolve,reject)=>{let buffer='';server.stdout.on('data',chunk=>{buffer+=chunk;let i;while((i=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,i);buffer=buffer.slice(i+1);try{const value=JSON.parse(line);if(value.port)resolve(value);else if(value.authAttempt)attempts++;}catch{reject(new Error('Invalid password peer response.'));}}});server.once('error',reject);server.once('exit',()=>reject(new Error('Password peer exited.')));});
 server.stdin.end(JSON.stringify({password,reportAttempts:true})+'\n');const {port,publicKey}=await ready;
 const known=join(directory,'known_hosts'),config=join(directory,'ssh_config');await writeFile(known,`[127.0.0.1]:${port} ${publicKey}\n`,{mode:0o600});
 const source=`Host saved-password-fixture\n HostName 127.0.0.1\n Port ${port}\n User wash-test\n UserKnownHostsFile ${known}\n GlobalKnownHostsFile /dev/null\n StrictHostKeyChecking yes\n NumberOfPasswordPrompts 3\n LogLevel ERROR\n`;
 await writeFile(config,source,{mode:0o600});
 return {directory,password,known,config,source,attempts:()=>attempts,connection:{target:'saved-password-fixture',config,auth:'password'}};
}
