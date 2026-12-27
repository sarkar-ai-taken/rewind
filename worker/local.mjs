// Development only. Keep on loopback and never serve a directory listing.
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {issue,validate} from './index.mjs';

const repo='repos/sarkar-ai-taken/rewind-search-logs';
function github(path,body) {
  return new Promise((resolve,reject)=>{
    const args=['api','--hostname','github.com',path];
    if (body) args.push('--input','-');
    const child=execFile('gh',args,{timeout:10000},(err,out)=>{
      if (err) return reject(new Error('GitHub request failed'));
      try { resolve(JSON.parse(out)); } catch { reject(new Error('Invalid response')); }
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(body);
  });
}

let count=0;
setInterval(()=>{ count=0; },60000).unref();
createServer(async(req,res)=>{
  const done=status=>{res.writeHead(status);res.end()};
  if (req.headers.host!=='127.0.0.1:8790') return done(403);
  res.setHeader('Cache-Control','no-store');
  if (req.method==='GET') {
    const path=new URL(req.url,'http://127.0.0.1:8790').pathname;
    if (!/^\/(index\.html|icon\.svg|icon-\d+\.png|manifest\.webmanifest|covers\/\d+\.jpg|data\/[a-z-]+\.json)?$/.test(path)) return done(404);
    try {
      const name=path==='/'?'index.html':path.slice(1);
      const data=await readFile(new URL('../'+name,import.meta.url));
      res.setHeader('Content-Type',({html:'text/html; charset=utf-8',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',webmanifest:'application/manifest+json',json:'application/json'})[name.split('.').pop()]);
      res.end(data);
    } catch { done(404); }
    return;
  }
  if (req.headers.origin!=='http://127.0.0.1:8790' || req.method!=='POST' ||
      req.headers['content-type']!=='application/json') return done(403);
  if (++count>30) return done(429);
  let record, raw='';
  try {
    req.setEncoding('utf8');
    for await (const chunk of req) { raw+=chunk; if (raw.length>2048) return done(413); }
    record=validate(req.url,JSON.parse(raw));
  } catch { return done(400); }
  if (!record) return done(400);
  try {
    if ((await github(repo)).visibility!=='private') return done(503);
    await github(repo+'/issues',JSON.stringify(issue(record)));
    done(204);
  } catch { done(503); }
}).listen(8790,'127.0.0.1');
