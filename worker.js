// Page-side helpers for the God-bot trainer. Injected into the real game page, so training uses the
// game's own physics, bots, godFeat (inputs), godFwd (network) and godInput (buttons).
const TR_ALL=WKEYS.filter(k=>k!=='fists');
const TR_CH=CHARS.map(c=>c.id);
// The learner (A) starts on the left half the time and on the right half the time. Without this it always spawned on the left, facing
// the enemy to its right, and "run right" was a free good habit that training locked in. Returns the learner's player index.
function trSetup(wa,wb,ca,cb,thetaA,thetaB,lvlB,side){
 const flip=side===undefined?Math.random()<.5:side,ia=flip?1:0,ib=1-ia;
 const pls=[];pls[ia]={name:'N',color:'#fff',bot:true,lvl:2,ch:ca};pls[ib]={name:'O',color:'#fff',bot:true,lvl:lvlB===undefined?2:lvlB,ch:cb};
 startMatch(pls,99,false,Math.random()<.25?['crates']:[]); // crates and the Super Orb appear in normal matches; sometimes more crates
 G.players[ia].weapons=wa==='fists'?['fists']:['fists',wa];
 G.players[ib].weapons=wb==='fists'?['fists']:['fists',wb];
 G.players[ia].nnW=thetaA||null;G.players[ib].nnW=thetaB||null;
 startRound();
 return ia;
}
function trRun(max){let g=0;while(G.phase!=='end'&&G.phase!=='draft'&&G.phase!=='over'&&g<max){stepGame(STEP);g++}return g}
// play games; player 0 is the learner when thetaA is given, player 1 is the Hard bot or an older network
function trEval(thetaA,thetaB,games,lvlB){
 const A=thetaA&&Float32Array.from(thetaA),Bw=thetaB&&Float32Array.from(thetaB),res=[];
 for(const gm of games){
  const ia=trSetup(gm.wa,gm.wb,gm.ca,gm.cb,A,Bw,lvlB,gm.flip),ib=1-ia;
  // idling: steps where the learner pressed nothing at all, and steps spent in stretches of 8 s or more without dealing any damage
  const me=G.fighters[ia],idl={n:0,idle:0,passive:0,lastD:0,still:0,k:0,pa:0,pd:0,sw:0,wi:me.wi};
  const orig=botInput;botInput=function(f){const inp=orig(f);
   if(f===me&&!f.ko&&G.phase==='fight'){idl.n++;if(inp.atk)idl.pa++;if(inp.dash)idl.pd++;if(me.wi!==idl.wi){idl.sw++;idl.wi=me.wi}if(!(inp.l||inp.r||inp.u||inp.d||inp.jumpHeld||inp.jump||inp.atkHeld||inp.atk||inp.dash||inp.swap||inp.heavyHeld||inp.heavy))idl.idle++;
    if(++idl.k%20===0){const d=statOf(G.players[ia]).d||0;if(d>idl.lastD){idl.lastD=d;idl.still=0}else idl.still+=20;if(idl.still>480)idl.passive+=20}}
   return inp};
  let steps;try{steps=trRun(60*150)}finally{botInput=orig}
  const a=G.fighters[ia],b=G.fighters[ib],sa=statOf(G.players[ia]),sb=statOf(G.players[ib]);
  res.push({win:G.roundWinner===ia?1:G.roundWinner===ib?-1:0,sa:Math.max(0,a.stocks|0),sb:Math.max(0,b.stocks|0),da:sa.d||0,db:sb.d||0,t:steps/60,idle:idl.n?idl.idle/idl.n:0,passive:idl.n?idl.passive/idl.n:0,pa:idl.n?idl.pa/idl.n:0,pd:idl.n?idl.pd/idl.n:0,sw:idl.sw});
 }
 return res;
}
function trShape(a,b,hold){GOD_H1=a;GOD_H2=b;GOD_HOLD=hold||1} // wider networks: called once per page before anything else
function trNP(ni){return ni*GOD_H1+GOD_H1+GOD_H1*GOD_H2+GOD_H2+GOD_H2*GOD_NO+GOD_NO}
function trInitW(ni,seed){
 let s=seed||1;const r=()=>{s=(s*1664525+1013904223)>>>0;return s/4294967296};
 const w=new Float32Array(trNP(ni));let o=0;
 const lay=(a,b)=>{const sc=Math.sqrt(2/a);for(let i=0;i<a*b;i++)w[o++]=(r()+r()+r()-1.5)*2*sc*.7;o+=b};
 lay(ni,GOD_H1);lay(GOD_H1,GOD_H2);lay(GOD_H2,GOD_NO);return w;
}
// imitation data: record what the scripted Hard bot presses
function trCollect(games,every){
 const X=[],Y=[],orig=botInput,feat=new Float32Array(512);botInput=function(f){
  const inp=orig(f);
  const mk=()=>[inp.l,inp.r,inp.u,inp.d,inp.jumpHeld||inp.jump,inp.atkHeld||inp.atk,inp.dash,inp.swap,inp.heavyHeld||inp.heavy].map(v=>v?1:0);
  if(f.ko||G.phase!=='fight')return inp;
  let tg=null,bd=1e9;
  for(const g of G.fighters){if(g===f||g.ko||ally(f,g))continue;const d=Math.hypot(g.x-f.x,g.y-f.y);if(d<bd){bd=d;tg=g}}
  if(tg&&(f.gtick=(f.gtick|0)+1)%every===0){ // a counter per fighter: one shared counter only ever sampled the second fighter (the one on the right)
   const ni=godFeat(f,tg,feat);
   X.push(Array.from(feat.subarray(0,ni)));
   Y.push(mk());
  }
  f.gprev=mk().reduce((a,v,k)=>a|(v?GOD_BITS[k]:0),0); // the network gets the previous step's buttons as inputs (godFeat)
  return inp;
 };
 const rnd=n=>Math.random()*n|0;
 try{for(let g=0;g<games;g++){trSetup(TR_ALL[rnd(TR_ALL.length)],TR_ALL[rnd(TR_ALL.length)],TR_CH[rnd(TR_CH.length)],TR_CH[rnd(TR_CH.length)],null,null,2);trRun(60*150)}}
 finally{botInput=orig}
 return {X,Y};
}
// behaviour cloning (Adam, BCE with logits)
function trBC(X,Y,epochs,seed,w0,lr0,flat){ // w0: start from these weights instead of new ones (a refresh); lr0: base learning rate (default .002)
 const n=X.length,ni=X[0].length,H1=GOD_H1,H2=GOD_H2,NO=GOD_NO,np=trNP(ni);
 const w=w0?Float32Array.from(w0):trInitW(ni,seed||7),m=new Float32Array(np),v=new Float32Array(np),g=new Float32Array(np);
 const pw=flat?[1,1,1,1,1,1,1,1,1]:[1,1,1,1.5,1.5,1.5,4,4,3]; // flat: no extra weight on rare buttons (for the bot's own games)
 const h1=new Float32Array(H1),h2=new Float32Array(H2),out=new Float32Array(NO),d2=new Float32Array(H2),d1=new Float32Array(H1),dout=new Float32Array(NO);
 const o1=0,b1=ni*H1,o2=b1+H1,b2=o2+H1*H2,o3=b2+H2,b3=o3+H2*NO;
 const idx=Array.from({length:n},(_,i)=>i);let t=0,lossLast=0;const BS=128;
 for(let ep=0;ep<epochs;ep++){
  for(let i=n-1;i>0;i--){const j=Math.random()*(i+1)|0;[idx[i],idx[j]]=[idx[j],idx[i]]}
  let loss=0;
  for(let s=0;s<n;s+=BS){
   g.fill(0);const e=Math.min(n,s+BS);
   for(let q=s;q<e;q++){
    const x=X[idx[q]],y=Y[idx[q]];
    for(let j=0;j<H1;j++){let a=w[b1+j];for(let i=0;i<ni;i++)a+=x[i]*w[o1+i*H1+j];h1[j]=Math.tanh(a)}
    for(let j=0;j<H2;j++){let a=w[b2+j];for(let i=0;i<H1;i++)a+=h1[i]*w[o2+i*H2+j];h2[j]=Math.tanh(a)}
    for(let j=0;j<NO;j++){let a=w[b3+j];for(let i=0;i<H2;i++)a+=h2[i]*w[o3+i*NO+j];out[j]=a}
    for(let j=0;j<NO;j++){const p=1/(1+Math.exp(-out[j]));dout[j]=(p-y[j])*(y[j]?pw[j]:1);loss+=-(y[j]?pw[j]*Math.log(p+1e-7):Math.log(1-p+1e-7))}
    for(let j=0;j<NO;j++){g[b3+j]+=dout[j];for(let i=0;i<H2;i++)g[o3+i*NO+j]+=h2[i]*dout[j]}
    for(let i=0;i<H2;i++){let a=0;for(let j=0;j<NO;j++)a+=w[o3+i*NO+j]*dout[j];d2[i]=a*(1-h2[i]*h2[i])}
    for(let j=0;j<H2;j++){g[b2+j]+=d2[j];for(let i=0;i<H1;i++)g[o2+i*H2+j]+=h1[i]*d2[j]}
    for(let i=0;i<H1;i++){let a=0;for(let j=0;j<H2;j++)a+=w[o2+i*H2+j]*d2[j];d1[i]=a*(1-h1[i]*h1[i])}
    for(let j=0;j<H1;j++){g[b1+j]+=d1[j];for(let i=0;i<ni;i++)g[o1+i*H1+j]+=x[i]*d1[j]}
   }
   t++;const lr=(lr0||.002)*(1-ep/epochs*.8),bs=e-s,c1=1-Math.pow(.9,t),c2=1-Math.pow(.999,t);
   for(let k=0;k<np;k++){const gk=g[k]/bs;m[k]=.9*m[k]+.1*gk;v[k]=.999*v[k]+.001*gk*gk;w[k]-=lr*(m[k]/c1)/(Math.sqrt(v[k]/c2)+1e-8)}
  }
  lossLast=loss/n;
 }
 return {w:Array.from(w),loss:lossLast,ni};
}

