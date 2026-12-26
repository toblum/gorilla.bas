const test=require('node:test');
const assert=require('node:assert/strict');
const {Game3D,pointAt,windsockSites}=require('../engine3d.js');
const {CameraRig,ImpactReplay}=require('../view3d.js');
const make=()=>new Game3D({},()=>.5);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
test('Default camera is behind the thrower, looks ahead and keeps both apes in view',()=>{
 const game=make(),rig=new CameraRig();
 for(const turn of [0,1]){
  game.turn=turn;const p=rig.update(game,turn*2000,true),a=game.gorillas[turn],b=game.gorillas[1-turn];
  assert.ok(Math.sin(p.yaw)*(a.x-b.x)+Math.cos(p.yaw)*(a.z-b.z)>0);
  near((p.target[0]-a.x)*(b.z-a.z),(p.target[2]-a.z)*(b.x-a.x));
  const share=Math.hypot(p.target[0]-a.x,p.target[2]-a.z)/Math.hypot(b.x-a.x,b.z-a.z);
  assert.ok(share>.2&&share<=.5,'the thrower stays nearer than the opponent');assert.ok(p.pitch>.2&&p.pitch<.7);
 }
});
test('Alternating turns ease the camera and restore each player’s exact manual orbit and zoom',()=>{
 const game=make(),rig=new CameraRig();rig.update(game,0);rig.orbit(.32,.1);rig.zoom(.87);const first=structuredClone(rig.pose);
 game.turn=1;rig.update(game,10);assert.deepEqual(rig.pose,first);rig.update(game,710);assert.notEqual(rig.pose.yaw,first.yaw);rig.update(game,1410);
 rig.orbit(-.21,.06);rig.zoom(1.12);const second=structuredClone(rig.pose);
 game.turn=0;rig.update(game,1500);rig.update(game,2900);near(rig.pose.yaw,first.yaw);assert.deepEqual({...rig.pose,yaw:first.yaw},first);
 game.turn=1;rig.update(game,3000);rig.update(game,4400);near(rig.pose.yaw,second.yaw);near(rig.pose.distance,second.distance);
});
test('Camera changes do not follow a dead player during celebration; saved views adapt to new places and reload',()=>{
 const game=make(),rig=new CameraRig();rig.update(game,0);rig.orbit(.4,.1);rig.zoom(1.1);
 const saved=rig.snapshot(),before=rig.defaultPose(game);game.turn=1;game.phase='celebrating';rig.update(game,1000);assert.equal(rig.player,0);
 near(saved[0].yaw,.4);near(saved[0].zoom,1.1);
 game.phase='aiming';game.turn=0;game.newRound();game.turn=0;game.gorillas.forEach(g=>g.y+=24);rig.update(game,2000);rig.update(game,3400);
 // The personal angle and zoom are kept relative to the regular view of the new starting places.
 const home=rig.defaultPose(game);near(rig.pose.target[1],home.target[1]);near(Math.sin(rig.pose.yaw-home.yaw),Math.sin(.4));near(rig.pose.distance,home.distance*1.1);
 const restored=new CameraRig();assert.ok(restored.restore(saved));const fresh=make();restored.update(fresh,0);near(restored.pose.distance,before.distance*1.1);near(restored.pose.yaw,before.yaw+.4);
 assert.equal(restored.restore([{yaw:0,pitch:NaN,zoom:1,offset:[0,0,0]},null]),false);
 assert.equal(restored.restore([{yaw:0,pitch:.5,distance:800,offset:[0,0,0]},null]),false,'older absolute views are ignored');
});
test('Manual input interrupts camera travel; reduced motion jumps to the destination',()=>{
 const game=make(),rig=new CameraRig();rig.update(game,0);game.turn=1;rig.update(game,100);rig.update(game,500);
 rig.orbit(.1,0);const pose=structuredClone(rig.pose);rig.update(game,2000);assert.deepEqual(rig.pose,pose);
 game.turn=0;rig.update(game,2100,true);assert.equal(rig.transition,null);near(rig.pose.yaw,rig.defaultPose(game).yaw);
});
test('Replay uses the real trajectory and exact contact point without changing a match',()=>{
 const game=make();game.fire(20,60,12);
 for(let i=0;i<3000&&game.phase==='flying';i++)game.update(1/60);
 assert.equal(game.phase,'impact');const saved=game.snapshot();
 const clip=new ImpactReplay(game.shot,game.impact,game.wind,game.options.gravity,game.windZ);
 assert.deepEqual(clip.frame(0).point,pointAt(game.shot,clip.start,game.wind,game.options.gravity,game.windZ));
 assert.deepEqual(clip.frame(clip.approach).point,{x:game.impact.x,y:game.impact.y,z:game.impact.z});
 assert.ok(clip.frame(clip.approach+.5).impactAge<.5);assert.equal(clip.frame(clip.duration).done,true);
 near(clip.duration-(clip.approach+1.7/.65),1);
 assert.equal(clip.frame(clip.duration-.5).done,false);assert.ok(clip.frame(clip.duration-.5).impactAge<1.7);
 assert.deepEqual(game.snapshot(),saved);assert.ok(clip.eye.every(Number.isFinite));
 const self=make();self.fire(0,0,0);const short=new ImpactReplay(self.shot,self.impact,0,9.8,0);assert.ok(short.frame(0).point.y>0);assert.ok(Number.isFinite(short.duration));
});
test('Replay defaults on, persists off, and wind markers mix one flag and one windsock at each location',()=>{
 const game=make();assert.equal(game.options.replay,true);game.reset({replay:false});assert.equal(game.options.replay,false);
 const restored=make();assert.ok(restored.restore(game.snapshot()));assert.equal(restored.options.replay,false);
 const old=game.snapshot();delete old.options.replay;assert.ok(restored.restore(old));assert.equal(restored.options.replay,true);
 const sites=windsockSites(game);assert.equal(sites.length,4);
 for(const pair of [sites.slice(0,2),sites.slice(2)])assert.deepEqual(pair.map(p=>p.type).sort(),['flag','windsock']);
});


