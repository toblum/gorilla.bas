const test = require('node:test');
const assert = require('node:assert/strict');
const { Game3D, launchVector, pointAt, SUN, sunPosition, CELL, occupied } = require('../engine3d.js');
const random = (seed = 42) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
const make = options => new Game3D(options, random());
const run = (g, fps = 60) => { for (let i = 0; i < fps * 70 && g.phase === 'flying'; i++) g.update(1 / fps); return g; };
function clear(g) { g.turns = [1, 1]; g.buildings = []; g.props = []; g.wind = 0; g.windZ = 0; g.gorillas = [{ x: -200, y: 80, z: -70, alive: true }, { x: 200, y: 80, z: 70, alive: true }]; }
function block(x,y,z,nx=1,ny=20,nz=8) { return {x,z,nx,ny,nz,width:nx*CELL,height:ny*CELL,depth:nz*CELL,color:0,seed:1,style:'office',removed0:[],removed:new Set()}; }
// Bearing toward the opponent is zero, so a street axis has to be converted for the thrower.
const toward=(g,degrees,player=g.turn)=>((degrees-g.opponentHeading(player)*180/Math.PI+540)%360+360)%360-180;

test('100 spatial cities vary their districts, starting roofs and plots without overlaps', () => {
  const g=new Game3D({newCities:true},random(5)),districts=new Set(),starts=new Set(),styles=new Set(),layouts=new Set();let previous='';
  for (let round=0;round<100;round++) {
    if(round)g.newRound();
    assert.equal(g.plots.length,80);assert.ok(g.plots.filter(p=>p.kind==='park').length>=2);assert.equal(g.plots.filter(p=>p.kind==='landmark').length,1);
    assert.notEqual(g.district.id,previous);previous=g.district.id;districts.add(previous);
    const [a,b]=g.gorillas,distance=Math.hypot(a.x-b.x,a.z-b.z);
    assert.ok(a.x<b.x&&distance>=370&&distance<=710,'distance '+distance);starts.add([a.x,a.z,b.x,b.z].join());
    for(const o of g.gorillas){assert.ok(g.terrainAt(o.x,o.y-.1,o.z));assert.equal(g.supportHeight(o),o.y);assert.ok(o.y>=72&&o.y<=160);}
    const rows=[...new Set(g.plots.map(p=>p.z))].sort((x,y)=>x-y);assert.equal(rows.length,8);layouts.add(g.layout);
    for(let i=1;i<8;i++)assert.ok([94,118,130,158].includes(rows[i]-rows[i-1]));
    for(const z of rows){const row=g.plots.filter(p=>p.z===z).map(p=>p.x).sort((x,y)=>x-y);assert.equal(row.length,10);for(let i=1;i<10;i++)assert.ok([94,118,130,158].includes(row[i]-row[i-1]));}
    assert.equal(g.plots.some(p=>p.kind==='water'),g.layout==='canal');assert.equal(g.bridges.length>0,g.layout==='canal');assert.equal(Boolean(g.park),g.layout==='ring');
    if(g.layout==='boulevard')assert.ok(g.streets.some(s=>s.width===86));
    if(g.layout==='staggered')assert.ok(new Set(g.plots.map(p=>p.x)).size===20);
    // Roads never cross a plot, except on the marked bridges over a canal.
    for(const s of g.streets){assert.ok(s.x1===s.x2||s.z1===s.z2);const half=s.width/2-.5,x0=Math.min(s.x1,s.x2)-(s.x1===s.x2?half:0),x1=Math.max(s.x1,s.x2)+(s.x1===s.x2?half:0),z0=Math.min(s.z1,s.z2)-(s.z1===s.z2?half:0),z1=Math.max(s.z1,s.z2)+(s.z1===s.z2?half:0);
      for(const p of g.plots)assert.ok(x1<=p.x||x0>=p.x+72||z1<=p.z||z0>=p.z+72,'street on a plot: '+g.layout);}
    const used=new Set();
    for(const [i,o] of g.buildings.entries()){
      // A house has a plot of its own, only a superblock takes exactly two.
      const block=g.plan.superblocks.find(b=>b.building===i),plots=g.plots.filter(p=>o.x<p.x+72&&o.z<p.z+72&&o.x+o.width>p.x&&o.z+o.depth>p.z);
      assert.equal(plots.length,block?2:1);assert.ok(o.x>=Math.min(...plots.map(p=>p.x))&&o.z>=Math.min(...plots.map(p=>p.z))&&o.x+o.width<=Math.max(...plots.map(p=>p.x))+72&&o.z+o.depth<=Math.max(...plots.map(p=>p.z))+72);
      for(const plot of plots){assert.ok(['building','landmark'].includes(plot.kind));assert.ok(!used.has(plot));used.add(plot);}
      assert.ok(o.ny<=32);styles.add(o.style);assert.ok(o.removed0.every(c=>o.removed.has(c))&&o.removed0.length===o.removed.size);
      g.settle(i);
    }
    assert.equal(g.collapses.length,0,'An undamaged city stands');
    for(const c of g.props.filter(p=>p.type==='crane'))for(let a=0;a<36;a++)for(let d=8;d<=c.jib;d+=8){const x=c.x+Math.cos(a*Math.PI/18)*d,z=c.z+Math.sin(a*Math.PI/18)*d;assert.equal(g.terrainAt(x,c.h,z),0,'A turning jib clears every roof');assert.equal(g.gorillaAt(x,c.h,z),null);}
    for(const p of g.props)if(p.building!==undefined)assert.ok(g.terrainAt(p.x,p.y-.5,p.z),p.type+' stands on a roof');
  }
  assert.equal(districts.size,5);assert.equal(layouts.size,5);assert.equal(styles.size,6);assert.ok(starts.size>75);
});
test('Elevation and azimuth preserve speed and mirror consistently for both players', () => {
  for(const a of [0,45,90,180,270,360])for(const d of [-180,-90,0,45,90,180]){
    const p=launchVector(0,a,80,d),q=launchVector(1,a,80,d);
    assert.ok(Math.abs(Math.hypot(p.vx,p.vy,p.vz)-80)<1e-8);assert.ok(Math.abs(p.vx+q.vx)<1e-8);assert.ok(Math.abs(p.vz+q.vz)<1e-8);assert.equal(p.vy,q.vy);
  }
  assert.ok(launchVector(0,0,80,90).vz>79);assert.ok(launchVector(0,0,80,-90).vz< -79);
});
test('Ballistics apply gravity vertically and independent wind along both street axes', () => {
  const s={startX:0,startY:100,startZ:0,vx:30,vy:40,vz:20};
  assert.deepEqual(pointAt(s,2,10,10,-5),{x:80,y:175,z:47.5});
});
test('A fast projectile cannot tunnel through a thin wall at different frame rates', () => {
  const impacts=[20,60,144].map(fps=>{
    const g=make();clear(g);g.buildings=[block(-100,0,-100)];g.fire(0,360,toward(g,0));run(g,fps);assert.equal(g.impact.type,'building');assert.ok(g.buildings[0].removed.size>0);return g.impact;
  });
  for(const hit of impacts){assert.equal(hit.x,impacts[0].x);assert.equal(hit.y,impacts[0].y);assert.ok(Math.abs(hit.z+70)<.02);}
});
test('Depth separates a clean miss from a direct hit for either player', () => {
  for(const player of [0,1]){
    const g=make();clear(g);g.turn=player;g.turns[1-player]=2;
    g.fire(0,360,0);run(g);assert.equal(g.impact.type,'gorilla');assert.equal(g.impact.player,1-player);assert.equal(g.scores[player],1);assert.equal(g.winReason,'hit');
    const wrong=make();clear(wrong);wrong.turn=player;wrong.fire(0,360,19);run(wrong);assert.deepEqual(wrong.scores,[0,0]);
  }
});
test('Spherical destruction opens a traversable volume and leaves neighboring voxels intact', () => {
  const g=make();clear(g);const b=block(-20,0,-20,8,12,8);g.buildings=[b];
  assert.ok(g.terrainAt(0,40,0));g.destroy(0,40,0,15);assert.equal(g.terrainAt(0,40,0),0);assert.ok(g.terrainAt(35,40,35));
  for(let y=0;y<b.ny;y++)for(let z=0;z<b.nz;z++)for(let x=0;x<b.nx;x++)assert.equal(Boolean(g.terrainAt(b.x+(x+.5)*CELL,(y+.5)*CELL,b.z+(z+.5)*CELL)),occupied(b,x,y,z));
});
test('Low-power and returning vertical shots can hit the thrower and score only once', () => {
  for(const power of [0,1,30]){
    const g=make({target:2});g.wind=g.windZ=0;g.props=[];g.fire(90,power,0);run(g);assert.equal(g.impact.type,'gorilla');assert.equal(g.impact.player,0);assert.equal(g.winReason,'self');assert.deepEqual(g.scores,[0,1]);
    assert.equal(g.fire(45,65,0),false);g.update(1);g.update(3);assert.equal(g.phase,'roundOver');assert.equal(g.turn,1);assert.deepEqual(g.scores,[0,1]);
    g.continue();assert.equal(g.round,2);assert.equal(g.turn,1);assert.deepEqual(g.scores,[0,1]);
  }
});
test('Misses leave the city and alternate once; ground contact ends a shot', () => {
  const g=make();clear(g);g.fire(90,30,90);g.gorillas.forEach(a=>a.alive=false);run(g);assert.equal(g.impact.type,'ground');assert.ok(g.impact.y<=0);
  const sea=make();clear(sea);sea.gorillas[0].z=430;sea.fire(45,45,toward(sea,90));run(sea);assert.equal(sea.impact.type,'water');assert.equal(sea.craters.length,0);assert.equal(sea.events.at(-1).type,'water');
  const miss=make();clear(miss);miss.fire(30,360,toward(miss,-90));run(miss);assert.equal(miss.lastEvent,'miss');assert.equal(miss.phase,'aiming');assert.equal(miss.turn,1);assert.deepEqual(miss.scores,[0,0]);
});
test('The sun charges in 3D space without changing velocity and increases crater size', () => {
  const g=make();clear(g);g.weather='clear';g.dayHour=12;g.gorillas[0]={x:sunPosition(g).x,y:sunPosition(g).y-65,z:sunPosition(g).z,alive:true};g.fire(90,40,0);
  for(let i=0;i<400&&!g.shot?.charged;i++)g.update(1/60);
  assert.equal(g.shot.charged,true);assert.ok(Math.abs(g.shot.vy-40)<1e-8);assert.equal(g.events.at(-1).type,'sun');
  const copy=make();assert.ok(copy.restore(g.snapshot()));copy.shot.charged=false;
  const moved=make();assert.ok(moved.restore(g.snapshot()));moved.setDayHour(6);const frozen=moved.shot.sun;moved.update(.01);assert.deepEqual(moved.shot.sun,frozen,'The clock does not move the sun of a flying banana');
  const hit={type:'building',x:0,y:80,z:0};g.collide(hit);copy.collide(hit);assert.ok(Math.abs(g.impact.radius-copy.impact.radius*1.6)<1e-8);
});
test('Spatial session resumes damage, rules, azimuth, wind and an in-flight shot exactly', () => {
  const g=make({names:['Ada','Ben'],gravity:1.6,target:7,aimAssist:true});
  const b=g.buildings[4];g.destroy(b.x+10,40,b.z+10,18);g.lastShots[1]={angle:42,power:90,direction:-19,type:'normal'};g.fire(80,100,12);g.update(.03);
  const restored=make();assert.ok(restored.restore(JSON.parse(JSON.stringify(g.snapshot()))));assert.deepEqual(restored.snapshot(),g.snapshot());
  for(let i=0;i<600;i++){g.update(1/60);restored.update(1/60);}assert.deepEqual(restored.snapshot(),g.snapshot());
});
test('Match ending and a restored celebration retain shared scoring rules', () => {
  const g=make({target:1});g.fire(0,0,0);g.update(1);
  const restored=make();assert.ok(restored.restore(g.snapshot()));restored.update(3);assert.equal(restored.phase,'matchOver');assert.equal(restored.winner,1);assert.equal(restored.fire(45,65,0),false);
  restored.reset();assert.equal(restored.mode,'3d');assert.deepEqual(restored.scores,[0,0]);assert.equal(restored.options.target,1);
});
test('Reject invalid spatial inputs and incomplete or incompatible snapshots', () => {
  const g=make();for(const args of [[45,65,181],[45,65,-181],[NaN,65,0],[45,Infinity,0],[45,65,NaN],[-1,65,0],[45,361,0]])assert.equal(g.fire(...args),false);
  assert.equal(g.restore({version:1}),false);assert.equal(g.restore({version:5,mode:'3d',phase:'aiming'}),false);
  const s=g.snapshot();s.buildings[0].removed=[Infinity];assert.equal(g.restore(s),false);
  for(const spoil of [s=>{s.version=7},s=>{s.jumps=[1]},s=>{s.landscape='moon'},s=>{s.draw=null},s=>{s.lastChance={player:3}},s=>{s.gorillas[0].leap={}},s=>{s.phase='jumping'},s=>{s.topples=[{id:1}]},s=>{s.streets=null},s=>{s.stats=[]},s=>{s.buildings[0].wear=[]},s=>{s.layout='maze'},s=>{s.scenario={}},s=>{s.gorillas[0].push={}},s=>{s.props=[{type:'crane'}]},s=>{s.ammo=[{}]},s=>{s.events=null},s=>{s.phase='flying'},s=>{s.phase='impact'},s=>{s.district={id:'moon',name:'x'}},s=>{s.plots.pop()},s=>{s.history=[1,2]}]){const bad=g.snapshot();spoil(bad);assert.equal(g.restore(bad),false);}
  assert.ok(g.restore(g.snapshot()));
});

