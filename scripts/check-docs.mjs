import {readFile,readdir,access} from 'node:fs/promises';import path from 'node:path';
const files=['README.md',...(await readdir('docs')).filter(n=>n.endsWith('.md')).map(n=>path.join('docs',n))];let links=0;const failures=[];
for(const file of files){const text=await readFile(file,'utf8');
 for(const m of text.matchAll(/(?<!!)\[[^\]]*\]\((<[^>]+>|[^)]+)\)/g)){
  const target=m[1].replace(/^<|>$/g,'').split('#')[0];if(!target||target.includes('://')||target.startsWith('mailto:'))continue;
  links++;try{await access(path.isAbsolute(target)?target:path.resolve(path.dirname(file),target));}catch{failures.push(file+'：链接不存在 '+target);}
 }
 if(/当前[^。\n]*(?:只维护文档|只做文档|尚未开始开发|只有文档编写)/.test(text)||/状态[^。\n]*尚未批准开发/.test(text))failures.push(file+'：保留了已被开发授权替代的当前阶段说明');
 let columns=null;for(const line of [...text.split(/\r?\n/),'']){if(line.startsWith('|')){const count=line.split(/(?<!\\)\|/).length-2;if(columns!==null&&columns!==count)failures.push(file+'：表格列数不一致');columns=count;}else columns=null;}
}
console.log(`文档${files.length}份，本地链接${links}个。`);if(failures.length){console.error(failures.join('\n'));process.exitCode=1;}else console.log('文档一致性检查通过。');
