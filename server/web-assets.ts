import fastifyStatic from '@fastify/static';
import type {FastifyInstance} from 'fastify';

export async function registerWebAssets(app:FastifyInstance,root:string){
 await app.register(fastifyStatic,{
  root,
  wildcard:false,
  preCompressed:true,
  setHeaders(res,filePath){
   res.header('Vary','Accept-Encoding');
   if(/[\\/]assets[\\/]/.test(filePath))res.header('Cache-Control','public, max-age=31536000, immutable');
   else res.header('Cache-Control','no-cache');
  }
 });
 // The static plugin already serves directory indexes such as /manual/.
 app.setNotFoundHandler((req,reply)=>{
  if(req.url.startsWith('/api/')||!['GET','HEAD'].includes(req.method))return reply.code(404).send({message:'未找到此入口',requestId:req.id});
  const [pathname,query]=req.url.split(/\?(.*)/s,2);
  if(pathname==='/manual'||pathname==='/manual/')return reply.redirect(`/manual/index.html${query?`?${query}`:''}`);
  reply.header('Cache-Control','no-cache');return reply.sendFile('index.html');
 });
}