test('Gorillas turn toward the actual throw and rotate their collision volume with the body', () => {
  const { facingHeading } = require('../engine3d.js');
  const g=make();clear(g);const a=g.gorillas[0];
  a.heading=0;assert.equal(g.collisionAt(a.x+12,a.y+12,a.z),null);
  a.heading=Math.PI/2;assert.equal(g.collisionAt(a.x+12,a.y+12,a.z)?.player,0);
  for(const player of [0,1])for(const angle of [0,45,110,230,270])for(const direction of [-90,0,80]){
    const h=facingHeading(player,angle,direction),v=launchVector(player,angle,80,direction);
    if(Math.hypot(v.vx,v.vz)>.0001)assert.ok(Math.cos(h)*v.vx+Math.sin(h)*v.vz>0,'Actor faces along the horizontal launch vector');
    const real=g.throwHeading(player,angle,direction),w=g.launchVelocity(player,angle,80,direction);
    if(Math.hypot(w.vx,w.vz)>.0001)assert.ok(Math.cos(real)*w.vx+Math.sin(real)*w.vz>.999*Math.hypot(w.vx,w.vz),'Map heading is the real flight direction');
  }
  g.setAim(45,35);assert.ok(Math.abs(a.heading-g.opponentHeading(0)-35*Math.PI/180)<1e-8);
  g.fire(45,80,-25);const heading=a.heading;g.setAim(45,90);assert.equal(a.heading,heading,'Heading is fixed during flight');
  const saved=make();saved.setAim(50,-27);const restored=make();assert.ok(restored.restore(saved.snapshot()));assert.equal(restored.gorillas[0].heading,saved.gorillas[0].heading);
});
test('Zero degrees faces the opponent, positive turns right, and the perimeter surrounds both roofs', () => {
  const { cityBounds }=require('../engine3d.js');const g=make();
  for(let round=0;round<20;round++){
    const bounds=cityBounds(g);
    for(let player=0;player<2;player++){
      const a=g.gorillas[player],b=g.gorillas[1-player];
      assert.ok(a.x-bounds.left>=72&&bounds.right-a.x>=72&&a.z-bounds.back>=72&&bounds.front-a.z>=72);
      assert.equal(g.defaultDirection(player),0);
      const v=g.launchVelocity(player,0,1,0),target=Math.atan2(b.z-a.z,b.x-a.x);
      assert.ok(Math.cos(target)*v.vx+Math.sin(target)*v.vz>1-1e-9);
      // Right of a heading (x,z) is (-z,x) when Y points up.
      const right=g.launchVelocity(player,0,1,30);assert.ok(right.vx*-v.vz+right.vz*v.vx>.49);
    }
    g.newRound();
  }
});
test('Wind markers avoid gorilla roofs and keep a marker between both gorillas', () => {
  const { windsockSites,windPose,cityBounds }=require('../engine3d.js');const g=make(),sites=windsockSites(g);
  assert.equal(sites.length,4);
  const check=game=>{
    const roofSites=windsockSites(game).slice(0,2),minX=Math.min(...game.gorillas.map(p=>p.x)),maxX=Math.max(...game.gorillas.map(p=>p.x));
    assert.ok(roofSites.some(s=>s.x>minX&&s.x<maxX));
    for(const site of roofSites){const building=game.buildings.find(b=>site.x>=b.x&&site.x<=b.x+b.width&&site.z>=b.z&&site.z<=b.z+b.depth);
      assert.ok(building);assert.equal(building.player,undefined);assert.ok(game.terrainAt(site.x,site.y-.1,site.z));}
  };
  check(g);
  for(const s of sites.slice(0,2))assert.ok(g.terrainAt(s.x,s.y-.1,s.z));
  for(const s of sites.slice(2)){assert.ok(s.z>cityBounds(g).shore);assert.equal(s.scale,1);}
  assert.ok(sites[3].x-sites[2].x>300);
  for(const s of sites.slice(0,2))assert.equal(s.scale,.9);
  const roof=sites[0];g.destroy(roof.x,roof.y,roof.z,28);check(g);
  for(let i=0;i<100;i++){g.newRound();check(g);}
  assert.deepEqual(windPose(0,0),{x:0,z:0,extension:0,speed:0});
  const p=windPose(-3,4);assert.equal(p.x,-.6);assert.equal(p.z,.8);assert.ok(windPose(-12,8).extension>p.extension);
});

