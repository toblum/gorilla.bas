const test=require('node:test'),assert=require('node:assert/strict');
const lab=require('./render-lab.js'),{engine,view}=lab,window=lab.load(),{Mesh,BuildingModel,Landscape,MAT,STRIDE}=window.GorillaCity3D.parts;
const DISTRICTS=Object.keys(engine.DISTRICTS),FX=window.GorillaEffects3D;
// Gardens, jungle and volcano carry more trees or a finely cut mountain, and fewer houses to redraw.
const budget=district=>['garden','jungle','volcano','desert'].includes(district)?672000:620000;
const finite=m=>{for(let i=0;i<m.count;i++)for(let k=0;k<3;k++)if(!Number.isFinite(m.f32[i*7+k]))return false;return true;};
test('Every district stays within 620k static vertices (garden, jungle, volcano and desert 672k) and has its own landmark and building mix',()=>{
 const mixes=new Set(),landmarks=new Set();
 for(const district of DISTRICTS){
  const game=lab.game(district),ground=new Mesh(4e5),land=new Landscape(ground,game).build();let houses=0;const styles={};
  for(const b of game.buildings){const m=new BuildingModel(new Mesh(9000),b,game,[]).build();assert.equal(m.count%3,0);assert.ok(finite(m));houses+=m.count;styles[b.style]=(styles[b.style]||0)+1;if(b.landmark)landmarks.add(b.landmark);}
  assert.equal(ground.count%3,0);assert.ok(finite(ground));assert.ok(land.ponds.length>0);
  assert.ok(ground.count+houses<=budget(district),`${district}: ${ground.count}+${houses}`);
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
// Every layer of every house has its own place in the shared buffer.
const orderly=city=>{
 const list=city.slots.flatMap(s=>[0,1,2,3,4].map(k=>[s.at[k],s.room[k],s.layers[k]?.count||0])).sort((a,b)=>a[0]-b[0]);
 list.forEach(([at,room,count],i)=>{assert.ok(at%3===0&&room%3===0&&count<=room&&at+room<=city.buildingEnd);if(i)assert.ok(list[i-1][0]+list[i-1][1]<=at,'places overlap');});
};
test('An impact rebuilds only the houses around it, quickly and without touching other data',()=>{
 const {city,log}=lab.renderer(window),game=lab.game('downtown');let t=0;const draw=()=>city.draw(game,t+=16,lab.AIM,false);
 // The first picture builds the whole city: the measure for what a rebuild may cost on this computer, fast or slow.
 const start=process.cpuUsage();draw();const first=process.cpuUsage(start),whole=(first.user+first.system)/1000;draw();
 const slots=()=>city.slots.map(s=>s.bytes),times=[];
 // Processor time of the rebuild: a busy computer must not fail this.
 const sync=city.syncCity;let spent=0;city.syncCity=function(...a){const from=process.cpuUsage(),r=sync.apply(this,a),used=process.cpuUsage(from);spent=(used.user+used.system)/1000;return r;};
 for(let i=0;i<14;i++){
  const b=game.buildings[(i*13+5)%game.buildings.length],before=slots(),uploads=log.uploads;
  game.blast(b.x+b.width/2,b.height*.6,b.z+b.depth,16);draw();times.push(spent);while(city.waiting){draw();times.push(spent);}
  const changed=slots().filter((s,k)=>s!==before[k]).length;assert.ok(changed>=1&&changed<=9,`${changed} houses rebuilt`);
  assert.ok(log.uploads-uploads<changed*10+10);orderly(city);
 }
 times.sort((a,b)=>a-b);const middle=times[times.length>>1];assert.ok(middle<whole*.05,`median ${middle.toFixed(1)} ms, whole city ${whole.toFixed(0)} ms`);
});
test('When the spare room is used up the houses move together again',()=>{
 const {city}=lab.renderer(window),game=lab.game('oldtown');let t=0;const draw=()=>city.draw(game,t+=16,lab.AIM,false);draw();
 city.buildingLimit=city.buildingEnd+10;const b=game.buildings[9];for(let i=0;i<5;i++){game.blast(b.x+b.width*(i%2),b.height*(.3+i*.15),b.z+b.depth*(i%3)/2,12);draw();}
 assert.ok(city.buildingLimit-city.buildingEnd>1000);orderly(city);
});
test('Whole rounds render in every district, light and weather without changing the game',()=>{
 const {city,log}=lab.renderer(window);let t=0;
 DISTRICTS.forEach((district,i)=>{
  const game=lab.game(district,5+i);game.weather=['clear','rain','fog','cloudy','clear','sand','storm','clear','snow','storm'][i];game.setDayHour([12,18.5,8,22,2,16,21,7,13,23][i]);game.options.aimAssist=true;game.ammo[0].split=game.ammo[0].heavy=1;
  const draw=(reduced=false)=>city.draw(game,t+=33,lab.AIM,reduced);draw();
  for(let n=0;n<3&&game.phase==='aiming';n++){
   assert.ok(game.fire(50,60+n*12,n*9-9,game.ammo[game.turn].split?'split':'normal'));
   for(let k=0;k<1500&&game.phase!=='aiming'&&game.phase!=='roundOver'&&game.phase!=='matchOver';k++){game.update(.05);if(k%3===0){const saved=JSON.stringify(game.snapshot());draw(k%2>0);
     // While aiming the renderer turns the ape through the public setAim; otherwise it only reads.
     if(game.phase!=='aiming')assert.equal(JSON.stringify(game.snapshot()),saved);}}
  }
  for(let k=0;k<6;k++)draw();assert.ok(city.drawCalls<650,`${city.drawCalls} draw calls`);assert.ok(city.particles<2500);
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

// A house whose lower storeys give way, standing in the middle of the city.
const tower=(game,seedless=0)=>{
 const b=game.buildings.filter(q=>q.player===undefined&&!q.landmark&&q.ny>9)[seedless],y=20,x=b.x+b.width/2,z=b.z+b.depth;
 game.phase='impact';game.impact={x,y,z,age:0,radius:16,type:'building'};game.impacts=[game.impact];game.weaken(b,y,16,3,0,1);game.blast(x,y,z,16);return b;
};
test('A toppling house turns as one body, breaks up and leaves rubble for the round',()=>{
 const {city,log}=lab.renderer(window),game=lab.game('downtown',8);let t=0;const draw=(ms=16)=>city.draw(game,t+=ms,lab.AIM,false);draw();
 tower(game);const q=game.topples[0];assert.ok(q,'a house falls');draw();const falling=city.towers[0];assert.ok(falling.shown&&falling.mesh.count>1000);
 const F=falling.mesh.f32,O=falling.mesh.outF,gap=(a,i,j)=>Math.hypot(a[i*7]-a[j*7],a[i*7+1]-a[j*7+1],a[i*7+2]-a[j*7+2]);
 // One to three joints: every part stays rigid in itself, the upper ones lag behind, and at the end all are back in line.
 const {part,sections,joints}=falling.mesh,ends=k=>{const l=[];for(let i=0;i<falling.mesh.count;i++){const s=sections[part[i]];if(!s.panel&&s.segment===k)l.push(i);}return [l[0],l.at(-1)];},parts=Array.from({length:joints.length+1},(_,k)=>ends(k)),near=parts[0][0],far=parts.at(-1)[1];assert.ok(joints.length>=1&&joints.length<=3);
 q.age=q.duration*.72;draw();for(const [i,j] of parts)assert.ok(Math.abs(gap(F,i,j)-gap(O,i,j))<.05,'every part stays rigid');assert.ok(Math.abs(gap(F,near,far)-gap(O,near,far))>.4,'the parts come apart');
 q.age=q.duration*.9999;draw();assert.ok(Math.abs(gap(F,near,far)-gap(O,near,far))<.3,'back on the line of the engine');q.age=q.duration*.8;draw();assert.ok(Math.abs(falling.up[1]-Math.cos(q.angle*.64))<.01&&falling.up[1]<.99,'the facade turns with it');
 const saved=JSON.stringify(game.snapshot().topples);q.age=q.duration+1;q.landed=true;draw();assert.ok(Math.abs(gap(F,near,far)-gap(O,near,far))>.5,'it breaks up');for(let i=0;i<falling.mesh.count;i++)assert.ok(Number.isFinite(O[i*7+1])&&O[i*7+1]>2);
 q.age=q.duration+3;draw();assert.ok(falling.settled&&!falling.shown);const rubble=city.buffers.debris.count;assert.ok(rubble>falling.mesh.count,'crushed storeys and loose pieces stay');assert.ok(saved.length>10);
 q.cells=[];q.age=q.duration+20;draw();assert.equal(city.buffers.debris.count,rubble);
 const other=lab.renderer(window);other.city.draw(game,0,lab.AIM,false);assert.ok(other.city.buffers.debris.count>500,'a reload shows rubble as well');
 game.options.newCities=true;game.newRound();draw();assert.equal(city.buffers.debris.count,0,'a new city is unharmed');assert.ok(log.draws>0);
});
test('Houses in front of the action turn to glass and come back',()=>{
 const {city}=lab.renderer(window),game=lab.game('downtown');city.draw(game,0,lab.AIM,false);const i=game.buildings.findIndex(b=>b.ny>8&&b.player===undefined),b=game.buildings[i],x=b.x+b.width/2,eye=[x,24,b.z+b.depth+200];
 const list=city.between(game,eye,[x,24,b.z-12]);assert.ok(list.includes(i));assert.ok(!city.between(game,eye,[x,24,b.z+b.depth+1]).includes(i),'the struck wall itself is not in the way');
 game.phase='impact';game.impact={x,y:24,z:b.z-12,age:0,radius:10,type:'building'};for(let k=0;k<40;k++)city.fadeHouses(game,eye,16,false);assert.ok(city.fades.get(i)<.3);
 game.impact=null;game.phase='roundOver';for(let k=0;k<80;k++)city.fadeHouses(game,eye,16,false);assert.equal(city.fades.size,0);
});
test('The height profile follows the line of throw, can be switched off and fits narrow screens',()=>{
 const game=lab.game('downtown');
 for(const width of [1200,390]){
  const {city,text}=lab.renderer(window,{width,height:520});city.setPanels('open');city.draw(game,0,lab.AIM,true);const [x0,y0,x1,y1]=city.profileBox,{map}=city.hudRects();
  assert.ok(x0>=0&&y0>=0&&x1<=width&&y1<=520);assert.ok(!map||x1<=map.left,'panel and map do not overlap');assert.equal(text.some(s=>/profil/i.test(s)),width>1100);assert.ok(width<480||text.includes('45°'));
  const before=city.section;city.draw(game,16,{...lab.AIM,direction:20},false);assert.notEqual(city.section,before);assert.ok(Math.abs(city.section.heading-before.heading)>.2);
  game.options.profile=false;city.draw(game,32,lab.AIM,false);assert.equal(city.profileBox,null);delete game.options.profile;
 }
});
test('All street layouts give joined ground, streets outside the plots and water where canals run',()=>{
 const seen=new Set();for(let seed=1;seed<60&&seen.size<5;seed++){
  const game=lab.game(null,seed*97);if(seen.has(game.layout))continue;seen.add(game.layout);
  const m=new Mesh(4e5),land=new Landscape(m,game).build();assert.ok(finite(m));assert.ok(m.count<430000,`${game.layout} ${m.count}`);
  if(game.layout==='canal')assert.ok(land.basins.length>0);const streets=view.streetLayout(game).streets;assert.ok(streets.length>8);
  for(const s of streets)for(let d=2;d<s.length;d+=8){const x=s.x1+s.ux*d,z=s.z1+s.uz*d;assert.ok(!game.plots.some(p=>p.kind!=='water'&&x>p.x+1&&x<p.x+71&&z>p.z+1&&z<p.z+71),`${game.layout}: street over a plot`);}
 }
 assert.equal(seen.size,5,[...seen].join());
});
test('Five kinds of country: finite, within the vertex budget, each with its own horizon and dry land for its houses',()=>{
 const profiles=new Map(),houses={};
 for(const kind of ['coast','mountains','river','island','plains'])for(const district of ['garden','harbor']){
  const game=lab.game(district);houses[district]??=game.buildings.reduce((n,b)=>n+new BuildingModel(new Mesh(9000),b,game,[]).build().count,0);game.landscape=kind;const m=new Mesh(4e5),land=new Landscape(m,game).build(),{left,right,back,front,shore}=land.bounds;
  assert.equal(land.kind,kind);assert.ok(finite(m));assert.ok(m.count+houses[district]<=budget(district),`${district} ${kind}: ${m.count}+${houses[district]}`);
  for(const v of land.villages)assert.ok(land.dry(v.x,v.z));for(let x=left;x<=right;x+=60){assert.ok(land.height(x,shore+60)<-1,'water in front of the city');assert.ok(Math.abs(land.height(x,(back+front)/2))<2,'the city stands on level ground');}
  const back1=[],sea=[];for(let x=-1500;x<=1500;x+=100){back1.push(land.height(x,back-1300));sea.push(land.height(x,shore+1500));}profiles.set(kind,[Math.max(...back1),Math.max(...sea)]);
 }
 const p=k=>profiles.get(k);assert.ok(p('mountains')[0]>250&&p('mountains')[1]>250);assert.ok(p('plains')[0]<50&&p('plains')[0]<p('coast')[0]&&p('plains')[1]>-1);assert.ok(p('island')[0]<0&&p('island')[1]<0,'an island is surrounded by water');assert.ok(p('river')[1]>40);assert.ok(p('coast')[1]<0&&p('coast')[0]>20);
 const game=lab.game();delete game.landscape;assert.equal(new Landscape(new Mesh(4e5),game).kind,'coast');
});
test('Broken edges are torn out of the grid without cracks, with furniture and loose masonry',()=>{
 const game=lab.game('downtown',3),b=game.buildings.filter(q=>q.player===undefined&&!q.landmark&&q.ny>8)[1];game.blast(b.x+b.width/2,b.height*.6,b.z+b.depth,17);
 const m=new Mesh(9000),model=new BuildingModel(m,b,game,[]);let furnished=0;const rooms=model.rooms;model.rooms=function(){const n=m.count;rooms.call(this);furnished=m.count-n;};model.build();
 assert.ok(model.frayed.size>10);assert.ok(furnished>300,'rooms are furnished');let moved=0;for(const q of model.warps.values())if(q){moved++;assert.ok(q.every(v=>Math.abs(v)<=2.8));}assert.ok(moved>40);
 // Points on the lattice are the same for every face that asks, whatever the order.
 const again=new BuildingModel(new Mesh(9000),b,game,[]);again.fray();for(const i of [...model.frayed].slice(0,20)){const x=i%b.nx,z=Math.floor(i/b.nx)%b.nz,y=Math.floor(i/(b.nx*b.nz));assert.deepEqual(again.lattice(x*2,y*2+1,z*2),model.lattice(x*2,y*2+1,z*2));}
 let odd=0;for(let i=0;i<m.count;i++)if(m.u8[i*STRIDE+24]>=MAT.facade&&Math.abs(m.f32[i*7+1]/4-Math.round(m.f32[i*7+1]/4))>.02)odd++;assert.ok(odd>60,'facade corners leave the grid');
});
test('Facade panels come off a falling house one by one and end up lying in the street',()=>{
 const {city}=lab.renderer(window),game=lab.game('downtown',8);let t=0;const draw=()=>city.draw(game,t+=16,lab.AIM,false);draw();tower(game);const q=game.topples[0];draw();
 const f=city.towers[0],loose=f.mesh.sections.filter(s=>s.panel);assert.ok(loose.length>=8,`${loose.length} panels`);
 const off=k=>{q.age=q.duration*k;draw();return loose.filter(s=>city.panelMove(game,f,s)).length;};const early=off(.2),middle=off(.7),late=off(1);assert.equal(early,0);assert.ok(middle>0&&middle<late);assert.equal(late,loose.length);
 q.age=q.duration+2;for(const s of loose){const m=city.panelMove(game,f,s);assert.ok(m.to.every(Number.isFinite)&&m.to[1]>2.4);if(s.panel.flight.time<2)assert.ok(m.to[1]<5,'lies on the ground');}
});
test('An explosion is a short flash, sparks and a rising cap, never a yellow veil over the houses',()=>{
 const light=[1,1,1],record=age=>{const list=[],b=new FX.Batch(64);const puff=b.puff.bind(b);b.puff=(x,y,z,size,c,a,o={})=>{list.push({y,size,a,...o});puff(x,y,z,size,c,a,o);};const streaks=[];const streak=b.streak.bind(b);b.streak=(...v)=>{streaks.push(v);streak(...v);};FX.explosion(b,{x:0,y:60,z:0,radius:16,age},light);return {list,streaks};};
 for(const age of [.05,.15,.3,.6])for(const p of record(age).list)if(p.add>=.9)assert.ok(p.size<=16*2.6,'glow stays close to the hit');
 assert.ok(!record(.2).list.some(p=>p.kind===FX.KIND.glow&&p.size>20));assert.ok(record(.25).streaks.length>30);
 const top=age=>Math.max(...record(age).list.filter(p=>!p.kind).map(p=>p.y));assert.ok(top(1.6)>top(.5)+10,'the cloud climbs');
 for(let i=0;i<20;i++)assert.deepEqual(FX.fragment({x:1,y:2,z:3,radius:14},i,.4),FX.fragment({x:1,y:2,z:3,radius:14},i,.4));
});
test('Neighbouring houses share draw calls: well below 200 by day, by night, in flight and after the hit',()=>{
 for(const [district,hour,weather] of [['downtown',12,'clear'],['oldtown',22,'rain']]){
  const {city}=lab.renderer(window),game=lab.game(district,5);game.weather=weather;game.setDayHour(hour);let t=0,most=0;const draw=()=>{city.draw(game,t+=50,lab.AIM,false);most=Math.max(most,city.drawCalls);};
  for(let i=0;i<24;i++)draw();assert.ok(most<130,`${most} while aiming`);game.fire(50,70,0);for(let i=0;i<110;i++){game.update(.05);draw();}assert.ok(most<200,`${most} at most`);
 }
});
test('Every material has several designs of its own, told apart by form and never deeper than the walls allow',()=>{
 const game=lab.game('downtown'),found={};
 for(const [style,least] of [['office',5],['brick',5],['deco',5],['block',5],['tower',5],['warehouse',3]]){
  const names=found[style]=new Map();
  for(let seed=0;seed<60&&names.size<8;seed++){
   const b={x:0,z:0,nx:6,nz:6,ny:16,width:48,depth:48,height:128,color:0,style,seed:seed*37,removed:new Set()},model=new BuildingModel(new Mesh(9000),b,game,[]);if(names.has(model.design.name))continue;
   const m=model.build();let deep=0;const forms=new Set();
   for(let i=0;i<m.count;i++){const o=i*STRIDE;if(m.u8[o+24]>=MAT.facade){assert.ok(m.i8[o+15]>=0&&m.i8[o+15]<4*18,'a side and a form');forms.add(m.i8[o+15]>>2);}
    if(m.f32[i*7+1]>12&&m.f32[i*7+1]<b.height-2)deep=Math.max(deep,-m.f32[i*7],m.f32[i*7]-48,-m.f32[i*7+2],m.f32[i*7+2]-48);}
   assert.ok(deep<7,`${style} ${model.design.name} stands out ${deep}`);names.set(model.design.name,[...forms].sort().join()+'/'+m.count);
  }
  assert.ok(names.size>=least,`${style}: ${[...names.keys()]}`);assert.equal(new Set(names.values()).size,names.size,'each has its own build');
 }
});
test('Each district shows one of two landmarks, whose crown goes with the roof',()=>{
 for(const district of DISTRICTS){
  const game=lab.game(district),b=game.buildings.find(q=>q.landmark),kinds=new Map();
  for(let seed=0;seed<40&&kinds.size<2;seed++){const copy={...b,seed,removed:new Set(b.removed)},model=new BuildingModel(new Mesh(9000),copy,game,[]);if(kinds.has(model.second))continue;
   const m=model.build();assert.ok(finite(m)&&m.count<30000,`${district} ${m.count}`);let top=0;for(let i=0;i<m.count;i++){const [x,y,z]=m.f32.subarray(i*7,i*7+3);top=Math.max(top,y);if(y>12&&m.u8[i*STRIDE+24]!==MAT.pool)assert.ok(x>b.x-7&&x<b.x+b.width+7&&z>b.z-7&&z<b.z+b.depth+7,`${district} ${model.second} ${x-b.x},${z-b.z}`);}
   kinds.set(model.second,m.count);assert.ok(top>b.height+(district==='garden'&&model.second?25:14),`${district} crown ${top-b.height}`);
   copy.removed.add(2+b.nx*(2+b.nz*(b.ny-1)));const hit=new BuildingModel(new Mesh(9000),copy,game,[]).build();let left=0;for(let i=0;i<hit.count;i++)left=Math.max(left,hit.f32[i*7+1]);assert.ok(left<b.height+9,`${district}: nothing hovers above a broken roof (${left-b.height})`);}
  assert.equal(kinds.size,2);assert.notEqual(kinds.get(true),kinds.get(false));
 }
});
test('Trees of seven builds and palms: several masses each, small enough to line every street',()=>{
 const game=lab.game('garden'),land=new Landscape(new Mesh(4e5),game),shapes=new Set();
 for(let kind=0;kind<8;kind++){
  const m=land.m=new Mesh(2000);let masses=0;const lump=m.lump;m.lump=function(...a){masses++;return lump.apply(this,a);};
  if(kind<7)land.leafy(100,100,1,kind,3);else land.palm(100,100,1,3);
  assert.ok(finite(m)&&m.count%3===0&&m.count>120&&m.count<=560,`${kind}: ${m.count}`);if(kind!==5&&kind<7)assert.ok(masses>=3,`${kind} has ${masses} masses`);
  let wide=0,high=0,leaves=0;for(let i=0;i<m.count;i++){if(m.u8[i*STRIDE+24]!==MAT.leaf)continue;leaves++;assert.equal(m.u8[i*STRIDE+25],kind<7?1:2);wide=Math.max(wide,Math.abs(m.f32[i*7]-100));high=Math.max(high,m.f32[i*7+1]);}
  assert.ok(leaves>90);shapes.add(Math.round(high/wide*4));
 }
 assert.ok(shapes.size>=4,[...shapes].join());
});
test('A house across a street closes it: barriers stand, traffic turns round and nobody drives through the rubble',()=>{
 let tried=0;for(let seed=8;seed<20&&tried<2;seed++){
  const {city}=lab.renderer(window),game=lab.game('downtown',seed);let t=0;const draw=(ms=50)=>city.draw(game,t+=ms,lab.AIM,false);draw();tower(game,1);const q=game.topples[0];if(!q||q.angle<1.2)continue;
  for(let i=0;i<4;i++)draw();q.age=q.duration+3;q.landed=true;draw();draw();if(!city.closures?.gates.length)continue;tried++;
  const {areas,gates}=city.closures,inside=(x,z,e)=>areas.some(a=>x>a.x0+e&&x<a.x1-e&&z>a.z0+e&&z<a.z1-e);for(const g of gates)assert.ok(!inside(g.x,g.z,0),'barriers stand outside the rubble');
  const cars=()=>city.life.actors.filter(a=>['car','taxi','van','bus','truck'].includes(a.kind)&&!a.buried),before=cars().map(a=>a.travel);
  for(let i=0;i<160;i++){city.life.update(t+=50,false);for(const a of cars())assert.ok(!inside(a.pose[0],a.pose[2],4),`${a.kind} in the rubble at step ${i}`);}
  assert.ok(cars().some((a,i)=>a.travel!==before[i]),'the rest of the city drives on');const saved=JSON.stringify(game.snapshot());draw();assert.equal(JSON.stringify(game.snapshot()),saved);
  const heaps=()=>city.smoulder(game).filter(s=>s.burning&&s.y===9).length;assert.ok(heaps()>0,'the fallen house goes on burning');
  game.newRound();draw();assert.equal(heaps(),0);assert.ok(!city.closures?.gates.length);assert.ok(city.life.actors.every(a=>!a.buried));
 }
 assert.ok(tried>0,'one house at least falls into a street');
});
test('Twelve garden cities stay within 672k vertices, samples of the other districts within 620k, hedges and suburbs included',()=>{
 for(const district of DISTRICTS)for(let k=1;k<=(district==='garden'?12:3);k++){
  // Garden 4 is the most crowded one known.
  const game=lab.game(district,k*(district==='garden'?22:31)*(k%2?1:3)),ground=new Mesh(4e5);new Landscape(ground,game).build();let houses=0;for(const b of game.buildings)houses+=new BuildingModel(new Mesh(9000),b,game,[]).build().count;
  assert.ok(ground.count+houses<=budget(district),`${district} ${k}: ${ground.count}+${houses}`);
 }
});
test('Suburbs grow along crooked lanes and the fields have no common grid',()=>{
 for(const [district,seed] of [['downtown',3],['garden',8],['harbor',5]]){
  const game=lab.game(district,seed),land=new Landscape(new Mesh(4e5),game).build(),{homes,lanes,fields,bounds}=land;assert.ok(homes.length>50,`${district} ${homes.length} homes`);assert.ok(lanes.length>8);
  const turns=new Set(homes.map(h=>Math.round(((h.turn%Math.PI)+Math.PI)%Math.PI*8)));assert.ok(turns.size>12,'houses stand at many angles');
  for(const [i,h] of homes.entries()){assert.ok(!land.city(h.x,h.z,10),'outside the city');assert.ok(land.dry(h.x,h.z,20));for(let k=0;k<i;k++)assert.ok(Math.hypot(h.x-homes[k].x,h.z-homes[k].z)>=22,'houses keep apart');for(const l of lanes)for(const p of l.line)assert.ok(Math.hypot(h.x-p[0],h.z-p[1])>=13,'nothing stands on a lane');}
  let bent=0;for(const {line} of lanes)for(let i=1;i<line.length-1;i++){const a=Math.atan2(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]),b=Math.atan2(line[i+1][0]-line[i][0],line[i+1][1]-line[i][1]);if(Math.abs(Math.atan2(Math.sin(b-a),Math.cos(b-a)))>.03)bent++;}assert.ok(bent>30,`${bent} bends`);
  const areas=fields.map(f=>(f.u1-f.u0)*(f.v1-f.v0)).sort((a,b)=>a-b);assert.ok(fields.length>250&&fields.length<1200,`${fields.length} fields`);assert.ok(areas[Math.floor(areas.length*.9)]>areas[Math.floor(areas.length*.1)]*3,'large and small fields');
  const again=new Landscape(new Mesh(4e5),lab.game(district,seed)).build();assert.deepEqual(again.homes,homes);assert.equal(again.m.count,land.m.count);assert.ok(bounds.right>bounds.left);
 }
});
test('A hit moves the city: people flee and gather, patrol cars arrive, the block goes dark, also after a reload',()=>{
 const {city}=lab.renderer(window),game=lab.game('oldtown',4);game.setDayHour(22);let t=0;const draw=(ms=50,reduced=false)=>city.draw(game,t+=ms,lab.AIM,reduced);draw();draw();
 assert.ok(city.globals.uDark.every(v=>v===9e5),'light everywhere at first');const saved=()=>JSON.stringify(game.snapshot()),b=game.buildings.filter(q=>q.player===undefined&&!q.landmark&&q.ny>5)[3],x=b.x+b.width/2,z=b.z+b.depth;
 game.blast(x,20,z,14);game.emit('explosion',x,20,z,{radius:14});const state=saved();draw();
 const crowd=()=>city.life.actors.filter(a=>a.kind==='crowd'&&!a.inside),far=()=>crowd().reduce((s,a)=>s+Math.hypot(a.pose[0]-x,a.pose[2]-z),0)/crowd().length;for(let i=0;i<65;i++)draw();const first=far(),out=crowd();assert.ok(out.length>=10,`${out.length} people`);
 const doors=out.map(a=>a.way[0]);assert.ok(doors.every((p,i)=>doors.every((q,j)=>i===j||Math.hypot(p[0]-q[0],p[1]-q[1])>=9)),'everybody has a door of their own');
 for(let i=0;i<120;i++){const was=crowd().map(a=>[a,...a.pose]);draw();assert.ok(was.every(([a,x,,z])=>a.inside||a.home||Math.hypot(a.pose[0]-x,a.pose[2]-z)>.05),'nobody stands about');}assert.ok(far()>first+25,`from ${first} to ${far()}`);assert.ok(crowd().every(a=>!game.terrainAt(a.pose[0],6,a.pose[2])),'nobody runs through a house');assert.ok(window.GorillaCity3D.parts.PERSON*6.7<5.8,'a person is smaller than a car');
 const [x0,z0,x1,z1]=city.globals.uDark;assert.ok(x>x0&&x<x1&&z>z0&&z<z1,'the struck block is dark');assert.ok(city.globals.uDark.length===16&&city.globals.uDark[12]===9e5,'not the whole city');
 assert.equal(city.life.squad.length,2);for(let i=0;i<500&&!city.life.squad.every(c=>c.arrived);i++)draw();for(const c of city.life.squad){assert.ok(c.arrived);assert.ok(Math.hypot(c.pose[0]-x,c.pose[2]-z)<150);}
 for(let i=0;i<900;i++)city.life.update(t+=50,false);assert.equal(city.life.actors.filter(a=>a.kind==='crowd').length,0,'they go home');assert.equal(saved(),state,'the game knows nothing of it');
 const other=lab.renderer(window).city;other.draw(game,0,lab.AIM,false);assert.deepEqual([...other.globals.uDark],[...city.globals.uDark],'a reload shows the same dark block');
 game.newRound();draw();assert.ok(city.globals.uDark.every(v=>v===9e5));assert.equal(city.life.actors.filter(a=>a.kind==='crowd').length,0);
});

test('Crossing streets never lie on top of each other, so that no surface flickers',()=>{
 for(const district of DISTRICTS)for(const seed of [3,31]){
  const game=lab.game(district,seed),land=new Landscape(new Mesh(250000),game).build(),streets=land.layout.streets,list=land.pavement(streets);assert.ok(list.length>=streets.length);
  for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){const [a,b]=[list[i],list[j]],w=Math.min(a[2],b[2])-Math.max(a[0],b[0]),d=Math.min(a[3],b[3])-Math.max(a[1],b[1]);assert.ok(!(w>.01&&d>.01),`${district} ${seed}: ${a} / ${b}`);}
  for(const s of streets)for(let k=0;k<=20;k++){const x=s.x1+s.ux*s.length*k/20,z=s.z1+s.uz*s.length*k/20;assert.ok(list.some(r=>x>=r[0]-.01&&x<=r[2]+.01&&z>=r[1]-.01&&z<=r[3]+.01),'no hole in the road');}
 }
});
test('Every shop has a name of its own, and people sit only on roof terraces, not in bad weather',()=>{
 const B=window.GorillaCity3D.parts.BuildingModel,write=B.prototype.letter;
 for(const district of DISTRICTS){
  const words=[];B.prototype.letter=function(word,H,...rest){if(H===2.5)words.push(word);return write.call(this,word,H,...rest);};
  try{const g=lab.game(district,3),{city}=lab.renderer(window);g.dayHour=13;city.draw(g,16,lab.AIM,false);assert.ok(words.length>=8,`${district} ${words.length}`);assert.equal(new Set(words).size,words.length,`${district}: ${words}`);
   const cold=district==='arctic',guests=()=>city.life.actors.filter(a=>a.kind==='guest'&&city.seated(g,a));assert.equal(guests().length>0,!cold,district);for(const a of guests()){const [x,z]=city.slots[a.building].terrace;assert.ok(a.pose[0]>x&&a.pose[0]<x+16&&a.pose[2]>z&&a.pose[2]<z+16);}
   for(const weather of ['rain','snow']){g.weather=weather;assert.equal(guests().length,0);}g.weather='clear';g.dayHour=3;assert.equal(guests().length,0);}finally{B.prototype.letter=write;}
 }
});
test('In winter the snow programs draw, flakes fall as points, and nothing of it is built in summer',()=>{
 const g=lab.game('garden',3),{city,log}=lab.renderer(window),kinds=[];const draw=city.gl.drawArrays;city.gl.drawArrays=(mode,...rest)=>{kinds.push(mode);return draw(mode,...rest);};
 city.draw(g,16,lab.AIM,false);assert.ok(!Object.keys(city.programs).some(k=>k.includes('snow'))&&!kinds.includes('POINTS'));g.weather='snow';g.revision++;city.draw(g,66,lab.AIM,false);assert.ok(Object.keys(city.programs).some(k=>k.includes('+snow'))&&kinds.includes('POINTS'));assert.equal(log.uniforms.uSnow,1);
 kinds.length=0;city.draw(g,116,lab.AIM,true);assert.ok(!kinds.includes('POINTS'),'still air for those who asked for it');
});
test('A digger and a lorry come to a fallen house and take it away piece by piece',()=>{
 const g=lab.game('downtown',8),{city}=lab.renderer(window);let t=0;const step=n=>{for(let i=0;i<n;i++){for(const q of g.topples){q.age+=.05;if(q.age>=q.duration)q.landed=true;}city.draw(g,t+=50,lab.AIM,false);}};step(1);tower(g);assert.ok(g.topples.length,'a house falls');step(120);
 assert.ok(city.life.gang?.length===2,'both are on their way');for(let i=0;i<60&&!city.life.digging;i++)step(20);assert.ok(city.life.digging>0,'at work');const pile=city.towers.find(o=>o.remains&&!o.cleared),left=()=>{const O=new Float32Array(pile.remains.buffer,pile.remains.byteOffset,pile.mesh.count*7);let n=0;for(let i=0;i<pile.mesh.count;i++)if(O[i*7]||O[i*7+2])n++;return n;},whole=left(),state=JSON.stringify(g.snapshot());step(400);assert.ok(left()<whole,`${left()} of ${whole}`);
 assert.equal(JSON.stringify({...JSON.parse(state),topples:0}),JSON.stringify({...JSON.parse(JSON.stringify(g.snapshot())),topples:0}),'only the picture changes');
});

test('Water and dry land are drawn exactly where the physics has them, in all five landscapes',()=>{
 for(const landscape of ['coast','river','mountains','plains','island'])for(const seed of [3,7]){
  const game=lab.game('downtown',seed);game.landscape=landscape;const {bounds,inland,farShore}=(()=>{const land=new Landscape(new Mesh(1000),game);return {bounds:land.bounds,inland:(x,z)=>land.inland(x,z),farShore:x=>land.farShore(x)};})();
  let checked=0,wet=0;for(let i=0;i<20;i++)for(let j=0;j<20;j++){
   const x=bounds.left-140+(bounds.right-bounds.left+280)*(i+.5)/20,z=bounds.front+2+(landscape==='river'?460:landscape==='coast'||landscape==='island'?300:1200)*(j+.5)/20,near=inland(x,z),over=z-farShore(x);
   if(Math.abs(near)<.5||Math.abs(over)<.5)continue;const drawn=near<0&&over<0?'water':'ground',real=game.surfaceAt(x,-2.5,z)?.type;checked++;wet+=drawn==='water';
   assert.equal(drawn,real,`${landscape} city ${seed}: ${Math.round(x)}/${Math.round(z)}`);
  }
  assert(checked>=350&&wet>100,`${landscape}: ${checked} points, ${wet} of them wet`);
 }
});

test('Avenue, round place, double blocks and closed streets of the plan are drawn, and nothing stands or drives in the way',()=>{
 const seen={avenue:0,circus:0,superblocks:0,deadEnds:0};
 for(let seed=1;seed<=14;seed++)for(const district of ['downtown','oldtown']){
  const game=lab.game(district,seed*31),plan=game.plan;if(!plan?.superblocks)continue;for(const k in seen)seen[k]+=Array.isArray(plan[k])?plan[k].length:plan[k]?1:0;
  if(seed>6||!(plan.avenue||plan.circus||plan.superblocks.length))continue;
  const mesh=new Mesh(250000),land=new Landscape(mesh,game),trees=[];const leafy=land.leafy;land.leafy=function(x,z,...a){trees.push([x,z]);return leafy.call(this,x,z,...a);};land.build();
  const inside=trees.filter(([x,z])=>land.inWay(x,z,-1)&&!(plan.circus&&Math.hypot(x-plan.circus.x,z-plan.circus.z)<plan.circus.r*.5));
  assert.equal(inside.length,0,`${district} ${seed}: trees on the road ${JSON.stringify(inside.slice(0,3))}`);
  // The carriageway lies where the engine reports a street.
  for(let i=1;i<40;i++){if(!plan.avenue)break;const {from,to}=plan.avenue,x=from.x+(to.x-from.x)*i/40,z=from.z+(to.z-from.z)*i/40;assert(land.inWay(x,z),`${district} ${seed}`);if(!plan.circus)assert.equal(game.place({type:'ground',x,y:0,z}).ground,'street');}
  const life=new window.GorillaCity3D.parts.StreetLife(game);for(let t=0;t<40;t++){life.update(t*900,false);for(const a of life.actors){if(!['car','taxi','van','bus'].includes(a.kind))continue;const [x,,z]=a.pose;for(const b of plan.superblocks)assert(!(x>b.x&&x<b.x+b.width&&z>b.z&&z<b.z+b.depth),`${district} ${seed}: ${a.kind} drives through a double block`);if(plan.circus)assert(Math.hypot(x-plan.circus.x,z-plan.circus.z)>plan.circus.r*.6,`${district} ${seed}: ${a.kind} crosses the island`);}}
 }
 for(const [k,n] of Object.entries(seen))assert(n>0,`${k} never occurs`);
});

test('Houses next to each other differ in design, coat and sign, also when one of them falls',()=>{
 for(const district of DISTRICTS){
  const game=lab.game(district,31),looks=game.buildings.map(b=>{const m=new BuildingModel(new Mesh(9000),b,game,[]);return {b,style:m.style,design:m.design.name,wall:m.wall.map(v=>Math.round(v*255)).join()};});let pairs=0,same=0;
  looks.forEach((p,i)=>looks.forEach((q,j)=>{if(j<=i||p.b.landmark||q.b.landmark||p.style!==q.style)return;const d=Math.hypot(p.b.x+p.b.width/2-q.b.x-q.b.width/2,p.b.z+p.b.depth/2-q.b.z-q.b.depth/2);if(d>110)return;pairs++;same+=p.design===q.design&&p.wall===q.wall;}));
  assert.equal(same,0,`${district}: ${same} of ${pairs} neighbours look alike`);
  const some=looks.find(o=>!o.b.landmark),copy=new BuildingModel(new Mesh(9000),{...some.b,falling:true,level:0},game,[]);assert.equal(copy.design.name,some.design,`${district}: a falling house keeps its face`);
 }
});
test('A wound shows storeys instead of black: plates, partitions and bars, hardly any soot on the rooms',()=>{
 // A low broad house: a tall one falls over after such a hit.
 const game=lab.game('downtown'),b=game.buildings.find(q=>q.player===undefined&&!q.landmark&&!q.portal&&q.ny>8&&q.ny<14&&q.nx>7),build=()=>{const model=new BuildingModel(new Mesh(9000),b,game,[]);return {model,m:model.build()};};
 game.blast(b.x+b.width/2,Math.round(b.ny*.6)*8+4,b.z+b.depth,16);const {m}=build(),again=build().m;assert.equal(m.count,again.count);assert.ok(finite(m));
 let rooms=0,dark=0,front=0;for(let i=0;i<m.count;i++){const mat=m.u8[i*STRIDE+24],soot=m.u8[i*STRIDE+26];if(mat===MAT.interior){rooms++;if(soot>70)dark++;}else if(mat>=MAT.facade&&soot>120)front++;}
 assert.ok(rooms>60,`${rooms} corners of rooms`);assert.equal(dark,0,'rooms stay readable');assert.ok(front>0,'the front around the wound is sooty');
 let plates=0;const spy=new BuildingModel(new Mesh(9000),b,game,[]),shard=spy.m.shard;spy.fray();spy.m.shard=function(...a){plates++;return shard.apply(this,a);};spy.plates();assert.ok(plates>3,`${plates} plates`);
 // Nothing in the hole reaches far enough to look like something a banana would hit.
 spy.m.clear();spy.plates();const walls=[];for(let y=0;y<b.ny;y++)for(let z=0;z<b.nz;z++)for(let x=0;x<b.nx;x++)if(spy.solid(x,y,z)&&spy.torn(x,y,z))walls.push([b.x+x*8,y*8,b.z+z*8]);
 for(let i=0;i<spy.m.count;i++){const p=[0,1,2].map(k=>spy.m.f32[i*7+k]),far=Math.min(...walls.map(c=>Math.hypot(...p.map((v,k)=>Math.max(0,c[k]-v,v-c[k]-8)))));assert.ok(far<8,`a plate reaches ${far.toFixed(1)} into the hole`);}
});
test('A tower never parts along a straight cut: rooms are missing on both sides of every crack, always the same ones',()=>{
 const {city}=lab.renderer(window),game=lab.game('downtown',8);let t=0;const draw=()=>city.draw(game,t+=16,lab.AIM,false);draw();tower(game);draw();
 const q=city.towers[0].q,b=game.buildings[q.building],level=Math.round(q.pivot.y/8),none=new Set(),cuts=[level,level+3],out=city.bites(b,none,cuts,q.id);assert.ok(out.size>4&&out.size<=130,`${out.size} rooms`);assert.deepEqual([...city.bites(b,none,cuts,q.id)],[...out]);
 const rows=[...out].map(i=>Math.floor(i/(b.nx*b.nz)));assert.ok(rows.includes(level+2)&&rows.includes(level+3),'above and below the crack');assert.ok(!rows.some(y=>y<level),'only the falling part');
 const edge=new Set();for(let x=0;x<b.nx;x++)edge.add(out.has(x+b.nx*(b.nz-1+b.nz*(level+3))));assert.equal(edge.size,2,'the edge has teeth and gaps');
});
test('One city through the whole match: a new round and any hour of the day build no ground and only houses that changed',()=>{
 const {city}=lab.renderer(window),game=lab.game('downtown',8);let t=0,ground=0,houses=0;const draw=(ms=60)=>city.draw(game,t+=ms,lab.AIM,false),G=city.buildGround,M=city.modelBuilding;draw();draw();
 city.buildGround=function(...a){ground++;return G.apply(this,a);};city.modelBuilding=function(...a){houses++;return M.apply(this,a);};
 tower(game);draw();const q=game.topples[0];q.age=q.duration+3;q.landed=true;draw();assert.ok(city.closures.gates.length>0||city.closures.areas.length>0,'closed while the round lasts');houses=0;
 // The next round as the engine starts it in the same city.
 game.round++;game.revision++;game.topples=game.topples.map(o=>({...o,cells:[],landed:true}));game.chronicle=[{round:game.round,throws:[],topples:[]}];draw();for(let i=0;i<20&&city.waiting;i++)draw();
 assert.equal(ground,0);assert.ok(houses<=12,`${houses} houses modelled anew`);assert.equal(city.closures.gates.length,0,'the street is open again');assert.ok(city.towers[0].cleared&&city.buffers.debris.count>0,'rubble remains');
 for(const s of city.land.layout.streets)for(let i=0;i<8;i++){const x=s.x1+s.ux*s.length*(i+.5)/8,z=s.z1+s.uz*s.length*(i+.5)/8,to=city.aside(x,z,.2);if(to)assert.ok(Math.hypot(to[0]-x,to[1]-z)>=s.road/2-3,'the carriageway is clear');}
 houses=0;const lights=[];for(const h of [12,17,19.2,21,25]){city.showHour=h;draw();}for(let h=12;h<=26;h+=.05){city.showHour=h;city.observeLight(game);lights.push(city.light);}
 assert.equal(ground+houses,0,'time costs no meshes');assert.equal(game.dayHour===26,false);
 for(let i=1;i<lights.length;i++)for(const key of ['ambient','direct','fog','sky'])for(let k=0;k<3;k++)assert.ok(Math.abs(lights[i][key][k]-lights[i-1][key][k])<.08,`${key} jumps at ${12+i/20}`);
 city.showHour=null;city.showWeather={from:'clear',to:'rain',k:.5};draw();assert.ok(city.light.weather.rain>.4&&city.light.weather.rain<.6);city.showWeather=null;draw();assert.equal(city.light.weather.rain,view.daylight(game).weather.rain);
});
test('Towers of the five quarters are of different kinds, chimneys have a flue and no windows',()=>{
 const kinds={};for(const district of DISTRICTS){kinds[district]=new Set();{const game=lab.game(district,8);game.buildings.forEach(b=>{if(b.style!=='tower'||b.landmark)return;const model=new BuildingModel(new Mesh(900),b,game,[]);kinds[district].add(model.design.name);if(b.form==='chimney'&&b.ny>8){assert.equal(model.design.name,'stack');assert.equal(model.design.body,'blank');}});}}
 assert.ok(!kinds.industrial.has('curtain')&&!kinds.oldtown.has('curtain'),JSON.stringify(Object.fromEntries(Object.entries(kinds).map(([k,v])=>[k,[...v]]))));
});
test('Searchlights rest on the place they are given and burn only by night',()=>{
 const {city}=lab.renderer(window),game=lab.game('downtown',8);game.setDayHour(23);city.draw(game,16,lab.AIM,false);city.draw(game,32,lab.AIM,false);const beams=[],batch={beam:(a,b,w)=>{if(w===2)beams.push([a,b])},puff(){},flat(){}},view={eye:[0,300,600]},goal=[game.gorillas[0].x,game.gorillas[0].y+12,game.gorillas[0].z];
 city.searchlights=goal;city.searchBeams(batch,game,view,true);assert.equal(beams.length,6);for(const [a,b] of beams.slice(0,4)){const d=b.map((v,i)=>v-a[i]),l=Math.hypot(...d),k=goal.reduce((n,v,i)=>n+(v-a[i])*d[i],0)/l/l,miss=Math.hypot(...goal.map((v,i)=>a[i]+d[i]*k-v));assert.ok(miss<14,`${miss.toFixed(1)} beside it`);}
 beams.length=0;city.showHour=13;city.draw(game,48,lab.AIM,false);city.searchBeams(batch,game,view,true);assert.equal(beams.length,0);
});

test('A reload keeps the dark blocks of this round and the fall under way',()=>{
 const game=lab.game('downtown',8);game.craters=Array.from({length:6},(_,i)=>({x:i*40,y:20,z:0,radius:14}));game.chronicle.at(-1).craters=4;
 const first=lab.renderer(window).city;first.draw(game,16,lab.AIM,false);assert.equal(first.oldCraters,4);
 tower(game,1);assert.ok(game.topples.length);game.aim={falls:0};const fresh=lab.renderer(window).city;fresh.draw(game,16,lab.AIM,false);assert.equal(fresh.cleared,0,'still falling');
 game.aim=null;const later=lab.renderer(window).city;later.draw(game,16,lab.AIM,false);assert.equal(later.cleared,game.topples.length,'fell in an earlier round');
});
test('A house is built anew when a wind sign comes to its roof or leaves it',()=>{
 const {city}=lab.renderer(),game=lab.game('downtown',8);let t=0;city.draw(game,t+=60,lab.AIM,false);
 const signs=city.windSites.filter(s=>s.y>1);assert.ok(signs.length);
 for(const s of signs){const i=game.buildings.findIndex(b=>s.x>=b.x&&s.x<=b.x+b.width&&s.z>=b.z&&s.z<=b.z+b.depth),b=game.buildings[i],all=city.windSites,key=city.buildingKey(game,b,i);city.windSites=all.filter(o=>o!==s);assert.notEqual(city.buildingKey(game,b,i),key);city.windSites=all;}
});
