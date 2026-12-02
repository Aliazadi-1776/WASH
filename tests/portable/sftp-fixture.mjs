import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {EngineClient} from '../../packages/tui/dist/ipc/client.js';
export const root=fileURLToPath(new URL('../../',import.meta.url));
export async function sftpFixture(t,options={}){
 const directory=await mkdtemp(join(tmpdir(),'wash sftp ')),remote=join(directory,'remote'),local=join(directory,'local');await mkdir(remote);await mkdir(local);
 const password=`café-${randomBytes(16).toString('hex')}`;
 const peer=spawn(process.env.WASH_TEST_PYTHON??'python3',[join(root,'tests/integration/sftp-server.py')],{stdio:['pipe','pipe','pipe']});let log='',attempts=0;
 peer.stderr.on('data',bytes=>{log=(log+bytes).slice(-4096);});
 const ready=new Promise((resolve,reject)=>{let data='';peer.stdout.on('data',bytes=>{data+=bytes;let n;while((n=data.indexOf('\n'))>=0){const item=JSON.parse(data.slice(0,n));data=data.slice(n+1);if(item.port)resolve(item);if(item.authAttempt)attempts++;}});peer.once('error',reject);peer.once('exit',()=>reject(new Error(log)));});
 peer.stdin.end(JSON.stringify({root:remote,password,...options})+'\n');const {port,publicKey}=await ready;
 const known=join(directory,'known_hosts'),config=join(directory,'ssh_config'),sshPath=path=>path.replaceAll('\\','/');
 await writeFile(known,`[127.0.0.1]:${port} ${publicKey}\n`);
 const source=`Host sftp-fixture\n HostName 127.0.0.1\n Port ${port}\n User wash-test\n UserKnownHostsFile "${sshPath(known)}"\n GlobalKnownHostsFile none\n StrictHostKeyChecking yes\n LogLevel ERROR\n`;
 await writeFile(config,source);
 const engine=join(root,'target/debug',process.platform==='win32'?'wash-engine.exe':'wash-engine');const client=new EngineClient(engine,{env:{...process.env,...options.env,WASH_CONFIG_DIR:join(directory,'config')}});await client.hello();
 t.after(async()=>{for(const profile of (await client.getConfig()).profiles)await client.deleteProfile(profile.id);await client.shutdown();peer.kill();await rm(directory,{recursive:true,force:true});});
 let authAnswer=password,prompts=0;const events=[];client.on('files',event=>{events.push(event);if(event.kind==='auth'&&options.auto_answer!==false){prompts++;void client.files({action:'auth_reply',prompt:event.prompt,answer:authAnswer}).catch(()=>{});}});
 async function until(predicate,label='SFTP event'){for(let n=0;n<800;n++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}throw new Error(label+' '+JSON.stringify(events)+' '+log);}
 async function connect(answer=true,extra={}){authAnswer=answer?password:null;const opened=await client.files({action:'connect',connection:{target:'sftp-fixture',config,auth:'password',...extra.connection},...(extra.credential?{credential:extra.credential}:{})});await until(()=>events.some(e=>e.context===opened.context&&['connected','disconnected'].includes(e.kind)));const event=events.find(e=>e.context===opened.context&&['connected','disconnected'].includes(e.kind));if(event.kind!=='connected')throw new Error(event.message+' · prompt count '+prompts+' · events '+JSON.stringify(events));return {context:opened.context,home:event.home,prompts:()=>prompts};}
 async function list(panel,context,directory){let page=await client.files({action:'list',panel,...(context?{context}:{}),...(directory?{directory}:{}),...(!context&&!directory?{path:local}:{})});const entries=[...page.entries];while(page.next!==null){page=await client.files({action:'list',panel,snapshot:page.snapshot,offset:page.next});entries.push(...page.entries);}return {...page,entries};}
 async function waitJob(id,states=['completed','failed','cancelled','skipped','waiting']){await until(()=>events.some(e=>e.kind==='transfer'&&e.job.id===id&&states.includes(e.job.state)),'transfer '+id);return events.filter(e=>e.kind==='transfer'&&e.job.id===id).at(-1).job;}
 return {directory,remote,local,password,client,peer,known,config,source,events,until,connect,list,waitJob,attempts:()=>attempts};
}