/* ---------- Determinism ---------- */
const finish=(g,fps)=>{let guard=0;while(['flying','impact'].includes(g.phase)&&guard++<fps*200)g.update(1/fps);assert.ok(guard<fps*200);return g;};
const outcome=g=>JSON.stringify({history:g.history,craters:g.craters,removed:g.buildings.map(b=>[...b.removed]),gorillas:g.gorillas.map(({fall,...a})=>a),props:g.props,ammo:g.ammo,scores:g.scores,topples:g.topples.map(({age,cells,...t})=>t),stats:g.stats,strength:g.buildings.map(b=>b.strength),reason:g.winReason,winner:g.winner,turn:g.turn});
test('Every throw ends bit for bit the same at 4, 20, 60 and 165 Hz', () => {
  const next=random(77);
  for(let round=0;round<14;round++){
    const start=new Game3D({},random(round+1));start.turn=round%2;
    const type=['normal','heavy','split','bouncer'][round%4],angle=30+Math.floor(next()*45),exact=start.solve(start.turn,angle,{type})||{power:70,direction:0};
    const power=Math.round(exact.power+next()*8-4),direction=Math.round(exact.direction+next()*8-4),saved=start.snapshot();
    const [first,...others]=[4,20,60,165].map(fps=>{const g=make();assert.ok(g.restore(saved));assert.ok(g.fire(angle,power,direction,type));return outcome(finish(g,fps));});
    for(const other of others)assert.equal(other,first);
  }
});
test('Regression: player 2 between roofs of 128 and 136 m scores alike at every frame rate', () => {
  // Used to hit at 60 Hz and miss at 144 Hz.
  const results=[20,60,144,165].map(fps=>{
    const g=make();clear(g);g.gorillas[0]={x:-234,y:128,z:-40,alive:true};g.gorillas[1]={x:236,y:136,z:54,alive:true};
    g.buildings=[block(-266,0,-72,8,16,8),block(204,0,22,8,17,8)];g.wind=-7;g.windZ=4;g.turn=1;
    // The old 19 degrees counted from the street axis.
    g.fire(45,57,toward(g,180+19));finish(g,fps);return JSON.stringify([g.history[1],g.scores]);
  });
  assert.equal(new Set(results).size,1);
});
test('Predictions use the same flight as real throws', () => {
  for(let seed=0;seed<8;seed++){
    const g=new Game3D({},random(seed)),s=g.solve(0,55),power=Math.round(s.power),direction=Math.round(s.direction);
    const predicted=g.simulate(55,power,direction);g.fire(55,power,direction);run(g);
    if(predicted.type==='out')assert.equal(g.lastEvent,'miss');else for(const key of ['type','x','y','z'])assert.equal(g.impact[key],predicted[key]);
  }
});
test('Snapshot in mid-flight continues identically, also after a split and during a fall', () => {
  const same=(g,ticks)=>{
    const copy=make();assert.ok(copy.restore(JSON.parse(JSON.stringify(g.snapshot()))));assert.deepEqual(copy.snapshot(),g.snapshot());
    for(let i=0;i<ticks;i++){g.update(1/60);copy.update(1/60);}assert.deepEqual(copy.snapshot(),g.snapshot());return g;
  };
  const g=make();g.buildings=[];g.props=[];const s=g.solve(0,60);g.fire(60,Math.round(s.power),Math.round(s.direction)+3,'split');g.update(.05);same(g,3);
  for(let i=0;i<600&&g.shots.length<3;i++)g.update(1/60);assert.equal(g.shots.length,3);assert.equal(g.shot,g.shots[0]);same(g,2000);assert.notEqual(g.phase,'flying');
  const f=make(),b=f.buildings.find(b=>b.player===1);for(let y=1;y<4;y++)for(let i=0;i<b.nx*b.nz;i++)b.removed.add(i+y*b.nx*b.nz);
  f.fire(90,30,90);f.gorillas[0].alive=false;f.blast(b.x,8,b.z,12);f.update(.1);assert.ok(f.gorillas[1].fall);same(f,600);
});
