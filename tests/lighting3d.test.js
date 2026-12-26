const test=require('node:test');
const assert=require('node:assert/strict');
const engine=require('../engine3d.js'),view=require('../view3d.js'),lab=require('./render-lab.js');
const make=()=>new engine.Game3D({},()=>.5);
test('Daylight varies by round, survives reload and does not consume gameplay randomness',()=>{
 const game=make(),labels=new Set();
 for(let i=0;i<5;i++){
  if(i)game.newRound();game.setDayHour([15,6,12,18.5,9][i]);
  const before=game.snapshot(),copy=make();assert.ok(copy.restore(before));
  const random=game.random;game.random=()=>{throw Error('lighting consumed RNG');};
  const light=view.daylight(game);labels.add(light.label);
  assert.deepEqual(view.daylight(copy),light);assert.deepEqual(game.snapshot(),before);
  assert.ok(Math.abs(Math.hypot(...light.direction)-1)<1e-9);
  assert.ok([...light.ambient,...light.direct,...light.fog,...light.sky].every(n=>Number.isFinite(n)&&n>=0&&n<=1));
  if(light.label==='Sonnenuntergang')assert.ok(light.sun.z>engine.cityBounds(game).shore);
  if(light.label==='Mittag')assert.ok(light.windowRate<.1);
  if(light.label==='Morgengrauen')assert.ok(light.windowRate>.5);
  game.random=random;
 }
 assert.equal(labels.size,5);
});
test('The rendered sun position charges shots in all five daylight conditions after save/restore',()=>{
 const source=make();
 for(let i=0;i<5;i++){
  if(i)source.newRound();source.setDayHour([15,6,12,18.5,9][i]);
  const game=make();assert.ok(game.restore(source.snapshot()));game.turn=0;game.weather='clear'; // Clouds hide the sun, see features.test.js.
  const sun=view.daylight(game).sun;
  assert.deepEqual(sun,engine.sunPosition(game));
  game.wind=game.windZ=0;game.gorillas[0]={x:sun.x,y:sun.y-65,z:sun.z,alive:true};
  game.fire(90,40,0);
  for(let frame=0;frame<400&&!game.shot?.charged;frame++)game.update(1/60);
  assert.equal(game.shot?.charged,true,`round ${game.round}`);
 }
});
test('Sea-facing sunset stands behind the shore in every district',()=>{
 for(const district of Object.keys(engine.DISTRICTS)){
  const game=lab.game(district);game.setDayHour(18.5);const sun=engine.sunPosition(game);
  assert.ok([sun.x,sun.y,sun.z].every(Number.isFinite));assert.ok(sun.z>engine.cityBounds(game).shore);
 }
});
test('Facade windows disappear with destroyed cells, exposed rooms and soot take their place, damaged houses go dark',()=>{
 const {Mesh,BuildingModel,MAT,STRIDE}=lab.load().GorillaCity3D.parts,game=lab.game('downtown'),b=game.buildings.find(q=>q.style==='office'&&q.ny>8&&!q.removed.size&&q.player===undefined);
 const collect=()=>{
  const m=new BuildingModel(new Mesh(),b,game,[]).build(),r={facade:0,interior:0,soot:0,power:new Set(),count:m.count};
  for(let i=0;i<m.count;i+=3){
   const o=i*STRIDE,mat=m.u8[o+24],p=k=>[0,1,2].map(a=>m.f32[(i+k)*7+a]),[u,v,w]=[p(0),p(1),p(2)],e=v.map((n,k)=>n-u[k]),f=w.map((n,k)=>n-u[k]);
   const area=Math.hypot(e[1]*f[2]-e[2]*f[1],e[2]*f[0]-e[0]*f[2],e[0]*f[1]-e[1]*f[0])/2;
   if(mat>=MAT.facade){r.facade+=area;r.power.add(m.u8[o+27]);}else if(mat===MAT.interior)r.interior+=area;
   if(m.u8[o+26]>120)r.soot++;
  }
  return r;
 };
 const before=collect();assert.ok(before.facade>1000);assert.equal(before.interior,0);assert.equal(before.soot,0);assert.deepEqual([...before.power],[255]);
 game.destroy(b.x+b.width/2,b.height*.6,b.z+b.depth,16);const after=collect();
 assert.ok(after.facade<before.facade-60);assert.ok(after.interior>200);assert.ok(after.soot>20);assert.deepEqual([...after.power],[0],'the lights go out');
});
test('Rooftop designs leave wind markers and props clear',()=>{
 const {Mesh,BuildingModel}=lab.load().GorillaCity3D.parts,C=engine.CELL;let free=0,taken=0;
 for(const district of Object.keys(engine.DISTRICTS)){
  const game=lab.game(district);game.props=[];
  for(const b of game.buildings.filter(b=>!b.landmark&&b.nx>=5&&b.nz>=5&&!b.removed.size)){
   const x=b.x+2.5*C,z=b.z+2.5*C;
   const highest=sites=>{const m=new BuildingModel(new Mesh(),b,game,sites).build();let y=0;for(let i=0;i<m.count;i++)if(Math.abs(m.f32[i*7]-x)<3&&Math.abs(m.f32[i*7+2]-z)<3)y=Math.max(y,m.f32[i*7+1]);return y-b.height;};
   if(highest([])>4)taken++;assert.ok(highest([{x,y:b.height,z,type:'flag',building:b}])<4,`${district} ${b.style}`);free++;
  }
 }
 assert.ok(free>40);assert.ok(taken>3,'this place is normally used');
});
test('Window clock freezes on pause/reduced motion, and shadows refresh only on city changes',()=>{
 const {city}=lab.renderer(),game=make();
 const draw=(t,reduced=false,paused=false)=>city.draw(game,t,lab.AIM,reduced,paused),near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
 draw(0);draw(50);near(city.windowTime,.05);assert.equal(city.shadowUpdates,1);
 draw(100,true);draw(10000,true);near(city.windowTime,.05);
 draw(20000,false,true);near(city.windowTime,.05);
 draw(20010);near(city.windowTime,.06);assert.equal(city.shadowUpdates,1);
 const ground=city.land;game.revision++;draw(20020);assert.equal(city.shadowUpdates,2);assert.equal(city.land,ground);
 game.newRound();game.setDayHour(12);draw(20030);assert.ok(city.land===ground,'one city through the match');
 game.options.newCities=true;game.newRound();game.setDayHour(12);const seen=city.shadowUpdates;draw(20035);assert.equal(city.shadowUpdates,seen+1);assert.ok(city.land!==ground);
 const next=city.land;game.setDayHour(6);draw(20040);assert.equal(city.shadowUpdates,seen+2);
 game.setDayHour(18);draw(20050);assert.equal(city.shadowUpdates,seen+3);assert.equal(city.land,next);
});

