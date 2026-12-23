// Trains the Blob Brawl God bot. Usage (needs `npm i playwright` and a Chromium for it):
//   node scripts/god-train/train.cjs <outdir> <budgetSeconds> [workers=4]
// Resumable: state.json in <outdir> keeps the weights and the training clock, so run it again with the same
// <outdir> to continue. Checkpoints (ck-<stage>.json and latest.json) are written when the clock passes 5m, 10m,
// 30m, 60m, 2h, 6h, 12h, 24h and then every 12h. Set GOD_PUBLISH=1 to also copy them to public/blob-brawl/god/
// (what the game loads) and keep god/index.json up to date.
// Other settings, all environment variables:
//   GOD_GAME_URL    train on the live game page (e.g. https://your-site) instead of the local copy in public/
//   GOD_UPLOAD_URL  site address to upload each checkpoint to (POST <url>/api/blob-brawl/god, see src/god.js)
//   GOD_UPLOAD_TOKEN  the secret that endpoint wants (never put it in a file in the repo)
//   GOD_TOTAL       stop for good when the training clock reaches this many seconds (1209600 = 14 days)
const {chromium}=require('playwright');const fs=require('fs');const path=require('path');const http=require('http');
const [out,budget,NW='4']=process.argv.slice(2);fs.mkdirSync(out,{recursive:true});
const PUB=path.join(__dirname,'../../public');
const srv=http.createServer((q,r)=>{const f=path.join(PUB,decodeURIComponent(q.url.split('?')[0]).replace(/\.\./g,''));
 fs.readFile(f.endsWith('/')?f+'index.html':f,(e,d)=>{if(e){r.writeHead(404);r.end();return}r.writeHead(200,{'content-type':f.endsWith('.js')?'text/javascript':f.endsWith('.json')?'application/json':'text/html'});r.end(d)})});
