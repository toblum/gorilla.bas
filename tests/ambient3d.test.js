const test=require('node:test');
const assert=require('node:assert/strict');
const {Game3D,cityBounds}=require('../engine3d.js');
const {AmbientLife}=require('../view3d.js');
const lab=require('./render-lab.js');
const traffic=['car','taxi','bus','van'];
const make=()=>new Game3D({},()=>.5);
test('Ambient life is bounded, deterministic and does not alter gameplay or consume randomness',()=>{
 const game=make(),before=game.snapshot();game.random=()=>{throw Error('Gameplay RNG consumed');};
 const life=new AmbientLife(game),other=new AmbientLife(game);
 assert.ok(life.actors.length>=110&&life.actors.length<=260,`${life.actors.length} actors`);
 for(const kind of ['car','bus','walker','bird','sailboat','ferry'])assert.ok(life.actors.some(a=>a.kind===kind),kind);
 for(const lane of life.lanes)assert.equal(new Set(lane.map(a=>a.speed)).size,1,'vehicles on one lane must keep their spacing');
 for(let time=0;time<10000;time+=16){life.update(time);other.update(time);}
 assert.deepEqual(life.actors,other.actors);assert.deepEqual(game.snapshot(),before);
});
test('Traffic stays on streets, walkers on the promenade and boats clear of the pier',()=>{
 const game=make(),life=new AmbientLife(game),bounds=cityBounds(game);
 for(let time=0;time<240000;time+=100) {
  for(const actor of life.update(time)) {
   const [x,y,z]=actor.pose;assert.ok([x,y,z,actor.heading].every(Number.isFinite));
   if(traffic.includes(actor.kind)) {
    // Straight ahead the whole body keeps off the pavement; while turning at least the middle of the car does.
    const straight=Math.abs(Math.sin(actor.heading*2))<.02,halfLength=straight?(actor.kind==='bus'?11.5:7):0,half=straight?3.4:0;
    const dx=Math.abs(Math.cos(actor.heading))*half+Math.abs(Math.sin(actor.heading))*halfLength;
    const dz=Math.abs(Math.sin(actor.heading))*half+Math.abs(Math.cos(actor.heading))*halfLength;
    assert.ok(!game.plots.some(p=>x+dx>p.x-2.9&&x-dx<p.x+74.9&&z+dz>p.z-2.9&&z-dz<p.z+74.9),'traffic intersects a sidewalk');
    assert.ok(z>=bounds.back&&z<=bounds.front);
    if(actor.route.length===2)assert.equal(actor.route[0][1],actor.route[1][1],'coastal traffic must remain in one lane');
   }
   if(actor.kind==='walker'){
    const promenade=z>=bounds.front+6&&z<=bounds.front+12,pavement=game.plots.some(p=>x>=p.x-3&&x<=p.x+75&&z>=p.z-3&&z<=p.z+75&&(x<=p.x||x>=p.x+72||z<=p.z||z>=p.z+72));
    assert.ok(promenade||pavement,'a walker leaves the pavement');
   }
   if(['boat','sailboat'].includes(actor.kind))assert.ok(z>bounds.shore+140);
  }
 }
});
test('Decorative motion freezes without jumping on resume and is frame-rate independent',()=>{
 const life=new AmbientLife(make());life.update(50);const pose=structuredClone(life.actors);
 life.update(5000,true);assert.deepEqual(life.actors,pose);
 life.update(5000);assert.deepEqual(life.actors,pose);
 life.update(5010);assert.ok(Math.abs(life.time-.06)<1e-9);
 const slow=new AmbientLife(make()),fast=new AmbientLife(make());
 for(let t=0;t<=10000;t+=50)slow.update(t);
 for(let t=0;t<=10000;t+=10)fast.update(t);
 slow.actors.forEach((actor,i)=>actor.pose.forEach((n,j)=>assert.ok(Math.abs(n-fast.actors[i].pose[j])<1e-7)));
});

