const test=require('node:test'),assert=require('node:assert/strict');
const model=require('../gorilla3d.js'),{Game3D}=require('../engine3d.js'),lab=require('./render-lab.js');
function mesh(g={x:0,y:0,z:0,heading:Math.PI/2,alive:true},player=0,time=0,cheer=0,reduced=false,age=-1){
 const m={data:[]};model.append(m,g,player,time,cheer,reduced,age);return m.data;
}
test('Rounded rig has finite, smooth unit normals, bounded geometry and grounded feet',()=>{
 const a=mesh();assert.ok(a.length/9<16000);
 let minY=Infinity,maxY=-Infinity,maxX=0,oblique=0;
 for(let i=0;i<a.length;i+=9){
  assert.ok(a.slice(i,i+9).every(Number.isFinite));
  assert.ok(Math.abs(Math.hypot(...a.slice(i+3,i+6))-1)<1e-5);
  if(a.slice(i+3,i+6).every(n=>Math.abs(n)>.02))oblique++;
  minY=Math.min(minY,a[i+1]);maxY=Math.max(maxY,a[i+1]);maxX=Math.max(maxX,Math.abs(a[i]));
 }
 assert.ok(oblique>100);assert.ok(Math.abs(minY)<1e-6);assert.ok(maxY<30);assert.ok(maxX<17);
});
test('Rig transforms match player heading, leave snapshots unchanged, and skip dead actors',()=>{
 const game=new Game3D({},()=>.5),before=game.snapshot();game.random=()=>{throw Error('visual RNG');};
 for(let p=0;p<2;p++)mesh(game.gorillas[p],p,1500,1);
 assert.deepEqual(game.snapshot(),before);assert.deepEqual(mesh({...game.gorillas[0],alive:false}),[]);
 const front=mesh(),turned=mesh({x:100,y:20,z:-50,heading:0,alive:true});
 for(let i=0;i<front.length;i+=9){assert.ok(Math.abs(turned[i]-100-front[i+2])<1e-5);assert.ok(Math.abs(turned[i+2]+50+front[i])<1e-5);}
});
test('Animation is continuous across former pose-switch boundaries and throw settles to idle',()=>{
 const a=mesh(undefined,0,160,1),b=mesh(undefined,0,160.01,1);
 let delta=0;for(let i=0;i<a.length;i+=9)delta=Math.max(delta,Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]));
 assert.ok(delta<.01);
 assert.deepEqual(mesh(undefined,0,1000,0,false,.72),mesh(undefined,0,1000));
 assert.notDeepEqual(mesh(undefined,0,1000,0,false,0),mesh(undefined,0,1000));
});
test('Reduced motion produces stable idle and celebration, with no throwing movement',()=>{
 for(const c of [0,1])assert.deepEqual(mesh(undefined,1,0,c,true,0),mesh(undefined,1,99999,c,true,.3));
 assert.deepEqual(mesh(),mesh()); // Reusing cached models must not accumulate transforms.
});
test('Renderer freezes actor poses when paused and blends celebration without changing the engine',()=>{
 const {city}=lab.renderer(),game=new Game3D({},()=>.5),calls=[],near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
 const original=city.gorilla.bind(city);city.gorilla=(...args)=>{calls.push(args.slice(3));original(...args);};city.drawReplay=()=>{};
 const draw=(t,reduced=false,paused=false)=>{calls.length=0;city.draw(game,t,lab.AIM,reduced,paused);return structuredClone(calls);};
 draw(0);game.winner=0;game.phase='celebrating';const first=draw(50);
 assert.ok(first[0][1]>0&&first[0][1]<1);
 assert.deepEqual(draw(1000,false,true),first);
 const reduced=draw(1050,true);assert.equal(reduced[0][1],1);assert.equal(reduced[0][2],true);
 assert.equal(draw(1100,true)[0][0],reduced[0][0]);
 game.newRound();game.turn=0;const next=draw(1150);assert.equal(next[0][1],0);
 game.fire(45,80,0);const launch=draw(1200);near(launch[0][3],0);
 game.phase='impact';const follow=draw(1250);near(follow[0][3],.05);
 assert.deepEqual(draw(2000,false,true),follow);
 near(draw(2050)[0][3],.1);
});
test('A falling gorilla throws up its arms, kicks and calms down for reduced motion',()=>{
 const still=model.pose(1000),falling=model.pose(1000,0,-1,false,.6);
 for(const arm of [3,5])assert.ok(Math.abs(falling[arm][3])>Math.abs(still[arm][3])+1.2,'arms go up');
 assert.notEqual(model.pose(1000,0,-1,false,.6)[7][2],model.pose(1080,0,-1,false,.6)[7][2]);
 assert.deepEqual(model.pose(1000,0,-1,true,.1),model.pose(2000,0,-1,true,.9));
 // The pose eases in from standing.
 const start=model.pose(1000,0,-1,false,0);start.forEach((bone,i)=>bone.slice(2,4).forEach((n,k)=>assert.ok(Math.abs(n-still[i][k+2])<1e-9)));
 const g={x:0,y:40,z:0,heading:0,alive:true};assert.notDeepEqual(mesh({...g,fall:{age:.5,from:60,to:20}},0,1000),mesh(g,0,1000));
});
test('Idle gestures blink occasionally, stay continuous, and dance lifts both feet',()=>{
 const open=model.pose(0),blink=model.pose(2520),after=model.pose(3100);
 assert.equal(open[9][4],1);assert.ok(blink[9][4]<.1);assert.equal(after[9][4],1);
 assert.notDeepEqual(model.pose(6600)[2],open[2]);
 assert.notDeepEqual(model.pose(9200)[4],open[4]);
 const hop=model.pose(Math.PI/10*1000,1);
 assert.ok(hop[0][1][1]>2.7);assert.notEqual(model.pose(200,1)[7][2],model.pose(200,1)[8][2]);
 for(let t=0;t<2000;t+=50){
  const vertices=mesh(undefined,0,t,1);
  let min=Infinity;for(let i=1;i<vertices.length;i+=9)min=Math.min(min,vertices[i]);
  assert.ok(min>=-1e-5,'dancing feet must not enter the roof');
 }
 const still=model.pose(2520,1,-1,true);assert.equal(still[0][1][1],0);assert.equal(still[9][4],1);
});
test('Gorilla light sources follow roof height and switch off when an actor dies',()=>{
 const {city}=lab.renderer();
 city.setActorLights([{x:1,y:100,z:3,alive:true},{x:4,y:200,z:6,alive:false}],{windowRate:.2});
 assert.deepEqual(city.globals.uActorLight0.slice(0,3),[1,118,3]);assert.ok(city.globals.uActorLight0[3]>1);
 assert.deepEqual(city.globals.uActorLight1,[4,218,6,0]);
});
test('A jump runs up, flies and lands on the engine\'s own points; the landing bends the knees',()=>{
 const l={from:{x:0,y:80,z:0},to:{x:100,y:60,z:40},age:0,duration:.9},at=k=>model.leapPlace({...l,age:k*l.duration});
 for(const [k,p] of [[0,l.from],[1,l.to]])for(const c of 'xyz')assert.ok(Math.abs(at(k)[c]-p[c])<1e-9);
 assert.equal(at(model.RUN*.9).y,80,'run-up stays on the roof');assert.ok(at(.6).y>90);let last=at(0);
 for(let k=.01;k<=1;k+=.01){const q=at(k);assert.ok(Math.hypot(q.x-last.x,q.y-last.y,q.z-last.z)<6,'no jumps in the path');last=q;}
 const lowest=m=>{let y=Infinity;for(let i=1;i<m.length;i+=9)y=Math.min(y,m[i]);return y;},height=m=>{let y=-Infinity;for(let i=1;i<m.length;i+=9)y=Math.max(y,m[i]);return y;};
 const g={x:0,y:0,z:0,heading:0,alive:true},stand=mesh(g);assert.ok(height(mesh({...g,landed:.08}))<height(stand)-3);
 for(const landed of [0,.05,.1,.2,.4,.6])assert.ok(lowest(mesh({...g,landed}))>-.6,'feet stay on the roof');
 for(const k of [.05,.12,.2])assert.ok(lowest(mesh({...g,leap:{...l,age:k*l.duration}}))>-.6);
 assert.deepEqual(mesh({...g,landed:.8}),stand);
});
test('A dazed gorilla sways with drooping lids, still throws, and keeps still for reduced motion',()=>{
 const g={x:0,y:0,z:0,heading:0,alive:true},dazed={...g,dazed:true};
 assert.notDeepEqual(mesh(dazed,0,1000),mesh(g,0,1000));assert.ok(model.pose(1000,0,-1,false,-1,{dazed:true})[9][4]<.7);
 assert.notDeepEqual(mesh(dazed,0,1000),mesh(dazed,0,1600));assert.deepEqual(mesh(dazed,0,1000,0,true),mesh(dazed,0,1600,0,true));
 assert.deepEqual(mesh(dazed,0,1000,0,false,0),mesh(g,0,1000,0,false,0),'the throw itself is the usual one');
 let low=Infinity;const m=mesh(dazed,0,1000);for(let i=1;i<m.length;i+=9)low=Math.min(low,m[i]);assert.ok(low>-.9);
});