test('Backlit facades retain fill light and artificial lighting follows dawn/noon/sunset',()=>{
 const game=make();
 for(let i=0;i<5;i++){
  if(i)game.newRound();game.setDayHour([15,6,12,18.5,9][i]);game.weather='clear';const l=view.daylight(game);
  const luminance=c=>c[0]*.2126+c[1]*.7152+c[2]*.0722;
  const fill=luminance(l.ambient)*.9; // facade term of the city shader
  assert.ok((fill+luminance(l.direct))/fill<1.85,'sun-facing and shaded facades diverge too much');
  if(l.label==='Mittag')assert.equal(l.artificial,0);
  if(['Morgengrauen','Sonnenuntergang'].includes(l.label))assert.ok(l.artificial>.85);
 }
});
test('Moving vehicles carry headlights, tail lights and ground glow in their cached mesh',()=>{
 const {vehicleModel,MAT,STRIDE}=lab.load().GorillaCity3D.parts;
 for(const kind of ['car','taxi','bus','van','boat','sailboat','ferry','firetruck']){
  const m=vehicleModel(kind,1),lights=[];let pools=0;
  for(let i=0;i<m.count;i++){const mat=m.u8[i*STRIDE+24];if([MAT.lamp,MAT.glow,MAT.beacon].includes(mat))lights.push(m.f32[i*7+2]);if(mat===MAT.pool)pools++;}
  assert.ok(lights.length>0,kind+' lacks lamps');assert.equal(m.count%3,0);
  if(['car','taxi','bus','van'].includes(kind)){assert.ok(lights.some(z=>z>0)&&lights.some(z=>z<0));assert.ok(pools>0);}
  assert.ok(m.f32.subarray(0,3).every(Number.isFinite));
 }
});

