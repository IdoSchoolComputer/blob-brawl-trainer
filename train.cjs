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
const log=(...a)=>{const s=new Date().toISOString().slice(11,19)+' '+a.join(' ');console.log(s);fs.appendFileSync(path.join(out,'train.log'),s+'\n')};
const gauss=()=>{let u=0,v=0;while(!u)u=Math.random();v=Math.random();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v)};
(async()=>{
 if(process.env.GOD_GAME_URL)URL=process.env.GOD_GAME_URL.replace(/\/+$/,'')+'/blob-brawl/index.html';
 else{await await_listen();URL='http://127.0.0.1:'+srv.address().port+'/blob-brawl/index.html'}
 const b=await chromium.launch();const pages=[];
 for(let i=0;i<+NW;i++){const pg=await b.newPage();pg.on('pageerror',e=>log('PAGEERR',e.message));
  await pg.addInitScript(()=>{window.requestAnimationFrame=()=>0});
  await pg.goto(URL);await pg.waitForTimeout(600);await pg.waitForFunction(()=>typeof godFeat==='function');await pg.addScriptTag({content:lib});pages.push(pg)}
 const ev=(pg,th,thB,games,lvlB)=>pg.evaluate(([a,b2,g,l])=>trEval(a,b2,g,l),[th,thB,games,lvlB]);
 const rndG=n=>{const R=k=>k[Math.random()*k.length|0];const all=[],ch=[];return Array.from({length:n},()=>({wa:Math.random()<.08?'fists':R(WK),wb:Math.random()<.08?'fists':R(WK),ca:R(CH),cb:R(CH),flip:Math.random()<.5}) /* flip: which side the learner starts on; the same for a candidate and its mirror image */)};
 const WK=await pages[0].evaluate(()=>TR_ALL),CH=await pages[0].evaluate(()=>TR_CH);
 // spread jobs over pages
 const par=async(jobs)=>{const res=new Array(jobs.length);let next=0;await Promise.all(pages.map(async pg=>{while(true){const i=next++;if(i>=jobs.length)return;res[i]=await jobs[i](pg)}}));return res};
 const score=r=>{ // fitness of a finished round for the learner
  const d=Math.max(-1,Math.min(1,(r.da-r.db)/200));
  // small penalties for doing nothing: pressing no button at all, and long stretches (8 s+) without dealing any damage
  return r.win*1+.5*(r.sa-r.sb)/3+.3*d+(r.win>0?.2*(1-r.t/100):0)-.15*(r.idle||0)-.1*(r.passive||0)
   // button mashing: the scripted Hard bot presses hit on 3.5% of steps and dash on 1.4%; going well beyond that costs a little
   -.4*Math.max(0,(r.pa||0)-.08)-.6*Math.max(0,(r.pd||0)-.04)};
 const sf=path.join(out,'state.json');let S;
 const REV=6; // bump when the network's inputs change: old weights no longer fit, so training starts over
 if(fs.existsSync(sf)){try{S=JSON.parse(fs.readFileSync(sf))}catch{S=null}
  if(S&&S.rev!==REV){log('saved state is from an older network layout (rev',S.rev,'), starting over');for(const f of fs.readdirSync(out))if(/^(ck-.*|latest)\.json$/.test(f)||f==='state.json')fs.unlinkSync(path.join(out,f));S=null}
  if(S)log('resumed at',S.elapsed|0,'s gen',S.gen,'stage',S.stage)}
 if(!S){
  S={rev:REV,elapsed:0,gen:0,done:[],hof:[],adam:null,sigma:.04,stage:0,ema:0,stageGens:0};
  const t0=Date.now();log('collecting imitation data');
  const bc=await pages[0].evaluate(()=>{const {X,Y}=trCollect(40,4);const r=trBC(X,Y,10,11);r.n=X.length;r.groups=GOD.groups;
   // the cloned network is shy: rare buttons (attack, heavy) stay just under the on-threshold, so it hardly ever hits. Lift those two outputs.
   const b3=r.ni*GOD_H1+GOD_H1+GOD_H1*GOD_H2+GOD_H2+GOD_H2*GOD_NO;r.w[b3+5]+=2;r.w[b3+8]+=1;return r});log('samples',bc.n);S.groups=bc.groups;
  S.theta=bc.w;S.ni=bc.ni;S.elapsed=0; // the training clock (and the 5m, 10m... checkpoint schedule) starts after the imitation step
  log('imitation done loss',bc.loss.toFixed(3),'ni',bc.ni,'secs',Math.round((Date.now()-t0)/1000));
 }
 const np=S.theta.length;let theta=Float64Array.from(S.theta);
 const adam=S.adam?{m:Float64Array.from(S.adam.m),v:Float64Array.from(S.adam.v),t:S.adam.t}:{m:new Float64Array(np),v:new Float64Array(np),t:0};
 const POP=32,LR=.01;
 // live view: every few generations the current weights go to the site (token-protected, one row that is overwritten) so the
 // Admin page can show them changing during training
 let liveBusy=false;
 const live=async(extra)=>{
  if(liveBusy||!process.env.GOD_UPLOAD_URL||!TOKEN)return;liveBusy=true;
  try{const body=JSON.stringify({v:3,hist:S.hist||[],gen:S.gen,elapsed:Math.round(S.elapsed),stage:S.stage,ni:S.ni,groups:S.groups,w:Array.from(theta,v=>+v.toFixed(3)),...extra});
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
  if(!process.env.GOD_UPLOAD_URL||!TOKEN)return;
  const names=fs.readdirSync(out).map(f=>/^ck-(.+)\.json$/.exec(f)).filter(Boolean).map(m=>m[1]).filter(n=>!(S.uploaded||[]).includes(n));
  for(const n of names)if(!(await upload(n)))break; // one failure (token, site down) stops the rest for now
  save();
 };
 await uploadPending();
 while(now()-base<+budget&&(!TOTAL||now()<TOTAL)){
  // opponents: the Hard bot, or an earlier version of ourselves
  // schedules: smaller steps and more rounds per candidate as training goes on (less noise, finer tuning)
  const sigma=.05*(.3+.7*Math.exp(-S.elapsed/43200)),lr=LR*(.3+.7*Math.exp(-S.elapsed/86400)),R=6+2*Math.min(5,Math.floor(S.elapsed/21600));
  // opponents: mostly the Hard bot; some earlier versions of itself; some Normal bots while it still loses to Hard (an easier signal)
  // curriculum: while it cannot beat the Hard bot it learns against Easy, then Normal, and moves up when it wins more than 60% of its
  // training games at the current step (a mix of the other levels stays in so nothing is forgotten). From stage 2 it also plays
  // earlier versions of itself (a league).
  const pr=Math.random();let hofTh=null,lvlB=2,opp='hard',main=false;
  const st=S.stage|0,mix=[[[0,.8],[1,.2]],[[1,.7],[2,.2],[0,.1]],[[2,.6],[1,.15]],[[2,.5],[1,.15]]][st];
  let acc=0;lvlB=Math.min(st,2);for(const [lv,pw] of mix){acc+=pw;if(pr<acc){lvlB=lv;break}}
  opp=['easy','normal','hard'][lvlB];main=lvlB===st;
  // stage 3 (after it beats Hard): 35% its own earlier versions, 50% Hard and 15% Normal, so it keeps what it learned against the scripted bots
  if(st>=2&&S.hof.length&&pr>=acc){hofTh=S.hof[Math.random()*S.hof.length|0];opp='self';lvlB=2;main=false}
  const eps=Array.from({length:POP},()=>Float64Array.from({length:np},gauss));
  const games=Array.from({length:POP},()=>rndG(R)); // the same games for a candidate and its mirror image
  const jobs=[];
  for(let i=0;i<POP;i++)for(const sg of[1,-1]){
   const th=fl(theta.map((v,k)=>v+sg*sigma*eps[i][k]));
   jobs.push(pg=>ev(pg,th,hofTh,games[i],lvlB).then(rs=>({s:rs.reduce((a,r)=>a+score(r),0)/rs.length,w:rs.filter(r=>r.win>0).length/rs.length})))}
  const fr=await par(jobs),f=fr.map(x=>x.s),genWin=fr.reduce((a,x)=>a+x.w,0)/fr.length;
  // antithetic, centered ranks
  const idxs=Array.from({length:f.length},(_,i)=>i).sort((a,b)=>f[a]-f[b]);const rk=new Array(f.length);idxs.forEach((id,r)=>rk[id]=r/(f.length-1)-.5);
  const grad=new Float64Array(np);
  for(let i=0;i<POP;i++){const c=rk[2*i]-rk[2*i+1];for(let k=0;k<np;k++)grad[k]+=c*eps[i][k]}
  adam.t++;const c1=1-Math.pow(.9,adam.t),c2=1-Math.pow(.999,adam.t);
  for(let k=0;k<np;k++){const g=-grad[k]/(POP*sigma)/2;adam.m[k]=.9*adam.m[k]+.1*g;adam.v[k]=.999*adam.v[k]+.001*g*g;theta[k]-=lr*(adam.m[k]/c1)/(Math.sqrt(adam.v[k]/c2)+1e-8)+1e-5*theta[k]}
  S.gen++;S.elapsed=now();
  if(main){S.ema=S.gen>1&&S.ema?S.ema*.8+genWin*.2:genWin;S.stageGens=(S.stageGens|0)+1;S.lastWin=S.ema;
   // the smoothed win rate is measured with randomly perturbed copies, about 8 points below the real network, so the step up from Hard needs less (.45)
   if(st<3&&S.stageGens>=10&&S.ema>(st===2?.45:.6)){S.stage=st+1;S.stageGens=0;S.ema=0;S.hof.push(fl(theta));if(S.hof.length>12)S.hof.shift();log('CURRICULUM: now training against',['Easy','Normal','Hard','its own earlier versions (league)'][S.stage])}}
  (S.hist=S.hist||[]).push([S.gen,+(f.reduce((a,b)=>a+b,0)/f.length).toFixed(3),+Math.max(...f).toFixed(3),+genWin.toFixed(3),+(S.ema||0).toFixed(3),S.stage|0]); // [gen, mean fitness, best fitness, win rate, smoothed win rate, step] for the Admin progress graph
  if(S.hist.length>1500)S.hist=S.hist.filter((_,i)=>i%2===0||i>S.hist.length-300);
  if(S.gen%2===0)live({opp,meanFit:+(f.reduce((a,b)=>a+b,0)/f.length).toFixed(3),maxFit:+Math.max(...f).toFixed(3),win:+genWin.toFixed(3),ema:+(S.ema||0).toFixed(3),sigma:+sigma.toFixed(4),lr:+lr.toFixed(4)});
  const mean=f.reduce((a,b)=>a+b,0)/f.length;
  if(S.gen%5===0||S.gen<3)log('gen',S.gen,'meanFit',mean.toFixed(3),'max',Math.max(...f).toFixed(3),'opp',opp,'stage',S.stage,'win',(genWin*100).toFixed(0)+'%','ema',((S.ema||0)*100).toFixed(0)+'%','sigma',sigma.toFixed(3),'R',R);
  if(S.gen%25===0){let e=await evalVs(theta,100);S.lastWin=e.win;log('  vs Hard: win',(e.win*100).toFixed(0)+'%','loss',(e.loss*100).toFixed(0)+'%','stockDiff',e.stocks.toFixed(2),'(100 games)');
   // guard against forgetting: track the best weights seen against Hard; if a check falls more than 10 points below it AND a second check agrees, go back to the best
   if(!S.gbest&&S.best)S.gbest={win:S.best.win,theta:S.best.theta};
   if(S.gbest&&e.win<S.gbest.win-.1){const e2=await evalVs(theta,100),avg=(e.win+e2.win)/2;log('  guard: second check',(e2.win*100).toFixed(0)+'%, average',(avg*100).toFixed(0)+'% vs best',(S.gbest.win*100).toFixed(0)+'%');
    if(avg<S.gbest.win-.1){theta=Float64Array.from(S.gbest.theta);adam.m.fill(0);adam.v.fill(0);S.restores=(S.restores||0)+1;log('  GUARD: forgetting confirmed, back to the best weights (restore #'+S.restores+')');e=e2}else e={...e,win:avg}}
   // the best is only replaced by a clearly better one, so one lucky check does not become the target
   if(!S.gbest||e.win>S.gbest.win+.03)S.gbest={win:e.win,theta:Array.from(theta)};}
  if(S.gen%(S.stage>=3?25:40)===0&&S.stage>=1){S.hof.push(fl(theta));if(S.hof.length>12)S.hof.shift()}
  const marks=MARKS.slice();for(let h=36;h<=24*365;h+=12)marks.push([h*3600,h+'h']);
  for(const [sec,name] of marks)if(S.elapsed>=sec&&!S.done.includes(name)){
   let e=await evalVs(theta,120),ckTh=theta,note='';S.done.push(name);
   // never ship a regression: if the current weights are clearly worse than the best seen so far, ship (and go back to) the best
   if(S.best&&S.best.win>e.win+.05){const eb=await evalVs(Float64Array.from(S.best.theta),120);if(eb.win>e.win){ckTh=Float64Array.from(S.best.theta);e=eb;note=' (best so far, current was worse)';if(S.best.win>e.win+.1)theta=Float64Array.from(S.best.theta)}}
   if(!S.best||e.win>=S.best.win)S.best={win:e.win,theta:Array.from(ckTh)};
   const eE=await evalVs(ckTh,60,null,0),eN=await evalVs(ckTh,60,null,1);
   const ck={rev:REV,vsEasy:{win:eE.win},vsNormal:{win:eN.win},v:3,stage:name,trainSeconds:Math.round(S.elapsed),gen:S.gen,ni:S.ni,h1:128,h2:64,no:9,groups:S.groups,vsHard:e,w:fl(ckTh)};
   fs.writeFileSync(path.join(out,`ck-${name}.json`),JSON.stringify(ck));fs.writeFileSync(path.join(out,'latest.json'),JSON.stringify(ck));
   if(process.env.GOD_PUBLISH){const d=path.join(PUB,'blob-brawl/god');fs.mkdirSync(d,{recursive:true});for(const n of[`ck-${name}.json`,'latest.json'])fs.copyFileSync(path.join(out,n),path.join(d,n.replace('ck-','')));const ip=path.join(d,'index.json');let idx=[];try{idx=JSON.parse(fs.readFileSync(ip))}catch{}idx=idx.filter(c=>c.stage!==name);idx.push({stage:name,trainSeconds:ck.trainSeconds,gen:ck.gen,win:e.win});fs.writeFileSync(ip,JSON.stringify(idx))}
   log('CHECKPOINT',name+note,'win vs Hard',(e.win*100).toFixed(0)+'%','loss',(e.loss*100).toFixed(0)+'%','stockDiff',e.stocks.toFixed(2),'| vs Easy',(eE.win*100).toFixed(0)+'%','vs Normal',(eN.win*100).toFixed(0)+'%');
   await uploadPending();
  }
  if(S.gen%5===0)save();
 }
 save();log('budget done at',S.elapsed|0,'s');await b.close();srv.close();
})();
