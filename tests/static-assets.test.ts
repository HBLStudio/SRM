import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {brotliDecompressSync,gunzipSync} from 'node:zlib';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import {compressAssets} from '../scripts/compress-assets.mjs';

test('静态脚本预压缩后按浏览器协商发送 Brotli 或 gzip',async()=>{
 const root=mkdtempSync(path.join(tmpdir(),'srm-static-'));
 const assets=path.join(root,'assets');
 mkdirSync(assets);
 const source=Buffer.from('export const label="采购订单";\n'.repeat(500));
 const file=path.join(assets,'orders.js');
 writeFileSync(file,source);
 try{
  assert.equal(compressAssets(root),1);
  const app=Fastify();
  await app.register(fastifyStatic,{root,wildcard:false,preCompressed:true,setHeaders(res){res.header('Vary','Accept-Encoding');}});
  await app.ready();
  try{
   const brotli=await app.inject({url:'/assets/orders.js',headers:{'accept-encoding':'br'}});
   assert.equal(brotli.statusCode,200);
   assert.equal(brotli.headers['content-encoding'],'br');
   assert.ok(brotli.headers.vary?.includes('Accept-Encoding'));
   assert.deepEqual(brotliDecompressSync(brotli.rawPayload),source);
   const gzip=await app.inject({url:'/assets/orders.js',headers:{'accept-encoding':'gzip'}});
   assert.equal(gzip.statusCode,200);
   assert.equal(gzip.headers['content-encoding'],'gzip');
   assert.deepEqual(gunzipSync(gzip.rawPayload),source);
   const plain=await app.inject('/assets/orders.js');
   assert.equal(plain.statusCode,200);
   assert.equal(plain.headers['content-encoding'],undefined);
   assert.deepEqual(plain.rawPayload,source);
  }finally{await app.close();}
 }finally{rmSync(root,{recursive:true,force:true});}
});
