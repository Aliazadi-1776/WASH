import {createHash,randomUUID} from 'node:crypto';
import {open,rename,rm,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
export const repository='Aliazadi-1776/WASH';
const api=`https://api.github.com/repos/${repository}/releases?per_page=30`;
const maxBytes=300*1024*1024;
export type Kind='appimage'|'deb'|'rpm'|'windows'|'bundle'|'source';
export interface Release {version:string;name:string;url:string;size:number;sha256:string;page:string}
export function compare(a:string,b:string):number {
 const parse=(v:string):number[]=>{if(!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/u.test(v))throw new Error('Invalid release version.');return v.split('.').map(Number);};
 const left=parse(a),right=parse(b);for(let n=0;n<3;n++)if(left[n]!==right[n])return left[n]!>right[n]!?1:-1;return 0;
}
function assetName(version:string,kind:Kind):string {
 switch(kind){case 'windows':return `WASH-v${version}-windows-x64-setup.exe`;case 'deb':return `wash-ssh_${version}_amd64.deb`;case 'rpm':return `wash-ssh-${version}-1.x86_64.rpm`;case 'appimage':return `WASH-v${version}-linux-x86_64.AppImage`;case 'bundle':return `WASH-v${version}-linux-x64.tar.gz`;case 'source':return `WASH-v${version}-source.zip`;}
}
export function chooseRelease(data:unknown,current:string,kind:Kind):Release|undefined {
 if(!Array.isArray(data))throw new Error('Invalid GitHub release response.');
 const candidates:Release[]=[];
 for(const row of data){
  if(!row||row.draft!==false||row.prerelease!==false&&Number(current.split('.')[0])!==0||typeof row.tag_name!=='string'||!/^v\d{1,5}\.\d{1,5}\.\d{1,5}$/u.test(row.tag_name))continue;
  const version=row.tag_name.slice(1);if(compare(version,current)<=0)continue;
  const name=assetName(version,kind),url=`https://github.com/${repository}/releases/download/v${version}/${name}`;
  const asset=Array.isArray(row.assets)?row.assets.find((a:Record<string,unknown>)=>a.name===name):undefined;
  if(!asset||asset.state!=='uploaded'||asset.browser_download_url!==url||!Number.isSafeInteger(asset.size)||asset.size<1||asset.size>maxBytes||!/^sha256:[a-f0-9]{64}$/u.test(asset.digest??''))continue;
  candidates.push({version,name,url,size:asset.size,sha256:asset.digest.slice(7),page:`https://github.com/${repository}/releases/tag/v${version}`});
 }
 return candidates.sort((a,b)=>compare(b.version,a.version))[0];
}
function allowed(url:URL):boolean {
 return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&(
  url.hostname==='api.github.com'&&url.pathname===`/repos/${repository}/releases`||
  url.hostname==='github.com'&&url.pathname.startsWith(`/${repository}/releases/download/`)||
  ['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(url.hostname));
}
export async function request(url:string,signal:AbortSignal,fetcher:typeof fetch=fetch):Promise<Response> {
 let target=new URL(url);
 for(let n=0;n<6;n++){
  if(!allowed(target))throw new Error('Untrusted update URL.');
  const response=await fetcher(target,{redirect:'manual',signal,headers:{'User-Agent':'WASH-Updater','Accept':target.hostname==='api.github.com'?'application/vnd.github+json':'application/octet-stream'}});
  if([301,302,303,307,308].includes(response.status)){await response.body?.cancel();const location=response.headers.get('location');if(!location)throw new Error('Invalid update redirect.');target=new URL(location,target);continue;}
  if(!response.ok){await response.body?.cancel();throw new Error(response.status===403||response.status===429?'GitHub rate limit reached. Retry later.':`Update server returned HTTP ${response.status}.`);}
  return response;
 }
 throw new Error('Too many update redirects.');
}
export async function check(current:string,kind:Kind,signal:AbortSignal):Promise<Release|undefined> {
 const response=await request(api,signal);let length=0;const chunks:Uint8Array[]=[];
 if(!response.body)throw new Error('Empty update response.');
 try{for await(const chunk of response.body){length+=chunk.length;if(length>1024*1024)throw new Error('Oversized update response.');chunks.push(chunk);}}catch(error){await response.body.cancel().catch(()=>{});throw error;}
 return chooseRelease(JSON.parse(Buffer.concat(chunks).toString('utf8')),current,kind);
}
export async function download(release:Release,directory:string,signal:AbortSignal,progress:(percent:number)=>void,transport:typeof request=request):Promise<string> {
 await mkdir(directory,{recursive:true,mode:0o700});
 const final=join(directory,release.name),partial=final+`.${randomUUID()}.partial`;
 await rm(partial,{force:true});
 const file=await open(partial,'wx',0o700);let complete=false;
 try{
  const response=await transport(release.url,signal);if(!response.body)throw new Error('Empty update download.');
  const hash=createHash('sha256');let length=0,last=-1;
  for await(const chunk of response.body){
   length+=chunk.length;if(length>release.size||length>maxBytes)throw new Error('Update download exceeded its declared size.');
   hash.update(chunk);await file.writeFile(chunk);
   const percent=Math.floor(length/release.size*100);if(percent!==last){last=percent;progress(percent);}
  }
  if(length!==release.size||hash.digest('hex')!==release.sha256)throw new Error('Update checksum mismatch. The download was discarded.');
  await file.sync();await file.close();await rename(partial,final);complete=true;return final;
 }finally{if(!complete){await file.close().catch(()=>{});await rm(partial,{force:true});}}
}
