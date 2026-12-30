const test=require('node:test');
const assert=require('node:assert/strict');
const {Game3D,pointAt,windsockSites}=require('../engine3d.js');
const {CameraRig,ImpactReplay}=require('../view3d.js');
const lab=require('./render-lab.js');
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
 for(const portrait of [lab.PAGE[390],lab.PAGE[1280]])for(const step of [1.1,.9]){const rig=new CameraRig();rig.frame=portrait;rig.update(make(),0);for(let i=0;i<60;i++)rig.zoom(step);assert.ok(new CameraRig().restore(rig.snapshot()),'every zoom the buttons reach survives a reload');}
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

// The renderer without its meshes: camera, panels and replay run as always.
const bareCity=(window,page,overlay=true)=>{const {city}=require('./render-lab.js').renderer(window,page);city.buildGround=()=>{city.land={turbines:[],fountains:[],basins:[],pools:[],ground:()=>0,bounds:{left:-900,right:900,back:-900,front:900,shore:900},layout:{streets:[]}};city.buffers.ground.parts=[];};city.syncBuildings=()=>{city.windSites=[];city.slots=[];return new Map();};city.towerMesh=()=>({out:new Uint8Array(0),count:0,joints:[],sections:[],parts:[]});for(const name of ['cacheHeights','cacheShadows','drawBuildings','drawGround','drawTowers','poseTower','debris','breakUp','blockades','crumble','towerDust','drawActors','drawAmbient',...(overlay?[]:['drawHUD','fadeHouses']),'atmosphere','guides','gorilla','sun','dynamicProps','collapse','shrapnel','explosion'])city[name]=()=>{};city.fallSigns=()=>[];city.hideWonders=()=>{};return city;};
const fly=(game,rig,clock=0,done=()=>false)=>{for(let i=0;i<4000&&!done();i++){game.update(1/60);rig.update(game,clock+=1000/60);}return clock;};
test('Follow camera chases the banana, shows the damage and is back behind the next player 0.4 s after the turn began',()=>{
 const game=make(),rig=new CameraRig();rig.update(game,0);const home=structuredClone(rig.pose);
 assert.equal(rig.mode,'follow');assert.equal(rig.following,false);game.fire(60,60,0);
 let clock=fly(game,rig,0,()=>game.phase!=='flying'||game.shot.time>5);
 assert.equal(rig.following,true);
 const eyeing=Math.hypot(rig.pose.target[0]-game.shot.x,rig.pose.target[2]-game.shot.z);assert.ok(eyeing<200,'the banana stays near the centre');
 clock=fly(game,rig,clock,()=>game.phase==='aiming');assert.equal(game.turn,1);for(let i=0;i<24;i++)rig.update(game,clock+=1000/60);assert.equal(rig.following,false,'no lingering while input is free');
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

test('Behind the thrower whoever throws and its tag stay clear of every panel, the other ape is shown or pointed at: 40 cities, 5 window sizes, both players; so they are in the overview',()=>{
 const window=lab.load(),{overlap}=lab.view,cities=Array.from({length:40},(_,i)=>lab.game(null,i*7919+3));
 for(const [size,page] of Object.entries(lab.PAGE)){
  // Only camera, projection and overlay matter here; the city itself is not modelled.
  const city=bareCity(window,page),small=page.width<700;let clock=0,walled=0,pointers=0;const heights=[];
  const inside=r=>r.left>=1&&r.right<=page.width-1&&r.top>=1&&r.bottom<=page.height-1,open=()=>[...Object.values(city.hudRects()).filter(Boolean),...city.places('.place-card,#view-tools')],free=(r,at)=>{assert.ok(inside(r),at+': inside the picture');for(const q of open())assert.equal(overlap(r,q),0,at+': covered');};
  cities.forEach((game,i)=>{for(const turn of [0,1]){
   const at=`${size} city ${i} player ${turn}`;game.turn=turn;city.draw(game,clock+=2000,lab.AIM,true);const figures=city.figureRects(),me=figures[turn],foe=figures[1-turn],r=city.hudRects();
   assert.ok([r.map,r.profile].filter(Boolean).reduce((n,q)=>n+q.width*q.height,0)<=.16*page.width*page.height+1,at+': plan and profile take too much');if(small)assert.ok(!r.map&&!r.tabs&&r.profile.height<=46,at+': only a narrow ribbon');
   const walls=[...lab.view.foreground(game,city.camera.pose,page.width,page.height)].filter(([,share])=>share>.12);assert.ok(walls.every(([i])=>city.fades.get(i)<.2),at+': a wall fills the picture');if(walls.length)walled++;
   assert.ok(me,at+': the thrower');free(me,at+' thrower');for(const f of figures)if(f?.label&&f.width){free(f.label,at+' tag');for(const q of figures)if(q)assert.equal(overlap(f.label,q),0,at+': a tag lies on an ape');}
   if(city.pointer){pointers++;assert.ok(inside(city.pointer)&&!overlap(city.pointer,me),at+': pointer');}else{assert.ok(foe,at+': neither ape nor pointer');const part=Math.min(foe.bottom,page.height)-Math.max(foe.top,0),wide=Math.min(foe.right,page.width)-Math.max(foe.left,0);assert.ok(part*wide>=.7*foe.width*foe.height&&open().every(q=>overlap(foe,q)===0),`${at}: other ape cut off, ${[foe.left,foe.top,foe.right,foe.bottom].map(Math.round)}`);assert.equal(overlap(me,foe),0,at);}
   if(figures[0]?.label&&figures[1]?.label)assert.equal(overlap(figures[0].label,figures[1].label),0,at+': tags on top of each other');
   assert.ok(me.height>=(size==='320'?12:size==='844'?20:32),`${at}: ${me.height|0} px`);heights.push(me.height);
   // The overview shows both apes beside the panels as well.
   city.resetCamera();city.draw(game,clock+=2000,lab.AIM,true);for(const f of city.figureRects()){assert.ok(f,at+': seen in the overview');free(f,at+' overview');if(f.label)free(f.label,at+' overview');}city.playerCamera(game);
  }});
  assert.ok(walled<=({320:22,844:18}[size]??8),`${size}: ${walled} views need a house to dissolve`);assert.ok(pointers<=(size==='320'?26:16),`${size}: ${pointers} of 80 views without the other ape`);
  const middle=heights.sort((a,b)=>a-b)[40];assert.ok(middle>={1280:80,900:46,844:36,390:60,320:24}[size],`the thrower is easy to read: ${size} ${middle|0} px`);
 }
});
// Share of an ape that can be seen from the camera, measured with the engine's own line of sight.
const shown=(game,city,g,page,covers)=>{
 const {eye}=lab.view.lens(city.camera.pose,city.camera.frame.width,city.camera.frame.height),yaw=city.camera.pose.yaw;let seen=0,all=0;
 for(const y of [1.5,6,11,16,21,26])for(const s of [-7,0,7]){if(s&&y>22)continue;all++;const x=g.x+Math.cos(yaw)*s,z=g.z-Math.sin(yaw)*s,p=city.project(x,g.y+y,z);if(!p.visible||p.x<0||p.x>page.width||p.y<0||p.y>page.height||covers.some(q=>p.x>q.left&&p.x<q.right&&p.y>q.top&&p.y<q.bottom))continue;
  const d=[x-eye[0],g.y+y-eye[1],z-eye[2]],l=Math.hypot(...d),k=(l-1.5)/l;if(game.sight({x:eye[0],y:eye[1],z:eye[2]},{x:eye[0]+d[0]*k,y:eye[1]+d[1]*k,z:eye[2]+d[2]*k}).clear)seen++;}
 return seen/all;
};
const SCREENS=['1280','390','844'];
const screens=window=>SCREENS.map(size=>({size,page:lab.PAGE[size],city:bareCity(window,lab.PAGE[size])}));
// One match drawn on three screens at once; returns the clock 0.4 s after the next turn began.
const untilTurn=(game,list,t)=>{const draw=()=>{for(const q of list)q.city.draw(game,t,lab.AIM,false);};let n=0;while(!['aiming','roundOver','matchOver'].includes(game.phase)&&n++<900){game.update(.05);t+=50;if(n%(game.phase==='flying'?6:2)===0)draw();}draw();for(let i=0;i<4;i++){game.update(.1);t+=100;draw();}return t;};
const guaranteed=(game,list,at)=>{for(const {size,page,city} of list){
 const covers=[...Object.values(city.hudRects()).filter(Boolean),...city.places('.place-card,#view-tools')],foe=game.gorillas[1-game.turn],p=city.project(foe.x,foe.y+14,foe.z),a=shown(game,city,game.gorillas[game.turn],page,covers);
 assert.ok(a>=.8,`${size} ${at}: only ${Math.round(a*100)} % of the thrower can be seen`);
 assert.ok(city.pointer||p.visible&&p.x>2&&p.x<page.width-2&&p.y>2&&p.y<page.height-2&&!covers.some(q=>p.x>q.left&&p.x<q.right&&p.y>q.top&&p.y<q.bottom),`${size} ${at}: the other ape is neither shown nor pointed at`);}};
// SIGHT=42 runs every city; the suite takes a sample that covers each case and both players.
const CITIES=Number(process.env.SIGHT)||0;
test('Whoever is to throw is seen whole within 0.4 s: at the start, after a jump and after a collapse, both players, three screens',()=>{
 const window=lab.load();let states=0;
 for(let i=0;i<(CITIES||9);i++)for(const player of [0,1])for(const kind of ['start','jump','fall']){if(!CITIES&&kind!=='start'&&(i+player+(kind==='jump'?0:1))%2)continue;
  const game=lab.game(null,i*7919+3),list=screens(window);game.turn=player;for(const {city} of list)city.draw(game,0,lab.AIM,false);
  if(kind==='jump'){const roofs=game.jumpTargets(player);if(!roofs.length||!game.jump(roofs[i%roofs.length].building))continue;}
  if(kind==='fall'){const high=game.buildings.filter(b=>b.ny>9),b=high[(i*5+player)%high.length];b.wear=b.wear.map((w,y)=>y>1&&y<6?.97:w);const s=[55,65,45,72].map(a=>game.solve(player,a,{to:{x:b.x+b.width/2,y:36,z:b.z+b.depth/2}})).find(Boolean);if(!s)continue;game.fire(Math.round(s.angle),Math.min(200,Math.round(s.power)),Math.round(s.direction));}
  if(kind!=='start')untilTurn(game,list,0);if(game.phase!=='aiming')continue;guaranteed(game,list,`city ${i} player ${player} ${kind}`);states++;
 }
 assert.ok(states>=(CITIES?CITIES*4:22),String(states));
});
test('The reported cities keep that promise: B105 heavy, T5 after a jump, T1 and T3, seed 7, and after the overview had been chosen the last banana as well',()=>{
 const window=lab.load();
 for(const [seed,steps] of [['B105',[[76,86,2,'heavy'],[76,92,9,'heavy']]],['T5',['jump']],['T1',[[60,80,0],[60,80,0]]],['T3',[[55,78,-1]]],[7,[[76,90,-4]]]]){
  const game=typeof seed==='string'?new Game3D({seed}):lab.game(null,seed),list=screens(window);let t=0;for(const {city} of list)city.draw(game,t,lab.AIM,false);guaranteed(game,list,`${seed} start`);
  for(const s of steps){if(s==='jump'){const roofs=game.jumpTargets(game.turn);if(!roofs.length)continue;game.jump(roofs[0].building);}else game.fire(...s);t=untilTurn(game,list,t);if(game.phase!=='aiming')break;guaranteed(game,list,`${seed} after ${s}`);}
 }
 let last=0,winners=0;for(const seed of [9,1,2,3,4,5]){
  const game=lab.game(null,seed),list=screens(window);let t=0;for(const {city} of list){city.draw(game,t,lab.AIM,true);city.resetCamera();}t+=2000;for(const {city} of list)city.draw(game,t,lab.AIM,true);
  for(let n=0;n<4&&game.phase==='aiming';n++){const foe=game.gorillas[1-game.turn];if(game.lastChance){guaranteed(game,list,`seed ${seed} last banana`);last++;game.fire(45,30,170);}else{const s=[70,60,50,78,40].map(a=>game.solve(game.turn,a,{to:{x:foe.x,y:foe.y+12,z:foe.z}})).find(Boolean);if(!s)break;game.fire(s.angle,s.power,s.direction);}t=untilTurn(game,list,t);}
  if(game.winner===null)continue;for(let i=0;i<20;i++){game.update(.1);t+=100;for(const {city} of list)city.draw(game,t,lab.AIM,false);}
  // The winner dances beside the result card.
  for(const {size,page,city} of list){const share=shown(game,city,game.gorillas[game.winner],page,city.camera.frame.stage);assert.ok(share>=.7,`${size} seed ${seed}: ${share} of the winner`);}winners++;
 }
 assert.ok(last>=2&&winners>=4,`${last} last bananas, ${winners} winners`);
});
test('Near misses: the place of impact and the ape aimed at are whole in the picture, head and feet, clear of the verdict',()=>{
 let seen=0;const window=lab.load();for(const seed of [7,2,3,5,8,11,13,14,17])for(const [dx,dz] of [[-60,30],[45,-70]]){
  const game=lab.game(null,seed),foe=game.gorillas[1-game.turn],s=[70,60,50,78].map(a=>game.solve(game.turn,a,{to:{x:foe.x+dx,y:20,z:foe.z+dz}})).find(Boolean);if(!s)continue;
  const list=['1280','390'].map(size=>({size,page:lab.PAGE[size],city:bareCity(window,lab.PAGE[size])}));let t=0;const draw=()=>{t+=50;for(const {city} of list)city.draw(game,t,lab.AIM,false);};draw();game.fire(Math.round(s.angle),Math.min(200,Math.round(s.power)),Math.round(s.direction));
  let n=0;while(game.phase!=='impact'&&n++<900){game.update(.05);draw();}const hit={...game.impact};if(game.phase!=='impact'||!foe.alive||Math.hypot(hit.x-foe.x,hit.y-foe.y,hit.z-foe.z)>300||game.topples.length||game.collapses.length)continue;for(let i=0;i<12&&game.phase==='impact';i++){game.update(.05);draw();}if(game.phase!=='impact')continue;
  for(const {size,page,city} of list){const free=(x,y,z,what)=>{const p=city.project(x,y,z);assert.ok(p.visible&&p.x>0&&p.x<page.width&&p.y>0&&p.y<page.height,`${size} seed ${seed}: ${what}`);const v=size==='390'?[8,48,362,94]:[page.width/2-195,12,page.width/2+195,48];assert.ok(!(p.x>v[0]&&p.x<v[2]&&p.y>v[1]&&p.y<v[3]),`${size} seed ${seed}: ${what} under the verdict`);};free(foe.x,foe.y,foe.z,'feet');free(foe.x,foe.y+27,foe.z,'head');free(hit.x,hit.y,hit.z,'hit');}seen++;
 }
 assert.ok(seen>=5,String(seen));
});
test('The last miss stays in the world: ring, way to the target and words; stopped by a house it names the house',()=>{
 const game=make(),{city,text}=lab.renderer(undefined,lab.PAGE[1280]),foe=game.gorillas[1];const past={path:[[0,0,0]],angle:60,power:60,direction:0,along:-46,across:4,miss:46,stale:false,impact:{x:foe.x-46,y:foe.y,z:foe.z,type:'building',building:null},obstacle:null};
 const words=change=>{game.history=[{...past,...change},null];text.length=0;city.draw(game,2000,lab.AIM,true);return text.join('|');};
 let said=words({});if(city.missLabel)assert.ok(said.includes('46 m zu kurz')&&!said.includes('rechts'),said);else assert.fail('no label');
 said=words({obstacle:{kind:'own'}});assert.ok(said.includes('eigenes Haus getroffen')&&!said.includes('zu kurz'),said);
 said=words({obstacle:{kind:'own'},portal:true});assert.ok(said.includes('eigenes Vordach getroffen'),said);
 said=words({stale:true});assert.ok(!said.includes('zu kurz')&&!city.missLabel);game.history=[null,past];text.length=0;city.draw(game,4000,lab.AIM,true);assert.ok(!city.missLabel,'not the miss of the other player');
});
test('Panels have fixed places without overlaps: one card on wide windows, two tabs in between, a ribbon on narrow ones',()=>{
 const {panelLayout,overlap}=lab.view;
 for(const [w,h] of [[1884,828],[1244,548],[1100,480],[1099,600],[864,360],[640,420],[528,302],[370,552],[304,275]])for(const profile of [true,false]){
  const l=panelLayout(w,h,profile),at=`${w}x${h} ${profile}`;for(const r of [l.map,l.replay,...(l.profile?[l.profile]:[])])assert.ok(r.left>=0&&r.top>=0&&r.right<=w+.01&&r.bottom<=h+.01,`${at} ${JSON.stringify(r)}`);
  assert.equal(Boolean(l.profile),profile);assert.equal(l.ribbon,w<700&&profile);if(l.ribbon)assert.ok(l.profile.height===46&&l.profile.bottom===h&&!l.strip,at);
  if(l.wide){assert.ok(l.map.width>=200&&l.profile.right===l.map.left&&l.profile.height===l.map.height&&l.profile.top===l.map.top,at+': one card');}
  if(profile&&!l.shared){assert.equal(overlap(l.map,l.profile),0);assert.equal(overlap(l.replay,l.profile),0);}if(l.stacked)assert.equal(overlap(l.map,l.replay),0);
  if(!l.narrow)assert.ok((l.map.width*l.map.height+(l.wide?l.profile.width*l.profile.height:0))<=.16*w*h,at+': too large');
 }
 // Phones: the ribbon alone, without numbers or tabs, and no replay over the thrower.
 const {city,text}=lab.renderer(undefined,lab.PAGE[390]),game=lab.game('oldtown');city.draw(game,0,{...lab.AIM,angle:45.5},true);const r=city.hudRects();assert.ok(r.profile.visible&&!r.map&&!r.tabs&&!r.replay);assert.ok(!text.includes('100')&&!text.includes('45,5°'));assert.equal(overlap(r.profile,city.places('#view-tools')[0]),0);
 // In between: one place with two tabs and a scale with numbers.
 const mid=lab.renderer(undefined,lab.PAGE[900]);mid.city.draw(game,0,{...lab.AIM,angle:45.5},true);if(mid.city.tab!=='profile')mid.city.chooseTab('profile');mid.text.length=0;mid.city.draw(game,0,{...lab.AIM,angle:45.5},true);
 assert.ok(mid.city.hudRects().profile.visible&&!mid.city.hudRects().map);assert.ok(mid.text.includes('45,5°'),'half degrees are not rounded away');assert.ok(mid.text.includes('100'),'the height scale carries numbers');
 mid.city.chooseTab('map');mid.city.draw(game,16,lab.AIM,true);assert.ok(mid.city.hudRects().map.visible&&!mid.city.hudRects().profile);
});
test('Panels fold for flight, hit, replay and jump, and open again to aim; open and closed override that',()=>{
 const city=bareCity(lab.load(),lab.PAGE[1280]),game=lab.game('oldtown');let t=0;const draw=(n=1)=>{for(let i=0;i<n;i++)city.draw(game,t+=50,lab.AIM,false);},shown=()=>{const r=city.hudRects();return Boolean(r.map)&&Boolean(r.profile);},area=list=>list.reduce((s,r)=>s+(r?r.width*r.height:0),0)/(1244*548);
 draw();assert.ok(shown());const page=city.places('#wind-3d,#district-label,#view-tools'),{map,profile}=city.hudRects();assert.ok(area([map,profile])<=.125,`${area([map,profile])}`);assert.ok(area([map,profile,...city.places('#wind-3d,#district-label,#round-brief,#view-tools')])<=.185);
 game.fire(60,60,0);draw(2);assert.ok(shown()&&city.fold<1,'folds softly');draw(6);assert.ok(!shown()&&city.hudRects().tabs);assert.ok(area([...Object.values(city.hudRects()),...page])<=.06);
 city.chooseTab('map');draw(8);assert.ok(shown(),'the strip opens them during a flight as well');
 for(let i=0;i<4000&&game.phase!=='aiming';i++){game.update(1/20);draw();if(game.phase==='impact'&&game.impact.age>.6)assert.ok(!shown());}for(let i=0;i<260&&!(shown()&&city.fold===1);i++)draw();assert.ok(shown(),'back for the next player');
 const list=game.jumpTargets(game.turn);if(list.length){city.setJumpPreview(list,0);draw(8);assert.ok(!shown());city.setJumpPreview(null);draw(8);assert.ok(shown());}
 assert.equal(city.setPanels('nonsense'),false);city.closeReplay();city.setPanels('closed');draw(8);assert.deepEqual(city.hudRects(),{replay:null,map:null,profile:null,tabs:null});
 city.setPanels('open');draw(8);game.fire(60,60,0);draw(10);assert.ok(shown());
});
test('A changed window keeps the personal view and fits it anew',()=>{
 // Garden city 4: the turned view still shows the thrower, so it may stay.
 const {city,canvas}=lab.renderer(undefined,lab.PAGE[1280]),game=lab.game('garden',4);let t=0;const draw=()=>city.draw(game,t+=2000,lab.AIM,true);draw();const wide=structuredClone(city.camera.pose);
 canvas.clientWidth=370;canvas.clientHeight=521;draw();assert.notDeepEqual(city.camera.pose,wide);const base=city.camera.pose.yaw;city.camera.orbit(.3,0);canvas.clientWidth=371;draw();near(Math.round((city.camera.pose.yaw-base)*50)/50,.3);
});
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
 assert.ok(seen>6,`only ${seen} pictures show the ape`);draw();assert.ok(city.blasts.some(b=>b.type==='landing'));for(let i=0;i<8;i++){game.update(.05);draw();}assert.ok(!city.camera.following);assert.ok(Math.abs(city.camera.pose.distance-city.camera.anchor.distance)<1);
});
test('The roof chosen for a jump lies with its badge in the free picture: 40 cities, 4 window sizes, every roof; badges and apes stay apart',()=>{
 const window=lab.load(),{overlap,rect}=lab.view,cities=Array.from({length:40},(_,i)=>lab.game(null,i*7919+3));let seen=0;
 for(const [size,page] of Object.entries(lab.PAGE)){
  const city=bareCity(window,page),tools=page.elements['#view-tools'];let t=0;
  cities.forEach((game,i)=>{const turn=i%2;game.turn=turn;const list=game.jumpTargets(turn);if(!list.length)return;city.draw(game,t+=2000,lab.AIM,true);
   // The page hides its camera buttons during the choice.
   delete page.elements['#view-tools'];city.setJumpPreview(list,0);city.draw(game,t+=100,lab.AIM,true);
   // Choosing another roof keeps the picture; only the badges are drawn anew.
   const still=structuredClone(city.camera.pose);for(let k=0;k<list.length;k++){city.setJumpPreview(list.map(q=>({...q})),k);city.drawMarks(game,page.width<500);assert.deepEqual(city.camera.pose,still);const at=`${size} city ${i} roof ${k+1}/${list.length}`,m=city.marks.find(m=>m.index===k),r=rect(m.x-m.r,m.y-m.r,2*m.r,2*m.r),p=city.project(list[k].x,list[k].y,list[k].z);seen++;
    assert.ok(r.left>=0&&r.top>=0&&r.right<=page.width&&r.bottom<=page.height&&p.y<=page.height,at);for(const q of [...city.camera.frame.survey,...Object.values(city.hudRects()).filter(Boolean)])assert.equal(overlap(r,q),0,at+' covered');
    for(const a of city.marks)for(const b of city.marks)assert.ok(a===b||Math.hypot(a.x-b.x,a.y-b.y)>=a.r+b.r,at+' badges on top of each other');
    if(!k){city.draw(game,t+=100,lab.AIM,true);for(const [n,f] of city.figureRects().entries())if(f&&f.left>0&&f.right<page.width&&f.top>0&&f.bottom<page.height)for(const q of [...city.places('.place-card'),...Object.values(city.hudRects()).filter(Boolean)])assert.equal(overlap(f,q),0,`${at} ape ${n} covered`);
     const own=city.figureRects()[turn]?.label;if(own&&page.width>500)for(const m of city.marks)assert.ok(overlap(own,rect(m.x-m.r,m.y-m.r,2*m.r,2*m.r))<m.r*m.r,at+' badge on the name tag');}}
   city.setJumpPreview(null);page.elements['#view-tools']=tools;});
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
  // Slow motion shows a big fall in the main picture; the replay has it when the cinema is off.
  const {city}=lab.renderer(),game=lab.game('downtown',seed);city.setCinema(false);let t=0;const draw=()=>city.draw(game,t+=50,lab.AIM,false);draw();
  const target=game.buildings.findIndex((b,i)=>b.player===undefined&&b.ny>12&&b.nx<9);if(target<0)continue;const b=game.buildings[target];b.wear=b.wear.map((w,y)=>y===3?.99:w);
  const o={x:b.x-1,y:30,z:b.z+b.depth/2},s=game.solve(game.turn,60,{to:o});if(!s)continue;game.fire(60,s.power,s.direction);for(let i=0;i<900&&!(game.topples||[]).length&&game.phase!=='aiming';i++){game.update(.05);draw();}
  if(!game.topples.length||!city.replay)continue;for(let i=0;i<400&&city.replay;i++){game.update(.05);
   // While somebody aims, drawing passes the aim on to the ape as always; the city itself is never touched.
   const state=()=>JSON.stringify([game.phase==='aiming'?0:game.snapshot(),game.topples.map(q=>[q.id,q.age,q.angle,q.pivot]),game.buildings.map(b=>b.removed.size)]),before=i%8?null:state();draw();if(before)assert.equal(state(),before);if(city.replay?.tower&&(city.clock-city.replay.start)/1000>city.replay.clip.cut+.5)seen++;}
  assert.equal(city.replay,null,'the clip ends');
 }
 assert.ok(seen>20,String(seen));
});
test('After the first throw 55/-1/78 every roof offered to player 2 is in the picture, chosen at once',()=>{
 // Any city will do in which player 2 may jump to more than one roof afterwards.
 const probe=seed=>{const g=new Game3D({seed});g.fire(55,78,-1);for(let i=0;i<3000&&(g.phase!=='aiming'||g.turn!==1);i++)g.update(.05);return g.phase==='aiming'&&g.turn===1&&g.jumpTargets(1).length>1;},seed=['T3','T1','F4','B105','C7','A1','D2','K9'].find(probe);assert.ok(seed);
 const page=lab.PAGE[1280],{city}=lab.renderer(undefined,page),game=new Game3D({seed});let t=0;const draw=()=>city.draw(game,t+=50,lab.AIM,false);draw();assert.equal(game.turn,0);game.fire(55,78,-1);
 for(let i=0;i<3000&&(game.phase!=='aiming'||game.turn!==1);i++){game.update(.05);draw();}assert.equal(game.turn,1);
 // J is pressed before the camera has come back from the hit.
 const list=game.jumpTargets(1);assert.ok(list.length);city.setJumpPreview(list,0);for(let i=0;i<60;i++)draw();
 for(let k=0;k<list.length;k++){city.setJumpPreview(list,k);draw();const m=city.marks.find(m=>m.index===k);assert.ok(m&&m.x>m.r&&m.x<page.width-m.r&&m.y>m.r&&m.y<page.height-m.r,`roof ${k+1}`);}
});
// What stands between the lens of a replay and its subject, worked out from the cells of the falling houses alone.
const fallen=game=>(q,c,age)=>{const a=q.angle*Math.min(1,Math.max(0,age)/q.duration)**2,p=lab.view.breakLine(game,q),y=c.y-p.y,u=(c.x-p.x)*q.dir.x+(c.z-p.z)*q.dir.z,F=u*Math.cos(a)+y*Math.sin(a)-u;return [c.x+q.dir.x*F,p.y+y*Math.cos(a)-u*Math.sin(a),c.z+q.dir.z*F];};
const replaySight=(game,city,before)=>{
 const turned=fallen(game);
 const r=city.replay,e=(city.clock-r.start)/1000,f=r.clip.frame(e),second=f.fallAge!==undefined&&r.fallView,{eye,target}=second?r.fallView:r.clip,early=!second&&f.impactAge<0,C=8;
 const cells=new Set(),key=(x,y,z)=>(Math.floor(x/C)+500)*4e6+(Math.floor(y/C)+500)*2000+Math.floor(z/C)+500;
 const houses=early?game.buildings.map((b,i)=>before[i].size!==b.removed.size?{...b,removed:before[i]}:null).filter(Boolean):[];if(!early&&!second)for(const q of game.topples)if(q.age<q.duration+.4)for(const c of q.cells)cells.add(key(...turned(q,c,q.age)));
 const solid=(x,y,z)=>y>.5&&(game.terrainAt(x,y,z)||houses.some(b=>lab.engine.occupied(b,Math.floor((x-b.x)/C),Math.floor(y/C),Math.floor((z-b.z)/C)))||cells.has(key(x,y,z))),reach=to=>{const d=to.map((n,i)=>n-eye[i]),l=Math.hypot(...d);for(let s=2;s<l;s+=4)if(solid(...eye.map((n,i)=>n+d[i]*s/l)))return s-l;return 0;};
 if(!second)return reach(target)>-42;const q=r.tower.live;
 // The tower itself: no part of it may be on the lens. Its own cells hide each other, so they do not count further away.
 if(q.cells.some(c=>Math.hypot(...turned(q,c,f.fallAge).map((n,i)=>n-eye[i]))<C))return false;const step=Math.max(1,q.cells.length/20|0),list=q.cells.filter((c,i)=>i%step===0);return !list.length||list.filter(c=>{const p=turned(q,c,f.fallAge);return reach([p[0],Math.max(6,p[1]),p[2]])>-10;}).length/list.length>=.4;
};
const watchReplay=(game,city,throwing,done=()=>{})=>{city.setCinema(false);let t=city.clock||0,seen=0,all=0,cuts=0,eye='';const draw=()=>city.draw(game,t+=50,lab.AIM,false);draw();const before=game.buildings.map(b=>new Set(b.removed));assert.ok(game.fire(...throwing));
 for(let i=0;i<900&&(game.phase!=='aiming'&&game.phase!=='roundOver'||city.replay);i++){game.update(.05);draw();const r=city.replay;if(!r)continue;done(r,before);if(''+r.clip.eye!==eye){cuts++;eye=''+r.clip.eye;}if(i%3)continue;all++;if(replaySight(game,city,before))seen++;}return {seen,all,cuts};};