test('Random time covers the daylight range, avoids repeating and leaves gameplay RNG untouched',()=>{
 const game=make();game.random=()=>{throw Error('gameplay RNG used');};
 game.setDayHour(12);
 game.randomizeDaylight(()=>0);assert.equal(game.dayHour,5.5);
 game.randomizeDaylight(()=>.99999);assert.equal(game.dayHour,19);
 game.randomizeDaylight(()=>.99999);assert.notEqual(game.dayHour,19);
 const saved=game.snapshot(),copy=make();assert.ok(copy.restore(saved));assert.equal(copy.dayHour,game.dayHour);
 assert.equal(copy.restore({...saved,dayHour:NaN}),false);
 assert.equal(copy.restore({...saved,dayHour:25}),false);
 assert.equal(game.setDayHour(NaN),false);
 const legacy={...saved};delete legacy.dayHour;assert.ok(copy.restore(legacy));assert.ok(Number.isFinite(copy.dayHour));
});

test('Full-day clock has a dark, illuminated night and continuous midnight lighting',()=>{
 const game=make();
 for(const hour of [0,3,21,287/12]){
  game.setDayHour(hour);const light=view.daylight(game);
  assert.equal(light.label,'Nacht');assert.ok(light.sun.y<0);
  assert.ok(light.direct.every(v=>v>0&&v<.3)&&light.direct[2]>light.direct[0],'only faint, cool moonlight');assert.ok(light.direction[1]>0);assert.equal(light.artificial,1);
  assert.ok(light.ambient.every(v=>v>=.2));assert.ok(light.sky.every(v=>v<.1));
  const restored=make();assert.ok(restored.restore(game.snapshot()));assert.equal(restored.dayHour,hour);
 }
 game.setDayHour(0);const midnight=view.daylight(game);
 game.setDayHour(287/12);const before=view.daylight(game);
 assert.deepEqual(before.sky,midnight.sky);assert.deepEqual(before.ambient,midnight.ambient);
 // Moon and sun swap places while neither casts any light.
 game.setDayHour(18.5);while(engine.sunPosition(game).y>0)game.dayHour+=.02;assert.ok(view.daylight(game).direct.every(v=>v<.03));
 game.setDayHour(12);assert.ok(view.daylight(game).direct.every(v=>v>0));
});

test('Only new cities reroll daylight; restoring a manually selected night preserves the clock',()=>{
 const game=make();game.setDayHour(23.5);const saved=game.snapshot();
 const restored=make();assert.ok(restored.restore(saved));assert.equal(restored.dayHour,23.5);
 restored.options.newCities=true;for(let i=0;i<40;i++){
  restored.newRound();assert.ok(restored.dayHour>=5.5&&restored.dayHour<=19);
 }
});

