import { defineConfig } from 'vite';
import type {ResolvedConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {compressAssets} from './scripts/compress-assets.mjs';
const publicHost='beta.u622068.nyat.app:53017';
const productionOrigin=`https://${publicHost}`;
const localHosts=new Set(['127.0.0.1:4327','localhost:4327','127.0.0.1:4317','localhost:4317']);
function precompressAssets(){
 let outDir='dist';
 let root=process.cwd();
 return {
  name:'precompress-static-assets',
  apply:'build',
  configResolved(config:ResolvedConfig){outDir=config.build.outDir;root=config.root;},
  closeBundle(){
   const count=compressAssets(`${root}/${outDir}`);
   console.log(`预压缩静态资源：${count} 个文件，支持 Brotli 与 gzip。`);
  }
 };
}
export default defineConfig({
 plugins:[react(),precompressAssets()],
 server:{
  allowedHosts:['beta.u622068.nyat.app'],
  watch:{ignored:['**/.local','**/.local/**']},
  fs:{strict:true,deny:['.env','.env.*','*.{crt,pem,key}','**/.git/**','**/.local/**','**/server/**','**/scripts/**','**/tests/**','**/docs/**','**/AGENTS.md']},
  proxy:{
   '/api':{
    target:`http://127.0.0.1:${process.env.DEV_API_PORT??4328}`,
    configure(proxy){
     proxy.on('proxyReq',(proxyReq,req)=>{
      const host=(req.headers.host??'').toLowerCase();
      if(localHosts.has(host)&&/^\/api\/auth\/(?:options(?:\?|$)|feishu\/)/.test(req.url??'')){
       proxyReq.removeHeader('x-forwarded-host');
       proxyReq.removeHeader('x-forwarded-proto');
       return;
      }
      if(host===publicHost){proxyReq.setHeader('x-forwarded-host',host);proxyReq.setHeader('x-forwarded-proto','https');}
      else if(localHosts.has(host)){
       proxyReq.setHeader('x-forwarded-host',publicHost);
       proxyReq.setHeader('x-forwarded-proto','https');
       if((req.url??'').startsWith('/api/'))proxyReq.setHeader('origin',productionOrigin);
      }
      else{proxyReq.removeHeader('x-forwarded-host');proxyReq.removeHeader('x-forwarded-proto');}
     });
    }
   }
  }
 },
 build:{outDir:'dist'}
});