test('City BTEST2, throw 75/87/0: the falling tower never stands in front of the replay camera; the next throw does not show the old fall again',()=>{
 const game=new Game3D({seed:'BTEST2'}),city=bareCity(lab.load(),lab.PAGE[900],false);game.dayHour=20+40/60;game.founding=true; // calm heights: this very throw fells the tower
 let inside=0;const r=watchReplay(game,city,[75,87,0],(r,before)=>{
  // Control: a lens inside the falling tower must never count as a clear view.
  const f=r.clip.frame((city.clock-r.start)/1000);if(f.fallAge===undefined||!r.fallView)return;const q=r.tower.live,{eye}=r.fallView;
  r.fallView.eye=fallen(game)(q,q.cells[q.cells.length>>1],f.fallAge);try{assert.equal(replaySight(game,city,before),false);inside++;}finally{r.fallView.eye=eye;}
 });assert.ok(inside>5,`${inside}`);assert.ok(game.topples.length,'the tower falls');assert.ok(r.all>30&&r.seen/r.all>=.9,`${r.seen}/${r.all}`);assert.ok(r.cuts<=3,`${r.cuts} views`);
 if(game.phase==='aiming')watchReplay(game,city,[80,60,0],clip=>{if(clip.tower)assert.ok(clip.tower.live.age<=game.impact.age+.2,'an old fall');});
});
test('Replays keep their subject in sight at least 90 % of the time, whichever house falls',()=>{
 const window=lab.load();let clips=0,falls=0,seen=0,all=0;for(const i of [1,3,5,6,9,11,13,14]){
  const game=lab.game(null,i*7919+3),city=bareCity(window,lab.PAGE[900],false),list=game.buildings.filter(b=>b.ny>9),b=list[i*5%list.length];b.wear=b.wear.map((w,y)=>y>1&&y<6?.97:w);
  const s=[55,65,45,72].map(a=>game.solve(game.turn,a,{to:{x:b.x+b.width/2,y:36,z:b.z+b.depth/2}})).find(Boolean);if(!s)continue;const r=watchReplay(game,city,[Math.round(s.angle),Math.min(200,Math.round(s.power)),Math.round(s.direction)]);if(!r.all)continue;clips++;falls+=game.topples.length?1:0;seen+=r.seen;all+=r.all;assert.ok(r.seen/r.all>=.8,`city ${i}: ${r.seen}/${r.all}`);
 }
 assert.ok(clips>=4&&falls>=3,`${clips} clips, ${falls} with falls`);assert.ok(seen/all>=.9,`${seen}/${all}`);
});
test('The height profile always holds whole houses, the last flight and the ray, at any window size: NEBEL3 and steep throws',()=>{
 const window=lab.load();for(const [seed,throwing] of [['NEBEL3',[82,150,0]],['NEBEL3',[45,140,25]],['BTEST18',[75,120,-8]]])for(const page of [{width:1330,height:516,elements:{}},lab.PAGE[900],lab.PAGE[320]]){
  const city=bareCity(window,page),game=new Game3D({seed,aimAssist:true});let t=0;const draw=aim=>city.draw(game,t+=60,aim,true);city.setPanels('open');city.chooseTab('profile');draw(lab.AIM);const turn=game.turn;game.fire(...throwing);
  // Only what the section shows matters: whatever it draws has to lie inside its frame.
  for(let i=0;i<2500&&game.phase!=='aiming'&&game.phase!=='roundOver';i++)game.update(.05);if(game.phase!=='aiming')continue;game.turn=turn;game.gorillas.forEach(g=>{g.alive=true;});draw({...lab.AIM,angle:throwing[0],power:throwing[1],direction:throwing[2],type:'heavy'});if(!city.profileBox)continue;
  const [x0,y0,x1,y1]=city.profileBox,points=[],{ctx}=city,q=city.section,aim={angle:throwing[0],power:throwing[1],direction:throwing[2],type:'heavy'};for(const name of ['moveTo','lineTo'])ctx[name]=(x,y)=>points.push([x,y]);const rects=[];ctx.fillRect=(...r)=>rects.push(r);
  city.drawProfile(game,aim,q);for(const name of ['moveTo','lineTo','fillRect'])delete ctx[name];const at=`${seed} ${throwing} ${page.width}`;assert.ok(q.flight?.length>1,at);
  for(const [x,y] of points)assert.ok(x>=x0-1&&x<=x1+1&&y>=y0-1&&y<=y1+1,`${at}: ${x|0},${y|0} outside ${[x0,y0,x1,y1].map(Math.round)}`);for(const [x,y,w,h] of rects)assert.ok(y>=y0-1&&y+h<=y1+1,`${at}: a house is cut off`);
 }
});
test('With the aiming aid the profile names what a bouncer or a split banana will do, but not where it lands',()=>{
 const page=lab.PAGE[1280],{city,text}=lab.renderer(undefined,page),game=lab.game('oldtown',5,{aimAssist:true});let t=0,asked=0;game.preview=(player,angle,power,direction,type)=>{asked++;return type==='bouncer'?{apex:{x:0,y:200,z:0},first:{x:0,y:80,z:0},bounce:{angle:38.2,heading:1}}:type==='split'?{apex:{x:0,y:200,z:0},first:{x:9,y:0,z:0},spread:41.6,fan:[{x:0,y:0,z:0},{x:20,y:0,z:0},{x:0,y:0,z:20}]}:{apex:{},first:{}};};
 const show=type=>{text.length=0;city.draw(game,t+=50,{...lab.AIM,type},true);return text.join('|');};assert.match(show('bouncer'),/Absprung 38°/);assert.match(show('split'),/Streuung 42 m/);const n=asked;show('split');assert.equal(asked,n,'not reckoned anew for every picture');
 assert.doesNotMatch(show('normal'),/Absprung|Streuung/i);game.options.aimAssist=false;assert.doesNotMatch(show('bouncer'),/Absprung/i);game.options.aimAssist=true;game.preview=()=>{throw Error('not ready');};assert.doesNotMatch(show('bouncer'),/Absprung/i);
});
test('Rings, trails and explosions behind a dissolved house stay visible: the glass is drawn after them',()=>{
 const {city}=lab.renderer(),game=lab.game('oldtown');let t=0;const draw=()=>city.draw(game,t+=50,lab.AIM,false);draw();const order=[],flush=city.effects.flush,faded=city.drawFaded;
 city.effects.flush=function(...a){order.push('effects');return flush.apply(this,a);};city.drawFaded=function(...a){order.push('glass');return faded.apply(this,a);};const keep=city.fadeHouses;city.fadeHouses=function(...a){keep.apply(this,a);this.fades.set(3,.3);};
 draw();assert.deepEqual(order,['effects','glass']);
});
const bySolution=(game,off=0)=>{const f=game.gorillas[1-game.turn];return [60,70,50,78,40].map(a=>game.solve(game.turn,a,{to:{x:f.x+off,y:f.y+12,z:f.z}})).find(Boolean);};
const finished=(seed,target=1)=>{const game=new Game3D({seed,target});for(let n=0;n<14&&game.phase!=='matchOver';n++){if(game.phase==='roundOver'){game.continue();continue;}const s=bySolution(game,n===0?60:0);if(!s||!game.fire(s.angle,Math.min(200,s.power),s.direction))game.fire(75,90,0);for(let i=0;i<4000&&!['aiming','roundOver','matchOver'].includes(game.phase);i++)game.update(.05);}return game;};
test('Slow motion only before a hit or a near miss: the page is told a rate, the flight itself stays the same; it ends at once and never runs for reduced motion',()=>{
 const run=(slow,reduced=false,skip=false,off=0)=>{const game=make(),rig=new CameraRig();rig.setCinema?.(slow);rig.cinematic=slow;const s=bySolution(game,off);rig.update(game,0,reduced);game.fire(s.angle,s.power,s.direction);let t=0,least=1,active=0,close=Infinity;for(let i=0;i<2500&&game.phase!=='aiming'&&game.phase!=='roundOver';i++){game.update(.02*rig.cinema.rate);rig.update(game,t+=20,reduced);if(rig.cinema.active){active+=20;assert.ok(game.phase==='flying'||game.phase==='impact');const e=lab.view.eyeOf(rig.pose),f=game.gorillas[1];if(game.phase==='flying'){close=Math.min(close,Math.hypot(e[0]-f.x,e[2]-f.z));if(active>400&&off===0)assert.ok(e[1]>f.y+25&&e[1]<f.y+140,'looking down past the banana, never up from below');}if(skip){assert.equal(rig.skip(),true);assert.equal(rig.cinema.rate,1);}}least=Math.min(least,rig.cinema.rate);}
  return {least,active,close,hit:JSON.stringify([game.history[0]?.impact,game.scores])};};
 const slow=run(true),plain=run(false);assert.ok(slow.least<.25&&slow.active>800&&slow.active<3200,JSON.stringify(slow));assert.equal(plain.active,0);assert.equal(slow.hit,plain.hit,'the same flight and the same place');
 assert.equal(run(true,true).active,0);assert.ok(run(true,false,true).active<=20,'skipped');assert.equal(run(true,false,false,120).active,0,'an ordinary miss');
});
test('The film of the day replays every flight from the chronicle, runs forward into the night, ends with the winner on the highest roof and never touches the match',()=>{
 const game=finished('F4');assert.equal(game.phase,'matchOver');const before=JSON.stringify(game.snapshot()),city=bareCity(lab.load(),lab.PAGE[900]);let t=0;const draw=()=>city.draw(game,t+=50,lab.AIM,false);draw();const ends=[];
 assert.equal(city.playFilm(game,{onEnd:how=>ends.push(how)}),true);const hours=[],flights=new Set();let crowned=null;for(let i=0;i<400&&city.film;i++){draw();if(!city.reel)break;hours.push(city.reel.hour);assert.deepEqual(city.hudRects(),{replay:null,map:null,profile:null,tabs:null});for(const [k,q] of city.reel.scenes.entries())if(q.landed)flights.add(k);crowned=city.reel.shadow.crowned?city.reel:crowned;}
 assert.deepEqual(ends,['done']);assert.equal(flights.size,game.chronicle.reduce((n,r)=>n+r.throws.length,0));assert.ok(hours.every((h,i)=>!i||h>=hours[i-1]-1e-9)&&hours.at(-1)>=22.5);
 const w=crowned.shadow.gorillas[game.winner];assert.ok(w.alive&&w.y>=Math.max(...game.gorillas.map(g=>g.y))-8);assert.ok(crowned.shadow.buildings.every((b,i)=>b.removed.size===game.buildings[i].removed.size),'in the end the city looks as it was left');
 assert.equal(JSON.stringify(game.snapshot()),before);assert.equal(city.showHour??null,null);draw();assert.ok(city.playFilm(game,{onEnd:how=>ends.push(how)}));draw();assert.ok(city.stopFilm());assert.deepEqual(ends,['done','stopped']);assert.equal(city.playFilm(make()),false,'nothing thrown, nothing to show');
});
test('The hours between two rounds pass on screen only and end behind the thrower; they can be skipped',()=>{
 const game=make(),city=bareCity(lab.load(),lab.PAGE[1280]);let t=0;const draw=()=>city.draw(game,t+=50,lab.AIM,false),hour=game.dayHour,ends=[];draw();const home=structuredClone(city.camera.pose);
 assert.ok(city.playDawn(20,2,how=>ends.push(how)));const hours=[];for(let i=0;i<70&&!ends.length;i++){draw();if(city.showHour!=null)hours.push(city.showHour);}assert.deepEqual(ends,['done']);assert.ok(hours.length>30&&hours.length<60&&hours.at(-1)>25.5&&hours.every((h,i)=>!i||h>=hours[i-1]));assert.equal(game.dayHour,hour);assert.ok(city.showHour==null);
 draw();assert.ok(Math.hypot(...city.camera.pose.target.map((v,i)=>v-home.target[i]))<1);city.playDawn(8,9,how=>ends.push(how));draw();assert.ok(city.stopDawn());assert.deepEqual(ends,['done','stopped']);draw();assert.ok(Math.hypot(...city.camera.pose.target.map((v,i)=>v-home.target[i]))<1,'skipped: at once with the thrower');
});
test('A tap on the ribbon opens the profile large with numbers, a second one closes it; the thrower stays in view',()=>{
 for(const size of ['390','844']){const page=lab.PAGE[size],{city,text}=lab.renderer(undefined,page),game=lab.game('oldtown');let t=0;const draw=()=>{text.length=0;city.draw(game,t+=100,lab.AIM,true);};draw();assert.ok(!text.includes('100'));
  assert.equal(city.toggleProfile(),true);draw();draw();const r=city.hudRects().profile;assert.ok(r.height<=page.height*.4+1&&r.height>=100&&r.width===page.width,JSON.stringify(r));assert.ok(text.includes('100'));const f=city.figureRects()[game.turn];assert.ok(f&&f.bottom<=r.top&&f.top>=0,'thrower above the profile');
  assert.equal(city.toggleProfile(),false);draw();draw();assert.equal(city.hudRects().profile.height,46);city.toggleProfile(true);game.fire(60,60,0);draw();assert.equal(city.profileOpen,false,'a throw closes it');}
});
test('A hit on the canopy is shown by its height, in the world and in the profile',()=>{
 const game=make(),{city,text}=lab.renderer(undefined,lab.PAGE[1280]),foe=game.gorillas[1];game.history=[{path:[[0,0,0],[foe.x,foe.y+96,foe.z]].map(([x,y,z])=>({x,y,z})),angle:60,power:60,direction:0,along:0,across:0,miss:NaN,portal:'target',stale:false,impact:{x:foe.x,y:foe.y+96,z:foe.z,type:'building',portal:'target'}},null];
 city.draw(game,2000,lab.AIM,true);const said=text.join('|');assert.ok(said.includes('traf Vordach · 82 m zu hoch'),said.slice(0,300));assert.ok(!said.includes('zu kurz')&&!said.includes('NaN'));
});
test('The choice of a roof before a round looks from behind whoever chooses, with every roof and number free on every screen; afterwards the camera is behind the thrower',()=>{
 const window=lab.load(),{overlap,rect,seenShare}=lab.view;let seen=0,others=0;
 for(const [size,page] of [...Object.entries(lab.PAGE),['900x640',{...lab.PAGE[900],width:864,height:430}],['320',{...lab.PAGE[390],width:300,height:290}]]){
  const city=bareCity(window,page),tools=page.elements['#view-tools'];let t=0;
  for(let i=0;i<6;i++){const game=new Game3D({seed:`HOME${i}`});game.turn=i%2;game.homing=i%3?[1-game.turn,game.turn]:[game.turn,1-game.turn];
   city.draw(game,t+=2000,lab.AIM,true);delete page.elements['#view-tools'];
   while(game.homeChooser!==null){const who=game.homeChooser,list=game.homeChoices(who);if(who!==game.turn)others++;city.setJumpPreview(list,0);city.draw(game,t+=100,lab.AIM,true);const at=`${size} city ${i} player ${who}`,g=game.gorillas[who],e=lab.view.eyeOf(city.camera.pose);
    for(let k=0;k<list.length;k++){city.setJumpPreview(list.map(q=>({...q})),k);city.drawMarks(game,page.width<500);const m=city.marks.find(m=>m.index===k);assert.ok(m,`${at} roof ${k+1} missing`);const r=rect(m.x-m.r,m.y-m.r,2*m.r,2*m.r),p=city.project(list[k].x,list[k].y,list[k].z);seen++;
     assert.ok(r.left>=0&&r.top>=0&&r.right<=page.width&&r.bottom<=page.height&&p.x>0&&p.x<page.width&&p.y>0&&p.y<=page.height,`${at} roof ${k+1} ${JSON.stringify([r,p])}`);for(const q of city.camera.frame.survey)assert.equal(overlap(r,q),0,`${at} roof ${k+1} covered`);}
    assert.ok(Math.hypot(e[0]-g.x,e[2]-g.z)<Math.hypot(e[0]-game.gorillas[1-who].x,e[2]-game.gorillas[1-who].z)+120,at+': from the side of whoever chooses');
    city.setJumpPreview(null);assert.ok(game.chooseHome(list.at(-1).building,who));}
   page.elements['#view-tools']=tools;for(let k=0;k<3;k++)city.draw(game,t+=200,lab.AIM,false);assert.ok(seenShare(game,city.camera.pose,game.gorillas[game.turn],city.camera.frame,.8)>=.6,`${size} city ${i}: behind the thrower again`);}
 }
 assert.ok(seen>60&&others>15,JSON.stringify([seen,others]));
});
test('A winner in a hole climbs out for the picture and stands on whole ground, seen by the camera; the match keeps its place',()=>{
 const game=new Game3D({seed:'T3',target:2}),g=game.gorillas[0],city=bareCity(lab.load(),lab.PAGE[1280]);let t=0;const draw=()=>city.draw(game,t+=100,lab.AIM,false);draw();
 game.carve(g.x,g.y+4,g.z,20);let y=g.y;while(y>0&&!game.terrainAt(g.x,y-2,g.z))y-=2;assert.ok(y<g.y-7,'a real hole');g.y=y;game.revision++;game.phase='roundOver';game.winner=0;game.winReason='hit';const place=[g.x,g.y,g.z].join();
 for(let i=0;i<30;i++)draw();const at=city.staged(g,0);assert.ok(at.y>=y+7&&game.terrainAt(at.x,at.y-4,at.z)&&!game.terrainAt(at.x,at.y+6,at.z),JSON.stringify([y,at.x,at.y,at.z]));
 const on=Object.create(game,{gorillas:{value:[at,game.gorillas[1]]}});assert.ok(lab.view.seenShare(on,city.camera.pose,at,{...city.camera.frame,blocked:city.camera.frame.stage},.8)>=.8,JSON.stringify([city.camera.pose,at]));assert.equal([g.x,g.y,g.z].join(),place);
});
test('Whoever has turned away from the own ape gets a pointer to it; behind the thrower it is gone',()=>{
 for(const size of ['1280','844','390']){const game=lab.game('oldtown'),city=bareCity(lab.load(),lab.PAGE[size]);let t=0;const draw=()=>city.draw(game,t+=2000,lab.AIM,true);draw();assert.equal(city.homePointer,null);
  const g=game.gorillas[game.turn],p=city.camera.pose;p.target=[g.x+Math.sin(p.yaw)*600,60,g.z+Math.cos(p.yaw)*600];p.yaw+=Math.PI;p.distance=300;draw();const b=city.homePointer;assert.ok(b,size+': pointer');assert.ok(b.left>=0&&b.right<=lab.PAGE[size].width&&b.top>=0&&b.bottom<=lab.PAGE[size].height);
  city.playerCamera(game);draw();draw();assert.equal(city.homePointer,null);assert.ok(city.figureRects()[game.turn]);}
});
test('A cracked house carries its sign in the profile',()=>{
 const game=lab.game('oldtown'),{city}=lab.renderer(undefined,lab.PAGE[1280]);let t=0;city.draw(game,t+=100,lab.AIM,true);const e=city.section.samples.find(e=>e.top&&game.buildings[e.building]?.player===undefined&&e.building!==null),b=game.buildings[e.building];
 b.strength=.9;city.draw(game,t+=100,lab.AIM,true);assert.ok(!city.crackMarks.some(m=>m.building===e.building));b.strength=.2;city.draw(game,t+=100,lab.AIM,true);assert.ok(city.crackMarks.some(m=>m.building===e.building));
});
test('The picture to keep shows the last scene of the film even if no film ran, and leaves the match alone',()=>{
 const game=finished('F4'),city=bareCity(lab.load(),lab.PAGE[900]);let t=0;city.draw(game,t+=50,lab.AIM,true);const before=JSON.stringify(game.snapshot()),drawn=[],draw=city.draw;city.draw=function(...a){drawn.push(this.reel?.shadow.crowned&&this.reel.shadow.gorillas[game.winner].alive);return draw.apply(this,a);};
 // The page of the lab has no 2D canvas for pictures: the drawing alone is watched.
 city.newCanvas=()=>({getContext:()=>new Proxy({},{get:()=>()=>{},set:()=>true})});try{assert.ok(city.picture({title:'x'}));}finally{delete city.newCanvas;}
 assert.ok(drawn.length>=2&&drawn.every(Boolean),JSON.stringify(drawn));assert.equal(city.reel,null);assert.equal(JSON.stringify(game.snapshot()),before);
});
test('After a big fall the slow motion ends on the rubble in the street, seen freely, and the turn is not delayed',()=>{
 const run=on=>{const game=new Game3D({seed:'C7'}),rig=new CameraRig();rig.frame={key:'a',width:900,height:400};rig.cinematic=on;let t=0,after=0,free=0;rig.update(game,0,false);const b=game.buildings.map((b,i)=>({b,i})).filter(o=>o.b.ny>14&&o.b.player===undefined)[0];
  const at={x:b.b.x+b.b.width/2,y:b.b.ny*8*.35,z:b.b.z+b.b.depth/2},s=[50,60,40].map(a=>game.solve(game.turn,a,{to:at})).find(Boolean);b.b.wear=b.b.wear.map((w,y)=>y>1&&y<8?.97:w);game.fire(s.angle,Math.min(200,s.power),s.direction,'heavy');let steps=0;
  while(['flying','impact'].includes(game.phase)&&steps++<3000){game.update(.02);rig.update(game,t+=20,false);if(rig.chase?.plan?.key.startsWith('after')){after++;const p=rig.chase.plan.pose,e=lab.view.eyeOf(p);if(!game.terrainAt(...e))free++;}}
  return {steps,after,free,fell:game.topples.length||0};};
 const on=run(true),off=run(false);assert.ok(on.after>20&&on.free===on.after,JSON.stringify([on,off]));assert.equal(on.steps,off.steps);assert.equal(off.after,0);
});
test('The winner of the film stands clear of every wall: C7 has a stepped roof',()=>{
 for(const seed of ['C7','F4','T3','TEST4']){const game=new Game3D({seed});game.fire(60,60,0);for(let i=0;i<4000&&game.phase!=='aiming';i++)game.update(.05);game.winner=0;game.phase='matchOver';
  const p=new lab.view.Film(game).crown();for(const [u,v] of [[0,0],[14,0],[-14,0],[0,14],[0,-14]])for(const y of [5,16,28])assert.ok(!game.terrainAt(p.x+u,p.y+y,p.z+v),`${seed} ${[u,y,v]}`);assert.ok(game.terrainAt(p.x,p.y-4,p.z),seed);}
});