test('Ambient mesh is bounded and freezes on pause and reduced motion',()=>{
 const {city}=lab.renderer(),game=make(),draw=(t,reduced=false,paused=false)=>city.draw(game,t,lab.AIM,reduced,paused);
 draw(0);draw(50);const mesh=city.ambientMesh,capacity=mesh.capacity,copy=()=>Buffer.from(mesh.bytes);
 assert.ok(mesh.count>20000&&mesh.count<95000,`${mesh.count} vertices`);
 const first=copy();draw(100);const moved=copy();assert.ok(!moved.equals(first));
 draw(5000,false,true);assert.ok(copy().equals(moved));draw(5050,true);assert.ok(copy().equals(moved));
 game.revision++;draw(5100,true);assert.ok(copy().equals(moved));
 game.newRound();draw(5150);assert.ok(mesh.capacity<=Math.max(capacity,131072));assert.ok(mesh.f32.subarray(0,3).every(Number.isFinite));
});
test('A bang stops traffic, drives people away and scares birds; everything settles again',()=>{
 const game=make(),life=new AmbientLife(game);for(let t=0;t<3000;t+=50)life.update(t);
 const car=life.actors.find(a=>a.kind==='car'),place={x:car.pose[0],y:20,z:car.pose[2]};
 const near=life.actors.filter(a=>a.route&&Math.hypot(a.pose[0]-place.x,a.pose[2]-place.z)<230),walkers=near.filter(a=>a.kind==='walker');
 const distance=a=>Math.hypot(a.pose[0]-place.x,a.pose[2]-place.z);
 life.react(place,230);let t=3000;for(;t<4500;t+=50)life.update(t);
 assert.ok(car.pace<.05&&car.braking);for(const w of walkers)assert.ok(w.panic>0&&w.pace>2,'people run');
 const flock=life.flocks.filter(f=>!f.swarm).sort((a,b)=>Math.hypot(b.x-place.x,b.z-place.z)-Math.hypot(a.x-place.x,a.z-place.z))[0];assert.ok(life.actors.filter(a=>a.flock===flock).every(a=>a.pose[1]<flock.height+20));life.react({x:flock.x+60,y:20,z:flock.z},150);for(;t<6000;t+=50)life.update(t);
 assert.ok(life.actors.filter(a=>a.flock===flock).every(a=>a.panic>.3&&a.pose[1]>flock.height+20),'birds rise');
 for(const other of life.actors.filter(a=>a.kind==='car'&&distance(a)>700))assert.ok(other.pace>.5,'distant traffic carries on');
 for(;t<60000;t+=50)life.update(t);
 assert.ok(car.pace>.9);assert.ok(life.actors.every(a=>a.kind!=='bird'||a.panic<.05));assert.ok(walkers.every(w=>w.pace<1.1));
 assert.doesNotThrow(()=>life.react(null));assert.doesNotThrow(()=>life.react({x:NaN,z:0}));
});
test('The fire engine reaches the damage on streets only and answers the next alarm',()=>{
 const game=make(),life=new AmbientLife(game),b=game.buildings[20];life.update(0);
 let t=0;
 for(const goal of [b,game.buildings[3]]){
  const truck=life.dispatch({x:goal.x+goal.width/2,y:40,z:goal.z+goal.depth/2});assert.equal(life.truck,truck);
  for(let i=0;i<1200&&!truck.arrived;i++){
   life.update(t+=50);const [x,,z]=truck.pose;
   assert.ok(!game.plots.some(p=>x>p.x&&x<p.x+72&&z>p.z&&z<p.z+72),'the fire engine drives over a plot');
  }
  assert.ok(truck.arrived);assert.ok(Math.hypot(truck.pose[0]-goal.x-goal.width/2,truck.pose[2]-goal.z-goal.depth/2)<110);
 }
 assert.equal(life.actors.filter(a=>a.kind==='firetruck').length,1);
});

test('Right drag and Shift-left drag pan, left drag orbits, and release/cancel stop movement',()=>{
 const window=lab.load();
 const handlers={},canvas={clientWidth:1000,clientHeight:600,addEventListener(n,fn){handlers[n]=fn;},focus(){},setPointerCapture(){}};
 const renderer=Object.create(window.GorillaCity3D.prototype),camera=new window.GorillaView3D.CameraRig();camera.update(make(),0);
 Object.assign(renderer,{canvas,camera});renderer.bindCameraControls();
 const event=(extra={})=>({button:0,pointerId:1,clientX:10,clientY:10,preventDefault(){},...extra});
 for(const extra of [{button:2},{shiftKey:true}]) {
  const before=structuredClone(camera.pose);handlers.pointerdown(event(extra));handlers.pointermove(event({clientX:80,clientY:45}));
  assert.notDeepEqual(camera.pose.target,before.target);assert.equal(camera.pose.yaw,before.yaw);assert.equal(camera.pose.pitch,before.pitch);
  handlers.pointerup();const after=structuredClone(camera.pose);handlers.pointermove(event({clientX:150}));assert.deepEqual(camera.pose,after);
 }
 const target=[...camera.pose.target],yaw=camera.pose.yaw;handlers.pointerdown(event());handlers.pointermove(event({clientX:90}));assert.notEqual(camera.pose.yaw,yaw);assert.deepEqual(camera.pose.target,target);
 handlers.pointercancel();assert.equal(renderer.drag,null);
 let prevented=false;handlers.contextmenu({preventDefault(){prevented=true;}});assert.ok(prevented);
});
test('People on the roofs run to the far side and come back; lights and hazard blinkers answer a bang',()=>{
 const game=make(),life=new AmbientLife(game);for(let t=0;t<2000;t+=50)life.update(t);
 const guest=life.actors.find(a=>a.kind==='guest'),at=[...guest.home],place={x:at[0]+30,y:at[1],z:at[2]+4};life.react(place,220);
 let t=2000,far=0,ran=false;for(;t<15000;t+=50){life.update(t);const [x,,z]=guest.pose;far=Math.max(far,Math.hypot(x-at[0],z-at[2]));ran||=Boolean(guest.running);const b=guest.house;assert.ok(x>b.x&&x<b.x+b.width&&z>b.z&&z<b.z+b.depth,'stays on the roof');
  if(t===3500){assert.ok(life.actors.some(a=>a.alarmed&&a.braking),'cars stop and blink');const w=life.wake(1);assert.ok(w[2]>100&&w[3]>.3);assert.deepEqual(life.wake(0),[0,0,0,0]);}}
 assert.ok(ran&&far>8,`ran ${far}`);assert.ok(Math.hypot(guest.pose[0]-at[0],guest.pose[2]-at[2])<.1);for(;t<20000;t+=50)life.update(t);assert.deepEqual(life.wake(1),[0,0,0,0]);assert.ok(!life.actors.some(a=>a.alarmed));
});

