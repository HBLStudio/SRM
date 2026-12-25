import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import Fastify from 'fastify';
import {registerWebAssets} from '../server/web-assets.js';

test('正式页面与手册目录入口可同时注册并启动',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'srm-static-'));
 const app=Fastify();
 try{
  await mkdir(path.join(root,'manual'));
  await writeFile(path.join(root,'index.html'),'<h1>尚达 SRM</h1>');
  await writeFile(path.join(root,'manual','index.html'),'<h1>操作手册</h1>');
  await registerWebAssets(app,root);
  await app.ready();
  const manual=await app.inject('/manual/');
  assert.equal(manual.statusCode,200);
  assert.match(manual.body,/操作手册/);
  assert.equal((await app.inject({method:'HEAD',url:'/manual/'})).statusCode,200);
  const redirect=await app.inject('/manual?section=a?b');
  assert.equal(redirect.statusCode,302);
  assert.equal(redirect.headers.location,'/manual/index.html?section=a?b');
  assert.equal((await app.inject('/manual/index.html')).body,manual.body);
  assert.match((await app.inject('/behavior-assessment')).body,/尚达 SRM/);
  assert.equal((await app.inject('/api/nonexistent')).statusCode,404);
 }finally{
  await app.close();
  await rm(root,{recursive:true,force:true});
 }
});