await_listen=()=>new Promise(ok=>srv.listen(0,'127.0.0.1',ok));
let URL;
const MARKS=[[300,'5m'],[600,'10m'],[1800,'30m'],[3600,'60m'],[7200,'120m'],[21600,'6h'],[43200,'12h'],[86400,'24h']];
const lib=fs.readFileSync(__dirname+'/worker.js','utf8');
let evSink=null; // set once the state exists: notable lines (checks, guard, refresh, step changes, checkpoints) are also kept in state.events for the Admin page
const log=(...a)=>{const m=a.join(' ');if(evSink&&/^\s*(vs Hard|guard|GUARD|learn from|refresh|step check|CURRICULUM|CHECKPOINT|TAKEOVER|started)/.test(m))evSink(m.trim());const s=new Date().toISOString().slice(11,19)+' '+m;console.log(s);fs.appendFileSync(path.join(out,'train.log'),s+'\n')};
const gauss=()=>{let u=0,v=0;while(!u)u=Math.random();v=Math.random();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v)};
(async()=>{
 if(process.env.GOD_GAME_URL)URL=process.env.GOD_GAME_URL.replace(/\/+$/,'')+'/blob-brawl/index.html';
 else{await await_listen();URL='http://127.0.0.1:'+srv.address().port+'/blob-brawl/index.html'}
 const b=await chromium.launch();const pages=[];
 for(let i=0;i<+NW;i++){const pg=await b.newPage();pg.on('pageerror',e=>log('PAGEERR',e.message));
  await pg.addInitScript(()=>{window.requestAnimationFrame=()=>0});
  await pg.goto(URL);await pg.waitForTimeout(600);await pg.waitForFunction(()=>typeof godFeat==='function');await pg.addScriptTag({content:lib});await pg.evaluate(([a,b,c])=>trShape(a,b,c),[+(process.env.GOD_H1||128),+(process.env.GOD_H2||64),+(process.env.GOD_HOLD||1)]);pages.push(pg)}
 const ev=(pg,th,thB,games,lvlB)=>pg.evaluate(([a,b2,g,l])=>trEval(a,b2,g,l),[th,thB,games,lvlB]);
 const rndG=(n,rnd=Math.random)=>{const R=k=>k[rnd()*k.length|0];const all=[],ch=[];return Array.from({length:n},()=>({wa:rnd()<.08?'fists':R(WK),wb:rnd()<.08?'fists':R(WK),ca:R(CH),cb:R(CH),flip:rnd()<.5}) /* flip: which side the learner starts on; the same for a candidate and its mirror image */)};
 const WK=await pages[0].evaluate(()=>TR_ALL),CH=await pages[0].evaluate(()=>TR_CH);
 // spread jobs over pages
 const par=async(jobs)=>{const res=new Array(jobs.length);let next=0;await Promise.all(pages.map(async pg=>{while(true){const i=next++;if(i>=jobs.length)return;res[i]=await jobs[i](pg)}}));return res};
 const score=r=>{ // fitness of a finished round for the learner
  const d=Math.max(-1,Math.min(1,(r.da-r.db)/200));
  // small penalties for doing nothing: pressing no button at all, and long stretches (8 s+) without dealing any damage
  const strict=S?S.stage>=4:FSTRICT; // step 5: winning counts more, partial credit (damage) less
  return r.win*(strict?1.6:1)+(strict?.4:.5)*(r.sa-r.sb)/3+(strict?.12:.3)*d+(r.win>0?.2*(1-r.t/100):0)-.15*(r.idle||0)-.1*(r.passive||0)
   // button mashing: the scripted Hard bot presses hit on 3.5% of steps and dash on 1.4%; going well beyond that costs a little
   -.4*Math.max(0,(r.pa||0)-.08)-.6*Math.max(0,(r.pd||0)-.04)
   // switching weapons (it never did): a small bonus for the first two real switches in a round, nothing for more
   +.03*Math.min(2,r.sw||0)/2};
 const sf=path.join(out,'state.json');let S;

 // ---- several machines: the leader (GOD_FOLLOW unset) shares each generation with helpers (GOD_FOLLOW=1..N-1) through the site's relay.
 // Candidate pair i (a candidate and its mirror image) is played by machine i%N; noise and games come from a seed, so everybody makes the same ones.
 let FSTRICT=false;
 const NWK=+(process.env.GOD_WORKERS||1),FOL=+(process.env.GOD_FOLLOW||0),RTOK=process.env.GOD_UPLOAD_TOKEN;
 const REL=(process.env.GOD_UPLOAD_URL||'').replace(/\/+$/,'')+'/api/blob-brawl/god/relay/';
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const rput=async(k,o)=>{try{const r=await fetch(REL+k,{method:'POST',headers:{Authorization:'Bearer '+RTOK,'Content-Type':'application/json'},body:JSON.stringify(o)});return r.ok}catch{return false}};
 const rget=async k=>{try{const r=await fetch(REL+k,{headers:{Authorization:'Bearer '+RTOK}});return r.ok?await r.json():null}catch{return null}};
 const mulb=a=>()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
 const gaussR=rnd=>{let u=0;while(!u)u=rnd();const v=rnd();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v)};
 const b64=a=>Buffer.from(new Float32Array(a).buffer).toString('base64');
 const unb64=s=>Float64Array.from(new Float32Array(new Uint8Array(Buffer.from(s,'base64')).buffer));
 const flr=a=>Array.from(a,v=>+v.toFixed(5));
 const epsOf=(seed,i,n)=>{const r=mulb(seed*7919+i*104729+1);return Float64Array.from({length:n},()=>gaussR(r))};
 const gamesOf=(seed,i,n)=>rndG(n,mulb(seed*6151+i*15485863+7));
 const evalPair=(pg,th0,sigma,seed,i,sg,R,hofTh,lvlB)=>{const e=epsOf(seed,i,th0.length);
  return ev(pg,flr(th0.map((v,k)=>v+sg*sigma*e[k])),hofTh,gamesOf(seed,i,R),lvlB).then(rs=>({s:rs.reduce((a,r)=>a+score(r),0)/rs.length,w:rs.filter(r=>r.win>0).length/rs.length}))};
 const mine=(pop,k)=>{const o=[];for(let i=k;i<pop;i+=NWK)for(const sg of[1,-1])o.push([i,sg]);return o};
 if(FOL){
  log('helper',FOL,'of',NWK,'waiting for work from the leader');let last='',idle=Date.now();
  while(Date.now()-idle<10800000){
   const t=await rget('task');if(!t||t.gen+':'+t.seed===last){await sleep(6000);continue}
   const th=await rget('theta'),hf=t.hof?await rget('hof'):null;if(!th||th.g!==t.gen||(t.hof&&(!hf||hf.g!==t.gen))){await sleep(2000);continue}
   last=t.gen+':'+t.seed;idle=Date.now();FSTRICT=!!t.strict;
   const th0=unb64(th.w),hofTh=hf?Array.from(unb64(hf.w)):null,m=mine(t.pop,FOL),t0=Date.now();
   const fr=await par(m.map(([i,sg])=>pg=>evalPair(pg,th0,t.sigma,t.seed,i,sg,t.R,hofTh,t.lvl)));
   const ok=await rput('res'+FOL,{gen:t.gen,seed:t.seed,v:fr.flatMap(x=>[+x.s.toFixed(4),+x.w.toFixed(3)])});
   log('helper',FOL,'gen',t.gen,m.length,'games sets in',((Date.now()-t0)/1000|0)+'s',ok?'sent':'SEND FAILED')}
  log('helper: no work for 3 hours, stopping');await b.close();srv.close();return}
 const H1=+(process.env.GOD_H1||128),H2=+(process.env.GOD_H2||64); // hidden layer sizes (a wider network: GOD_H1=256 GOD_H2=128 GOD_REV=7)
 const PG=process.env.GOD_MODE==='pg'; // policy gradient run instead of evolution strategies
 const TAKE=!!process.env.GOD_TAKEOVER; // a second run that trains in secret and only goes public (and stops the older run) once it beats the one on the site
 const REV=+(process.env.GOD_REV||6); // bump when the network's inputs change: old weights no longer fit, so training starts over
 if(fs.existsSync(sf)){try{S=JSON.parse(fs.readFileSync(sf))}catch{S=null}
  if(S&&S.rev!==REV){log('saved state is from an older network layout (rev',S.rev,'), starting over');for(const f of fs.readdirSync(out))if(/^(ck-.*|latest)\.json$/.test(f)||f==='state.json')fs.unlinkSync(path.join(out,f));S=null}
  if(S)log('resumed at',S.elapsed|0,'s gen',S.gen,'stage',S.stage)}
 // Net2Net widening: a (128,64) network becomes a (256,128) one that computes exactly the same function (every hidden unit is
 // copied once and the weights leaving a copied unit are halved), so the wider run starts as strong as the smaller one.
 const widen=(w,ni)=>{const h1=128,h2=64,A=256,B=128,NO=9,o2=ni*h1+h1,b2=o2+h1*h2,o3=b2+h2,b3=o3+h2*NO,n=new Array(ni*A+A+A*B+B+B*NO+NO);
  const p2=ni*A+A,q2=p2+A*B,p3=q2+B,q3=p3+B*NO;
  for(let i=0;i<ni;i++)for(let j=0;j<A;j++)n[i*A+j]=w[i*h1+j%h1];
  for(let j=0;j<A;j++)n[ni*A+j]=w[ni*h1+j%h1];
  for(let i=0;i<A;i++)for(let j=0;j<B;j++)n[p2+i*B+j]=w[o2+(i%h1)*h2+j%h2]/2;
  for(let j=0;j<B;j++)n[q2+j]=w[b2+j%h2];
  for(let i=0;i<B;i++)for(let k=0;k<NO;k++)n[p3+i*NO+k]=w[o3+(i%h2)*NO+k]/2;
  for(let k=0;k<NO;k++)n[q3+k]=w[b3+k];
  return n};
 if(!S&&process.env.GOD_INIT_FROM&&H1===256&&fs.existsSync(process.env.GOD_INIT_FROM)){
  const src=JSON.parse(fs.readFileSync(process.env.GOD_INIT_FROM));
  const wd=t=>t.length>60000?t:widen(t,src.ni); // a source that is already wide is used as it is
  S={...src,rev:REV,theta:wd(process.env.GOD_INIT_BEST&&src.gbest?src.gbest.theta:src.theta),adam:null,hof:src.hof.map(wd),uploaded:[],done:[],doneBelow:src.elapsed,took:false,events:[]};
  if(src.best)S.best={win:src.best.win,c:src.best.c,theta:wd(src.best.theta)};
  if(src.gbest)S.gbest={win:src.gbest.win,c:src.gbest.c,theta:wd(src.gbest.theta)};
  S.startGen=S.gen;
  log('started as a widened copy of the smaller run: gen',S.gen,'training seconds',Math.round(S.elapsed),'stage',S.stage)}
 if(!S){
  S={rev:REV,elapsed:0,gen:0,done:[],hof:[],adam:null,sigma:.04,stage:0,ema:0,stageGens:0};
  const t0=Date.now();log('collecting imitation data');
  const bc=await pages[0].evaluate(()=>{const {X,Y}=trCollect(40,4);const r=trBC(X,Y,10,11);r.n=X.length;r.groups=GOD.groups;
   // the cloned network is shy: rare buttons (attack, heavy) stay just under the on-threshold, so it hardly ever hits. Lift those two outputs.
   const b3=r.ni*GOD_H1+GOD_H1+GOD_H1*GOD_H2+GOD_H2+GOD_H2*GOD_NO;r.w[b3+5]+=2;r.w[b3+8]+=1;return r});log('samples',bc.n);S.groups=bc.groups;
  S.theta=bc.w;S.ni=bc.ni;S.elapsed=0; // the training clock (and the 5m, 10m... checkpoint schedule) starts after the imitation step
  log('imitation done loss',bc.loss.toFixed(3),'ni',bc.ni,'secs',Math.round((Date.now()-t0)/1000));
 }
 evSink=m=>{(S.events=S.events||[]).push([S.gen,m.slice(0,170)]);if(S.events.length>400)S.events.shift()};
 // hold test (GOD_HOLD=4): the network decides every 4th step only; the weights start from the old run, so its best-so-far records and league are cleared once
 if(+process.env.GOD_HOLD>1&&!S.holdInit){S.holdInit=1;S.gbest=null;S.best=null;S.hof=[]}
 const np=S.theta.length;let theta=Float64Array.from(S.theta);
 const adam=S.adam?{m:Float64Array.from(S.adam.m),v:Float64Array.from(S.adam.v),t:S.adam.t}:{m:new Float64Array(np),v:new Float64Array(np),t:0};
 // one-time reset (set GOD_RESET_ID in the workflow): go back to the best weights with fresh Adam moments, once per id
 if(process.env.GOD_RESET_ID&&S.resetId!==process.env.GOD_RESET_ID&&S.gbest){theta=Float64Array.from(S.gbest.theta);adam.m.fill(0);adam.v.fill(0);adam.t=0;S.resetId=process.env.GOD_RESET_ID;S.restoreGen=S.gen;log('reset to the best weights, fresh optimiser state (',S.resetId,')')}
 const POP=+(process.env.GOD_POP||64),LR=.01; // 64 candidates (32 mirrored pairs) per generation
 // live view: every few generations the current weights go to the site (token-protected, one row that is overwritten) so the
 // Admin page can show them changing during training
 let liveBusy=false;
 const live=async(extra)=>{
  if(liveBusy||!process.env.GOD_UPLOAD_URL||!TOKEN||(TAKE&&!S.took))return;liveBusy=true;
  try{const body=JSON.stringify({v:3,h1:H1,h2:H2,hist:S.hist||[],events:S.events||[],gen:S.gen,elapsed:Math.round(S.elapsed),stage:S.stage,ni:S.ni,groups:S.groups,w:Array.from(theta,v=>+v.toFixed(3)),...extra});
   const r=await fetch(process.env.GOD_UPLOAD_URL.replace(/\/+$/,'')+'/api/blob-brawl/god/live',{method:'POST',headers:{Authorization:'Bearer '+TOKEN,'Content-Type':'application/json'},body});
   if(!r.ok&&r.status!==429)log('live upload failed:',r.status)}catch(e){log('live upload failed:',e.message)}
  liveBusy=false};
 const save=()=>{S.theta=Array.from(theta);S.adam={m:Array.from(adam.m),v:Array.from(adam.v),t:adam.t};fs.writeFileSync(sf,JSON.stringify(S))};
 const fl=a=>Array.from(a,v=>+v.toFixed(5));
 const evalVs=async(th,n,hofTh,lv)=>{const per=Math.ceil(n/pages.length);const rs=(await par(pages.map(()=>pg=>ev(pg,fl(th),hofTh||null,rndG(per),lv===undefined?2:lv)))).flat();
  return {win:rs.filter(r=>r.win>0).length/rs.length,loss:rs.filter(r=>r.win<0).length/rs.length,n:rs.length,stocks:rs.reduce((a,r)=>a+r.sa-r.sb,0)/rs.length}};
 const start=Date.now(),base=S.elapsed;
 const now=()=>base+(Date.now()-start)/1000;
 let lastEval=0;
 const TOTAL=+process.env.GOD_TOTAL||0;
 // Every checkpoint file in the output folder that the site has not accepted yet is uploaded: at the start of each run
 // and after each new checkpoint. So a wrong token or a site that is down loses nothing; fix it, run again, and they go up.
 const TOKEN=(process.env.GOD_UPLOAD_TOKEN||'').trim();
 const upload=async(name)=>{
  const body=fs.readFileSync(path.join(out,`ck-${name}.json`),'utf8');
  try{const r=await fetch(process.env.GOD_UPLOAD_URL.replace(/\/+$/,'')+'/api/blob-brawl/god',{method:'POST',headers:{Authorization:'Bearer '+TOKEN,'Content-Type':'application/json'},body});
   if(!r.ok){const t=(await r.text()).slice(0,120);throw new Error(r.status+' '+t+(r.status===401?' (the site does not know this token: make a new one on the Admin page, God bot tab, put it in the Colab secret GOD_UPLOAD_TOKEN, and run the notebook again; nothing is lost, the checkpoint uploads then)':''))}
   log('uploaded',name);S.uploaded=Array.from(new Set([...(S.uploaded||[]),name]));return true}
  catch(e){log('upload of',name,'failed:',e.message);return false}
 };
 const uploadPending=async()=>{
  if(!process.env.GOD_UPLOAD_URL||!TOKEN||(TAKE&&!S.took))return;
  const names=fs.readdirSync(out).map(f=>/^ck-(.+)\.json$/.exec(f)).filter(Boolean).map(m=>m[1]).filter(n=>!(S.uploaded||[]).includes(n));
  for(const n of names)if(!(await upload(n)))break; // one failure (token, site down) stops the rest for now
  save();
 };
 // when the hidden run takes over: disable the older workflow and cancel its running job (its state is saved on cancel and stays on the "state" branch as a backup)
 const stopOld=()=>{try{const {execSync}=require('child_process'),R=process.env.GITHUB_REPOSITORY;if(!R||!process.env.GH_TOKEN){log('cannot stop the old run from here (no GitHub token): stop it by hand');return}
  execSync(`gh api -X PUT repos/${R}/actions/workflows/${process.env.GOD_STOP_WORKFLOW||'train.yml'}/disable`,{stdio:'pipe'});
  for(const st of['in_progress','queued']){const ids=execSync(`gh api "repos/${R}/actions/workflows/${process.env.GOD_STOP_WORKFLOW||'train.yml'}/runs?status=${st}" --jq '.workflow_runs[].id'`).toString().split(/\s+/).filter(Boolean);for(const id of ids)execSync(`gh api -X POST repos/${R}/actions/runs/${id}/cancel`,{stdio:'pipe'})}
  log('the older run is disabled and cancelled; its last state is on the state branch')}catch(err){log('could not stop the older run:',err.message)}};
 // one policy-gradient iteration: the pages play games with sampled buttons, the gradient is summed over the pages, one Adam step
 const PGLR=+(process.env.GOD_PG_LR||.1),PGN=+(process.env.GOD_PG_GAMES||32);
 const pgIter=async()=>{
  const pr=Math.random();let lvl=2,hofTh=null,opp='hard';
  if(pr<.2){lvl=1;opp='normal'}else if(pr<.4&&S.hof.length){hofTh=S.hof[Math.random()*S.hof.length|0];opp='self'}
  const per=Math.ceil(PGN/pages.length),th=fl(theta);
  const cs=await Promise.all(pages.map(pg=>pg.evaluate(([w,h,g,l])=>trPGcollect(w,h,g,l),[th,hofTh,rndG(per),lvl])));
  const n=cs.reduce((a,c)=>a+c.n,0),sum=cs.reduce((a,c)=>a+c.sum,0),sq=cs.reduce((a,c)=>a+c.sq,0),wins=cs.reduce((a,c)=>a+c.wins,0),games=cs.reduce((a,c)=>a+c.games,0);
  const mean=sum/n,std=Math.sqrt(Math.max(1e-8,sq/n-mean*mean))+1e-6;
  const gs=await Promise.all(pages.map(pg=>pg.evaluate(([m,sd])=>trPGgrad(m,sd),[mean,std])));
  const grad=new Float64Array(np),tot=gs.reduce((a,c)=>a+c.n,0)||1;for(const c of gs)for(let k=0;k<np;k++)grad[k]+=c.g[k]/tot;
  let nm=0;for(let k=0;k<np;k++)nm+=grad[k]*grad[k];nm=Math.sqrt(nm);const sc=nm>1?1/nm:1; // clip the gradient length to 1
  // plain gradient steps with momentum (Adam turned the noise of 40,000 steps into full-size steps on every weight and made the bot worse)
  for(let k=0;k<np;k++){adam.m[k]=.9*adam.m[k]+grad[k]*sc;theta[k]-=PGLR*adam.m[k]}
  if(S.gen%5===0)log('  pg: games',games,'steps',n,'return',mean.toFixed(3),'grad',nm.toFixed(3),'opp',opp);
  return {f:[mean],genWin:wins/games,opp}};
 await uploadPending();
 while(now()-base<+budget&&(!TOTAL||now()<TOTAL)){
  // opponents: the Hard bot, or an earlier version of ourselves
  // schedules: smaller steps and more rounds per candidate as training goes on (less noise, finer tuning)
  let sigma=0,lr=0,R=0,f=[0],genWin=0,opp='hard',main=false;const st=S.stage|0;
  if(PG){({f,genWin,opp}=await pgIter())}else{
  sigma=.05*(.3+.7*Math.exp(-S.elapsed/43200));lr=LR*(.3+.7*Math.exp(-S.elapsed/86400));R=6; // rounds per candidate: fixed at 6 (it used to grow to 10, which made generations too slow)
  // opponents: mostly the Hard bot; some earlier versions of itself; some Normal bots while it still loses to Hard (an easier signal)
  // curriculum: while it cannot beat the Hard bot it learns against Easy, then Normal, and moves up when it wins more than 60% of its
  // training games at the current step (a mix of the other levels stays in so nothing is forgotten). From stage 2 it also plays
  // earlier versions of itself (a league).
  const pr=Math.random();let hofTh=null,lvlB=2;
  const mix=[[[0,.8],[1,.2]],[[1,.7],[2,.2],[0,.1]],[[2,.6],[1,.15]],[[2,.5],[1,.15]],[[2,.6],[1,.25]]][st];
  let acc=0;lvlB=Math.min(st,2);for(const [lv,pw] of mix){acc+=pw;if(pr<acc){lvlB=lv;break}}
  opp=['easy','normal','hard'][lvlB];main=lvlB===st;
  // stage 3 (after it beats Hard): 35% its own earlier versions, 50% Hard and 15% Normal, so it keeps what it learned against the scripted bots
  if(st>=2&&S.hof.length&&pr>=acc){hofTh=S.hof[Math.random()*S.hof.length|0];opp='self';lvlB=2;main=false}
  // helpers (if any) take every NWK-th candidate pair; without answers from them the leader plays a smaller population by itself
  const seed=Math.floor(Math.random()*1e9),popE=NWK>1&&!S.helpers?Math.max(2,Math.ceil(POP/NWK)):POP,th0=Float64Array.from(Float32Array.from(theta)),tp=Date.now();
  const fr=new Array(2*popE);const put=(i,sg,x)=>{fr[2*i+(sg===1?0:1)]=x};
  if(NWK>1){const ok=await rput('theta',{g:S.gen,w:b64(th0)})&&(!hofTh||await rput('hof',{g:S.gen,w:b64(hofTh)}))&&await rput('task',{gen:S.gen,seed,sigma,R,pop:popE,lvl:lvlB,hof:!!hofTh,strict:S.stage>=4});if(!ok)log('relay: could not hand out the work')}
  const m0=NWK>1?mine(popE,0):Array.from({length:popE},(_,i)=>i).flatMap(i=>[[i,1],[i,-1]]);
  (await par(m0.map(([i,sg])=>pg=>evalPair(pg,th0,sigma,seed,i,sg,R,hofTh,lvlB)))).forEach((x,j)=>put(m0[j][0],m0[j][1],x));
  if(NWK>1){const own=Date.now()-tp,wait=S.helpers?Math.max(120000,own*.7):15000,t1=Date.now(),got=new Set();
   while(got.size<NWK-1&&Date.now()-t1<wait){for(let k=1;k<NWK;k++)if(!got.has(k)){const o=await rget('res'+k);if(o&&o.gen===S.gen&&o.seed===seed){mine(popE,k).forEach(([i,sg],j)=>put(i,sg,{s:o.v[2*j],w:o.v[2*j+1]}));got.add(k)}}
    if(got.size<NWK-1)await sleep(4000)}
   S.helpers=got.size;if(got.size<NWK-1&&got.size>0||S.gen%50===0)log('  helpers answered:',got.size,'of',NWK-1);
   const miss=[];for(let i=0;i<popE;i++)for(const sg of[1,-1])if(!fr[2*i+(sg===1?0:1)])miss.push([i,sg]);
   if(miss.length)(await par(miss.map(([i,sg])=>pg=>evalPair(pg,th0,sigma,seed,i,sg,R,hofTh,lvlB)))).forEach((x,j)=>put(miss[j][0],miss[j][1],x))}
  f=fr.map(x=>x.s);genWin=fr.reduce((a,x)=>a+x.w,0)/fr.length;
  // antithetic, centered ranks
  const idxs=Array.from({length:f.length},(_,i)=>i).sort((a,b)=>f[a]-f[b]);const rk=new Array(f.length);idxs.forEach((id,r)=>rk[id]=r/(f.length-1)-.5);
  const grad=new Float64Array(np);
  for(let i=0;i<popE;i++){const c=rk[2*i]-rk[2*i+1],e=epsOf(seed,i,np);for(let k=0;k<np;k++)grad[k]+=c*e[k]}
  adam.t++;const c1=1-Math.pow(.9,adam.t),c2=1-Math.pow(.999,adam.t);
  for(let k=0;k<np;k++){const g=-grad[k]/(popE*sigma)/2;adam.m[k]=.9*adam.m[k]+.1*g;adam.v[k]=.999*adam.v[k]+.001*g*g;theta[k]-=lr*(adam.m[k]/c1)/(Math.sqrt(adam.v[k]/c2)+1e-8)+1e-5*theta[k]}
  }
  S.gen++;S.elapsed=now();let realCheck=null;
  if(main){S.ema=S.gen>1&&S.ema?S.ema*.8+genWin*.2:genWin;S.stageGens=(S.stageGens|0)+1;S.lastWin=S.ema;
   // steps 0 and 1: the smoothed win rate of the training games decides (> 60%). Step 2 (Hard) is judged on the real network instead of the
   // randomly perturbed copies (those win about 8 points less): every 10 generations it plays 100 games against Hard and needs 50%.
   const advance=()=>{S.stage=st+1;S.stageGens=0;S.ema=0;S.hof.push(fl(theta));if(S.hof.length>12)S.hof.shift();log('CURRICULUM: now training against',['Easy','Normal','Hard','its own earlier versions (league)'][S.stage])};
   if(st<2&&S.stageGens>=10&&S.ema>.6)advance();
   else if(st===2&&S.stageGens>=10&&S.stageGens%10===0)realCheck=advance}
  if(realCheck){const e=await evalVs(theta,100);log('  step check vs Hard (real network, 100 games):',(e.win*100).toFixed(0)+'%');if(e.win>=.5)realCheck()}
  (S.hist=S.hist||[]).push([S.gen,+(f.reduce((a,b)=>a+b,0)/f.length).toFixed(3),+Math.max(...f).toFixed(3),+genWin.toFixed(3),+(S.ema||0).toFixed(3),S.stage|0,['easy','normal','hard','self'].indexOf(opp),+sigma.toFixed(4),R]); // [gen, mean fitness, best fitness, win rate, smoothed win rate, step] for the Admin progress graph
  if(S.hist.length>1500)S.hist=S.hist.filter((_,i)=>i%2===0||i>S.hist.length-300);
  if(S.gen%2===0)live({opp,meanFit:+(f.reduce((a,b)=>a+b,0)/f.length).toFixed(3),maxFit:+Math.max(...f).toFixed(3),win:+genWin.toFixed(3),ema:+(S.ema||0).toFixed(3),sigma:+sigma.toFixed(4),lr:+lr.toFixed(4)});
  const mean=f.reduce((a,b)=>a+b,0)/f.length;
  if(S.gen%5===0||S.gen<3)log('gen',S.gen,'meanFit',mean.toFixed(3),'max',Math.max(...f).toFixed(3),'opp',opp,'stage',S.stage,'win',(genWin*100).toFixed(0)+'%','ema',((S.ema||0)*100).toFixed(0)+'%','sigma',sigma.toFixed(3),'R',R);
  if(S.gen%40===0){
   // one check = 100 games against Hard and 60 against Normal; c is the combined number the guard watches (60% Hard, 40% Normal)
   const chk=async()=>{const h=await evalVs(theta,100),n=await evalVs(theta,60,null,1);return {...h,n:n.win,c:.6*h.win+.4*n.win}};
   let e=await chk();S.lastWin=e.win;log('  vs Hard: win',(e.win*100).toFixed(0)+'%','loss',(e.loss*100).toFixed(0)+'%','stockDiff',e.stocks.toFixed(2),'(100 games), vs Normal',(e.n*100).toFixed(0)+'% (60 games)');
   // guard against forgetting: track the best weights seen; if a check falls more than 8 points (combined) below it AND a second check agrees, go back to the best
   if(!S.gbest&&S.best)S.gbest={win:S.best.win,theta:S.best.theta};
   if(S.gbest&&S.gbest.c==null)S.gbest.c=.6*S.gbest.win+.4*.7;
   if(!process.env.GOD_NOGUARD&&S.gbest&&e.c<S.gbest.c-.08){const e2=await chk(),avg=(e.c+e2.c)/2;log('  guard: second check Hard',(e2.win*100).toFixed(0)+'%, Normal',(e2.n*100).toFixed(0)+'%, combined average',(avg*100).toFixed(0)+'% vs best',(S.gbest.c*100).toFixed(0)+'%');
    if(avg<S.gbest.c-.08){theta=Float64Array.from(S.gbest.theta);adam.m.fill(0);adam.v.fill(0);adam.t=0;S.restores=(S.restores||0)+1;S.restoreGen=S.gen;log('  GUARD: forgetting confirmed, back to the best weights (restore #'+S.restores+')');e=e2}else e={...e,c:avg,win:(e.win+e2.win)/2}}
   // the best is only replaced by a clearly better one, so one lucky check does not become the target
   if(!S.gbest||e.c>S.gbest.c+.03){S.gbest={win:e.win,c:e.c,theta:Array.from(theta)};S.gbestGen=S.gen}
   // learn from its own wins (from step 4 on, every 3rd check): a very small nudge towards the moves of games it won against Hard,
   // kept only if the 100-game win rate against Hard does not drop by more than 2 points
   if(!PG&&S.stage>=3&&S.gen%120===0){try{
    const r=await pages[0].evaluate(([w,g])=>trSelfImit(w,g,2,1,.00002),[Array.from(theta),rndG(40)]);
    if(!r.w)log('  learn from own wins: too few wins ('+r.won+' of 40 games)');
    else{const eb=await evalVs(Float64Array.from(r.w),100),ok=eb.win>=e.win-.02;log('  learn from own wins:',r.n,'steps from',r.won,'won games, Hard',(eb.win*100).toFixed(0)+'% vs',(e.win*100).toFixed(0)+'% before',ok?'(kept)':'(dropped)');
     if(ok){theta=Float64Array.from(r.w);adam.m.fill(0);adam.v.fill(0);adam.t=0}}}catch(err){log('  learn from own wins failed:',err.message)}}
   // step 5 (Hard focus): when the league step has not found a new best for 100 generations, play mostly Hard with stricter scoring
   if(S.gbestGen==null)S.gbestGen=S.gen-100;
   if(S.stage===3&&S.gen-S.gbestGen>=100){S.stage=4;S.stageGens=0;S.hof.push(fl(theta));if(S.hof.length>12)S.hof.shift();log('CURRICULUM: now training mostly against Hard with stricter scoring (step 5)')}}
  if(S.gen%(S.stage>=3?25:40)===0&&S.stage>=1){S.hof.push(fl(theta));if(S.hof.length>12)S.hof.shift()}
  const marks=MARKS.slice();for(let h=36;h<=24*365;h+=12)marks.push([h*3600,h+'h']);
  if(TAKE&&S.took)for(let h=15;h<=336;h+=3)if(!marks.some(k=>k[0]===h*3600))marks.push([h*3600,h+'h']); // once public: a checkpoint every 3 hours of training so the site follows
  if(TAKE&&!S.took)for(let m=90;m<36*60;m+=30)if(!marks.some(k=>k[0]===m*60))marks.push([m*60,m%60===0?m/60+'h':m+'m']); // the hidden run is compared with the public one every 30 minutes from 1h30m on
  for(const [sec,name] of marks)if(S.elapsed>=sec&&sec>(S.doneBelow||0)&&!S.done.includes(name)){
   let e=await evalVs(theta,120),eN=await evalVs(theta,60,null,1),ckTh=theta,note='';S.done.push(name);
   // never ship a regression: judged on the combined number (60% Hard, 40% Normal). If the current weights are clearly worse than the best
   // seen so far, ship (and go back to) the best. A best from before Normal was tracked counts as 70% against Normal.
   const comb=(h,n)=>.6*h+.4*n,bestC=()=>S.best?(S.best.c!=null?S.best.c:comb(S.best.win,.7)):-1;
   if(S.best&&bestC()>comb(e.win,eN.win)+.04){const eb=await evalVs(Float64Array.from(S.best.theta),120),nb=await evalVs(Float64Array.from(S.best.theta),60,null,1);
    if(comb(eb.win,nb.win)>comb(e.win,eN.win)){const gap=bestC()-comb(e.win,eN.win);ckTh=Float64Array.from(S.best.theta);e=eb;eN=nb;note=' (best so far, current was worse)';if(gap>.08)theta=Float64Array.from(S.best.theta)}}
   if(!S.best||comb(e.win,eN.win)>=bestC())S.best={win:e.win,c:comb(e.win,eN.win),theta:Array.from(ckTh)};
   const eE=await evalVs(ckTh,60,null,0);
   const ck={hold:+process.env.GOD_HOLD>1?+process.env.GOD_HOLD:undefined,rev:REV,vsEasy:{win:eE.win},vsNormal:{win:eN.win},v:3,stage:PG?'p'+name:name,trainSeconds:Math.round(S.elapsed),gen:S.gen,ni:S.ni,h1:H1,h2:H2,no:9,groups:S.groups,vsHard:e,w:fl(ckTh)};
   fs.writeFileSync(path.join(out,`ck-${name}.json`),JSON.stringify(ck));fs.writeFileSync(path.join(out,'latest.json'),JSON.stringify(ck));
   if(process.env.GOD_PUBLISH){const d=path.join(PUB,'blob-brawl/god');fs.mkdirSync(d,{recursive:true});for(const n of[`ck-${name}.json`,'latest.json'])fs.copyFileSync(path.join(out,n),path.join(d,n.replace('ck-','')));const ip=path.join(d,'index.json');let idx=[];try{idx=JSON.parse(fs.readFileSync(ip))}catch{}idx=idx.filter(c=>c.stage!==name);idx.push({stage:PG?'p'+name:name,trainSeconds:ck.trainSeconds,gen:ck.gen,win:e.win});fs.writeFileSync(ip,JSON.stringify(idx))}
   log('CHECKPOINT',name+note,'win vs Hard',(e.win*100).toFixed(0)+'%','loss',(e.loss*100).toFixed(0)+'%','stockDiff',e.stocks.toFixed(2),'| vs Easy',(eE.win*100).toFixed(0)+'%','vs Normal',(eN.win*100).toFixed(0)+'%');
   if(TAKE&&!S.took&&sec>=5400){
    // is the hidden run better than the bot on the site? Its win rate against Hard (320 games in all) must beat the public checkpoint's by 3 points
    try{const list=await fetch(process.env.GOD_UPLOAD_URL.replace(/\/+$/,'')+'/api/blob-brawl/god').then(r=>r.json());
     const cur=list.filter(c=>c.win!=null).sort((a,b)=>b.trainSeconds-a.trainSeconds)[0];
     if(cur&&e.win<cur.win-.15){log('TAKEOVER CHECK: hidden run',(e.win*100).toFixed(0)+'% vs Hard, public bot',(cur.win*100).toFixed(0)+'% - too far behind, skipping the long test');await uploadPending();continue}
     const e2=await evalVs(ckTh,PG?300:200),big=(e.win*120+e2.win*(PG?300:200))/(PG?420:320);
     log('TAKEOVER CHECK: hidden run',(big*100).toFixed(0)+'% vs Hard, public bot',cur?(cur.win*100).toFixed(0)+'% ('+cur.stage+')':'none');
     if(PG&&(note||S.elapsed-S.doneBelow<5400||S.gen-(S.restoreGen||S.startGen||0)<100)){log('TAKEOVER CHECK skipped: weights not trained long enough by this run since the start or the last restore')}
     else if(!cur||(big>=cur.win+(PG?.05:.03)&&(!PG||(eN.win>=(cur.normal??0)-.05&&eE.win>=(cur.easy??0)-.05)))){S.took=true;log('TAKEOVER: the hidden run is better, publishing it');await uploadPending();stopOld()}}
    catch(err){log('takeover check failed:',err.message)}}
   await uploadPending();
  }
  if(S.gen%5===0)save();
 }
 save();log('budget done at',S.elapsed|0,'s');await b.close();srv.close();
})();
