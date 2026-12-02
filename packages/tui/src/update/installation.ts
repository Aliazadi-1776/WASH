import {access,readFile,realpath} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Kind} from './releases.js';
export interface Installation {kind:Kind;root:string;destination?:string;prefix?:string}
export const appRoot=fileURLToPath(new URL('../../../../',import.meta.url));
export function configDirectory():string {
 return process.env.WASH_CONFIG_DIR??(process.platform==='win32'?join(process.env.APPDATA??join(homedir(),'AppData/Roaming'),'wash'):join(process.env.XDG_CONFIG_HOME??join(homedir(),'.config'),'wash'));
}
export async function installation(root=appRoot):Promise<Installation>{
 if(process.arch!=='x64')return {kind:'source',root};
 if(await access(join(root,'.git')).then(()=>true,()=>false))return {kind:'source',root};
 if(process.platform==='win32')return {kind:'windows',root};
 if(process.env.APPIMAGE)return {kind:'appimage',root,destination:await realpath(process.env.APPIMAGE)};
 const marker=await readFile(join(root,'installation.json'),'utf8').then(JSON.parse).catch(()=>undefined);
 if(marker?.kind==='deb'||marker?.kind==='rpm')return {kind:marker.kind,root};
 const prefix=join(homedir(),'.local');
 const manifest=await readFile(join(prefix,'share/wash/install.json'),'utf8').then(JSON.parse).catch(()=>undefined);
 if(manifest?.source&&resolve(manifest.source)===resolve(root))return {kind:'bundle',root,prefix};
 return {kind:'source',root}; // An unregistered source/portable directory is never overwritten.
}