// self-imitation: play games with the current weights, keep every 3rd step of the games it won (inputs and the buttons it pressed),
// and nudge the network towards those moves with a very small step
function trSelfImit(theta,games,lvlB,epochs,lr){
 const A=Float32Array.from(theta),X=[],Y=[];let won=0;
 for(const gm of games){
  const ia=trSetup(gm.wa,gm.wb,gm.ca,gm.cb,A,null,lvlB,gm.flip),me=G.fighters[ia],gx=[],gy=[];let k=0;
  const orig=botInput;botInput=function(f){const inp=orig(f);
   if(f===me&&!f.ko&&G.phase==='fight'&&f.nn&&++k%3===0){gx.push(Float32Array.from(f.nn.x.subarray(0,f.nn.ni)));const p=f.nn.prev;gy.push(GOD_BITS.map(b=>p&b?1:0))}
   return inp};
  try{trRun(60*150)}finally{botInput=orig}
  if(G.roundWinner===ia){won++;for(let i=0;i<gx.length;i++){X.push(gx[i]);Y.push(gy[i])}}
 }
 if(X.length<500)return {w:null,n:X.length,won};
 return {w:trBC(X,Y,epochs,3,theta,lr,true).w,n:X.length,won};
}

// ---- policy gradient (REINFORCE with a batch baseline). Each button is a coin flip with probability sigmoid(output); the game
// itself still presses a button when the output is above 0. trPGcollect plays games with the sampled buttons and keeps every 3rd step;
// trPGgrad then returns the gradient of -sum(advantage * log probability) over those steps.
let PGB=null;
function trPGcollect(theta,hofTh,games,lvlB){
 const A=Float32Array.from(theta),Bw=hofTh&&Float32Array.from(hofTh),traj=[];let n=0,sum=0,sq=0,wins=0;
 for(const gm of games){
  const ia=trSetup(gm.wa,gm.wb,gm.ca,gm.cb,A,Bw,lvlB,gm.flip),ib=1-ia,me=G.fighters[ia],en=G.fighters[ib];
  const xs=[],as=[],rw=[];let k=0,pd=0,pe=0,pm=me.stocks,pn=en.stocks;
  const sa=statOf(G.players[ia]),sb=statOf(G.players[ib]);
  GOD_SAMPLE=function(f,nn,out){
   if(f!==me)return null;
   let on=0;const a=new Uint8Array(GOD_NO);
   for(let j=0;j<GOD_NO;j++){const p=Math.min(.97,Math.max(.03,1/(1+Math.exp(-out[j]))));if(Math.random()<p){a[j]=1;on|=GOD_BITS[j]}}
   if(k++%3===0){
    const da=sa.d||0,db=sb.d||0,m=me.stocks,e=en.stocks;
    if(xs.length)rw[rw.length-1]+=.5*((da-pd)-(db-pe))/100+.5*((pn-e)-(pm-m));
    pd=da;pe=db;pm=m;pn=e;
    xs.push(Float32Array.from(nn.x.subarray(0,nn.ni)));as.push(a);rw.push(0)}
   return on};
  try{trRun(60*150)}finally{GOD_SAMPLE=null}
  const win=G.roundWinner===ia?1:G.roundWinner===ib?-1:0;if(win>0)wins++;
  if(!xs.length)continue;
  rw[rw.length-1]+=win+.5*(((sa.d||0)-pd)-((sb.d||0)-pe))/100;
  const ret=new Float32Array(rw.length);let g=0;for(let i=rw.length-1;i>=0;i--){g=rw[i]+.99*g;ret[i]=g}
  for(const v of ret){sum+=v;sq+=v*v}n+=ret.length;traj.push({xs,as,ret});
 }
 PGB={traj,A};return {n,sum,sq,wins,games:games.length};
}
function trPGgrad(mean,std){
 const {traj,A:w}=PGB,ni=traj[0]?traj[0].xs[0].length:0,H1=GOD_H1,H2=GOD_H2,NO=GOD_NO,np=trNP(ni);
 const g=new Float32Array(np),h1=new Float32Array(H1),h2=new Float32Array(H2),out=new Float32Array(NO),d2=new Float32Array(H2),d1=new Float32Array(H1),dout=new Float32Array(NO);
 const o2=ni*H1+H1,b2=o2+H1*H2,o3=b2+H2,b3=o3+H2*NO,b1=ni*H1;let n=0;
 for(const t of traj)for(let q=0;q<t.xs.length;q++){
  const x=t.xs[q],a=t.as[q];let adv=(t.ret[q]-mean)/std;adv=Math.max(-4,Math.min(4,adv));n++;
  for(let j=0;j<H1;j++)h1[j]=w[b1+j];
  for(let i=0;i<ni;i++){const v=x[i];if(v===0)continue;const b=i*H1;for(let j=0;j<H1;j++)h1[j]+=v*w[b+j]}
  for(let j=0;j<H1;j++)h1[j]=Math.tanh(h1[j]);
  for(let j=0;j<H2;j++)h2[j]=w[b2+j];
  for(let i=0;i<H1;i++){const v=h1[i],b=o2+i*H2;for(let j=0;j<H2;j++)h2[j]+=v*w[b+j]}
  for(let j=0;j<H2;j++)h2[j]=Math.tanh(h2[j]);
  for(let j=0;j<NO;j++)out[j]=w[b3+j];
  for(let i=0;i<H2;i++){const v=h2[i],b=o3+i*NO;for(let j=0;j<NO;j++)out[j]+=v*w[b+j]}
  for(let j=0;j<NO;j++)dout[j]=-adv*(a[j]-1/(1+Math.exp(-out[j])));
  for(let j=0;j<NO;j++){g[b3+j]+=dout[j];for(let i=0;i<H2;i++)g[o3+i*NO+j]+=h2[i]*dout[j]}
  for(let i=0;i<H2;i++){let s=0;for(let j=0;j<NO;j++)s+=w[o3+i*NO+j]*dout[j];d2[i]=s*(1-h2[i]*h2[i])}
  for(let j=0;j<H2;j++){g[b2+j]+=d2[j];for(let i=0;i<H1;i++)g[o2+i*H2+j]+=h1[i]*d2[j]}
  for(let i=0;i<H1;i++){let s=0;for(let j=0;j<H2;j++)s+=w[o2+i*H2+j]*d2[j];d1[i]=s*(1-h1[i]*h1[i])}
  for(let j=0;j<H1;j++){g[b1+j]+=d1[j]}
  for(let i=0;i<ni;i++){const v=x[i];if(v===0)continue;const b=i*H1;for(let j=0;j<H1;j++)g[b+j]+=v*d1[j]}
 }
 return {g:Array.from(g),n};
}
