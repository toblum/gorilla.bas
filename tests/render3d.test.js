const test=require('node:test'),assert=require('node:assert/strict');
const lab=require('./render-lab.js'),{engine,view}=lab,window=lab.load(),{Mesh,BuildingModel,Landscape,MAT,STRIDE}=window.GorillaCity3D.parts;
const DISTRICTS=Object.keys(engine.DISTRICTS),FX=window.GorillaEffects3D;
const finite=m=>{for(let i=0;i<m.count;i++)for(let k=0;k<3;k++)if(!Number.isFinite(m.f32[i*7+k]))return false;return true;};
test('Every district stays within 600k static vertices and has its own landmark and building mix',()=>{
 const mixes=new Set(),landmarks=new Set();
 for(const district of DISTRICTS){
  const game=lab.game(district),ground=new Mesh(4e5),land=new Landscape(ground,game).build();let houses=0;const styles={};
  for(const b of game.buildings){const m=new BuildingModel(new Mesh(9000),b,game,[]).build();assert.equal(m.count%3,0);assert.ok(finite(m));houses+=m.count;styles[b.style]=(styles[b.style]||0)+1;if(b.landmark)landmarks.add(b.landmark);}
  assert.equal(ground.count%3,0);assert.ok(finite(ground));assert.ok(land.ponds.length>0);
  assert.ok(ground.count+houses<=600000,`${district}: ${ground.count}+${houses}`);
  mixes.add(Object.entries(styles).sort((a,b)=>b[1]-a[1]).slice(0,2).map(e=>e[0]).join());
 }
 assert.deepEqual([...landmarks].sort(),[...DISTRICTS].sort());assert.ok(mixes.size>=4,[...mixes].join(' / '));
});
test('Building models never leave their footprint by more than balconies and rubble',()=>{
 for(const district of DISTRICTS){
  const game=lab.game(district);
  for(const b of game.buildings){const m=new BuildingModel(new Mesh(9000),b,game,[]).build();
   for(let i=0;i<m.count;i++)if(m.u8[i*STRIDE+24]!==MAT.pool&&m.f32[i*7+1]>12){
    const x=m.f32[i*7],z=m.f32[i*7+2];
    assert.ok(x>b.x-7&&x<b.x+b.width+7&&z>b.z-7&&z<b.z+b.depth+7,`${district} ${b.style} ${b.landmark||''} reaches ${x-b.x},${z-b.z}`);
   }}
 }
});
test('An impact rebuilds only the houses around it, quickly and without touching other data',()=>{
 const {city,log}=lab.renderer(window),game=lab.game('downtown');let t=0;const draw=()=>city.draw(game,t+=16,lab.AIM,false);draw();draw();
 const slots=()=>city.slots.map(s=>s.bytes),times=[];
 for(let i=0;i<14;i++){
  const b=game.buildings[(i*13+5)%game.buildings.length],before=slots(),uploads=log.uploads;
  game.blast(b.x+b.width/2,b.height*.6,b.z+b.depth,16);draw();times.push(city.rebuildTime);
  const changed=slots().filter((s,k)=>s!==before[k]).length;assert.ok(changed>=1&&changed<=9,`${changed} houses rebuilt`);
  assert.ok(log.uploads-uploads<12);
  city.slots.reduce((end,s)=>{assert.ok(s.start%3===0&&s.capacity%3===0&&s.count<=s.capacity&&s.start>=0&&s.start+s.capacity<=city.buildingEnd);return end;},0);
 }
 const order=[...city.slots].sort((a,b)=>a.start-b.start);for(let i=1;i<order.length;i++)assert.ok(order[i-1].start+order[i-1].capacity<=order[i].start,'slots overlap');
 times.sort((a,b)=>a-b);assert.ok(times[7]<40,`median ${times[7].toFixed(1)} ms`);
});
test('When the spare room is used up the houses move together again',()=>{
 const {city}=lab.renderer(window),game=lab.game('oldtown');let t=0;const draw=()=>city.draw(game,t+=16,lab.AIM,false);draw();
 city.buildingLimit=city.buildingEnd+10;const b=game.buildings[9];for(let i=0;i<5;i++){game.blast(b.x+b.width*(i%2),b.height*(.3+i*.15),b.z+b.depth*(i%3)/2,12);draw();}
 assert.ok(city.buildingLimit-city.buildingEnd>1000);const order=[...city.slots].sort((a,b)=>a.start-b.start);
 for(let i=1;i<order.length;i++)assert.ok(order[i-1].start+order[i-1].capacity<=order[i].start);
});
test('Whole rounds render in every district, light and weather without changing the game',()=>{
 const {city,log}=lab.renderer(window);let t=0;
 DISTRICTS.forEach((district,i)=>{
  const game=lab.game(district,5+i);game.weather=['clear','rain','fog','cloudy','clear'][i];game.setDayHour([12,18.5,8,22,2][i]);game.options.aimAssist=true;game.ammo[0].split=game.ammo[0].heavy=1;
  const draw=(reduced=false)=>city.draw(game,t+=33,lab.AIM,reduced);draw();
  for(let n=0;n<3&&game.phase==='aiming';n++){
   assert.ok(game.fire(50,60+n*12,n*9-9,game.ammo[game.turn].split?'split':'normal'));
   for(let k=0;k<1500&&game.phase!=='aiming'&&game.phase!=='roundOver'&&game.phase!=='matchOver';k++){game.update(.05);if(k%3===0){const saved=JSON.stringify(game.snapshot());draw(k%2>0);
     // While aiming the renderer turns the ape through the public setAim; otherwise it only reads.
     if(game.phase!=='aiming')assert.equal(JSON.stringify(game.snapshot()),saved);}}
  }
  for(let k=0;k<6;k++)draw();assert.ok(city.drawCalls<30,`${city.drawCalls} draw calls`);assert.ok(city.particles<2500);
 });
 for(const [name,value] of Object.entries(log.uniforms))for(const n of [value].flat(2))if(typeof n==='number')assert.ok(Number.isFinite(n),name);
});
test('Missing contract fields fall back to calm defaults',()=>{
 const {city}=lab.renderer(window),game=lab.game();game.gorillas.forEach(g=>{delete g.fall;});
 for(const key of ['events','collapses','history','impacts','shots','weather'])delete game[key];
 assert.doesNotThrow(()=>{for(let t=0;t<200;t+=20)city.draw(game,t,lab.AIM,false);});
});
test('The city map points where the throw really goes, also backwards',()=>{
 const {city}=lab.renderer(window),game=lab.game('oldtown');const tip=aim=>{
  const lines=[];let from=null;const original=city.ctx;
  city.ctx=new Proxy({moveTo(x,y){from=[x,y];},lineTo(x,y){lines.push({from,to:[x,y],color:this.strokeStyle});},measureText:()=>({width:20})},{get:(o,k)=>k in o?o[k]:()=>{},set(o,k,v){o[k]=v;return true;}});
  city.drawMap(game,aim);city.ctx=original;const l=lines.find(l=>l.color==='#fff3d0');return Math.atan2(l.to[1]-l.from[1],l.to[0]-l.from[0]);
 };
 city.draw(game,0,lab.AIM,false);const near=(a,b)=>assert.ok(Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)))<1e-6,`${a} != ${b}`);
 for(const aim of [{angle:45,power:80,direction:0},{angle:45,power:80,direction:170},{angle:130,power:80,direction:20}])near(tip(aim),game.throwHeading(game.turn,aim.angle,aim.direction));
 near(tip({angle:45,power:80,direction:180})-tip({angle:45,power:80,direction:0}),Math.PI);
});
test('Old events are not replayed after a reload, new ones trigger the city once',()=>{
 const {city}=lab.renderer(window),game=lab.game('industrial');let t=0;const draw=()=>city.draw(game,t+=16,lab.AIM,false),b=game.buildings[12];
 game.blast(b.x,b.height*.5,b.z,16);assert.ok(game.events.length>0);draw();assert.equal(city.life.alarms.length,0);assert.equal(city.life.truck,null);
 game.blast(b.x+b.width,b.height*.5,b.z,16);draw();assert.ok(city.life.alarms.length>=1);assert.ok(city.life.truck);
 const alarms=city.life.alarms.length;draw();assert.equal(city.life.alarms.length,alarms);
 game.newRound();draw();assert.equal(city.life.truck,null);
 const gas=game.props.find(p=>p.type==='gastank');if(gas){game.blast(gas.x,gas.y+4,gas.z,10);draw();assert.ok(city.blasts.some(x=>x.type==='gas'));}
});
test('Effects depend on age alone, end in time and stay small for reduced motion',()=>{
 const count=(run)=>{const calls=[];const out=new Proxy({},{get:()=>(...a)=>{calls.push(a);}});run(out);return calls;},light=[1,1,1],hit={x:0,y:30,z:0,radius:20,type:'building'};
 const at=(age,reduced=false)=>count(b=>FX.explosion(b,{...hit,age},light,reduced));
 assert.deepEqual(at(.4),at(.4));assert.ok(at(.3).length>10&&at(.3).length<250);assert.equal(at(FX.DURATION+.01).length,0);assert.ok(at(.3,true).length<at(.3).length);
 for(const calls of [at(0),at(.1),at(1),count(b=>FX.smokeColumn(b,hit,4,light,{})),count(b=>FX.splash(b,{...hit,age:.4},light))])for(const n of calls.flat(3))if(typeof n==='number')assert.ok(Number.isFinite(n));
 assert.equal(count(b=>FX.dust(b,{...hit,age:9,amount:200},light)).length,0);assert.equal(count(b=>FX.dust(b,{...hit,age:1,amount:200},light,true)).length,0);
});
test('The coast curves, but the bay in front of the city keeps clear of the promenade',()=>{
 for(const district of DISTRICTS){
  const game=lab.game(district),shore=view.coastline(game),b=engine.cityBounds(game),bay=[],wide=[];
  for(let x=b.left;x<=b.right;x+=20)bay.push(shore(x));for(let x=b.left-900;x<=b.right+900;x+=20)wide.push(shore(x));
  assert.ok(Math.min(...bay)>b.shore+25);assert.ok(Math.max(...bay)-Math.min(...bay)>3);assert.ok(Math.max(...wide)-Math.min(...wide)>50);
 }
});
