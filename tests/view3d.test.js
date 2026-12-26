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

test('Behind the thrower both apes and their tags stay clear of every panel: 40 cities, 3 window sizes, both players',()=>{
 const lab=require('./render-lab.js'),window=lab.load(),{overlap}=lab.view,{obstacle}=lab.view,cities=Array.from({length:40},(_,i)=>lab.game(null,i*7919+3));
 for(const [size,page] of Object.entries(lab.PAGE)){
  // Only camera, projection and overlay matter here; the city itself is not modelled.
  const {city}=lab.renderer(window,page);city.buildGround=()=>{city.land={turbines:[],fountains:[],basins:[]};city.buffers.ground.parts=[];};city.syncBuildings=()=>{city.windSites=[];city.slots=[];return new Map();};city.cacheHeights=()=>{};let clock=0,walled=0;const heights=[];
  cities.forEach((game,i)=>{for(const turn of [0,1]){
   const at=`${size} city ${i} player ${turn}`;game.turn=turn;city.draw(game,clock+=2000,lab.AIM,true);
   const figures=city.figureRects(),panels=[...Object.values(city.hudRects()).filter(Boolean),city.layout.replay,...city.places('#wind-3d,#district-label,#round-brief,#view-tools')],inside=r=>r.left>=1&&r.right<=page.width-1&&r.top>=1&&r.bottom<=page.height-1;
   assert.ok(panels.length>=6&&panels.every(inside),at+': panels');
   const walls=[...lab.view.foreground(game,city.camera.pose,page.width,page.height)].filter(([,share])=>share>.12);assert.ok(walls.every(([i])=>city.fades.get(i)<.2),at+': a wall fills the picture');if(walls.length)walled++;
   for(const f of figures){assert.ok(f?.label,at+': figure visible');for(const r of [f,f.label]){assert.ok(inside(r),at+': inside the picture');for(const q of panels)assert.equal(overlap(r,q),0,at+': covered');}}
   const [a,b]=figures;for(const [p,q] of [[a,b],[a.label,b],[a,b.label],[a.label,b.label]])assert.equal(overlap(p,q),0,at+': apes and tags apart');
   const me=game.gorillas[turn],eye=lab.view.lens(city.camera.pose,city.camera.frame.width,city.camera.frame.height).eye;
   assert.ok([8,17,27].filter(y=>!obstacle(game,[me.x,me.y+y,me.z],eye)).length>=2,at+': no house in front of the thrower');
   assert.ok(figures[turn].height>(size==='390'?26:32)&&figures[1-turn].height>12,`${at}: ${figures.map(f=>f.height|0)} px`);heights.push(figures[turn].height);
  }});
  assert.ok(walled<=5,`${walled} views need a house to dissolve`);
  const middle=heights.sort((a,b)=>a-b)[40];assert.ok(middle>=44,`the thrower is easy to read: ${size} ${middle|0} px`);
 }
});
test('Panels have fixed places without overlaps; narrow windows share one place behind two tabs',()=>{
 const {panelLayout,overlap}=require('../view3d.js');
 for(const [w,h] of [[1244,548],[1600,700],[1100,480],[1099,600],[864,360],[640,420],[370,521],[304,317]])for(const profile of [true,false]){
  const l=panelLayout(w,h,profile);for(const r of [l.map,l.replay,...(l.profile?[l.profile]:[])])assert.ok(r.left>=0&&r.top>=0&&r.right<=w&&r.bottom<=h&&r.width>=(w<700&&r===l.map?w*.35:120)&&r.height>=(w<700&&r===l.map?68:80),`${w}x${h} ${JSON.stringify(r)}`);
  if(w<700)assert.ok(l.map.width<=w*.38+1&&l.map.height<=h*.22+1,'compact on narrow windows');assert.equal(Boolean(l.profile),profile);if(profile)assert.equal(l.shared,!(w>=1100&&h>=480));
  if(profile&&!l.shared){assert.equal(overlap(l.map,l.profile),0);assert.equal(overlap(l.replay,l.profile),0);}if(l.stacked)assert.equal(overlap(l.map,l.replay),0);
 }
 const lab=require('./render-lab.js'),{city,text}=lab.renderer(undefined,lab.PAGE[390]),game=lab.game('oldtown');city.draw(game,0,{...lab.AIM,angle:45.5},false);
 assert.ok(!city.hudRects().map&&!city.hudRects().profile&&city.hudRects().tabs,'only the tabs at first');city.chooseTab('profile');text.length=0;city.draw(game,0,{...lab.AIM,angle:45.5},true);
 assert.ok(city.hudRects().profile.visible&&!city.hudRects().map);assert.ok(text.includes('45,5°'),'half degrees are not rounded away');assert.ok(text.includes('100'),'the height scale carries numbers');
 city.chooseTab('map');city.draw(game,16,lab.AIM,false);assert.ok(city.hudRects().map.visible&&!city.hudRects().profile);
 city.replay={clip:{frame:()=>({done:true})},before:new Map()};assert.ok(city.hudRects().replay.visible&&!city.hudRects().map,'both step back for the replay');
});
test('Panels fold for flight, hit, replay and jump, and open again to aim; open and closed override that',()=>{
 const lab=require('./render-lab.js'),{city}=lab.renderer(undefined,lab.PAGE[1280]),game=lab.game('oldtown');let t=0;const draw=(n=1)=>{for(let i=0;i<n;i++)city.draw(game,t+=50,lab.AIM,false);},shown=()=>{const r=city.hudRects();return Boolean(r.map)&&Boolean(r.profile);},area=list=>list.reduce((s,r)=>s+(r?r.width*r.height:0),0)/(1244*548);
 draw();assert.ok(shown());const page=city.places('#wind-3d,#district-label,#view-tools'),{map,profile}=city.hudRects();assert.ok(area([map,profile])<.095,`${area([map,profile])}`);assert.ok(area([map,profile,...city.places('#wind-3d,#district-label,#round-brief,#view-tools')])<=.185);
 game.fire(60,60,0);draw(2);assert.ok(shown()&&city.fold<1,'folds softly');draw(6);assert.ok(!shown()&&city.hudRects().tabs);assert.ok(area([...Object.values(city.hudRects()),...page])<=.06);
 city.chooseTab('map');draw(8);assert.ok(shown(),'the strip opens them during a flight as well');
 for(let i=0;i<4000&&game.phase!=='aiming';i++){game.update(1/20);draw();if(game.phase==='impact'&&game.impact.age>.6)assert.ok(!shown());}for(let i=0;i<260&&!(shown()&&city.fold===1);i++)draw();assert.ok(shown(),'back for the next player');
 const list=game.jumpTargets(game.turn);if(list.length){city.setJumpPreview(list,0);draw(8);assert.ok(!shown());city.setJumpPreview(null);draw(8);assert.ok(shown());}
 assert.equal(city.setPanels('nonsense'),false);city.setPanels('closed');draw(8);assert.deepEqual(city.hudRects(),{replay:null,map:null,profile:null,tabs:null});
 city.setPanels('open');draw(8);game.fire(60,60,0);draw(10);assert.ok(shown());
});
test('A changed window keeps the personal view and fits it anew',()=>{
 const lab=require('./render-lab.js'),{city,canvas}=lab.renderer(undefined,lab.PAGE[1280]),game=lab.game('garden');let t=0;const draw=()=>city.draw(game,t+=2000,lab.AIM,true);draw();const wide=structuredClone(city.camera.pose);
 canvas.clientWidth=370;canvas.clientHeight=521;draw();assert.notDeepEqual(city.camera.pose,wide);const base=city.camera.pose.yaw;city.camera.orbit(.3,0);canvas.clientWidth=371;draw();near(Math.round((city.camera.pose.yaw-base)*50)/50,.3);
});
const lab=require('./render-lab.js');
const jumper=()=>{for(let seed=1;seed<30;seed++){const game=lab.game(['downtown','garden','oldtown'][seed%3],seed),list=game.jumpTargets?.(game.turn)||[];if(list.length>1)return {game,list};}throw Error('no city with roofs to jump to');};
test('Roofs offered for a jump are all in the free picture and can be picked; the old view returns',()=>{
 const window=lab.load();for(const [w,h] of [[1280,800],[390,844]]){
  const page=lab.PAGE[w],{city}=lab.renderer(window,page),{game,list}=jumper();let t=0;const draw=(n=1)=>{for(let i=0;i<n;i++)city.draw(game,t+=50,lab.AIM,false);};draw(4);
  const before=structuredClone(city.camera.pose);city.setJumpPreview(list,1);draw(40);
  assert.equal(city.marks.length,list.length);const panels=Object.values(city.hudRects()).filter(Boolean);
  for(const m of city.marks){assert.equal(city.pickJump(m.x,m.y),m.index);const p=city.project(list[m.index].x,list[m.index].y,list[m.index].z);assert.ok(p.x>0&&p.x<page.width&&p.y>0&&p.y<page.height);assert.ok(!panels.some(r=>p.x>r.left&&p.x<r.right&&p.y>r.top&&p.y<r.bottom),`roof ${m.index} is covered at ${w}`);}
  assert.equal(city.pickJump(-90,-90),-1);city.zoom(1.2);const saved=city.camera.snapshot();city.setJumpPreview(null,-1);draw(40);assert.equal(city.marks,null);
  assert.ok(Math.hypot(...city.camera.pose.target.map((v,i)=>v-before.target[i]))<1&&Math.abs(city.camera.pose.distance-before.distance)<1,'the view before the choice');assert.ok(saved);
 }
});
test('The camera goes along with a jump, dust marks the landing, then the next player has the usual view',()=>{
 const window=lab.load(),{city}=lab.renderer(window),{game,list}=jumper(),player=game.turn;let t=0;const draw=(reduced=false)=>city.draw(game,t+=50,lab.AIM,reduced);draw();draw();
 assert.ok(game.jump(list[0].building));let seen=0;for(let i=0;i<60&&game.phase==='jumping';i++){game.update(.05);draw();if(game.phase==='jumping'){assert.ok(city.camera.following);const g=city.stage[player],p=city.project(g.x,g.y+14,g.z);if(p.visible&&p.x>0&&p.x<city.width&&p.y>0&&p.y<city.height)seen++;}}
 assert.ok(seen>6,`only ${seen} pictures show the ape`);draw();assert.ok(city.blasts.some(b=>b.type==='landing'));assert.ok(city.camera.following,'lingers on the landing');
 for(let i=0;i<70;i++){game.update(.05);draw();}assert.ok(!city.camera.following);assert.ok(Math.abs(city.camera.pose.distance-city.camera.anchor.distance)<1);
});
test('The roof chosen for a jump lies with its badge in the free picture: 40 cities, 3 window sizes, every roof',()=>{
 const window=lab.load(),{overlap,rect}=lab.view,cities=Array.from({length:40},(_,i)=>lab.game(null,i*7919+3));let seen=0;
 for(const [size,page] of Object.entries(lab.PAGE)){
  const {city}=lab.renderer(window,page);city.buildGround=()=>{city.land={turbines:[],fountains:[],basins:[]};city.buffers.ground.parts=[];};city.syncBuildings=()=>{city.windSites=[];city.slots=[];return new Map();};city.cacheHeights=()=>{};let t=0;
  cities.forEach((game,i)=>{const turn=i%2;game.turn=turn;const list=game.jumpTargets(turn);if(!list.length)return;city.draw(game,t+=2000,lab.AIM,true);city.setJumpPreview(list,0);city.draw(game,t+=100,lab.AIM,true);
   // Choosing another roof keeps the picture; only the badges are drawn anew.
   const still=structuredClone(city.camera.pose);for(let k=0;k<list.length;k++){city.setJumpPreview(list.map(q=>({...q})),k);city.drawMarks(game,page.width<500);assert.deepEqual(city.camera.pose,still);const at=`${size} city ${i} roof ${k+1}/${list.length}`,m=city.marks.find(m=>m.index===k),r=rect(m.x-m.r,m.y-m.r,2*m.r,2*m.r),p=city.project(list[k].x,list[k].y,list[k].z);seen++;
    assert.ok(r.left>=0&&r.top>=0&&r.right<=page.width&&r.bottom<=page.height&&p.y<=page.height,at);for(const q of [...city.camera.frame.survey,...Object.values(city.hudRects()).filter(Boolean)])assert.equal(overlap(r,q),0,at+' covered');}
   city.setJumpPreview(null);});
 }
 assert.ok(seen>300,String(seen));
});
test('A choice made while the camera still lingers on the last hit is shown as soon as the turn has come',()=>{
 const game=make(),rig=new CameraRig();rig.update(game,0);game.turn=1;const list=game.jumpTargets(1);assert.ok(list.length);
 rig.survey(game,list);rig.update(game,50);assert.ok(rig.scout,'not lost by the change of turn');for(let t=100;t<2000;t+=50)rig.update(game,t);
 const q=lab.view.surveyPose(game,null,rig.scout.home.yaw,list);assert.ok(Math.abs(rig.pose.distance-q.distance)<1e-6);rig.survey(game,null);assert.equal(rig.scout,null);
});
test('Cracked houses show where they would fall: faint for all, strong for the one aimed at, only with the aiming aid',()=>{
 const {city}=lab.renderer(),game=lab.game('downtown',5,{aimAssist:true});let t=0;const draw=()=>city.draw(game,t+=50,lab.AIM,false);
 const list=[{building:3,dir:{x:1,z:0},level:2,height:72,strain:.7,dangerTo:[]},{building:5,dir:{x:0,z:-1},level:1,height:48,strain:.5,dangerTo:[game.turn]}];game.leaning=()=>list;
 draw();assert.equal(city.signs.length,2);assert.ok(city.signs.every(s=>!s.strong));const plain=city.actorMesh.count;
 city.setFallHint({...list[0],falls:true});draw();assert.equal(city.signs.length,2);assert.ok(city.signs[0].strong&&city.signs[0].b===game.buildings[3]);assert.ok(city.actorMesh.count>plain,'the strong arrow has a contour');
 const b=game.buildings[3];assert.deepEqual(city.signs[0].foot,[b.x+b.width,b.z+b.depth/2]);assert.ok(city.signs[1].own);
 city.setFallHint(null);draw();assert.equal(city.signs.filter(s=>s.strong).length,0);game.leaning=()=>{throw Error('not ready');};draw();assert.equal(city.signs.length,0);
 game.leaning=()=>list;game.options.aimAssist=false;draw();assert.equal(city.signs.length,0);assert.ok(city.drawCalls<=180);
});
test('The replay goes on to the fall that decided the round, not to the first bang',()=>{
 const {decisiveFall,ImpactReplay}=lab.view,b={x:0,z:0,width:48,depth:48,height:160,ny:20},game={phase:'aiming',buildings:[b,{...b,x:200},{...b,x:400}],gorillas:[{x:-300,z:0,y:0},{x:424,z:24,y:160}],impact:{type:'building'},topples:[{id:1,building:0,height:140,count:900,dir:{x:1,z:0},pivot:{x:48,y:20,z:24},duration:2,age:9},{id:2,building:1,height:100,count:500,dir:{x:1,z:0},pivot:{x:248,y:30,z:24},duration:2,age:7}]};
 assert.equal(decisiveFall(game).id,1,'nobody hurt: the greatest');game.finisher={player:0,kind:'demolition'};assert.equal(decisiveFall(game).id,2,'the one that reached the ape');
 game.topples.push({...game.topples[1],id:3,building:2,pivot:{x:448,y:30,z:24}});assert.equal(decisiveFall(game).id,3,'its own house');game.finisher.kind='hit';assert.equal(decisiveFall(game),null);
 delete game.finisher;game.phase='impact';game.topples[0].age=1;assert.equal(decisiveFall(game),null,'wait until all has come down');
 const clip=new ImpactReplay({x:0,y:0,z:0,startX:0,startY:100,startZ:0,vx:10,vy:10,vz:0,time:2},{x:30,y:20,z:0},0,9.8,0),before=clip.duration;clip.follow(game.topples[1],clip.approach+3);assert.ok(clip.duration>before);assert.equal(clip.frame(clip.cut-.01).fallAge,undefined);const f=clip.frame(clip.cut+.4);assert.ok(Math.abs(f.fallAge)<1e-9&&!f.done);assert.ok(clip.frame(clip.duration).done&&clip.frame(clip.duration-.01).fallAge>2);
});
test('A real chain is replayed to its end without touching the match or the rubble',()=>{
 let seen=0;for(let seed=1;seed<14&&!seen;seed++){
  const {city}=lab.renderer(),game=lab.game('downtown',seed);let t=0;const draw=()=>city.draw(game,t+=50,lab.AIM,false);draw();
  const target=game.buildings.findIndex((b,i)=>b.player===undefined&&b.ny>12&&b.nx<9);if(target<0)continue;const b=game.buildings[target];b.wear=b.wear.map((w,y)=>y===3?.99:w);
  const o={x:b.x-1,y:30,z:b.z+b.depth/2},s=game.solve(game.turn,60,{to:o});if(!s)continue;game.fire(60,s.power,s.direction);for(let i=0;i<900&&!(game.topples||[]).length&&game.phase!=='aiming';i++){game.update(.05);draw();}
  if(!game.topples.length||!city.replay)continue;for(let i=0;i<400&&city.replay;i++){game.update(.05);
   // While somebody aims, drawing passes the aim on to the ape as always; the city itself is never touched.
   const state=()=>JSON.stringify([game.phase==='aiming'?0:game.snapshot(),game.topples.map(q=>[q.id,q.age,q.angle,q.pivot]),game.buildings.map(b=>b.removed.size)]),before=i%8?null:state();draw();if(before)assert.equal(state(),before);if(city.replay?.tower&&(city.clock-city.replay.start)/1000>city.replay.clip.cut+.5)seen++;}
  assert.equal(city.replay,null,'the clip ends');
 }
 assert.ok(seen>20,String(seen));
});
test('City T3: after the first throw 55/-1/78 every roof offered to player 2 is in the picture, chosen at once',()=>{
 const page=lab.PAGE[1280],{city}=lab.renderer(undefined,page),game=new Game3D({seed:'T3'});let t=0;const draw=()=>city.draw(game,t+=50,lab.AIM,false);draw();assert.equal(game.turn,0);game.fire(55,78,-1);
 for(let i=0;i<3000&&(game.phase!=='aiming'||game.turn!==1);i++){game.update(.05);draw();}assert.equal(game.turn,1);
 // J is pressed before the camera has come back from the hit.
 const list=game.jumpTargets(1);assert.ok(list.length);city.setJumpPreview(list,0);for(let i=0;i<60;i++)draw();
 for(let k=0;k<list.length;k++){city.setJumpPreview(list,k);draw();const m=city.marks.find(m=>m.index===k);assert.ok(m&&m.x>m.r&&m.x<page.width-m.r&&m.y>m.r&&m.y<page.height-m.r,`roof ${k+1}`);}
});
