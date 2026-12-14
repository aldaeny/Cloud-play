// Real Docker image/native Prisma/isolated PostgreSQL. No production URL read.
import assert from 'node:assert/strict';
import {execFileSync,spawnSync,spawn} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
const image='cloudplay-api:isolated-verification',network='cloudplay-runtime-fixture',db='cloudplay-runtime-db',api='cloudplay-runtime-api';
const run=(args,opts={})=>execFileSync('docker',args,{timeout:180000,stdio:['pipe','pipe','pipe'],...opts}).toString().trim();
const checks=[];
const passed=label=>{checks.push(label);console.log('PASS '+label);};
const password=randomBytes(24).toString('hex');
const config={NODE_ENV:'production',API_END_USER_AUTHORITY:'supabase',DATABASE_URL:`postgresql://postgres:${password}@${db}:5432/postgres?connection_limit=3&pool_timeout=5&connect_timeout=1`,JWT_ACCESS_SECRET:randomBytes(32).toString('hex'),JWT_REFRESH_SECRET:randomBytes(32).toString('hex'),ADMIN_JWT_SECRET:randomBytes(32).toString('hex'),XTREAM_ENCRYPTION_KEY:randomBytes(32).toString('hex'),DEFAULT_TENANT_ID:randomUUID()};
const envArgs=Object.entries(config).flatMap(([k,v])=>['-e',k+'='+v]);
let ownedNetwork=false,ownedDb=false,ownedApi=false;
const waitHealth=async(expected,limit=40)=>{for(let i=0;i<limit;i++){try{const code=run(['exec',api,'node','-e',"fetch('http://127.0.0.1:3000/health',{signal:AbortSignal.timeout(6000)}).then(r=>console.log(r.status)).catch(()=>process.exit(1))"]);if(code===String(expected))return;}catch{}await wait(500);}throw new Error('HEALTH_CHECK_FAILED');};
try{
 run(['version']);
 assert.equal(run(['image','inspect','--format','{{.Config.User}}',image]),'node');
 const baked=JSON.parse(run(['image','inspect','--format','{{json .Config.Env}}',image]));
 assert.ok(!baked.some(s=>/^(?:DATABASE_URL|JWT_ACCESS_SECRET|JWT_REFRESH_SECRET|ADMIN_JWT_SECRET|XTREAM_ENCRYPTION_KEY|XTREAM_PROXY_SECRET|PLAYLIST_PROXY_SECRET|EXTERNAL_GEO_SIGNING_KEY|SUPABASE.*)=/.test(s)));
 assert.equal(run(['run','--rm',image,'node','-e',"const fs=require('fs');for(const p of ['/app/.env','/app/.env.docker-canary','/app/.git','/app/docs'])if(fs.existsSync(p))process.exit(1);console.log('clean')"]),'clean');
 passed('runtime image is non-root; no baked credential env, root env/canary/git/docs files');
 const engines=run(['run','--rm',image,'node','-e',"const fs=require('fs');const p='/app/node_modules/.prisma/client';const e=fs.readdirSync(p).filter(n=>/^libquery_engine-.*\\.so\\.node$/.test(n));if(!e.length)process.exit(1);for(const n of e)require(p+'/'+n);console.log(e.join(','))"]);
 assert.match(engines,/debian-openssl-3\.0/);passed('actual native Prisma engine loads in Debian/OpenSSL3 Node22 runtime image');
 assert.throws(()=>run(['run','--rm',image]),error=>String(error.stderr||'').includes('Production JWT secrets must be distinct'));passed('production startup fails closed without mandatory configuration');
 run(['network','create',network]);ownedNetwork=true;
 {const unreachableDbUrl='postgresql://isolated:isolated@127.0.0.1:1/postgres?connection_limit=3&pool_timeout=2&connect_timeout=1';
  let dbOutput='',dbExited=false;
  try{run(['run','--rm','--network',network,...envArgs,'-e','DATABASE_URL='+unreachableDbUrl,image]);dbExited=false;}
  catch(e){dbExited=true;dbOutput=String(e.stderr||'')+String(e.stdout||'');}
  console.log('::notice title=Docker unreachable DB output::'+JSON.stringify({exited:dbExited,output:dbOutput.slice(0,1500)}));
  if(dbOutput.includes('No driver (HTTP)')||dbOutput.includes('platform-express')){
   let diag='';
   try{diag=run(['run','--rm',image,'node','-e',"const path=require('path');const mod=require('module');const corePath=require.resolve('@nestjs/core',{paths:['/app']});const coreDir=path.dirname(corePath);const r=mod.createRequire(coreDir);try{const pe=r('@nestjs/platform-express');console.log('LOADED:ExpressAdapter='+typeof pe.ExpressAdapter)}catch(e){console.log('FAILED:'+e.message);const fs=require('fs');const idx='/app/apps/api/node_modules/@nestjs/platform-express/index.js';if(fs.existsSync(idx)){const src=fs.readFileSync(idx,'utf8');const reqs=[...src.matchAll(/require\\(['\"]([^'\"]+)['\"]\\)/g)].map(m=>m[1]);console.log('requires:'+reqs.join(','));for(const q of reqs){try{r(q);console.log(q+':OK')}catch(e2){console.log(q+':FAIL:'+e2.message.slice(0,200))}}}}"]);}
   catch(e2){diag=String(e2.stderr||e2.stdout||'');}
   console.log('::error title=Docker platform-express diagnostic::'+diag.slice(0,2000));
  }
  assert.ok(dbExited,'container must exit non-zero when database is unreachable');
  assert.match(dbOutput,/P1\d{3}|database server|ECONNREFUSED|Connection refused|PrismaClient|Timed out/i,'unreachable DB output must indicate connection failure: '+dbOutput.slice(0,300));
 }
 passed('startup rejects unreachable isolated database with native connection failure');
 run(['run','-d','--name',db,'--label','cloudplay.fixture=docker-native','--network',network,'-e','POSTGRES_PASSWORD='+password,'postgres:17']);ownedDb=true;
 let ready=false;for(let i=0;i<40;i++){try{run(['exec',db,'pg_isready','-h','127.0.0.1','-U','postgres']);ready=true;break;}catch{}await wait(500);}assert.ok(ready);
 for(const dir of (await readdir('apps/api/prisma/migrations')).sort()){
  if(dir==='migration_lock.toml')continue;
  run(['exec','-i',db,'psql','-U','postgres','-v','ON_ERROR_STOP=1'],{input:await readFile('apps/api/prisma/migrations/'+dir+'/migration.sql')});
 }
 passed('all current migrations applied to disposable PostgreSQL17 with ON_ERROR_STOP');
 run(['run','-d','--init','--name',api,'--label','cloudplay.fixture=docker-native','--network',network,...envArgs,image]);ownedApi=true;await waitHealth(200);
 const probe=JSON.parse(run(['exec',api,'node','-e',"const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();(async()=>{const n=await p.tenant.count();const rows=await p.$queryRaw`SELECT count(*)::int AS connections FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend'`;console.log(JSON.stringify({tenants:n,connections:rows[0].connections}));await p.$disconnect()})().catch(()=>process.exit(1))"]));
 assert.equal(probe.tenants,0);assert.ok(probe.connections<=6);passed('running production image executes actual native Prisma model query; explicit per-process pool3 budget');
 // Controlled one-connection native pool: measure actual queued requests and
 // P2024 timeouts, not merely pg_stat_activity connection counts. Separate
 // process/URL leaves the running API pool configuration unchanged.
 const saturation=JSON.parse(run(['exec',api,'node','-e',"const {PrismaClient}=require('@prisma/client');const u=new URL(process.env.DATABASE_URL);u.searchParams.set('connection_limit','1');u.searchParams.set('pool_timeout','1');const p=new PrismaClient({datasources:{db:{url:u.href}}});(async()=>{await p.$connect();const start=performance.now();const rows=await Promise.allSettled(Array.from({length:16},()=>p.$queryRaw`SELECT pg_sleep(0.2)::text`));const failed=rows.filter(r=>r.status==='rejected');if(!failed.length||rows.every(r=>r.status==='rejected')||failed.some(r=>r.reason.code!=='P2024'))throw new Error('POOL_EXPECTATION');const recovery=performance.now();await p.tenant.count();console.log(JSON.stringify({status:'PASS',connection_limit:1,concurrent_queries:16,completed:rows.length-failed.length,p2024_timeouts:failed.length,elapsed_ms:Math.round(performance.now()-start),recovery_query_ms:+(performance.now()-recovery).toFixed(3),rss_bytes:process.memoryUsage().rss}));await p.$disconnect()})().catch(()=>process.exit(1))"]));
 assert.ok(saturation.p2024_timeouts>0);passed('actual native one-connection pool queues concurrent queries, returns P2024 under saturation and recovers');
 const held=spawn('docker',['exec',api,'node','-e',"const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.$transaction(async t=>{await t.tenant.create({data:{id:'11111111-1111-4111-8111-111111111111'}});console.log('TX_READY');await t.$executeRaw`SELECT pg_sleep(10)`;},{timeout:15000}).then(()=>process.exit(1),async()=>{await p.$disconnect();console.log('TX_ABORTED');})"],{stdio:['ignore','pipe','ignore']});
 let heldOutput='';let timer;const readyTx=new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(new Error('TX_READY_TIMEOUT')),10000);held.stdout.on('data',chunk=>{heldOutput+=chunk.toString();if(heldOutput.includes('TX_READY'))resolve();});held.once('error',()=>reject(new Error('TX_EXEC_FAILED')));});
 const heldDone=new Promise(resolve=>held.once('exit',resolve));
 try{await readyTx;}finally{clearTimeout(timer);}
 run(['stop','-t','5',db]);await waitHealth(503,10);passed('health/readiness returns503 during actual DB outage');
 const aborted=await Promise.race([heldDone,wait(20000).then(()=>-1)]);assert.equal(aborted,0);assert.ok(heldOutput.includes('TX_ABORTED'));passed('real in-flight native transaction aborts during database outage');
 run(['start',db]);await waitHealth(200,40);passed('same running application reconnects after isolated DB restart');
 assert.equal(run(['exec',api,'node','-e',"const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.tenant.count().then(async n=>{console.log(n);await p.$disconnect();}).catch(()=>process.exit(1))"]),'0');passed('database restart preserves committed state and rolls back interrupted fixture transaction');
 // Real admitted HTTP requests inside the production API image. Pausing only
 // the disposable DB holds readiness queries in flight; separate client image
 // survives API exit and asserts every admitted response body, not just TCP ACK.
 run(['pause',db]);
 let clientOutput='';
 const client=spawn('docker',['run','--rm','--network',network,image,'node','-e',"const http=require('http');let sent=0;Promise.all(Array.from({length:8},()=>new Promise((resolve,reject)=>{const q=http.get('http://cloudplay-runtime-api:3000/health',r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>{if(r.statusCode!==200||JSON.parse(b).database!=='connected')reject(new Error());else resolve();});});q.on('finish',()=>{if(++sent===8)console.log('CLIENT_SENT');});q.on('error',reject);}))).then(()=>console.log('CLIENT_ALL_8_OK'),()=>process.exit(1));"],{stdio:['ignore','pipe','ignore']});
 const clientDone=new Promise(resolve=>client.once('exit',resolve));
 const clientReady=new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(new Error('DRAIN_CLIENT_TIMEOUT')),10000);client.stdout.on('data',b=>{clientOutput+=b.toString();if(clientOutput.includes('CLIENT_SENT')){clearTimeout(t);resolve();}});client.once('error',()=>{clearTimeout(t);reject(new Error('DRAIN_CLIENT_FAILED'));});});
 try{
  await clientReady;await wait(200);run(['kill','--signal=TERM',api]);
  let admitted=false;for(let i=0;i<40;i++){const logs=run(['logs',api]);if(logs.includes('HTTP_DRAIN_STARTED active=8')){admitted=true;break;}await wait(50);}assert.ok(admitted,'all eight requests admitted before SIGTERM');
 }finally{run(['unpause',db]);}
 assert.equal(await Promise.race([clientDone,wait(20000).then(()=>-1)]),0);assert.ok(clientOutput.includes('CLIENT_ALL_8_OK'));
 let ended=false;for(let i=0;i<40;i++){if(run(['inspect','--format','{{.State.Running}}',api])==='false'){ended=true;break;}await wait(100);}assert.ok(ended);
 assert.equal(run(['inspect','--format','{{.State.ExitCode}}',api]),'0');assert.ok(run(['logs',api]).includes('HTTP_DRAIN_COMPLETED active=0'));
 passed('SIGTERM under real eight-request HTTP load drains every admitted response before Prisma teardown; no body loss');
 run(['start',api]);await waitHealth(200);passed('production API recovers after loaded HTTP drain and restart');
 // /health is the existing database-aware readiness contract. Do not invent a
 // second endpoint or claim liveness is independent of database availability.
 const start=performance.now();run(['stop','-t','10',api]);
 const exit=JSON.parse(run(['inspect','--format','{{json .State}}',api]));assert.equal(exit.ExitCode,0);assert.equal(exit.OOMKilled,false);assert.ok(performance.now()-start<11000);passed('SIGTERM executes graceful app.close/disconnect and exits0 without forced kill');
 run(['start',api]);await waitHealth(200);passed('production image restarts; native DB/health remains intact');
 const result={status:'PASS',scope:'real Docker production image; isolated PostgreSQL17 only',checks,pool_saturation:saturation,engine:engines,node:run(['exec',api,'node','--version']),production_accessed:false,secret_values_exported:false};
 await writeFile('docker-runtime-evidence.json',JSON.stringify(result,null,2)+'\n');console.log('::notice title=Docker native runtime assertions::'+JSON.stringify(result));
}catch(error){
 let diagnostic={};
 if(ownedApi){
  const output=spawnSync('docker',['logs',api],{encoding:'utf8',timeout:10000});const logs=String(output.stdout||'')+String(output.stderr||'');
  const state=JSON.parse(run(['inspect','--format','{{json .State}}',api]));
  diagnostic={container_exit:state.ExitCode,oom_killed:state.OOMKilled,missing_modules:[...logs.matchAll(/Cannot find module '([a-zA-Z0-9_@./-]+)'/g)].map(m=>m[1]),prisma_codes:[...new Set(logs.match(/P10[0-9]{2}/g)||[])],missing_packages:[...logs.matchAll(/The "([a-zA-Z0-9_@./-]+)" package is missing/g)].map(m=>m[1]),config_errors:['Production JWT secrets','Production DATABASE_URL','Production end-user authority','Production database requires','Production XTREAM_ENCRYPTION_KEY','Production DEFAULT_TENANT_ID'].filter(s=>logs.includes(s))};
 }
 const result={status:'FAIL',diagnostic,completed_checks:checks,checkpoint:'after_check_'+checks.length,error_type:['AssertionError','Error','TypeError'].includes(error?.name)?error.name:'Error',exit_status:typeof error?.status==='number'?error.status:null,actual:typeof error?.actual==='number'?error.actual:null,expected:typeof error?.expected==='number'?error.expected:null,production_accessed:false};
 await writeFile('docker-runtime-evidence.json',JSON.stringify(result,null,2)+'\n');console.log('::error title=Docker native runtime failure::'+JSON.stringify(result));process.exitCode=1;

}finally{
 if(ownedApi)run(['rm','-f',api]);if(ownedDb)run(['rm','-f',db]);if(ownedNetwork)run(['network','rm',network]);
}