test('Camera panning follows the view, retains elevation and persists per player and reload',()=>{
 const same=(a,b)=>{near(Math.sin(a.yaw),Math.sin(b.yaw));near(Math.cos(a.yaw),Math.cos(b.yaw));near(a.pitch,b.pitch);near(a.distance,b.distance);a.target.forEach((n,i)=>near(n,b.target[i]));};
 const game=make(),rig=new CameraRig();rig.update(game,0);rig.pose.yaw=0;
 const before=structuredClone(rig.pose);rig.pan(25,40);
 near(rig.pose.target[0],before.target[0]+25);near(rig.pose.target[2],before.target[2]-40);near(rig.pose.target[1],before.target[1]);
 near(rig.pose.distance,before.distance);near(rig.pose.pitch,before.pitch);
 rig.pose.yaw=Math.PI/2;const target=[...rig.pose.target];rig.pan(20,30);
 near(rig.pose.target[0],target[0]-30);near(rig.pose.target[2],target[2]-20);
 const saved=rig.snapshot(),panned=structuredClone(rig.pose),reload=new CameraRig();assert.ok(reload.restore(saved));reload.update(game,0);same(reload.pose,panned);
 game.turn=1;rig.update(game,100,true);game.turn=0;rig.update(game,200,true);same(rig.pose,panned);
 rig.overview();assert.ok(rig.transition);rig.pan(1,1);assert.equal(rig.transition,null);
 rig.pan(Infinity,0);assert.ok(rig.pose.target.every(Number.isFinite));rig.pan(1e9,1e9);assert.ok(new CameraRig().restore(rig.snapshot()));
 rig.behind(game);rig.update(game,2000,true);same(rig.pose,rig.defaultPose(game));
});

const fly=(game,rig,clock=0,done=()=>false)=>{for(let i=0;i<4000&&!done();i++){game.update(1/60);rig.update(game,clock+=1000/60);}return clock;};
test('Follow camera chases the banana, lingers on the damage and hands over to the next player',()=>{
 const game=make(),rig=new CameraRig();rig.update(game,0);const home=structuredClone(rig.pose);
 assert.equal(rig.mode,'follow');assert.equal(rig.following,false);game.fire(60,60,0);
 let clock=fly(game,rig,0,()=>game.phase!=='flying'||game.shot.time>5);
 assert.equal(rig.following,true);
 const eyeing=Math.hypot(rig.pose.target[0]-game.shot.x,rig.pose.target[2]-game.shot.z);assert.ok(eyeing<200,'the banana stays near the centre');
 clock=fly(game,rig,clock,()=>game.phase==='aiming');assert.equal(game.turn,1);assert.equal(rig.following,true,'the damage stays visible for a moment');
 clock=fly(game,rig,clock,()=>!rig.following);for(let i=0;i<120;i++)rig.update(game,clock+=1000/60);
 const next=rig.defaultPose(game);near(rig.pose.distance,next.distance);near(Math.sin(rig.pose.yaw),Math.sin(next.yaw));
 assert.equal(game.turn,1);assert.notEqual(home.yaw,rig.pose.yaw);
});
test('Follow camera respects free mode, reduced motion and manual camera commands',()=>{
 const start=(setup=()=>{})=>{const game=make(),rig=new CameraRig();setup(rig);rig.update(game,0);game.fire(60,60,0);return{game,rig};};
 let {game,rig}=start(r=>r.setMode('free'));const still=structuredClone(rig.pose);fly(game,rig,0,()=>game.phase!=='flying');assert.equal(rig.following,false);assert.deepEqual(rig.pose,still);
 ({game,rig}=start());for(let t=16;t<900;t+=16){game.update(.016);rig.update(game,t,true);assert.equal(rig.following,false);}
 ({game,rig}=start());for(let t=16;t<900;t+=16){game.update(.016);rig.update(game,t);}assert.ok(rig.following);
 rig.orbit(.4,.1);rig.zoom(1.3);assert.ok(rig.following,'turning and zooming stay possible during the chase');
 rig.overview();assert.equal(rig.following,false);rig.update(game,916);assert.equal(rig.following,false,'an explicit command wins until the next throw');
 rig.setMode('nonsense');assert.equal(rig.mode,'follow');
});
test('An explosion shakes the camera briefly and never for reduced motion',()=>{
 const game=make(),rig=new CameraRig();rig.update(game,0);rig.kick(1);assert.ok(rig.jolt().some(n=>Math.abs(n)>0));
 for(let t=16;t<2500;t+=16)rig.update(game,t);assert.deepEqual(rig.jolt(),[0,0,0]);
 rig.kick(1);rig.update(game,2600,true);assert.deepEqual(rig.jolt(),[0,0,0]);
});

test('A falling house is watched where it stands, whichever way it falls',()=>{
 const {breakLine}=require('../view3d.js'),b={x:40,z:200,width:48,depth:56},game={buildings:[b]};
 for(const dir of [{x:1,z:0},{x:-1,z:0},{x:0,z:1},{x:0,z:-1}]){
  const edge=dir.x?(dir.x>0?88:40):(dir.z>0?256:200),q={building:0,dir,pivot:dir.x?{x:edge,y:24,z:-228}:{x:-64,y:24,z:edge}},p=breakLine(game,q);
  assert.deepEqual(p,dir.x?{x:edge,y:24,z:228}:{x:64,y:24,z:edge});
 }
});