test('The picture of the winner is not taken for the view of a player',()=>{
 const {CameraRig}=lab.view,game=lab.game('downtown',8);for(const reduced of [false,true]){
  const rig=new CameraRig();rig.frame={key:'a',width:900,height:500,aspect:1.8,free:[0,0,900,500]};let t=0;const go=n=>{for(let i=0;i<n;i++)rig.update(game,t+=50,reduced);};game.phase='aiming';game.winner=null;go(60);
  const own=JSON.stringify(rig.snapshot()),home=JSON.stringify(rig.home());game.phase='celebrating';game.winner=1-game.turn;rig.mode='follow';go(1);assert.ok(rig.held,'the winner is shown');go(40);
  assert.equal(JSON.stringify(rig.home()),home);assert.equal(JSON.stringify(rig.snapshot()),own);rig.orbit(.4,0);assert.equal(JSON.stringify(rig.snapshot()),own);
  game.round++;game.phase='aiming';game.winner=null;go(2);assert.equal(rig.held,null);game.round--;
 }
});
test('In the film an ape throws from the roof it has jumped to',()=>{
 const game=new Game3D({seed:'TEST1'},()=>.5),player=game.turn,path=[{x:0,y:100,z:0},{x:50,y:200,z:0},{x:90,y:90,z:0}].map(p=>[p.x,p.y,p.z]),q={player,type:'normal',path,impact:null,hit:false,topples:[],cut:[]};
 const chapter=game.chronicle.at(-1),to={x:11,y:88,z:-22};chapter.throws.push({...q},{...q},{...q});chapter.jumps.push({player,from:chapter.homes[player],to,after:2});
 const film=new lab.view.Film(game),at=()=>{const {x,y,z}=film.shadow.gorillas[player];return {x,y,z};};film.stand(0,1);assert.deepEqual(at(),{...chapter.homes[player]});film.stand(0,2);assert.deepEqual(at(),to);
 film.time=film.scenes[1].start;film.step(.001);assert.deepEqual(at(),{...chapter.homes[player]});film.time=film.scenes[2].start;film.step(.001);assert.deepEqual(at(),to);
});
test('In the film nobody throws the last banana unseen',()=>{
 const game=new Game3D({seed:'TEST1'},()=>.5),player=game.turn,foe=1-player,path=[[0,100,0],[50,200,0],[90,90,0]],q={type:'normal',path,impact:null,topples:[],cut:[]};
 game.chronicle.at(-1).throws.push({...q,player,hit:true},{...q,player:foe,hit:false});
 const film=new lab.view.Film(game),[hit,answer]=film.scenes,at=t=>{film.time=t;film.step(.001);return film.shadow.gorillas[foe].alive;};
 assert.equal(at(hit.start),true);assert.equal(at(hit.end),false);assert.equal(at(answer.start),true);
});
test('The calm line of the drawing knows neither the wind on the ground nor the one up high',()=>{
 const game=new Game3D({seed:'TEST1'},()=>.5),aim={angle:88,power:115,direction:0},draw=lab.load().GorillaCity3D.prototype.firstStretch;
 game.options.aimAssist=true;Object.defineProperty(game,'aloft',{value:{x:30,z:40},configurable:true});
 const line=calm=>draw.call({},game,aim,'normal',calm).at(-1),calm=line(true),windy=line(false);assert.ok(Math.hypot(windy.x-calm.x,windy.z-calm.z)>1);
 const wind=[game.wind,game.windZ];game.wind=game.windZ=0;Object.defineProperty(game,'aloft',{value:null});const still=line(false);[game.wind,game.windZ]=wind;
 for(const k of ['x','y','z'])assert.ok(Math.abs(still[k]-calm[k])<1e-9,k);
});
test('After the film the winner lifts off on the banana: every step joins the next, nobody flies through a house, and the flight goes on behind the report',()=>{
 const game=finished('F4'),before=JSON.stringify(game.snapshot()),city=bareCity(lab.load(),lab.PAGE[900]),ends=[];let t=0;const draw=()=>city.draw(game,t+=50,lab.AIM,false);draw();
 assert.ok(city.playFilm(game,{duration:6,launch:9,onEnd:how=>ends.push(how)}));const film=city.reel;let last=null,seated=0;
 for(let i=0;i<400&&city.reel;i++){draw();const q=film.ship;if(!q)continue;const g=film.shadow.gorillas[game.winner],now=[g.x,g.y,g.z,...q.centre];assert.ok(now.every(Number.isFinite)&&Object.values(q.pose).flat().every(Number.isFinite));
  assert.ok(!film.shadow.terrainAt(...q.centre));if(last)assert.ok(now.every((v,k)=>Math.abs(v-last[k])<45),JSON.stringify([film.aloft,now,last]));last=now;if(q.seated){seated++;assert.ok(Math.hypot(g.x-q.centre[0],g.y-q.centre[1],g.z-q.centre[2])<11);}}
 assert.deepEqual(ends,['done']);assert.ok(seated>100);assert.ok(last[1]>film.stage.home[1]+200&&last[2]>film.stage.home[2]+900,'high above the bay');assert.equal(JSON.stringify(game.snapshot()),before);
 assert.equal(city.hoverFilm(make()),false,'only for the match that was shown');film.time=film.total-.001; // where the picture to keep leaves it
 assert.equal(city.hoverFilm(game),true);for(let i=0;i<60;i++)draw();assert.ok(city.reel&&film.aloft>11,'no end of its own');assert.ok(city.stopFilm());assert.equal(city.reel,null);assert.deepEqual(ends,['done']);
});
test('In the film an ape that survived a fall stands on its lower roof from the next throw on',()=>{
 const game=make(),low={...game.places()[1],y:game.places()[1].y-8};game.fire(75,120,60);for(let i=0;i<3000&&game.phase!=='aiming';i++)game.update(.05);assert.equal(game.phase,'aiming');
 const e=game.chronicle.at(-1),first=e.throws[0];assert.deepEqual(first.homes,e.homes);e.throws.push({...structuredClone(first),player:1,homes:[e.homes[0],low]});assert.ok(make().restore(JSON.parse(JSON.stringify(game.snapshot()))));
 const film=new lab.view.Film(game);film.stand(0,0);assert.equal(film.shadow.gorillas[1].y,e.homes[1].y);film.stand(0,1);assert.equal(film.shadow.gorillas[1].y,low.y);
});
test('The pad of the rocket is not clear while a wall reaches into the side of the nozzle',()=>{
 const rocket=require('../rocket3d.js'),home=[0,100,0],{centre:c,side}=rocket.flight(home,0,1.2,1),p=[c[0]-side[2]*8,c[1]-21,c[2]+side[0]*8];
 assert.equal(rocket.clutter(home,0,1,()=>false),0);assert.ok(rocket.clutter(home,0,1,(x,y,z)=>Math.hypot(x-p[0],y-p[1],z-p[2])<2.5)>0);
});
test('A last banana still in the air when the winner is crowned does not bring the beaten ape back',()=>{
 const game=finished('R2'),e=game.chronicle.at(-1),lost=1-game.winner,miss={...structuredClone(e.throws[0]),player:lost,hit:false,topples:[],cut:[]};e.throws.push(miss);const film=new lab.view.Film(game);film.scenes.at(-1).end=film.duration-3;
 while(film.time<film.duration-.01)film.step(.05);assert.equal(film.shadow.gorillas[lost].alive,false);assert.equal(film.shadow.gorillas[game.winner].alive,true);
});
