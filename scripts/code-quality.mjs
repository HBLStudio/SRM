import {readdir,readFile,stat} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {gzipSync} from 'node:zlib';
import path from 'node:path';
const failures=[];
for(const dir of ['server','web','shared','scripts']){
 const walk=async(root)=>{for(const e of await readdir(root,{withFileTypes:true})){
  const p=path.join(root,e.name);
  if(e.isDirectory()){await walk(p);continue;}
  if(!/\.(ts|tsx|mjs|css|ps1)$/.test(p))continue;
  const s=await readFile(p,'utf8');
  if(/^(<<<<<<< |=======\s*$|>>>>>>> )/m.test(s))failures.push(`${p}: unresolved merge conflict`);
  if(/\bInvoke-CimMethod\b[\s\S]*?\bWin32_Process\b|\bWin32_Process\b[\s\S]*?\bMethodName Create\b/.test(s))failures.push(`${p}: unauthorized process fallback`);
  if(p.endsWith('.mjs')){
   const r=spawnSync(process.execPath,['--check',p],{encoding:'utf8'});
   if(r.status!==0)failures.push(`${p}: ${r.stderr}`);
  }
 }};await walk(dir);
}
// Each executable code file stays reviewable; CSS rules must not be squeezed into giant lines.
for(const p of ['web/App.tsx','web/Orders.tsx','web/SuppliersPage.tsx','web/PeoplePage.tsx','web/RecordsPage.tsx','server/admin.ts']){
 const s=await readFile(p,'utf8');if(s.split(/\r?\n/).length>450)failures.push(`${p}: exceeds 450 lines, split responsibilities before extending`);
}
try{
 const assets=await readdir('dist/assets');let total=0;
 for(const n of assets.filter(n=>n.endsWith('.js')))total+=gzipSync(await readFile(path.join('dist/assets',n))).length;
 if(total>350*1024)failures.push(`JavaScript compressed total ${total} bytes exceeds 350 KiB budget`);
 console.log(`JavaScript compressed total: ${Math.round(total/1024)} KiB (budget 350 KiB)`);
}catch{failures.push('Missing built assets');}
if(failures.length){console.error(failures.join('\n'));process.exitCode=1;}
else console.log('Syntax, file size, merge markers, unsafe fallback and bundle budget checks passed.');