test('Birds travel across the city instead of circling on the spot, and nothing in the sky hangs over the houses',()=>{
 const game=make(),life=new AmbientLife(game);life.update(0);const {left,right,back,front}=life.layout.bounds,lead=life.flocks.map(f=>life.actors.find(a=>a.flock===f&&a.index===0)),start=lead.map(a=>[...a.pose]),far=lead.map(()=>0);let last=lead.map(a=>[...a.pose]);
 for(let t=50;t<=40000;t+=50){life.update(t);lead.forEach((a,i)=>{const step=Math.hypot(a.pose[0]-last[i][0],a.pose[2]-last[i][2]);assert.ok(step<2.6,`smooth ${step}`);far[i]=Math.max(far[i],Math.hypot(a.pose[0]-start[i][0],a.pose[2]-start[i][2]));last[i]=[...a.pose];});
  if(t%5000===0)for(const a of life.actors.filter(a=>a.sky)){const [x,y,z]=a.pose;assert.ok(x<left-60||x>right+60||z<back-60||z>front+60||((x-(left+right)/2)/((right-left)/2+60))**2+((z-(back+front)/2)/((front-back)/2+60))**2>1,`${a.kind} ${x} ${z}`);assert.ok(y>120);}}
 assert.ok(far.every(d=>d>120),far.map(Math.round).join());
 // Rare enough to be something special: most cities have neither a balloon nor a zeppelin, and never a whole fleet.
 const skies=Array.from({length:60},(_,i)=>{const game=new lab.engine.Game3D({seed:`S${i}`});return {gifts:game.props.some(p=>p.type==='airship'),kinds:new AmbientLife(game).actors.filter(a=>a.sky).map(a=>a.kind)};}),having=kind=>skies.filter(s=>s.kinds.includes(kind)).length;
 for(const kind of ['balloon','skyship','plane'])assert.ok(having(kind)>1,kind);assert.ok(having('balloon')<30&&having('skyship')<12);assert.ok(skies.every(s=>s.kinds.length<=3&&!(s.gifts&&s.kinds.includes('skyship'))));
});
test('With reduced motion the picture still follows the daylight: no balloon stays behind in the night',()=>{
 const {city}=lab.renderer(),game=make();game.setDayHour(12);game.weather='clear';let t=0;const draw=()=>city.draw(game,t+=50,lab.AIM,true);draw();draw();const day=city.ambientMesh.count,time=city.life.time;game.setDayHour(23.5);draw();
 assert.equal(city.life.time,time);assert.ok(city.ambientMesh.count<day);
});
test('The hose starts anew at the next fire',()=>{
 const {city}=lab.renderer(),game=make();let t=0;const draw=()=>city.draw(game,t+=50,lab.AIM,false);draw();const at=b=>({x:b.x+b.width/2,y:40,z:b.z+b.depth/2}),k=city.life.dispatch(at(game.buildings[20]));k.wet=city.life.time-35;const next=at(game.buildings[3]);
 const first=at(game.buildings[20]);assert.equal(city.doused(first),1);assert.equal(city.life.dispatch(next),k);assert.equal(city.doused(next),0);
 assert.equal(city.doused(first),1,'what has been put out stays out');city.life.dispatch(first);assert.equal(city.doused(first),0,'until it bangs there again');
});
