import stringWidth from 'string-width';
const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'});
export function fit(text:string,width:number):string{width=Math.max(0,Math.floor(width));let result='',used=0;for(const part of segmenter.segment(text)){const cells=stringWidth(part.segment);if(used+cells>width){if(width>used)result+='…';break;}result+=part.segment;used+=cells;}return result+' '.repeat(Math.max(0,width-stringWidth(result)));}
export function bytes(value:string|null):string{if(value===null)return'—';let number=BigInt(value);const units=['B','KiB','MiB','GiB','TiB','PiB'];let index=0,divisor=1n;while(number/divisor>=1024n&&index<units.length-1){divisor*=1024n;index++;}return `${number/divisor}${index>0?'.'+number%divisor*10n/divisor:''} ${units[index]}`;}
export function permissions(value:number|null):string{return value===null?'—':(value&0o7777).toString(8).padStart(4,'0');}
export function date(value:number|null):string{return value===null?'—':new Date(value*1000).toISOString().slice(0,16).replace('T',' ');}
