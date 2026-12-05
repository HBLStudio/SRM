import {readdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {brotliCompressSync,constants,gzipSync} from 'node:zlib';

const extensions=new Set(['.css','.html','.js','.json','.svg']);

export function compressAssets(directory){
 const files=[];
 function collect(folder){
  for(const entry of readdirSync(folder,{withFileTypes:true})){
   const file=path.join(folder,entry.name);
   if(entry.isDirectory())collect(file);
   else if(entry.isFile()&&extensions.has(path.extname(entry.name)))files.push(file);
  }
 }
 collect(directory);
 let compressed=0;
 for(const file of files){
  const content=readFileSync(file);
  if(content.length<1024)continue;
  const gzip=gzipSync(content,{level:9,mtime:0});
  const brotli=brotliCompressSync(content,{params:{[constants.BROTLI_PARAM_QUALITY]:5}});
  writeFileSync(`${file}.gz`,gzip);
  writeFileSync(`${file}.br`,brotli);
  compressed++;
 }
 return compressed;
}
