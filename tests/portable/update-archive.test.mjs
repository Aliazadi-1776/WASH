import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,symlink,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {apply} from '../../packages/tui/dist/update/install.js';
test('bundle updater refuses links and unrelated archive roots before extracting or changing a launcher',{skip:process.platform!=='linux'},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'wash-bad-update-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const top='WASH-v0.8.0-linux-x64';await mkdir(join(directory,top));await symlink('/tmp/never-follow-wash-test',join(directory,top,'link'));
 const archive=join(directory,'bad.tar.gz');execFileSync('tar',['-czf',archive,'-C',directory,top]);const data=await readFile(archive);
 const release={version:'0.8.0',name:'bad.tar.gz',url:'',page:'',size:data.length,sha256:createHash('sha256').update(data).digest('hex')};
 const prefix=join(directory,'prefix');await mkdir(join(prefix,'bin'),{recursive:true});await writeFile(join(prefix,'bin/wash-app'),'keep original');
 await assert.rejects(apply(archive,release,{kind:'bundle',root:directory,prefix}),/Unsafe files/);assert.equal(await readFile(join(prefix,'bin/wash-app'),'utf8'),'keep original');
});