test('Residential windows wind down overnight and recover toward dawn while street lights stay on',()=>{
 const game=make(),at=hour=>{game.setDayHour(hour);return view.daylight(game);};
 const evening=at(21),midnight=at(0),late=at(3),dawn=at(6);
 assert.ok(evening.windowRate>midnight.windowRate&&midnight.windowRate>late.windowRate);
 assert.ok(late.windowRate>.05&&late.windowRate<.2);assert.ok(dawn.windowRate>late.windowRate*3);
 assert.equal(late.artificial,1);
 assert.ok(Math.abs(at(287/12).windowRate-at(0).windowRate)<.03);
});
test('Explosion illumination is local, decays to zero and is disabled for reduced motion',()=>{
 const hit={x:0,y:30,z:0,radius:20,age:0},saved={...hit};
 const first=view.explosionLight(hit);assert.ok(first.strength>.8&&first.strength<=1.4,'no flat yellow facades');assert.ok(first.radius<=130);
 assert.ok(view.explosionLight({...hit,age:.4}).strength<first.strength);
 for(const age of [-.1,1.35,2])assert.equal(view.explosionLight({...hit,age}).strength,0);
 assert.equal(view.explosionLight(hit,true).strength,0);assert.equal(view.explosionLight(null).strength,0);
 assert.deepEqual(hit,saved);
});
test('Explosion lights nearby surfaces by day and the flying banana has its own light',()=>{
 const {city,log}=lab.renderer(),game=make();game.setDayHour(12);city.draw(game,0,lab.AIM,false);
 city.set({uFlash:[1,2,3,.5]});city.use('solid');assert.deepEqual(log.uniforms.uFlash,[1,2,3,.5],'shared values reach the program in use');
 city.setExplosionLight({x:4,y:30,z:6,radius:18,age:0},false);assert.ok(city.globals.uFlash[3]>0,'daylight flash should illuminate the city');
 city.setBananaLight({x:10,y:50,z:12});assert.deepEqual(city.globals.uBananaLight.slice(0,3),[10,50,12]);
 const plain=city.globals.uBananaLight[3];city.setBananaLight({x:10,y:50,z:12,charged:true});assert.ok(city.globals.uBananaLight[3]>plain);
 city.setBananaLight(null);assert.equal(city.globals.uBananaLight[3],0);
 city.setExplosionLight({x:4,y:30,z:6,radius:18,age:0},true);assert.equal(city.globals.uFlash[3],0);
});
test('Replay lights the flying banana until impact and shows the houses as they were',()=>{
 const {city,log}=lab.renderer(),game=make();let t=0;const draw=()=>city.draw(game,t+=16,lab.AIM,false);draw();
 game.fire(20,60,0);while(game.phase==='flying'){game.update(.016);draw();}
 const seen=[];const original=city.setBananaLight.bind(city);city.setBananaLight=s=>{original(s);seen.push(city.globals.uBananaLight[3]);};
 draw();assert.ok(city.replay);assert.ok(seen.at(-1)>0);if(game.revision)assert.ok(city.replay.before.size>0);
 const clip=city.replay.clip;while((city.clock-city.replay.start)/1000<clip.approach+.05)draw();assert.equal(seen.at(-1),0);
 for(let i=0;i<400&&city.replay;i++)draw();assert.equal(city.replay,null);assert.equal(city.replayPanel.hidden,true);
});
test('Banana keeps its curved geometry, grows with distance and differs per type',()=>{
 const {city}=lab.renderer(),{Mesh,MAT,STRIDE}=lab.load().GorillaCity3D.parts,build=(s,minimum)=>{const m=new Mesh();city.banana(m,{x:0,y:40,z:0,time:.3,trail:[],charged:false,...s},minimum);return m;};
 const size=m=>{let r=0;for(let i=0;i<m.count;i++)r=Math.max(r,Math.hypot(m.f32[i*7],m.f32[i*7+1]-40,m.f32[i*7+2]));return r;};
 const plain=build({});assert.ok(plain.count>60&&plain.count<1500);
 assert.ok(Array.from({length:plain.count},(_,i)=>plain.u8[i*STRIDE+24]).some(m=>m===MAT.banana));
 assert.ok(size(build({type:'heavy'}))>size(plain)*1.15);assert.ok(size(build({},6))>size(plain)*1.3,'far bananas stay visible');
});
test('Fog begins behind the scene, fills the streets first and leaves the near city clear',()=>{
 const {city}=lab.renderer(),game=make();game.weather='fog';city.draw(game,0,lab.AIM,false);const [density,start,layer]=city.mist,haze=(d,y)=>Math.min(.9,1-Math.exp(-Math.max(0,d-start)*density*(.26+1.25*Math.exp(-y/layer))));
 assert.ok(start>=130&&start<city.camera.pose.distance);assert.equal(haze(start*.9,0),0);
 for(const d of [400,700,1100]){assert.ok(haze(start+d,5)>haze(start+d,120)+.12,'streets drown before the roofs');assert.ok(haze(start+d,120)>haze(start+d-250,120),'one row paler than the next');}
 game.weather='clear';game.round++;city.draw(game,50,lab.AIM,false);assert.equal(city.mist[0],0);
});

test('The picture stage prepares one program per frame, stays within the draw budget and is the first thing a slow device drops',()=>{
 const lab=require('./render-lab.js'),{city,log}=lab.renderer(),game=lab.game('downtown',31);let t=0;const draw=()=>city.draw(game,t+=16,lab.AIM,false);
 draw();assert.equal(city.fancy,false,'without depth textures the stage stays off');
 city.lens2.ready=true;for(let i=0;i<7;i++)draw();const plain=city.drawCalls;game.weather='rain';game.setDayHour(22);draw();draw();
 assert.equal(city.fancy,true);assert.ok(city.drawCalls<=180,`${city.drawCalls} draw calls, ${plain} before`);assert.ok(log.uniforms.uReach>0);
 assert.deepEqual([log.uniforms.uStep.length,log.uniforms.uFloor>0],[2,true]);
 city.resolution=.82;assert.equal(city.fancy,false);city.resolution=1;assert.equal(city.fancy,true);
 // Twice too slow: the stage stays off, even once the full resolution is back.
 for(const _ of [1,2]){city.resolution=1;city.pace=40;city.paceFrames=89;city.adapt(40,false);}city.resolution=1;assert.equal(city.fancy,false);
});
