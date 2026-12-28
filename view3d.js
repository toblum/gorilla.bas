/* Presentation state only: independent of scoring, physics updates and WebGL. */
(function(root) {
  'use strict';
  const spatial=typeof module!=='undefined'&&module.exports?require('./engine3d.js'):root.Gorillas3D;
  const rocket=typeof module!=='undefined'&&module.exports?require('./rocket3d.js'):root.GorillaRocket3D;
  const copy=value=>JSON.parse(JSON.stringify(value));
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  const angleDelta=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
  const smoothstep=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
  // How each kind of weather changes light and visibility. Purely optical.
  const weathers={
    clear:{direct:1,ambient:1,cloud:.36,haze:1,mist:0,wet:0,rain:0,snow:0,flakes:0,grey:0},
    cloudy:{direct:.55,ambient:1.05,cloud:.74,haze:.86,mist:0,wet:0,rain:0,snow:0,flakes:0,grey:.35},
    rain:{direct:.28,ambient:.94,cloud:.96,haze:.70,mist:.0005,wet:1,rain:1,snow:0,flakes:0,grey:.72},
    fog:{direct:.45,ambient:.90,cloud:.62,haze:.66,mist:.0026,wet:.25,rain:0,snow:0,flakes:0,grey:.62},
    snow:{direct:.78,ambient:.98,cloud:.70,haze:.80,mist:.00055,wet:0,rain:0,snow:1,flakes:1,grey:.42},
    // The same winter under an open sky, for the flight to the moon.
    frost:{direct:1,ambient:1,cloud:.30,haze:1,mist:0,wet:0,rain:0,snow:1,flakes:0,grey:0},
    storm:{direct:.20,ambient:.80,cloud:1,haze:.64,mist:.0007,wet:1,rain:1,snow:0,flakes:0,grey:.86,bolts:1},
    // The air itself turns to sand: dust drives past, the sky goes ochre.
    sand:{direct:.52,ambient:1,cloud:.42,haze:.60,mist:.0021,wet:0,rain:0,snow:0,flakes:0,grey:.12,dust:1}
  };
  const country=(typeof module!=='undefined'&&module.exports?require('./lands3d.js'):root.GorillaLands3D)||{},climates=country.climates||{},lands=country.lands||{};
  function daylight(game) {
    const sun=spatial.sunPosition(game),bounds=spatial.cityBounds(game),z=(bounds.back+bounds.front)/2;
    const climate=climates[game.landscape],base=weathers[game.weather]||weathers.clear,weather=climate?{...base,mist:base.mist+(climate.mist||0),...(climate.snow&&{snow:1})}:base;
    const night=clamp(-sun.y/200,0,1),sunlight=clamp(sun.y/110,0,1);
    // The moon stands opposite the sun; both fade out while they swap at the horizon.
    const moonlight=clamp((-sun.y-25)/180,0,1);
    const direction=sun.y>0?[sun.x,sun.y,sun.z-z]:[-sun.x,-sun.y+60,(z-sun.z)*.8],length=Math.hypot(...direction);
    const warmth=clamp(Math.abs(sun.hour-12)/6.5,0,1),artificial=clamp((warmth-.55)/.3,0,1);
    const overnight=sun.hour<12?sun.hour+24:sun.hour;
    const sleeping=smoothstep((overnight-22)/4)*(1-smoothstep((overnight-28)/2));
    // Air of a climate and of a sandstorm; both fade with the daylight that shows them.
    const air=(c,to,k)=>to?c.map((n,i)=>n+(to[i]-n)*k*(1-night*.8)):c,times=(c,k)=>k?c.map((n,i)=>n*(1+(k[i]-1)*(1-night))):c,dust=weather.dust||0;
    const mix=(a,b)=>a.map((n,i)=>n+(b[i]-n)*warmth*warmth);
    const darken=(color,nightColor)=>color.map((n,i)=>n+(nightColor[i]-n)*night);
    const grey=color=>{const l=color[0]*.3+color[1]*.55+color[2]*.15,to=[l*.93,l*.97,l];return color.map((n,i)=>clamp(n+(to[i]-n)*weather.grey,0,1));};
    return {sun,direction:direction.map(v=>v/length),
      ambient:air(times(grey(darken(mix([.67,.70,.75],[.60,.54,.60]),[.245,.29,.43]).map(v=>v*weather.ambient)),climate?.ambient),dust&&[.82,.66,.46],.45),
      direct:sun.y>0?times(mix([.55,.50,.40],[.62,.37,.19]).map(v=>v*sunlight*weather.direct),climate?.direct):[.12,.155,.25].map(v=>v*moonlight*weather.direct),
      artificial,night,sunlight,moonlight,weather,
      fog:air(air(grey(darken(mix([.72,.82,.85],[.89,.62,.47]),[.075,.11,.20])),climate?.fog,climate?.haze*(1-warmth*.6)),dust&&[.84,.63,.38],.86),
      sky:air(grey(darken(mix([.33,.58,.77],[.30,.33,.52]),[.02,.035,.09])),dust&&[.76,.58,.38],.80),water:lands[game.landscape]?.water||null,
      windowRate:(.07+.51*Math.max(artificial,weather.rain*.45))*(1-.8*sleeping),seed:(game.plots[0]?.seed||0)%997,
      label:sun.y<=0?'Nacht':sun.hour<7?'Morgengrauen':sun.hour<11?'Vormittag':sun.hour<14?'Mittag':sun.hour<17?'Nachmittag':'Sonnenuntergang'};
  }
  /* Streets come from the engine as centre lines with the full width between two rows of plots. Everything that
     moves or is painted on asphalt works on this network, so any ground plan is fine. */
  const PLOT=72,KERB=3;
  function gapsBetweenPlots(game) {
    const {left,right,back,front}=spatial.cityBounds(game),unique=key=>[...new Set(game.plots.map(p=>p[key]))].sort((a,b)=>a-b);
    const out=[],gaps=(list,add)=>list.slice(0,-1).forEach((n,i)=>{const width=list[i+1]-n-PLOT;if(width>0)add(n+PLOT+width/2,width);});
    gaps(unique('x'),(x,width)=>out.push({x1:x,z1:back,x2:x,z2:front,width}));
    gaps(unique('z'),(z,width)=>out.push({x1:left,z1:z,x2:right,z2:z,width}));
    return out;
  }
  function streetLayout(game) {
    const bounds=spatial.cityBounds(game),{left,right,back,front}=bounds,given=game.streets?.length?game.streets:gapsBetweenPlots(game);
    const streets=given.filter(s=>Math.hypot(s.x2-s.x1,s.z2-s.z1)>1).map(s=>({...s}));
    // A ring road closes the city off from the country, unless the engine already supplies one.
    const xs=game.plots.map(p=>p.x),zs=game.plots.map(p=>p.z),W=Math.min(...xs)-left,E=right-Math.max(...xs)-PLOT,N=Math.min(...zs)-back,S=front-Math.max(...zs)-PLOT;
    for(const ring of [{x1:left+(W-KERB)/2,z1:back,x2:left+(W-KERB)/2,z2:front,width:W},{x1:right-(E-KERB)/2,z1:back,x2:right-(E-KERB)/2,z2:front,width:E},{x1:left,z1:back+(N-KERB)/2,x2:right,z2:back+(N-KERB)/2,width:N},{x1:left,z1:front-(S-KERB)/2,x2:right,z2:front-(S-KERB)/2,width:S}]) {
      const upright=ring.x1===ring.x2,taken=streets.some(s=>upright?Math.abs(s.x1-ring.x1)<W/2&&Math.abs(s.x2-ring.x1)<W/2:Math.abs(s.z1-ring.z1)<S/2&&Math.abs(s.z2-ring.z1)<S/2);
      if(!taken)streets.push({...ring,ring:true});
    }
    for(const s of streets){
      s.length=Math.hypot(s.x2-s.x1,s.z2-s.z1);s.ux=(s.x2-s.x1)/s.length;s.uz=(s.z2-s.z1)/s.length;
      s.road=Math.max(8,s.ring?s.width-KERB:s.width-2*KERB);s.avenue=!s.ring&&s.road>30;s.junctions=[];
    }
    const nodes=[];
    streets.forEach((s,i)=>streets.forEach((o,j)=>{
      if(j<=i)return;const det=s.ux*o.uz-s.uz*o.ux;if(Math.abs(det)<.2)return;
      const dx=o.x1-s.x1,dz=o.z1-s.z1,a=(dx*o.uz-dz*o.ux)/det,b=(dx*s.uz-dz*s.ux)/det,slack=o.width/2+2,room=s.width/2+2;
      if(a<-slack||a>s.length+slack||b<-room||b>o.length+room)return;
      const node={x:s.x1+s.ux*a,z:s.z1+s.uz*a,streets:[s,o],links:[]};nodes.push(node);
      s.junctions.push({at:a,half:o.road/2/Math.abs(det),node});o.junctions.push({at:b,half:s.road/2/Math.abs(det),node});
    }));
    for(const s of streets){
      s.junctions.sort((a,b)=>a.at-b.at);
      for(let i=1;i<s.junctions.length;i++){const a=s.junctions[i-1],b=s.junctions[i],length=b.at-a.at;a.node.links.push({node:b.node,length});b.node.links.push({node:a.node,length});}
    }
    return {bounds,streets,nodes,water:canals(game)};
  }
  // Neighbouring water plots form one basin; the streets that cross it become bridges.
  function canals(game) {
    const plots=game.plots.filter(p=>p.kind==='water'),seen=new Set(),out=[];
    for(const p of plots){
      if(seen.has(p))continue;seen.add(p);const group=[p];
      for(const q of group)for(const o of plots)if(!seen.has(o)&&(Math.abs(o.x-q.x)<2&&Math.abs(o.z-q.z)<175||Math.abs(o.z-q.z)<2&&Math.abs(o.x-q.x)<175)){seen.add(o);group.push(o);}
      const x=group.map(q=>q.x),z=group.map(q=>q.z);out.push({x0:Math.min(...x),z0:Math.min(...z),x1:Math.max(...x)+PLOT,z1:Math.max(...z)+PLOT});
    }
    return out;
  }
  /* Blocks of one to four plots with nothing between them but side streets. Cars that keep the block on their right
     stay in the right-hand lane everywhere, and no two circuits ever share or cross a lane. */
  function circuits(game,layout) {
    const plots=game.plots.filter(p=>p.kind!=='water'),free=new Set(plots),out=[],seed=(game.plots[0]?.seed||0)%1000,widest=layout.streets.filter(s=>s.avenue);
    const space=(p,axis,dir)=>{
      const o=axis==='x'?'z':'x',edge=dir>0?p[axis+'1']:p[axis+'0'],{bounds}=layout;let gap=Infinity;
      for(const q of game.plots){if(q[o]>=p[o+'1']||q[o]+PLOT<=p[o+'0'])continue;const d=dir>0?q[axis]-edge:edge-q[axis]-PLOT;if(d>=0)gap=Math.min(gap,d);}
      const limit=axis==='x'?(dir>0?bounds.right-edge:edge-bounds.left):(dir>0?bounds.front-edge:edge-bounds.back);
      return Math.min(gap,limit-1);
    };
    const across=(a,b,axis)=>widest.some(s=>axis==='x'?Math.abs(s.uz)>.9&&s.x1>a&&s.x1<b:Math.abs(s.ux)>.9&&s.z1>a&&s.z1<b);
    for(const p of plots){
      if(!free.has(p))continue;free.delete(p);const box={x0:p.x,z0:p.z,x1:p.x+PLOT,z1:p.z+PLOT},h=hash(seed+p.x*.31+p.z*.17),group=[p];
      const grow=(dx,dz)=>{
        const next=group.map(q=>plots.find(o=>free.has(o)&&!group.includes(o)&&(dx?Math.abs(o.z-q.z)<1&&o.x>q.x&&o.x-q.x<104:Math.abs(o.x-q.x)<1&&o.z>q.z&&o.z-q.z<104)));
        const fresh=next.filter(o=>o&&(dx?o.x>=box.x1:o.z>=box.z1)),needed=group.filter(q=>dx?q.x+PLOT===box.x1:q.z+PLOT===box.z1).length;
        if(fresh.length!==needed)return;const x1=Math.max(box.x1,...fresh.map(o=>o.x+PLOT)),z1=Math.max(box.z1,...fresh.map(o=>o.z+PLOT));
        if(across(box.x0,x1,'x')||across(box.z0,z1,'z'))return;
        for(const o of fresh){free.delete(o);group.push(o);}box.x1=x1;box.z1=z1;
      };
      if(h<.75)grow(1,0);if(h>.35)grow(0,1);if(h>.8)grow(1,0);
      const lane=(axis,dir)=>{const width=space(box,axis,dir)-KERB;return KERB+Math.min(Math.max(4,(width-KERB)*.25),13);};
      const x0=box.x0-lane('x',-1),x1=box.x1+lane('x',1),z0=box.z0-lane('z',-1),z1=box.z1+lane('z',1);
      out.push({route:rounded([[x0,z0],[x1,z0],[x1,z1],[x0,z1]],5.5),box});
    }
    return out;
  }
  // Clockwise seen from above; corners become short arcs.
  function rounded(points,r) {
    const out=[];
    points.forEach((p,i)=>{
      const a=points[(i+points.length-1)%points.length],b=points[(i+1)%points.length],la=Math.hypot(a[0]-p[0],a[1]-p[1]),lb=Math.hypot(b[0]-p[0],b[1]-p[1]);
      const u=[(a[0]-p[0])/la*r,(a[1]-p[1])/la*r],v=[(b[0]-p[0])/lb*r,(b[1]-p[1])/lb*r];
      for(const t of [0,.25,.5,.75,1])out.push([p[0]+u[0]*(1-t)**2+v[0]*t*t,p[1]+u[1]*(1-t)**2+v[1]*t*t]);
    });
    return out;
  }
  // The waterline: a calm bay in front of the city, headlands to either side.
  function coastline(game) {
    const bounds=spatial.cityBounds(game),seed=(game.plots[0]?.seed||0)%628/100;
    const middle=(bounds.left+bounds.right)/2,half=(bounds.right-bounds.left)/2,base=bounds.shore+44;
    return x=>{
      const away=Math.abs(x-middle)-half*.92,open=smoothstep(away/420),side=x<middle?0:1.9;
      const calm=5*Math.sin(x*.017+seed)+3*Math.sin(x*.043+seed*2);
      const wild=58+78*Math.sin(x*.0058+seed+side)+26*Math.sin(x*.0137+seed*3);
      return base+calm+Math.max(-34,wild)*open;
    };
  }
  function explosionLight(hit,reduced=false) {
    if(!hit||reduced||!Number.isFinite(hit.age)||hit.age<0||hit.age>=1.35)return {strength:0,radius:1};
    // Lights the places next to the hit; walls further off keep their own colour.
    const pulse=1+.22*Math.sin(hit.age*28);
    return {strength:1.25*Math.exp(-hit.age*3.2)*(1-hit.age/1.35)*pulse,radius:Math.max(55,Math.min(125,(hit.radius||12)*5))};
  }
  /* ---- What can be seen from where ---- */
  // First building between two points, starting at the place of interest. 0 = free, otherwise index + 1.
  function obstacle(game,from,to,skip=5) {
    if(typeof game.terrainAt!=='function')return 0;
    const d=[to[0]-from[0],to[1]-from[1],to[2]-from[2]],length=Math.hypot(...d);
    for(let s=skip;s<length;s+=4){
      const y=from[1]+d[1]*s/length;if(y>270&&d[1]>=0)return 0;
      const hit=game.terrainAt(from[0]+d[0]*s/length,Math.max(.5,y),from[2]+d[2]*s/length);if(hit)return hit;
    }
    return 0;
  }
  const eyeOf=p=>[p.target[0]+Math.sin(p.yaw)*Math.cos(p.pitch)*p.distance,p.target[1]+Math.sin(p.pitch)*p.distance,p.target[2]+Math.cos(p.yaw)*Math.cos(p.pitch)*p.distance];
  /* Searches the view with the least change from the wished one that shows the target and its surroundings.
     extra: further points that should be visible, e.g. both ends of a falling tower.
     sight(target,eye): own measure of what is in the way, 0 = free (used by the replay, which looks ahead in time). */
  function clearPose(game,wish,extra=[],sight=null) {
    // No gorilla may stand right in front of the lens either.
    let best=null;const apes=(game.gorillas||[]).filter(g=>Math.hypot(g.x-wish.target[0],g.y+14-wish.target[1],g.z-wish.target[2])>45);
    const beside=(g,to,eye)=>{const d=to.map((n,i)=>n-eye[i]),v=[g.x-eye[0],g.y+14-eye[1],g.z-eye[2]],l=Math.hypot(...d),along=(v[0]*d[0]+v[1]*d[1]+v[2]*d[2])/l;return along>0&&along<Math.min(l,170)&&Math.hypot(...v.map((n,i)=>n-d[i]/l*along))<24+along*.4;};
    for(const zoom of sight?[1,1.45,.8,.55]:[1,.8,.55])for(const lift of zoom>.6?[0,.18,.38,.6,.85]:[.38,.7,1])for(const turn of [0,.3,-.3,.6,-.6,.95,-.95,1.35,-1.35,1.8,-1.8,2.35,-2.35,3.1]){
      const pose={yaw:wish.yaw+turn,pitch:Math.min(1.42,wish.pitch+lift),distance:wish.distance*zoom,target:[...wish.target]};
      if(zoom<.6&&best?.cost<6)return best.pose;
      let cost=Math.abs(turn)*.8+lift*1.5+Math.abs(1-zoom)*1.2;if(best&&cost>=best.cost)continue;
      const eye=eyeOf(pose);if(sight)cost+=sight(pose.target,eye);else if(obstacle(game,pose.target,eye))cost+=6;if(apes.some(g=>beside(g,pose.target,eye)))cost+=2.5;
      if(best&&cost>=best.cost)continue;
      const side=[Math.cos(pose.yaw)*13,0,-Math.sin(pose.yaw)*13],around=[...extra,[pose.target[0]+side[0],pose.target[1],pose.target[2]+side[2]],[pose.target[0]-side[0],pose.target[1],pose.target[2]-side[2]],[pose.target[0],pose.target[1]+13,pose.target[2]]];
      for(const p of around)if(obstacle(game,p,eye,8))cost+=extra.includes(p)?1.8:.28;
      if(!best||cost<best.cost)best={cost,pose};
    }
    return best.pose;
  }
  /* A falling house as a solid at a moment of its fall: tells whether a point, or anything within 'air' of it, belongs
     to it. The engine takes its cells out of the city at once, so nothing else knows where it is. Null once it is rubble. */
  function fallingMass(game,q,age=q.age) {
    const after=age-q.duration,b=game.buildings?.[q.building];if(after>.9||!b)return null;
    const p=breakLine(game,q),{dir:d,width}=q,depth=d.x?b.width:b.depth,a=q.angle*clamp(age/q.duration,0,1)**2,c=Math.cos(a),s=Math.sin(a),height=q.height*(after>0?1-after*.35:1);
    return (x,y,z,air=0)=>{
      const F=(x-p.x)*d.x+(z-p.z)*d.z,Y=y-p.y,w=Math.abs((x-p.x)*d.z+(z-p.z)*d.x),f=F*c-Y*s,h=F*s+Y*c;
      return w<width/2+2+air&&f>-depth-air&&f<2+air&&h>-air&&h<height+4+air;
    };
  }
  /* What the lens of a replay sees at several moments, as a function (target,eye) -> weighted share 0…1 of them at which
     a wall lies in between or right in front of the lens. A moment is either {old}: the city as it was before the throw
     (Map building index -> missing cells), or {ahead}: the city as it stands plus all houses on their way down, that
     many seconds from now. The first two moments count twice. */
  const LENS_AIR=26,SURFACE=36;
  function clipSight(game,moments) {
    const cell=spatial.CELL,parts=moments.map(({old,ahead=0},i)=>({weight:i<2?2:1,old:old&&[...old].filter(([i,cells])=>game.buildings[i]&&cells.size!==game.buildings[i].removed.size).map(([i,removed])=>({...game.buildings[i],removed})),masses:old?[]:(game.topples||[]).map(q=>fallingMass(game,q,q.age+ahead)).filter(Boolean)})),total=parts.reduce((n,p)=>n+p.weight,0);
    return (target,eye)=>{
      const [ex,ey,ez]=eye,[x,y,z]=target,l=Math.hypot(ex-x,ey-y,ez-z),dx=(ex-x)/l,dy=(ey-y)/l,dz=(ez-z)/l;if(obstacle(game,target,eye))return 1;
      const hidden=p=>{
        if(p.old){for(const b of p.old)for(let s=5;s<=l;s+=4)if(spatial.occupied(b,Math.floor((x+dx*s-b.x)/cell),Math.floor((y+dy*s)/cell),Math.floor((z+dz*s-b.z)/cell)))return true;return false;}
        // The front of the falling house next to the hit is what the clip is about; anything nearer to the lens hides it.
        for(const m of p.masses){if(m(ex,ey,ez,LENS_AIR))return true;for(let s=SURFACE;s<l;s+=5)if(m(x+dx*s,y+dy*s,z+dz*s))return true;}
        return false;
      };
      let sum=0;for(const p of parts)if(hidden(p))sum+=p.weight;return sum/total;
    };
  }
  /* ---- What lies over the picture, and how the camera keeps the duel clear of it ---- */
  const LENS=Math.tan(Math.PI/8),stretch=aspect=>Math.max(1,1.45/aspect);
  const rect=(x,y,width,height)=>({x,y,width,height,left:x,top:y,right:x+width,bottom:y+height});
  const overlap=(a,b)=>Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));
  /* Fixed places at the lower edge, the replay above them on the right. Wide windows show one card: section on the left,
     plan on the right. In between both share one place behind two tabs. Phones (below 700 px, or very low pictures) get
     neither: only the section as a slim ribbon along the lower edge. 'strip' is what remains of folded panels. */
  const RIBBON=46;
  function panelLayout(w,h,profile=true) {
    const phone=w<500,narrow=w<700||h<300,wide=!narrow&&w>=1100&&h>=400&&profile,shared=profile&&!wide,margin=phone?8:14,bar=wide?17:26;
    const mw=wide?212:190,mh=(wide?Math.round(clamp(h*.29,130,164)):Math.floor(clamp(w*h*.058/mw,92,150)))-bar,ribbon=narrow&&profile,map=ribbon?rect(0,h-RIBBON,w,RIBBON):rect(w-mw-margin,h-mh-bar-margin,mw,mh+bar);
    const rw=Math.min(330,w*.3,(map.top-22-30)/.62),stacked=!narrow&&rw>=150,pw=Math.round(clamp(w*.25,280,340)),small=Math.min(190,w*.5),low=ribbon?RIBBON+8:margin,replay=stacked?rect(w-rw-margin,12,rw,rw*.62+30):rect(w-small-margin,h-low-Math.min(small*.62,h*.4)-30,small,Math.min(small*.62,h*.4)+30);
    return {map,profile:!profile?null:shared?map:rect(map.left-pw,map.top,pw,map.height),replay,strip:narrow?null:rect(map.right-(wide?132:profile?mw:80),map.bottom-26,wide?132:profile?mw:80,26),shared,stacked,narrow,wide,ribbon,bar:ribbon?0:bar};
  }
  // Pixels of a world point for a pose, exactly as the renderer's own matrix gives them.
  function lens(pose,w,h) {
    const eye=eyeOf({...pose,distance:pose.distance*stretch(w/h)}),d=eye.map((v,i)=>v-pose.target[i]),l=Math.hypot(...d),z=d.map(v=>v/l),n=Math.hypot(z[0],z[2])||1,x=[z[2]/n,0,-z[0]/n],y=[z[1]*x[2],z[2]*x[0]-z[0]*x[2],-z[1]*x[0]],k=h/2/LENS;
    return {eye,at(px,py,pz){const a=px-eye[0],b=py-eye[1],c=pz-eye[2],depth=-(a*z[0]+b*z[1]+c*z[2]);return {x:w/2+(a*x[0]+c*x[2])/depth*k,y:h/2-(a*y[0]+b*y[1]+c*y[2])/depth*k,scale:k/depth,depth};}};
  }
  // How far the renderer raises a camera that would stand inside a house.
  function lensLift(game,eye){let lift=0;while(lift<260&&game.terrainAt?.(eye[0],Math.max(1,eye[1]+lift-10),eye[2]))lift+=8;return lift;}
  function clutter(game,eye,apes,yaw){
    let sum=0;const fx=-Math.sin(yaw),fz=-Math.cos(yaw);
    for(const b of game.buildings){
      if(apes.some(g=>g.x>=b.x&&g.x<=b.x+b.width&&g.z>=b.z&&g.z<=b.z+b.depth))continue;
      const dx=clamp(eye[0],b.x,b.x+b.width)-eye[0],dz=clamp(eye[2],b.z,b.z+b.depth)-eye[2],drop=Math.max(0,eye[1]-b.height),d=Math.hypot(dx,dz,drop);
      if(d<130&&(dx*fx+dz*fz>-20))sum+=(1-d/130)*1.6;
    }
    // Lattice of a crane right in front of the lens runs across the whole picture.
    for(const p of game.props||[])if(p.type==='crane'&&p.alive!==false){const dx=p.x-eye[0],dz=p.z-eye[2],d=Math.hypot(dx,dz);if(d<200&&dx*fx+dz*fz>0)sum+=(1-d/200)*1;}
    return sum;
  }
  /* Share of the picture filled by each house that stands nearer than the thrower: Map index -> 0…1. A coarse net of
     rays is enough; holes and broken tops count as open. Houses that cannot fill 'least' are left out. */
  function foreground(game,pose,w,h,least=.05) {
    const me=game.gorillas[game.turn],eye=eyeOf({...pose,distance:pose.distance*stretch(w/h)}),z=eye.map((v,i)=>v-pose.target[i]),l=Math.hypot(...z),f=z.map(v=>-v/l),n=Math.hypot(f[0],f[2])||1,x=[-f[2]/n,0,f[0]/n],y=[x[1]*f[2]-x[2]*f[1],x[2]*f[0]-x[0]*f[2],x[0]*f[1]-x[1]*f[0]],reach=((me.x-eye[0])*f[0]+(me.y+14-eye[1])*f[1]+(me.z-eye[2])*f[2])*.92,out=new Map(),near=[],home=g=>b=>g.x>=b.x&&g.x<=b.x+b.width&&g.z>=b.z&&g.z<=b.z+b.depth;
    const room=4*LENS*LENS*w/h*least,sides=[1,-1].map(s=>[0,1,2].map(k=>f[k]*LENS*w/h+x[k]*s));
    game.buildings.forEach((b,i)=>{
      const dx=clamp(eye[0],b.x,b.x+b.width)-eye[0],dz=clamp(eye[2],b.z,b.z+b.depth)-eye[2],drop=Math.max(0,eye[1]-b.height),d2=dx*dx+dz*dz+drop*drop;if(d2>reach*reach||(Math.hypot(b.width,b.depth)*b.height+b.width*b.depth)<d2*room||home(me)(b))return;
      // Entirely beside the picture?
      for(const s of sides){const X=(s[0]>0?b.x+b.width:b.x)-eye[0],Y=(s[1]>0?b.height:0)-eye[1],Z=(s[2]>0?b.z+b.depth:b.z)-eye[2];if(X*s[0]+Y*s[1]+Z*s[2]<0)return;}
      near.push([b,i]);
    });if(!near.length)return out;
    const cols=20,rows=11,part=1/cols/rows;
    for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
      const u=((i+.5)/cols*2-1)*LENS*w/h,v=(1-(j+.5)/rows*2)*LENS,d=[0,1,2].map(k=>f[k]+x[k]*u+y[k]*v);let first=reach,who=-1;
      for(const [b,index] of near){
        let t0=0,t1=first;for(const [o,q,a,c] of [[eye[0],d[0],b.x,b.x+b.width],[eye[2],d[2],b.z,b.z+b.depth],[eye[1],d[1],0,b.height]]){if(Math.abs(q)<1e-7){if(o<a||o>c)t1=-1;continue;}const m=(a-o)/q,r=(c-o)/q;t0=Math.max(t0,Math.min(m,r));t1=Math.min(t1,Math.max(m,r));if(t1<=t0)break;}
        if(t1<=t0)continue;for(let t=t0+.4;t<t1;t+=7)if(!game.terrainAt||game.terrainAt(eye[0]+d[0]*t,Math.max(.5,eye[1]+d[1]*t),eye[2]+d[2]*t)){first=t;who=index;break;}
      }
      if(who>=0)out.set(who,(out.get(who)||0)+part);
    }
    return out;
  }
  // An ape with its name tag as a rectangle on screen.
  function figure(view,g,small){if(g.mark){const p=view.at(g.x,g.y,g.z),q=p.scale*g.mark;return {depth:p.depth,size:q,left:p.x-q,right:p.x+q,top:p.y-q,bottom:p.y+q};}const p=view.at(g.x,g.y,g.z),top=view.at(g.x,g.y+34,g.z).y,sign=view.at(g.x,g.y+64,g.z).y-26,half=Math.max(small?58:92,p.scale*15);return {depth:p.depth,size:p.y-top,left:p.x-half,right:p.x+half,top:Math.min(sign,top-30),bottom:p.y+p.scale*4};}
  // Shifts of the picture content, nearest to the middle first.
  function shiftsFor(w,h){const list=[];for(let x=-w*.42;x<=w*.42;x+=w/36)for(let y=-h*.42;y<=h*.42;y+=h/30)list.push({x,y,cost:Math.abs(x)/w*1.6+Math.abs(y)/h*1.1});return list.sort((p,q)=>p.cost-q.cost);}
  // The smallest shift that brings both figures into the picture and clear of all panels; null if there is none.
  function freeSpot(A,B,w,h,blocked,shifts,limit=Infinity,foot=7) {
    const edge=9,x0=5-Math.min(A.left,B.left),x1=w-5-Math.max(A.right,B.right),y0=5-Math.min(A.top,B.top),y1=h-foot-Math.max(A.bottom,B.bottom);if(x0>x1||y0>y1)return null;
    for(const q of shifts){
      if(q.cost>=limit)return null;if(q.x<x0||q.x>x1||q.y<y0||q.y>y1)continue;let free=true;
      for(const r of blocked)if(A.left+q.x<r.right+edge&&A.right+q.x>r.left-edge&&A.top+q.y<r.bottom+edge&&A.bottom+q.y>r.top-edge||B.left+q.x<r.right+edge&&B.right+q.x>r.left-edge&&B.top+q.y<r.bottom+edge&&B.bottom+q.y>r.top-edge){free=false;break;}
      if(free)return q;
    }
    return null;
  }
  // Turns the look about the fixed eye, which moves near and far things alike, until both figures stand at their spot.
  function lookAside(start,a,b,w,h,small,spot) {
    const k=stretch(w/h),view=lens(start,w,h),A=figure(view,a,small),B=figure(view,b,small),middle=(p,q,m,n)=>(p[m]+p[n]+q[m]+q[n])/4,goal={x:middle(A,B,'left','right')+spot.x,y:middle(A,B,'top','bottom')+spot.y},{eye}=view,pose={...start,target:[...start.target]},D=pose.distance*k;
    for(let i=0;i<4;i++){
      const view=lens(pose,w,h),A=figure(view,a,small),B=figure(view,b,small),f=2*LENS/h,dx=goal.x-middle(A,B,'left','right'),dy=goal.y-middle(A,B,'top','bottom');
      pose.yaw+=dx*f/Math.max(.4,Math.cos(pose.pitch));pose.pitch=clamp(pose.pitch-dy*f,.12,1.3);pose.target=eye.map((v,j)=>v-[Math.sin(pose.yaw)*Math.cos(pose.pitch),Math.sin(pose.pitch),Math.cos(pose.yaw)*Math.cos(pose.pitch)][j]*D);
    }
    return pose;
  }
  // As above, and once more where the changed perspective has pushed a tag back under a panel.
  function settle(start,a,b,w,h,small,spot,blocked,shifts,foot) {
    let pose=lookAside(start,a,b,w,h,small,spot),clear=false;
    for(let i=0;i<4;i++){const view=lens(pose,w,h),A=figure(view,a,small),B=figure(view,b,small);if(freeSpot(A,B,w,h,blocked,[{x:0,y:0,cost:0}],Infinity,foot)){clear=true;break;}const next=freeSpot(A,B,w,h,blocked,shifts,Infinity,foot);if(!next)break;pose=lookAside(pose,a,b,w,h,small,next);}
    return {pose,clear};
  }
  /* How much of an ape can be seen in a view: 0…1 over points of its outline. A point counts when it lies in the picture,
     clear of all panels, and no house, falling wall or airship stands in between. The renderer lifts an eye that would
     be inside a house, so such a view counts as blind. */
  const OUTLINE=[[-6,3.5],[6,3.5],[-7,9],[0,9],[7,9],[-9,15],[0,15],[9,15],[-9,21],[0,21],[9,21],[-4,27],[4,27],[0,31]];
  function seenShare(game,pose,g,frame,enough=0) {
    const {width:w,height:h,blocked=[]}=frame,view=lens(pose,w,h),{eye}=view;if(lensLift(game,eye))return 0;
    const cx=Math.cos(pose.yaw),cz=-Math.sin(pose.yaw),ships=(game.props||[]).filter(p=>p.type==='airship'&&p.alive);let seen=0,left=OUTLINE.length;
    for(const [a,y] of OUTLINE){
      left--;const p=[g.x+cx*a,g.y+y,g.z+cz*a],at=view.at(...p);let free=at.depth>8&&at.x>=2&&at.x<=w-2&&at.y>=2&&at.y<=h-2&&!blocked.some(r=>at.x>r.left-2&&at.x<r.right+2&&at.y>r.top-2&&at.y<r.bottom+2);
      // Mansard roofs and parapets rise a little above the solid storeys.
      if(free&&(obstacle(game,p,eye,3)||obstacle(game,[p[0],p[1],p[2]],[eye[0],eye[1]-7,eye[2]],Math.min(24,at.depth*.3))))free=false;
      if(free)for(const s of ships){const d=p.map((n,i)=>n-eye[i]),v=[s.x-eye[0],s.y-eye[1],s.z-eye[2]],l=Math.hypot(...d),along=(v[0]*d[0]+v[1]*d[1]+v[2]*d[2])/l;if(along>0&&along<l&&Math.hypot(...v.map((n,i)=>n-d[i]/l*along))<(s.r||16)+3)free=false;}
      if(free)seen++;if(seen+left<enough*OUTLINE.length)return 0;
    }
    return seen/OUTLINE.length;
  }
  const GOOD=.86;
  /* Last resort of the throwing view: from whichever side the active ape can be seen whole, near or far. The other ape
     is welcome in the picture but not needed; a pointer at the edge stands in for it. */
  function findThrower(game,frame,player=game.turn,near=150) {
    const {width:w,height:h,blocked=[]}=frame,a=game.gorillas[player],b=game.gorillas[1-player],small=w<500,k=stretch(w/h),line=Math.atan2(a.x-b.x,a.z-b.z),shifts=shiftsFor(w,h),foot=Math.max(10,h*(small?.1:.05)),list=[];let best=null,fair=null;
    for(const distance of [150,200,110,270,360,85,500])for(const pitch of [.3,.5,.75,1,.18,1.25])for(let i=0;i<16;i++){const turn=(i%2?-1:1)*Math.ceil(i/2)*Math.PI/8;list.push({turn,pitch,distance,cost:Math.abs(turn)*.55+Math.abs(pitch-.4)*.9+Math.abs(distance-near)*.003});}
    list.sort((p,q)=>p.cost-q.cost);
    for(const v of list){
      if(best&&v.cost>=best.cost)break;const start={yaw:line+v.turn,pitch:v.pitch,distance:v.distance/k,target:[a.x,a.y+16,a.z]},eye=eyeOf({...start,distance:v.distance});if(obstacle(game,[a.x,a.y+16,a.z],eye,4))continue;
      const A=figure(lens(start,w,h),a,small),spot=freeSpot(A,A,w,h,blocked,shifts,Infinity,foot);if(!spot)continue;const {pose}=settle(start,a,a,w,h,small,spot,blocked,shifts,foot),share=seenShare(game,pose,a,frame,fair?Math.min(GOOD,fair.share):0);if(share<GOOD){if(!fair||share>fair.share)fair={share,pose};continue;}
      const cost=v.cost+(seenShare(game,pose,b,frame,.4)?0:.5);if(!best||cost<best.cost)best={cost,pose};
    }
    // Nowhere seen whole, deep in a hole perhaps: then as much of it as can be had.
    return best?.pose||(fair?.share>=.5?fair.pose:null);
  }
  /* Both the place of a hit and the ape aimed at, whole and clear of the panels. Too far apart for that, the hit counts
     and the ape is either whole or not in the picture at all, never cut in half. */
  function hitPose(game,hit,frame,heading,wish) {
    const {width:w,height:h}=frame,blocked=frame.hit||frame.blocked||[],foe=game.gorillas.reduce((a,g)=>!a||Math.hypot(g.x-hit.x,g.y-hit.y,g.z-hit.z)<Math.hypot(a.x-hit.x,a.y-hit.y,a.z-hit.z)?g:a,null),gap=Math.hypot(foe.x-hit.x,foe.y-hit.y,foe.z-hit.z),small=w<500,k=stretch(w/h),shifts=shiftsFor(w,h),size=Math.max(14,(hit.radius||14)*1.1),mark={x:hit.x,y:hit.y,z:hit.z,mark:size};let best=null;
    const both=gap<330,mid=both?[(foe.x+hit.x)/2,(foe.y+14+hit.y)/2,(foe.z+hit.z)/2]:wish.target,near=both?clamp(150+gap*1.05,190,470):wish.distance*k,list=[];
    for(const zoom of [1,1.3,.85,1.65])for(const pitch of [.44,.6,.8,1.02,1.25,.32])for(const turn of [0,.3,-.3,.6,-.6,.95,-.95,1.35,-1.35,1.8,-1.8,2.35,-2.35,3.1])list.push({zoom,pitch,turn,cost:Math.abs(zoom-1)*1.1+Math.abs(pitch-.44)*1.1+Math.abs(turn)*.5});
    list.sort((p,q)=>p.cost-q.cost);
    for(const v of list){
      if(best&&v.cost>=best.cost)break;const start={yaw:heading+v.turn,pitch:v.pitch,distance:near*v.zoom/k,target:mid},view=lens(start,w,h),H=figure(view,mark,small),F=both?figure(view,foe,small):H;let cost=v.cost+(obstacle(game,[hit.x,hit.y+3,hit.z],view.eye,8)?6:0)+(lensLift(game,view.eye)?5:0);if(best&&cost>=best.cost)continue;
      if(both)for(const y of [8,24])if(obstacle(game,[foe.x,foe.y+y,foe.z],view.eye,4))cost+=1.1;if(best&&cost>=best.cost)continue;
      const spot=freeSpot(H,F,w,h,blocked,shifts,best?best.cost-cost:Infinity,8);cost+=spot?spot.cost*.7:9;if(best&&cost>=best.cost)continue;
      const {pose,clear}=settle(start,mark,both?foe:mark,w,h,small,spot||{x:0,y:0},blocked,shifts,8);if(spot&&!clear)cost+=5;
      if(!both){const q=figure(lens(pose,w,h),foe,true);if(q.depth>0&&q.right>0&&q.left<w&&q.bottom>0&&q.top<h&&(q.left<0||q.right>w||q.top<0||q.bottom>h))cost+=2;}
      if(!best||cost<best.cost)best={cost,pose};
    }
    return best.pose;
  }
  /* The view behind the thrower with both apes and their tags in the open part of the picture: near enough to
     read the figures, turned so that no panel, wind field or button lies over them. */
  function frameDuel(game,{width:w,height:h,blocked=[]},wish) {
    const a=game.gorillas[game.turn],b=game.gorillas[1-game.turn],small=w<500,k=stretch(w/h),line=Math.atan2(a.x-b.x,a.z-b.z),gap=Math.hypot(a.x-b.x,a.z-b.z),ideal=clamp(h*.175,46,small?84:100),foot=small?h*.125:Math.max(16,h*.05);
    let best=null;const shifts=shiftsFor(w,h);
    // Cheap measures of every view first; streets and houses are only searched for the promising ones.
    const views=[];
    for(const back of [105,125,150,175,200,230,260,295,330,375,420,480,540,700,900])for(const pitch of [.27,.33,.4,.5,.62,.78,.95,1.12])for(const turn of [0,.1,-.1,.2,-.2,.34,-.34,.5,-.5,.7,-.7,.95,-.95]){
      const start={yaw:line+turn,pitch,distance:(gap*.4+back)/k,target:wish.target},view=lens(start,w,h),A=figure(view,a,small),B=figure(view,b,small);if(A.depth<105||B.depth<105)continue;
      views.push({start,A,B,eye:view.eye,cost:Math.abs(pitch-.33)*1.3+Math.abs(turn)*.9+Math.max(0,(ideal-A.size)/ideal)*2.1+Math.max(0,(A.size-ideal*1.35)/ideal)*.8+Math.max(0,(15-B.size)/15)+Math.max(0,(40-A.size)/5)+(A.size<34?4:0)+Math.min(overlap(A,B),4000)/4000*3});
    }
    views.sort((p,q)=>p.cost-q.cost);
    for(const v of views){
      if(best&&v.cost>=best.cost)break;const {A,B,eye}=v,spot=freeSpot(A,B,w,h,blocked,shifts,best?best.cost-v.cost:Infinity,foot);
      let cost=v.cost+(spot?spot.cost:20);if(best&&cost>=best.cost)continue;
      if(lensLift(game,eye))cost+=8;if(best&&cost>=best.cost)continue;
      // Walls right in front of the lens would fill the picture: keep some air between camera and houses.
      cost+=clutter(game,eye,[a,b],v.start.yaw);if(best&&cost>=best.cost)continue;
      // Whoever throws has to be seen whole; the far ape counts less, its outline still shows through walls.
      // Mansard roofs rise 7 m above the solid storeys, so both ends of the line are lowered by as much.
      for(const y of [.5,10,21])if(obstacle(game,[a.x,a.y+y,a.z],[eye[0],eye[1]-7,eye[2]]))cost+=2.2;if(best&&cost>=best.cost)continue;
      // Shoulders as well: pillars of a gateway may leave no more than the middle line free.
      const cx=Math.cos(v.start.yaw)*11,cz=-Math.sin(v.start.yaw)*11;for(const s of [-1,1])for(const y of [9,20])if(obstacle(game,[a.x+cx*s,a.y+y,a.z+cz*s],eye,3))cost+=.8;if(best&&cost>=best.cost)continue;
      for(const y of [10,26])if(obstacle(game,[b.x,b.y+y,b.z],eye))cost+=.45;if(best&&cost>=best.cost)continue;
      let wall=0;for(const share of foreground(game,v.start,w,h,.08).values())wall=Math.max(wall,share);cost+=Math.max(0,wall-.08)*14+(wall>.11?3.2:0);if(best&&cost>=best.cost)continue;
      // The look cannot be tilted without limit: only the finished view tells whether everything is clear.
      const {pose,clear}=settle(v.start,a,b,w,h,small,spot||{x:0,y:0},blocked,shifts,foot);if(spot&&!clear)cost+=12;if(!best||cost<best.cost)best={cost,pose};
    }
    // The guarantee: whoever throws is seen whole. The usual view gives way if it cannot promise that.
    return best&&seenShare(game,best.pose,a,{width:w,height:h,blocked},GOOD)>=GOOD?best.pose:findThrower(game,{width:w,height:h,blocked})||best?.pose||wish;
  }
  // The whole city from above, moved aside as little as needed to keep both apes and their tags clear of the panels.
  const WIDE={yaw:.42,pitch:.6,distance:1080,target:[0,55,30]};
  function overviewPose(game,frame) {
    if(!game||!frame)return copy(WIDE);const {width:w,height:h,blocked=[]}=frame,[a,b]=game.gorillas,small=w<500,shifts=shiftsFor(w,h);let best=null;
    for(const zoom of [1,.86,1.16,1.34,.74])for(const pitch of [.6,.75,.92,1.1])for(const turn of [0,.25,-.25,.5,-.5,.8,-.8,1.2,-1.2,1.57,-1.57,2.1,-2.1,2.6]){
      const start={yaw:WIDE.yaw+turn,pitch,distance:WIDE.distance*zoom,target:[...WIDE.target]},view=lens(start,w,h),A=figure(view,a,small),B=figure(view,b,small),cost=Math.abs(zoom-1)*1.4+(pitch-.6)*.9+Math.abs(turn)*.45+(overlap(A,B)?2.5:0);
      if(best&&cost>=best.cost)continue;const spot=freeSpot(A,B,w,h,blocked,shifts,best?best.cost-cost:Infinity,small?h*.06:12),sum=cost+(spot?spot.cost:20);if(best&&sum>=best.cost)continue;
      const {pose,clear}=settle(start,a,b,w,h,small,spot||{x:0,y:0},blocked,shifts,small?h*.06:12),all=sum+(spot&&!clear?12:0);if(best&&all>=best.cost)continue;
      // Seen from above no house may stand in front of whoever is to throw.
      const me=game.turn===1?b:a,total=all+(seenShare(game,pose,me,frame,.8)<.8?6:0)+(seenShare(game,pose,me===a?b:a,frame,.4)?0:.7);if(!best||total<best.cost)best={cost:total,pose};
    }
    return best.pose;
  }
  /* Raised view of all roofs within reach. Every roof, its badge (which grows when chosen) and the ape lie in the free
     part of the picture; among such views the one nearest to the usual look wins, preferably with no house in between. */
  const BADGE=62;
  // Whoever chooses a roof before the round need not be the one who throws first.
  const chooser=game=>game.homeChooser??game.turn;
  function surveyPose(game,frame,yaw,places) {
    const own=chooser(game),g=game.gorillas[own],foe=game.gorillas[1-own];if(own!==game.turn)yaw=Math.atan2(g.x-foe.x,g.z-foe.z);
    const w=frame?.width||1280,h=frame?.height||640,small=w<500,blocked=frame?.survey||frame?.blocked||[],points=[g,...places].map(p=>[p.x,p.y,p.z]),mid=[0,1,2].map(i=>(Math.min(...points.map(p=>p[i]))+Math.max(...points.map(p=>p[i])))/2),k=stretch(w/h),R=small?17:19,gap=4;
    const top=34+Math.max(26,h*.05);let best=null;
    for(let distance=240;distance<=2100;distance*=1.13){
      if(best&&distance*.004>=best.cost)break;
      for(const pitch of [.98,.82,1.14,1.3,.66])for(const turn of [0,.35,-.35,.7,-.7,1.1,-1.1,1.6,-1.6]){
        const base=distance*.004+Math.abs(pitch-.98)*1.6+Math.abs(turn)*1.1;if(best&&base>=best.cost)continue;
        const c=Math.cos(yaw+turn),s=Math.sin(yaw+turn),span=distance*k*2*LENS;
        for(const [dx,dy] of [[0,0],[.1,0],[-.1,0],[0,.1],[0,-.1],[.1,.1],[-.1,.1],[.1,-.1],[-.1,-.1],[.2,0],[-.2,0],[0,.2],[0,-.2],[.2,.12],[-.2,.12],[.2,-.12],[-.2,-.12],[.3,0],[-.3,0],[.3,.12],[-.3,.12]]){
          let cost=base+(Math.abs(dx)+Math.abs(dy))*.8;if(best&&cost>=best.cost)continue;
          // Positive dx and dy move the roofs to the right and up on screen.
          const X=-dx*span*w/h,Y=dy*span/Math.sin(pitch),target=[mid[0]+X*c+Y*s,mid[1],mid[2]-X*s+Y*c],pose={yaw:yaw+turn,pitch,distance,target},view=lens(pose,w,h);
          const heads=[];
          for(let i=0;i<points.length&&!(best&&cost>=best.cost);i++){
            const [x,y,z]=points[i],foot=view.at(x,y,z),head=view.at(x,y+(i?BADGE:34),z),r=i?R:14;if(foot.depth<20||head.depth<20){cost+=99;continue;}
            // Badges that would lie on each other are hard to tell apart and to tap.
            if(i){const at=view.at(x,y+34,z);for(const q of heads){const d=Math.hypot(at.x-q.x,at.y-q.y);if(d<R*2)cost+=(1-d/R/2)*.9;}heads.push(at);}
            const box=rect(Math.min(foot.x,head.x)-r-gap,Math.min(foot.y,head.y)-r-gap-(i?0:top-34),Math.abs(foot.x-head.x)+2*(r+gap),Math.abs(foot.y-head.y)+2*(r+gap)+(i?0:top-34));
            if(box.left<0||box.right>w||box.top<0||box.bottom>h)cost+=40;for(const q of blocked)if(overlap(box,q)>0)cost+=i?20:9;
          }
          if(best&&cost>=best.cost)continue;
          // The other ape may lie outside the picture, but not half under a panel.
          const other=foe,o=view.at(other.x,other.y,other.z),t=view.at(other.x,other.y+34,other.z),tall=o.y-t.y;if(o.depth>20&&o.x>0&&o.x<w&&o.y>0&&t.y<h){const box=rect(o.x-tall*.42-3,t.y-3,tall*.84+6,tall+6);for(const q of blocked)if(overlap(box,q)>0)cost+=3;}
          if(best&&cost>=best.cost)continue;if(lensLift(game,view.eye))cost+=12;
          for(const [x,y,z] of points)if(!(best&&cost>=best.cost)&&obstacle(game,[x,y+9,z],view.eye,8))cost+=.55;
          if(!best||cost<best.cost)best={cost,pose};
        }
      }
    }
    return best.pose;
  }
  // Looks a moment ahead with the engine's own flight step on a copy; used for the camera only.
  function forecast(game,shot,seconds=2.6) {
    if(typeof game.advance!=='function'||!shot)return null;
    const s={...shot,trail:[],path:[]},pose={heading:game.gorillas[game.turn]?.heading,swept:false};
    try{for(let i=0;i<seconds*120;i++){const hit=game.advance(s,pose);if(hit)return hit.type==='out'||!Number.isFinite(hit.x)?null:{x:hit.x,y:hit.y,z:hit.z,type:hit.type,from:[shot.x,shot.y,shot.z]};}}catch{return null;}
    return null;
  }
  /* Is this throw worth slow motion? Looks ahead like forecast and tells how the banana will come by the ape aimed at:
     left = seconds of flight until it is nearest, gap = how near. Null for ordinary throws. */
  const DRAMA=11;
  function climax(game,shot,seconds=1.5) {
    if(typeof game.advance!=='function'||!shot)return null;
    const s={...shot,trail:[],path:[]},pose={heading:game.gorillas[game.turn]?.heading,swept:false},foe=game.gorillas[1-game.turn];if(!foe?.alive)return null;let best=null;
    try{for(let i=1;i<=seconds*120;i++){const hit=game.advance(s,pose),gap=Math.max(0,Math.hypot(s.x-foe.x,Math.max(0,Math.abs(s.y-foe.y-14)-12),s.z-foe.z)-6);if(!best||gap<best.gap)best={left:i/120,gap,hit:false};if(hit){if(hit.type==='gorilla'&&hit.player===1-game.turn)return {left:i/120,gap:0,hit:true};break;}}}catch{return null;}
    return best&&best.gap<=DRAMA?best:null;
  }
  /* A falling tower seen from the canyon of a street: low over the ground, beside the fall and never under it.
     Null when no street gives a free view. */
  function canyonView(game,tower) {
    const p=breakLine(game,tower),{dir:d,height:h}=tower,b=game.buildings[tower.building],tall=p.y+h,mid=[p.x+d.x*h*.30,Math.max(16,p.y*.45+h*.36),p.z+d.z*h*.30],points=[[p.x-d.x*8,p.y+h*.85,p.z-d.z*8],[p.x-d.x*6,p.y+h*.4,p.z-d.z*6],[p.x+d.x*h*.55,Math.max(14,p.y*.6+h*.3),p.z+d.z*h*.55]];let best=null;
    for(const far of [1.15,1.4,.95,1.75])for(let i=0;i<24;i++){
      const a=i*Math.PI/12,dist=Math.max(90,tall*far),x=mid[0]+Math.sin(a)*dist,z=mid[2]+Math.cos(a)*dist,along=(x-p.x)*d.x+(z-p.z)*d.z,aside=Math.abs((x-p.x)*d.z-(z-p.z)*d.x);if(along>-20&&along<h+60&&aside<(tower.width||b?.width||60)*.5+36)continue;
      let cost=Math.abs(far-1.15)*1.5+Math.abs(Math.abs(aside)/Math.max(1,Math.hypot(aside,along-h*.3))-.92)*1.2-(along>0?.25:0);if(best&&cost>=best.cost)continue;
      for(const y of [9,17]){const eye=[x,y,z];if([[0,0],[9,0],[-9,0],[0,9],[0,-9]].some(([u,v])=>game.terrainAt(x+u,y,z+v)))break;const hidden=points.filter(q=>obstacle(game,q,eye,14)).length,sum=cost+hidden*.9+(y>9?.15:0);if(hidden<2&&(!best||sum<best.cost))best={cost:sum,eye};}
    }
    return best?{eye:best.eye,target:mid}:null;
  }
  // The street after a fall: a little higher and nearer than before, wherever the rubble can be seen from.
  function rubbleView(game,tower,from) {
    const p=breakLine(game,tower),{dir:d,height:h}=tower,target=[p.x+d.x*h*.5,10,p.z+d.z*h*.5];
    for(const t of [.35,.2,0])for(const y of [34,48,26]){const eye=[from[0]+(target[0]-from[0])*t,y,from[2]+(target[2]-from[2])*t];if(!game.terrainAt(...eye)&&!obstacle(game,[target[0],20,target[2]],eye,14))return {eye,target};}
    return {eye:[from[0],60,from[2]],target};
  }
  // How close a damaged house is to breaking, as the engine sees it: weakest storey, side it gives to, 0 sound … 1 falling.
  function strain(b) {
    if(!b.weak||!(b.strength<.85))return null;
    return {level:b.weak.level,dir:{x:b.weak.x,z:b.weak.z},amount:clamp(1-b.strength,0,1)};
  }
  // Breaking edge of a falling house; across the direction of fall its middle is that of the house itself.
  function breakLine(game,q) {
    const b=game.buildings?.[q.building],{x,y,z}=q.pivot;if(!b)return {x,y,z};
    return q.dir.x?{x,y,z:b.z+b.depth/2}:{x:b.x+b.width/2,y,z};
  }
  // The whole fall of a house in one picture, seen from the side; a hit close by stays in view as well.
  function towerView(game,tower,hit) {
    const p=breakLine(game,tower),{dir:d,height:h}=tower,reach=h*.42,at=[p.x+d.x*reach,Math.max(12,p.y*.55+h*.30),p.z+d.z*reach],away=hit?[hit.x,hit.y,hit.z].map((n,i)=>(n-at[i])*.4):[0,0,0],gap=Math.hypot(...away),near=gap<200?1:0;
    return {key:'topple'+tower.id,x:at[0]+away[0]*near,y:at[1]+away[1]*near,z:at[2]+away[2]*near,lift:0,distance:clamp((p.y+h)*1.6+190+gap*2.6*near,330,1000),pitch:.56,side:Math.atan2(-d.z,d.x),extra:[[p.x,p.y+h*.7,p.z],[p.x+d.x*h*.9,8,p.z+d.z*h*.9],[p.x+d.x*h*.4,8,p.z+d.z*h*.4],...(hit&&near?[[hit.x,hit.y,hit.z]]:[])]};
  }
  /* The fall a replay should show: the one that brought the loser down, otherwise the greatest of this throw.
     Null when the banana itself decided, or while houses are still coming down and nothing is settled. */
  function decisiveFall(game) {
    // Houses that fell to an earlier throw stay in the list for a while; they belong to that throw's own replay.
    const since=Math.max(...[game.impact,...(game.impacts||[])].map(h=>h?.age??Infinity))+.15,falls=(game.topples||[]).filter(q=>q.height>=40&&q.age<=since);if(!falls.length||game.impact?.type==='gorilla')return null;
    const beaten=game.finisher?1-game.finisher.player:game.lastChance&&!game.lastChance.ready?game.lastChance.player:null;
    if(beaten===null)return game.phase==='impact'&&game.topples.some(q=>q.age<(q.duration||0))?null:falls.reduce((a,q)=>q.height*q.count>a.height*a.count?q:a);
    if((game.finisher||game.lastChance.finisher)?.kind==='hit')return null;
    // Rider first, then whoever's house lost its top, then the fall that came down nearest to the ape.
    const g=game.gorillas[beaten],on=q=>{const b=game.buildings[q.building];return b&&g.x>=b.x&&g.x<=b.x+b.width&&g.z>=b.z&&g.z<=b.z+b.depth;};
    const far=q=>{if(q.rider===beaten)return -2;if(on(q))return -1;const p=breakLine(game,q),t=clamp((g.x-p.x)*q.dir.x+(g.z-p.z)*q.dir.z,0,q.height);return Math.hypot(p.x+q.dir.x*t-g.x,p.z+q.dir.z*t-g.z);};
    return falls.reduce((a,q)=>far(q)<far(a)?q:a);
  }
  // Milliseconds from the last picture of a hit to the view of the next thrower.
  const HANDOVER=340;
  const stands=game=>game.gorillas.map(g=>[g.x,g.y,g.z].map(Math.round).join()).join('|');
  const NEAREST=26,CLOSE=170;
  class CameraRig {
    constructor(){
      this.pose={yaw:.42,pitch:.6,distance:1080,target:[0,55,30]};this.views=[null,null];this.player=null;this.round=null;this.game=null;this.time=0;
      // 'follow' chases a flying banana and then hands back the thrower's own view.
      this.mode='follow';this.chase=null;this.shake=0;this.skipped=null;
      // Size of the picture and the places covered by panels; set by the renderer.
      this.frame=null;this.framed=null;
      // While a roof for a jump is being chosen: the regular view to come back to.
      this.scout=null;this.wanted=null;
      /* Slow motion for the moments that decide: rate is the share of normal speed at which the page should advance the
         game. Only the display time changes, never the flight. */
      this.cinema={active:false,kind:null,rate:1};this.cinematic=true;this.dawn=null;
    }
    // Ends a slow motion at once; the throw it belonged to gets no other.
    skip(){const c=this.cinema,was=c.active;c.active=false;c.kind=null;c.rate=1;this.cut=this.game?.shot||this.cut||null;this.scene=null;return was;}
    direct(game,elapsed,reduced){
      const c=this.cinema,on=this.cinematic&&!reduced&&this.mode==='follow'&&Boolean(this.chase)&&!this.chase.leap,flying=game.phase==='flying'&&game.shot;let wish=1,kind=null;
      if(on&&flying&&this.cut!==game.shot){
        const s=this.scene;if(s?.shot!==game.shot){this.scene={shot:game.shot,at:-1e9};this.last=null;this.takes=(this.takes||0)+1;}const q=this.scene;
        if(game.shots?.length>1?false:this.time-q.at>45){q.at=this.time;q.next=climax(game,game.shot);}
        // A hit always counts, a near miss only now and then: seen after every throw it would lose its charm.
        if(q.next&&(q.next.hit||q.live||!(this.takes-this.missed<3))&&q.next.left<=.66){kind='near';wish=q.next.left<.55?.17:.32;if(!q.live&&!q.next.hit)this.missed=this.takes;q.live=true;}
      } else if(on&&game.phase==='impact'&&this.scene?.live&&game.impact?.age<.22){kind='near';wish=.3;}
      const fall=on&&!kind&&game.phase==='impact'&&this.cut!==game.shot?(game.topples||[]).find(q=>q.height>=64&&q.age>0&&q.age<(q.duration||1)*.95):null;
      if(fall){kind='fall';wish=.62;}
      // Gently into slow motion, quickly out of it.
      c.rate+=(wish-c.rate)*(1-Math.exp(-elapsed*(wish<c.rate?14:7)));if(Math.abs(c.rate-1)<.02&&wish===1)c.rate=1;c.kind=kind||(c.rate<1?c.kind:null);c.active=c.rate<1;if(!c.active)c.kind=null;
      if(game.phase==='aiming'){c.rate=1;c.active=false;c.kind=null;this.scene=null;}
      return kind;
    }
    // Close behind the banana, looking past it at the ape that sees it coming.
    ride(game){
      // The shot keeps its first speed; gravity and wind are added for the moment shown. A steep fall is watched from less high up.
      const s=game.shot,foe=game.gorillas[1-game.turn],drift=(s.windScale??1)/5*s.time,vx=s.vx+game.wind*drift,vz=s.vz+(game.windZ||0)*drift,vy=s.vy-game.options.gravity*s.time,flat=Math.hypot(vx,vz)||1,fall=vy*(vy<0?.10:.7),l=Math.hypot(flat,fall),v=[vx/l,fall/l,vz/l],gap=Math.hypot(foe.x-s.x,foe.y+15-s.y,foe.z-s.z),back=Math.max(clamp(15+gap*.10,17,34),74-gap),up=3.5+gap*.02+Math.max(0,60-gap)*.05,k=this.frame?stretch(this.frame.width/this.frame.height):1;
      const side=6,eye=[s.x-v[0]*back-vz/flat*side,s.y-v[1]*back+up,s.z-v[2]*back+vx/flat*side],face=[foe.x,foe.y+19,foe.z],ahead=[s.x+v[0]*40,s.y+v[1]*40,s.z+v[2]*40],t=clamp(gap/60,0,1)*.88+.06,target=face.map((n,i)=>ahead[i]+(n-ahead[i])*t),q=looking(eye,target);
      return {...q,distance:q.distance/k,target};
    }
    // The change of rounds: out over the city while the hours fly by, then down to the next thrower.
    travel(game,duration=2600){this.release(0);this.dawn={start:this.time,duration,from:copy(this.pose),game,round:game.round};}
    get following(){return Boolean(this.chase);}
    setMode(mode){if(mode!=='free'&&mode!=='follow')return;this.mode=mode;if(mode==='free')this.release();}
    defaultPose(game){
      const a=game.gorillas[game.turn],b=game.gorillas[1-game.turn],gap=Math.hypot(a.x-b.x,a.z-b.z),t=.4;
      const wish={yaw:Math.atan2(a.x-b.x,a.z-b.z),pitch:.33,distance:clamp(gap*.8+180,470,880),target:[a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t+14,a.z+(b.z-a.z)*t]};
      return this.frame?frameDuel(game,this.frame,wish):wish;
    }
    // The regular view behind the thrower, changed as this player likes it.
    destination(game){
      const pose=this.defaultPose(game),base=this.anchor=copy(pose),saved=this.views[this.player];if(!saved)return pose;
      const c=Math.cos(base.yaw),s=Math.sin(base.yaw),[x,y,z]=saved.offset;
      const own={yaw:base.yaw+saved.yaw,pitch:clamp(base.pitch+saved.pitch,.12,1.35),distance:clamp(base.distance*saved.zoom,150,1600),target:[base.target[0]+x*c+z*s,base.target[1]+y,base.target[2]-x*s+z*c]};
      // A personal view is only kept while it still shows whoever throws; houses fall and apes jump.
      return this.frame&&seenShare(game,own,game.gorillas[game.turn],this.frame,.8)<.8?pose:own;
    }
    remember(pose=this.pose){
      if(this.player===null||!this.anchor||pose.distance<CLOSE||((this.scout||this.held)&&pose===this.pose))return;
      // Stored relative to the regular view behind the thrower, so it still fits after the next round's new starting places.
      const base=this.anchor,c=Math.cos(base.yaw),s=Math.sin(base.yaw),[x,y,z]=pose.target.map((n,i)=>n-base.target[i]);
      this.views[this.player]={yaw:angleDelta(base.yaw,pose.yaw),pitch:pose.pitch-base.pitch,zoom:pose.distance/base.distance,offset:[x*c-z*s,y,x*s+z*c]};
    }
    moveTo(pose,instant=false,duration=1400){
      this.transition=instant?null:{from:copy(this.pose),to:copy(pose),start:this.time,duration};
      if(instant)this.pose=copy(pose);
    }
    // held: the player's own view while the camera shows the winner of the round.
    home(){return this.chase?.home||this.scout?.home||this.held||this.transition?.to||this.pose;}
    // Shows every roof within reach and the ape itself, from above and clear of the panels.
    survey(game,places){
      this.wanted=places?.length?places:null;
      if(!this.wanted){if(this.scout){const {home}=this.scout;this.scout=null;this.moveTo(home,false,game.homeChooser===undefined||this.stood===stands(game)?1400:HANDOVER);}return;}
      // Before the camera knows whose turn it is the choice waits; update() comes back to it.
      if(this.scout&&this.scout.places===places||this.game!==game||this.round!==game.round||this.player!==game.turn||game.phase!=='aiming')return;
      const home=copy(this.home());this.release();this.scout={home,places};this.moveTo(surveyPose(game,this.frame,home.yaw,places));
    }
    // Leaves the chase; the regular view is restored smoothly.
    release(duration){if(!this.chase)return;const home=this.chase.home;this.chase=null;this.moveTo(home,false,duration);}
    kick(amount){this.shake=Math.min(1.6,Math.max(this.shake,amount));}
    jolt(){
      const s=this.shake*this.shake,t=this.time/1000;
      return s<.0004?[0,0,0]:[Math.sin(t*41)*s*7,Math.sin(t*53+1.7)*s*6,Math.sin(t*47+4.1)*s*7];
    }
    // What the picture should be about once a banana has landed: the winner, a falling tower or the hit itself.
    subject(game){
      const chase=this.chase;
      // A shoot-out is decided by distance: first both apes with both marks, then the winner.
      if(game.winReason==='shootout'&&game.winner!==null&&this.time-(chase.landed??this.time)<2600){chase.both??=overviewPose(game,this.frame&&{...this.frame,blocked:this.frame.hit||this.frame.blocked});return {key:'both',x:0,y:0,z:0,fixed:chase.both};}
      if(game.winner!==null&&game.phase!=='impact'&&!(game.topples||[]).some(q=>q.age<(q.duration||0)+1.2))return {key:'hero',...game.gorillas[game.winner],...this.hero,lift:14,distance:210,pitch:.3};
      const tower=(game.topples||[]).filter(q=>q.age<(q.duration||0)+2.2).reduce((a,q)=>!a||q.height>a.height?q:a,null);
      if(tower){
        if(this.cinematic&&tower.height>=64&&(chase.street===undefined||chase.streetOf!==tower.id)){chase.street=canyonView(game,tower);chase.streetOf=tower.id;chase.after=undefined;}
        // Once it lies there: down the street over the rubble, to the crowd and the engines, until the next one may throw.
        if(this.cinematic&&tower.height>=64&&chase.street&&tower.age>(tower.duration||1)+.35){chase.after??=rubbleView(game,tower,chase.street.eye);const {eye,target}=chase.after,q=looking(eye,target);return {key:'after'+tower.id,x:target[0],y:target[1],z:target[2],fixed:{...q,target,distance:q.distance/(this.frame?stretch(this.frame.width/this.frame.height):1)}};}
        if(this.cinematic&&tower.height>=64&&chase.street&&tower.age<(tower.duration||1)+.9){const {eye,target}=chase.street,q=looking(eye,target);return {key:'street'+tower.id,x:target[0],y:target[1],z:target[2],fixed:{...q,target,distance:q.distance/(this.frame?stretch(this.frame.width/this.frame.height):1)}};}
        return towerView(game,tower,chase.hit||game.impact);
      }
      const heap=(game.collapses||[]).filter(q=>q.cells?.length>40&&q.age<2.6).reduce((a,q)=>!a||q.cells.length>a.cells.length?q:a,null);
      if(heap){const hit=chase.hit||game.impact||heap,gap=Math.hypot(hit.x-heap.x,hit.z-heap.z),k=gap<260?.4:0;return {key:'collapse'+heap.building,x:heap.x+(hit.x-heap.x)*k,y:heap.y*.6+(hit.y-heap.y*.6)*k,z:heap.z+(hit.z-heap.z)*k,lift:0,distance:clamp(240+heap.y*.9+gap,300,620),pitch:.44,extra:[[heap.x,heap.y,heap.z],...(k?[[hit.x,hit.y,hit.z]]:[])]};}
      const hit=game.impact||chase.hit||game.shot;return hit&&{key:'hit',x:hit.x,y:hit.y,z:hit.z,lift:3,distance:250,pitch:.44};
    }
    plan(game,subject){
      if(subject.fixed)return {key:subject.key,at:[subject.x,subject.y,subject.z],pose:subject.fixed};
      const chase=this.chase,wish=subject.side===undefined?chase.heading:subject.side+(Math.cos(subject.side-chase.heading)<0?Math.PI:0);
      // Step back from the wall that was struck, towards where the banana came from.
      const f=subject.from,d=f?Math.hypot(f[0]-subject.x,f[1]-subject.y,f[2]-subject.z)||1:1,k=f?Math.min(9,d)/d:0;
      const target=[subject.x+(f?(f[0]-subject.x)*k:0),subject.y+subject.lift+(f?(f[1]-subject.y)*k:0),subject.z+(f?(f[2]-subject.z)*k:0)];
      const own={yaw:wish,pitch:subject.pitch,distance:subject.distance,target};if(subject.key==='hero'&&this.frame){
        // The winner dances beside the result card, never behind it or behind a house.
        // The winner may have climbed out of a hole: the camera looks where it stands on screen.
        const on=Object.create(game,{gorillas:{value:game.gorillas.map((g,i)=>i===game.winner?{...g,x:subject.x,y:subject.y,z:subject.z}:g)}}),pose=findThrower(on,{...this.frame,blocked:this.frame.stage||[]},game.winner,230)||findThrower(on,{...this.frame,blocked:[]},game.winner,230);if(pose)return {key:'hero',at:[subject.x,subject.y,subject.z],pose};
      }
      if(subject.key==='hit'&&this.frame)return {key:'hit',at:[subject.x,subject.y,subject.z],pose:hitPose(game,subject,this.frame,wish,own)};
      return {key:subject.key,at:[subject.x,subject.y,subject.z],pose:clearPose(game,{yaw:wish,pitch:subject.pitch,distance:subject.distance,target},subject.extra||[])};
    }
    // Beside and a little behind the jumping ape, chosen once so that no house stands in between.
    accompany(game,elapsed){
      const chase=this.chase,l=chase.leap,k=clamp(l.age/(l.duration||1),0,1),done=chase.landed!==undefined,place=done?l.to:{x:l.from.x+(l.to.x-l.from.x)*k,z:l.from.z+(l.to.z-l.from.z)*k,y:l.from.y+(l.to.y-l.from.y)*k+4*k*(1-k)*20},ease=1-Math.exp(-elapsed*(done?3.2:5.5)),pose=this.pose;
      if(!chase.shot3){
        const d=Math.hypot(l.to.x-l.from.x,l.to.z-l.from.z),mid=[(l.from.x+l.to.x)/2,(l.from.y+l.to.y)/2+22,(l.from.z+l.to.z)/2],side=Math.cos(angleDelta(chase.heading+.95,this.pose.yaw))>Math.cos(angleDelta(chase.heading-.95,this.pose.yaw))?.95:-.95;
        chase.shot3=clearPose(game,{yaw:chase.heading+side,pitch:.36,distance:140+d*.6,target:mid},[[l.from.x,l.from.y+16,l.from.z],[l.to.x,l.to.y+16,l.to.z]]);
      }
      const aim=chase.shot3,focus=aim.target.map((v,i)=>v+([place.x,place.y+15,place.z][i]-v)*(done?.75:.5));
      pose.yaw+=angleDelta(pose.yaw,aim.yaw+chase.yaw)*ease;pose.pitch+=(clamp(aim.pitch+chase.pitch,.12,1.35)-pose.pitch)*ease;pose.distance+=(aim.distance*(done?.75:1)*chase.zoom-pose.distance)*ease;
      for(let i=0;i<3;i++)pose.target[i]+=(focus[i]-pose.target[i])*ease;
    }
    follow(game,elapsed){
      if(this.chase.leap){this.accompany(game,elapsed);return;}
      if(this.riding){
        const {chase:c,pose:p}=this;if(game.phase==='flying'&&game.shot)this.last=this.ride(game);
        const q=this.last;if(q){const e=1-Math.exp(-elapsed*(c.rode?13:9));c.rode=true;p.yaw+=angleDelta(p.yaw,q.yaw)*e;p.pitch+=(q.pitch-p.pitch)*e;p.distance+=(q.distance-p.distance)*e;for(let i=0;i<3;i++)p.target[i]+=(q.target[i]-p.target[i])*e;c.heading=p.yaw;return;}
      }
      const chase=this.chase,shot=game.shot,flying=game.phase==='flying'&&shot;
      let rate=flying?4.2:3.4,focus,distance,pitch,yaw=chase.heading;
      if(flying){
        const last=chase.last,moved=last?Math.hypot(shot.x-last[0],shot.z-last[2]):0;
        if(moved>.5)yaw=Math.atan2(last[0]-shot.x,last[2]-shot.z);
        chase.last=[shot.x,shot.y,shot.z];
        const goal=game.gorillas[1-game.turn],gap=Math.hypot(goal.x-shot.x,goal.z-shot.z),lead=.3*clamp(gap/260,0,1);
        focus=[shot.x+(goal.x-shot.x)*lead,shot.y+(goal.y-shot.y)*lead*.7,shot.z+(goal.z-shot.z)*lead];
        distance=250+clamp(gap*.22,0,120);pitch=clamp(.34+(shot.y-goal.y)/900,.3,.62);
        // A free place to watch from is chosen shortly before the banana arrives, not after the bang.
        if(!(this.time-chase.looked<90)){
          chase.looked=this.time;const hit=forecast(game,shot);
          if(hit&&(!chase.plan||Math.hypot(hit.x-chase.plan.at[0],hit.y-chase.plan.at[1],hit.z-chase.plan.at[2])>22))chase.plan=this.plan(game,{key:'hit',...hit,lift:3,distance:250,pitch:.44});
          chase.raise=clamp(chase.raise+(obstacle(game,[shot.x,shot.y,shot.z],eyeOf(this.pose))?.12:-.03),0,.8);
        }
        pitch+=chase.raise;
        if(chase.plan){const {pose:q}=chase.plan;rate=6.5;chase.heading=yaw=q.yaw;pitch=q.pitch;distance=q.distance;focus=q.target.map((n,i)=>n+(focus[i]-n)*.18);}
      } else {
        const subject=this.subject(game);if(!subject)return;
        if(subject.key==='hit')chase.hit={x:subject.x,y:subject.y,z:subject.z};
        const known=chase.plan,moved=known?Math.hypot(subject.x-known.at[0],subject.y-known.at[1],subject.z-known.at[2]):Infinity;
        // Holes open and towers fall: look again now and then whether the view is still free.
        const checked=this.time-(chase.checked||0)<260;
        if(!known||known.key!==subject.key||moved>16||!checked&&!subject.fixed&&obstacle(game,known.pose.target,eyeOf(known.pose)))chase.plan=this.plan(game,subject);
        if(!checked)chase.checked=this.time;
        const {pose:q}=chase.plan,drift=.03*Math.sin((this.time-chase.landed)/2600);
        chase.heading=yaw=q.yaw+(obstacle(game,q.target,eyeOf({...q,yaw:q.yaw+drift}))?0:drift);pitch=q.pitch;distance=q.distance;focus=q.target;
      }
      const ease=1-Math.exp(-elapsed*rate);
      chase.heading+=angleDelta(chase.heading,yaw)*(1-Math.exp(-elapsed*3));
      const pose=this.pose;
      pose.yaw+=angleDelta(pose.yaw,chase.heading+chase.yaw)*ease;
      pose.pitch+=(clamp(pitch+chase.pitch,.12,1.35)-pose.pitch)*ease;
      pose.distance+=(distance*chase.zoom-pose.distance)*ease;
      for(let i=0;i<3;i++)pose.target[i]+=(focus[i]-pose.target[i])*ease;
    }
    update(game,time,reduced=false){
      const elapsed=clamp((time-this.time)/1000,0,.1);this.time=time;
      this.shake=reduced?0:this.shake*Math.exp(-elapsed*4.5);
      if(this.scout&&(game.phase!=='aiming'||this.player!==game.turn||this.game!==game||this.round!==game.round)){const {home}=this.scout;this.scout=null;if(this.game===game&&this.round===game.round)this.moveTo(home,reduced);}
      if(this.chase?.leap&&game.phase!=='jumping')this.chase.landed??=time;
      const fresh=this.game!==game,framed=this.framed,reframed=!fresh&&Boolean(this.frame)&&framed!==this.frame.key;this.framed=this.frame?.key??null;
      if(reframed&&this.player===game.turn&&this.round===game.round){
        // The window or its panels have changed: the same view, fitted anew.
        this.remember(this.home());this.held=null;const pose=this.destination(game);if(this.chase)this.chase.home=pose;else if(this.scout){this.scout.home=pose;this.moveTo(surveyPose(game,this.frame,pose.yaw,this.scout.places),reduced);}else this.moveTo(pose,framed===null||reduced,game.phase==='aiming'?HANDOVER:1400);
      } else if(fresh||this.round!==game.round||(game.phase==='aiming'&&this.player!==game.turn)){
        if(!fresh)this.remember(this.home());
        else if(this.game)this.views=[null,null];
        this.chase=null;this.held=null;
        this.game=game;this.round=game.round;this.player=game.turn;
        // Input is free from now on: the camera is there within a moment, whatever it has been watching.
        this.moveTo(this.destination(game),fresh||reduced,game.phase==='aiming'?HANDOVER:1400);
      }
      // A roof chosen before the round moves an ape without a jump: the view behind the thrower is built anew.
      const stood=game.phase==='aiming'?stands(game):null;
      if(!fresh&&stood&&this.stood&&this.stood!==stood&&this.player===game.turn&&!this.chase){const pose=this.destination(game);if(this.scout)this.scout.home=pose;else this.moveTo(pose,reduced,HANDOVER);}this.stood=stood;
      // The same ape may be on again, dazed or on another roof: its picture is checked anew.
      if(game.phase==='aiming'&&this.phase!==undefined&&this.phase!=='aiming'&&this.frame&&!this.scout&&!this.transition&&seenShare(game,this.home(),game.gorillas[game.turn],this.frame,.8)<.8){const pose=this.destination(game);if(this.chase)this.chase.home=pose;else this.moveTo(pose,reduced,HANDOVER);}
      // Without a chase the winner is looked up once the round is decided.
      if(!this.chase&&this.mode==='follow'&&this.frame&&this.phase!==game.phase&&game.phase!=='aiming'&&game.phase!=='impact'&&game.winner!==null){const {pose}=CameraRig.prototype.plan.call({frame:this.frame,chase:{heading:this.pose.yaw}},game,{key:'hero',...game.gorillas[game.winner],...this.hero,lift:14,distance:210,pitch:.3});this.held??=copy(this.home());this.moveTo(pose,reduced);}
      // The mountain spits: whoever follows the banana sees its rock come down on the marked house, the volcano behind it.
      const rock=game.lava;
      if(rock&&Number.isFinite(rock.age)&&this.volcano&&this.rock!==`${game.round}/${rock.due}`&&game.phase!=='aiming'&&this.mode==='follow'&&!reduced){
        this.rock=`${game.round}/${rock.due}`;const home=copy(this.home());this.chase=null;this.held=home;
        this.moveTo({yaw:Math.atan2(rock.x-this.volcano.x,rock.z-this.volcano.z)+.25,pitch:.26,distance:430,target:[rock.x,rock.y+38,rock.z]},false,700);
      }
      // A throw from among the houses: the camera steps back first.
      if(game.phase!=='aiming'&&this.phase==='aiming'&&this.pose.distance<CLOSE&&!this.transition)this.pose=copy(this.destination(game));
      this.phase=game.phase;
      if(this.chase&&game.phase==='flying'&&this.chase.shot!==game.shot){const home=this.chase.home;this.chase=null;this.pose=copy(this.pose);this.transition={from:copy(this.pose),to:home,start:time};}
      if(this.chase&&game.phase!=='flying'&&game.phase!=='jumping')this.chase.landed??=time;
      if(reduced||game.phase==='aiming')this.release(HANDOVER);
      else if(!this.chase&&this.mode==='follow'&&game.phase==='flying'&&game.shot&&this.skipped!==game.shot){
        this.chase={shot:game.shot,home:copy(this.home()),yaw:0,pitch:0,zoom:1,raise:0,heading:Math.atan2(-game.shot.vx,-game.shot.vz)};
        if(Math.hypot(game.shot.vx,game.shot.vz)<6)this.chase.heading=this.pose.yaw;
        this.transition=null;
      }
      const leap=game.phase==='jumping'&&!reduced&&this.mode==='follow'&&game.gorillas.find(g=>g.leap)?.leap;
      if(leap&&!this.chase&&this.skipped!==leap){this.chase={leap,home:copy(this.home()),yaw:0,pitch:0,zoom:1,raise:0,heading:Math.atan2(leap.from.x-leap.to.x,leap.from.z-leap.to.z)};this.transition=null;}
      if(game.phase!=='aiming')this.wanted=null;else if(this.wanted&&!this.scout)this.survey(game,this.wanted);
      this.riding=this.direct(game,elapsed,reduced)==='near'&&Boolean(this.chase);
      if(this.dawn&&(reduced||game!==this.dawn.game||time-this.dawn.start>=this.dawn.duration)){this.dawn=null;this.transition=null;this.pose=copy(this.destination(game));}
      if(this.dawn){
        const q=this.dawn;if(!q.wide||q.round!==game.round){q.round=game.round;q.to=this.destination(game);q.wide=overviewPose(game,this.frame);}
        const k=clamp((time-q.start)/q.duration,0,1),mix=(a,b,s)=>({yaw:a.yaw+angleDelta(a.yaw,b.yaw)*s,pitch:a.pitch+(b.pitch-a.pitch)*s,distance:a.distance+(b.distance-a.distance)*s,target:a.target.map((n,i)=>n+(b.target[i]-n)*s)});
        const drift={...q.wide,yaw:q.wide.yaw+(k-.5)*.5,pitch:Math.min(q.wide.pitch,.62)};this.pose=k<.36?mix(q.from,drift,smoothstep(k/.36)):mix(drift,q.to,smoothstep((k-.62)/.38));this.transition=null;
      } else if(this.chase)this.follow(game,elapsed);
      else if(this.transition){
        // The clock of the picture runs slower on slow devices; the way back to the thrower keeps to real time.
        if(this.transition.duration===HANDOVER&&this.lag>0)this.transition.start-=this.lag;
        const {from,to,start,duration=1400}=this.transition,t=reduced?1:clamp((time-start)/duration,0,1),s=t*t*t*(t*(t*6-15)+10);
        this.pose={yaw:from.yaw+angleDelta(from.yaw,to.yaw)*s,pitch:from.pitch+(to.pitch-from.pitch)*s,distance:from.distance+(to.distance-from.distance)*s,target:from.target.map((n,i)=>n+(to.target[i]-n)*s)};
        if(t===1)this.transition=null;
      }
      return this.pose;
    }
    orbit(yaw,pitch){
      if(this.chase){this.chase.yaw+=yaw;this.chase.pitch=clamp(this.chase.pitch+pitch,-.4,1);return;}
      this.transition=null;this.pose.yaw+=yaw;this.pose.pitch=clamp(this.pose.pitch+pitch,this.pose.distance<CLOSE?.03:.14,1.35);this.remember();
    }
    // at: the spot to approach. Below CLOSE the player just looks around; that is no view to throw from and is not kept.
    zoom(factor,at=null){
      if(this.chase){this.chase.zoom=clamp(this.chase.zoom*factor,.5,3);return;}
      this.transition=null;const was=this.pose.distance,now=this.pose.distance=clamp(was*factor,NEAREST,1500);
      if(at&&now<was)this.pose.target=this.pose.target.map((n,i)=>n+(at[i]-n)*(1-now/was));
      else if(now>was&&now<CLOSE)this.pose.target[1]=Math.max(this.pose.target[1],8);
      this.remember();
    }
    pan(right,forward) {
      if(![right,forward].every(Number.isFinite))return;
      this.leaveChase();
      this.transition=null;
      const {yaw,target}=this.pose,c=Math.cos(yaw),s=Math.sin(yaw);
      // Move across the ground in camera-relative directions, retaining roof height.
      const anchor=this.anchor?.target||[0,0,0];
      target[0]=clamp(target[0]+right*c-forward*s,anchor[0]-2200,anchor[0]+2200);
      target[2]=clamp(target[2]-right*s-forward*c,anchor[2]-2200,anchor[2]+2200);
      this.remember();
    }
    // An explicit camera command wins over the chase until the next throw.
    leaveChase(){if(!this.chase)return;this.skipped=this.chase.leap||this.game?.shot||null;this.pose=copy(this.chase.home);this.chase=null;}
    overview(){this.leaveChase();this.held=null;const pose=overviewPose(this.game,this.frame);this.moveTo(pose);this.remember(pose);}
    behind(game){this.leaveChase();this.held=null;const pose=this.defaultPose(game);this.moveTo(pose);this.remember(pose);}
    snapshot(){this.remember(this.home());return copy(this.views);}
    restore(views){
      if(!Array.isArray(views)||views.length!==2||views.some(v=>v&&(!['yaw','pitch','zoom'].every(k=>Number.isFinite(v[k]))||Math.abs(v.pitch)>1.4||v.zoom<.05||v.zoom>50||!Array.isArray(v.offset)||v.offset.length!==3||!v.offset.every(n=>Number.isFinite(n)&&Math.abs(n)<3300))))return false;
      this.views=copy(views);return true;
    }
  }
  // Direction and distance of an eye as seen from its target.
  const looking=(eye,target)=>{const d=eye.map((v,i)=>v-target[i]),flat=Math.hypot(d[0],d[2]);return {yaw:Math.atan2(d[0],d[2]),pitch:Math.atan2(d[1],flat),distance:Math.hypot(flat,d[1])};};
  // Moments of a fall, as shares of its duration, at which the second act of a replay has to show the house.
  const FALL_MOMENTS=[0,.45,.65,.8,.92,1];
  // Middle and upper part of a falling house at a moment 0…1.
  function towerPoints(game,q,k){const p=breakLine(game,q),a=q.angle*k*k,back=(q.dir.x?game.buildings[q.building]?.width:game.buildings[q.building]?.depth)/2||20;return [.45,.85].map(h=>{const F=-back*Math.cos(a)+q.height*h*Math.sin(a),Y=q.height*h*Math.cos(a)+back*Math.sin(a);return [p.x+q.dir.x*F,p.y+Y,p.z+q.dir.z*F];});}
  // Share of the fall that would be hidden from an eye: houses in between, or the tower itself coming down on the lens.
  function fallHidden(game,q,eye) {
    let sum=0;const near=k=>fallingMass(game,q,q.duration*k)?.(...eye,LENS_AIR+14);
    for(const k of FALL_MOMENTS)sum+=near(k)?1:towerPoints(game,q,k).reduce((n,p)=>n+(obstacle(game,p,eye,8)?.5:0),0);
    return sum/FALL_MOMENTS.length;
  }
  /* ---- The day in fifteen seconds ----
     Plays a whole match again from its chronicle: every flight draws itself, towers fall in their order, the hours run
     on into the night and the winner stands on the highest roof that is left. The real game is never touched: the
     renderer is given a shadow of it whose houses, clock and apes belong to the film alone. */
  const CELL=8,FILM={intro:1.5,finale:3.6};
  function smoothPath(path,impact) {
    const p=impact&&path.length?[...path,[impact.x,impact.y,impact.z]]:path,out=[];if(p.length<3)return p.map(q=>[...q]);
    for(let i=0;i<p.length-1;i++){const a=p[Math.max(0,i-1)],b=p[i],c=p[i+1],d=p[Math.min(p.length-1,i+2)];for(let k=0;k<4;k++){const t=k/4,u=t*t,v=u*t;out.push(b.map((n,j)=>.5*(2*n+(c[j]-a[j])*t+(2*a[j]-5*n+4*c[j]-d[j])*u+(3*n-a[j]-3*c[j]+d[j])*v)));}}
    out.push([...p.at(-1)]);return out;
  }
  class Film {
    constructor(game,{duration=15,launch=0,bulky=null,only=false,winner=null}={}) {
      this.launch=launch;this.bulky=bulky;this.loop=false;const all=(game.chronicle||[]).filter(r=>r?.throws),city=Math.max(0,...all.map(r=>r.city||0)),rounds=all.filter(r=>(r.city||0)===city),hours=[];let last=null;
      // The clock only ever runs forward, over midnight as well.
      for(const r of rounds){let h=Number.isFinite(r.hour)?r.hour:last??12;while(last!==null&&h<last-.01)h+=24;hours.push(last=h);}
      this.game=game;this.duration=clamp(duration,6,40);this.rounds=rounds;this.time=0;this.scenes=[];this.winner=winner??game.winner??(game.scores?.[0]>=game.scores?.[1]?0:1);
      rounds.forEach((r,round)=>r.throws.forEach((q,index)=>{if(q?.path?.length>1)this.scenes.push({...q,round,index,line:smoothPath(q.path,q.impact)});}));
      const span=this.duration-FILM.intro-FILM.finale,weight=q=>1+(q.hit?.6:0)+Math.min(1.4,(q.topples?.length||0)*1.1),sum=this.scenes.reduce((n,q)=>n+weight(q),0)||1;let at=FILM.intro;
      for(const q of this.scenes){const slot=span*weight(q)/sum;q.start=at;q.fly=clamp(slot*1.15,.32,1.5);q.end=q.start+q.fly;at+=slot;}
      this.hours=hours;this.first=hours[0]??12;this.night=Math.max((hours.at(-1)??12)+.4,(Math.floor((hours[0]??12)/24)*24)+22.6);
      const bounds=spatial.cityBounds(game);this.center=[(bounds.left+bounds.right)/2,0,(bounds.back+bounds.front)/2];this.size=Math.max(bounds.right-bounds.left,(bounds.front-bounds.back)*1.1);
      // High lobs need more sky; the very highest may leave the picture.
      const tops=this.scenes.map(q=>Math.max(...q.line.map(p=>p[1]))).sort((a,b)=>a-b);this.lift=clamp((tops[Math.floor(tops.length*.8)]||0)-230,0,420);
      const shadow=this.shadow=Object.create(game);Object.assign(shadow,{phase:'film',winner:null,draw:false,history:[null,null],events:[],topples:[],collapses:[],impacts:[],impact:null,shots:[],shot:null,shootout:null,lastChance:null,turn:0,revision:1e6+(game.revision||0),dayHour:this.first%24,weather:game.weather==='snow'?'frost':'clear',options:{...game.options,aimAssist:false,trace:false,profile:false,replay:false}});
      // The crane arms, tanks and crates of the end stay as they are; the houses begin whole.
      shadow.buildings=game.buildings.map(b=>({...b,removed:new Set(b.removed0||[]),wear:b.wear?.map(()=>0),weak:null,strength:1}));this.order=game.buildings.map(b=>[...b.removed]);this.cut=game.buildings.map((b,i)=>Math.min(this.order[i].length,(b.removed0||[]).length));
      shadow.ruins=[];shadow.craters=[];this.stand(0);this.pose=this.view(0);if(only)this.skipDay();
    }
    // Only the launch: everything that happened is done, and the winner already stands on the roof.
    skipDay(){while(this.time<this.duration-1.1)this.step(.1);for(const q of this.shadow.topples){q.age=q.duration+9;q.landed=true;}this.shadow.impacts=[];this.shadow.impact=null;}
    static can(game){return Boolean(game?.buildings?.length&&(game.chronicle||[]).some(r=>r?.throws?.some(q=>q?.path?.length>1)));}
    get total(){return this.duration+this.launch;}
    get progress(){return clamp(this.time/this.total,0,1);}
    // Behind the report the flight goes on until somebody decides what comes next.
    get done(){return !this.loop&&this.time>=this.total;}
    /* The second ending: time on the clock of the rocket, null while the day is still being told. */
    get aloft(){return this.launch>0&&this.time>this.duration?this.time<this.total?(this.time-this.duration)/this.launch*rocket.LENGTH:rocket.LENGTH+this.time-this.total:null;}
    get stage(){
      if(!this.sight){const p=this.crown(),yaw=this.view(this.duration).yaw,home=[p.x,p.y,p.z],hand=p.hand||1,end=rocket.flight(home,yaw,rocket.LENGTH,hand).centre;this.sight={home,yaw,hand,length:rocket.LENGTH,eye:[0,0,0],wide:1,sight:end};}
      return this.sight;
    }
    // Both apes on the roofs of a round, after the jumps that came before its throw number `index`.
    stand(round,index=0){
      const jumps=(this.rounds[round]?.jumps||[]).filter(j=>j?.to&&(j.after??0)<=index),stood=this.rounds[round]?.throws?.[index]?.homes;
      // Every throw knows where both stood: a roof may have sunk under somebody who lived on. Older saves only know the jumps.
      const homes=stood?[...stood]:[...(this.rounds[round]?.homes||this.game.gorillas)];if(!stood)for(const j of jumps)homes[j.player]=j.to;
      const key=JSON.stringify([round,homes.map(h=>[h.x,h.y,h.z])]);if(this.standing===key)return;this.standing=key;
      this.shadow.gorillas=this.game.gorillas.map((g,i)=>{const h=homes[i]||g,o=homes[1-i]||this.game.gorillas[1-i];return {...g,x:h.x,y:h.y,z:h.z,alive:true,fall:null,leap:null,dazed:false,heading:Math.atan2(o.z-h.z,o.x-h.x)};});
    }
    // Takes the first n lost cells out of a house; what a tower loses in its fall comes back as a list of cells.
    open(index,n){
      const b=this.shadow.buildings[index],order=this.order[index],from=this.cut[index],cells=[];if(!b||!(n>from))return cells;this.cut[index]=Math.min(n,order.length);
      for(let k=from;k<this.cut[index];k++){const c=order[k],floor=b.nx*b.nz;b.removed.add(c);cells.push({x:b.x+(c%b.nx+.5)*CELL,y:(Math.floor(c/floor)+.5)*CELL,z:b.z+(Math.floor(c/b.nx)%b.nz+.5)*CELL,color:b.color});}
      this.shadow.revision++;return cells;
    }
    strike(q){
      const s=this.shadow,hit=q.impact;if(hit){s.impact={radius:14,...hit,age:0};s.impacts=[...s.impacts.slice(-3),s.impact];}
      for(const [index,n] of q.cut||[]){
        const cells=this.open(index,n),t=(q.topples||[]).find(t=>t.building===index);if(!t||!cells.length)continue;const part=cells.filter(c=>c.y>t.level*CELL),b=s.buildings[index];if(part.length<12)continue;
        s.topples.push({id:s.topples.length+1,building:index,dir:t.dir,pivot:t.pivot,height:t.height,level:t.level,width:t.dir.x?b.depth:b.width,cells:part,count:part.length,angle:t.angle||1.5,duration:t.duration?Math.min(1.5,t.duration):1.25,age:0,landed:false,rider:null,player:q.player});
      }
      if(q.hit){const g=s.gorillas[1-q.player];if(g)g.alive=false;}
    }
    /* The winner on the highest roof left in the city that is really free: no landmark crown, no tank or crate, a flat
       top, and with a rocket to come also enough air around it for the ship and the camera. */
    crown(){
      if(this.peak)return this.peak;const s=this.shadow;let best=null;for(let i=0;i<s.buildings.length;i++)this.open(i,Infinity);
      // Room for shoulders and head: beside a stepped-back storey half of the winner would vanish in the wall.
      const list=[];for(const roomy of [true,false])if(!list.length)for(const b of s.buildings){
        if(roomy&&(b.landmark||this.taken(b)))continue; // Wheel, dome, chimney or tank fill the whole roof.
        const full=(x,y,z)=>x>=0&&z>=0&&x<b.nx&&z<b.nz&&y<b.ny&&!b.removed.has(x+b.nx*(z+b.nz*y)),near=[-2,-1,0,1,2];
        for(let y=b.ny-1;y>=0;y--){
          const cells=[];let X=0,Z=0;for(let z=0;z<b.nz;z++)for(let x=0;x<b.nx;x++)if(full(x,y,z)){cells.push([x,z]);X+=x;Z+=z;}
          if(cells.length<9)continue;const cx=X/cells.length,cz=Z/cells.length;let at=null;
          for(const [x,z] of cells){const d=Math.hypot(x-cx,z-cz);if(at&&d>=at.d)continue;
            if(roomy&&(![-1,0,1].every(u=>[-1,0,1].every(v=>full(x+u,y,z+v)))||near.some(u=>near.some(v=>[1,2,3,4].some(k=>full(x+u,y+k,z+v))))))continue;at={d,x,z};}
          if(!at)continue;list.push({x:b.x+(at.x+.5)*CELL,y:(y+1)*CELL,z:b.z+(at.z+.5)*CELL});break;
        }
      }
      list.sort((a,b)=>b.y-a.y);best=list[0]||null;
      if(this.launch>0&&best){
        // The camera has arrived on its angle by then, whatever the roof.
        const yaw=this.yawAt(this.duration)+.35,solid=(x,y,z)=>y<0||s.buildings.some(b=>x>b.x&&x<b.x+b.width&&z>b.z&&z<b.z+b.depth&&y<b.height+(b.landmark?48:4)&&(b.landmark&&y>=b.height||spatial.occupied(b,Math.floor((x-b.x)/CELL),Math.min(b.ny-1,Math.floor(y/CELL)),Math.floor((z-b.z)/CELL))));let least=Infinity;
        for(const p of list.slice(0,40))for(const hand of [1,-1]){const bad=rocket.clutter([p.x,p.y,p.z],yaw,hand,solid);if(bad<least){least=bad;best={...p,hand};}if(!bad)return this.peak=best;}
      }
      return this.peak=best||this.game.gorillas[this.winner];
    }
    // Something that is not part of the walls stands on this roof, or it is no flat roof at all.
    taken(b){const i=this.shadow.buildings.indexOf(b);return this.game.props?.some(p=>p.alive&&p.building===i)||this.bulky?.(i)||false;}
    yawAt(t){return .9+clamp(t/this.duration,0,1)*4.4;}
    // Round the city once, slowly sinking, and at the end close round the winner.
    view(t){
      const k=clamp(t/this.duration,0,1),yaw=this.yawAt(t),pitch=.50-.14*Math.sin(k*Math.PI)-.06*k,distance=this.size*(1.02-.20*Math.sin(k*Math.PI))+this.lift*.55,wide={yaw,pitch,distance,target:[this.center[0],58+this.lift*.22,this.center[2]]};
      const end=smoothstep((t-(this.duration-FILM.finale-.2))/2.3);if(!(end>0))return wide;const p=this.crown(),near={yaw:yaw+.35,pitch:.13,distance:118,target:[p.x,p.y+19,p.z]};
      return {yaw:wide.yaw+(near.yaw-wide.yaw)*end,pitch:wide.pitch+(near.pitch-wide.pitch)*end,distance:Math.exp(Math.log(wide.distance)*(1-end)+Math.log(near.distance)*end),target:wide.target.map((n,i)=>n+(near.target[i]-n)*end)};
    }
    step(seconds){
      const s=this.shadow,last=this.duration-FILM.finale,dt=clamp(seconds,0,.1);this.time=this.loop?this.time+dt:Math.min(this.total,this.time+dt);const t=Math.min(this.time,this.duration);
      // Whoever answers with the last banana is hit already, yet still on their feet for this throw.
      // Every throw is over when the winner is crowned, or it would bring the beaten one back.
      for(const q of this.scenes){if(!q.landed&&t>=q.start){this.stand(q.round,q.index);s.gorillas[q.player].alive=true;}if(!q.landed&&(t>=q.end||t>=last)){q.landed=true;this.strike(q);}}
      for(const h of s.impacts)h.age+=dt;for(const q of s.topples){q.age+=dt;q.landed=q.age>=q.duration;}
      if(t>=last&&!s.crowned){s.crowned=true;const p=this.crown();s.gorillas=s.gorillas.map((g,i)=>i===this.winner?{...g,...p,alive:true}:{...g,alive:false});s.winner=this.winner;s.impacts=[];s.impact=null;}
      if(s.crowned)s.gorillas[this.winner].heading=Math.PI/2-this.view(t).yaw;
      // Hours pass between the throws at the pace of the match, then quickly into the night.
      const now=this.scenes.findLast?.(q=>t>=q.start)??this.scenes.filter(q=>t>=q.start).at(-1),next=now&&this.scenes[this.scenes.indexOf(now)+1],a=now?this.hours[now.round]:this.first,b=next?this.hours[next.round]:this.night,part=now?smoothstep((t-now.start)/Math.max(.1,(next?next.start:last+.8)-now.start)):0;
      this.hour=a+(b-a)*part;s.dayHour=Math.round(this.hour%24*12)/12%24;this.round=now?now.round:0;this.pose=this.view(t);const u=this.aloft;this.ship=null;
      if(u!==null&&s.crowned){const q=this.ship=rocket.flight(this.stage.home,this.stage.yaw,u,this.stage.hand),g=s.gorillas[this.winner];[g.x,g.y,g.z]=q.rider;g.heading=Math.PI/2-q.pose.yaw;g.aloft=u>rocket.ACT.arrive;this.pose=q.pose;}
      return s;
    }
    // Lines to be drawn: finished ones glow on, the one in flight grows behind its banana.
    lines(){const t=this.time,fade=1-.75*smoothstep((t-(this.duration-FILM.finale))/1.2);return this.scenes.filter(q=>t>q.start).map(q=>{const k=clamp((t-q.start)/q.fly,0,1),n=(q.line.length-1)*k,i=Math.floor(n),f=n-i,head=i>=q.line.length-1?null:q.line[i].map((v,j)=>v+(q.line[i+1][j]-v)*f);return {player:q.player,points:head?[...q.line.slice(0,i+1),head]:q.line,head,alpha:fade*(head?1:.6+.3*Math.exp(-(t-q.end)*.9))};});}
  }
  class ImpactReplay {
    constructor(shot,hit,wind,gravity,windZ){
      this.shot=copy(shot);this.hit=copy(hit);this.wind=wind;this.gravity=gravity;this.windZ=windZ;
      const drift=(shot.windScale??1)/5*shot.time,velocity=[shot.vx+wind*drift,shot.vy-gravity*shot.time,shot.vz+windZ*drift];
      const speed=Math.hypot(...velocity)||1;
      this.start=Math.max(0,shot.time-Math.min(2.4,85/(speed*1.25)));
      this.approach=Math.min(1.25,(shot.time-this.start)/1.65);
      this.explosionDuration=1.7/.65+1;
      this.duration=this.approach+this.explosionDuration;
      // Look back along the incoming path so the struck facade faces the replay camera.
      this.target=[hit.x,hit.y+5,hit.z];
      this.eye=[hit.x-velocity[0]/speed*125,hit.y+85-velocity[1]/speed*70,hit.z-velocity[2]/speed*125];
      if(Math.hypot(this.eye[0]-hit.x,this.eye[2]-hit.z)<30)this.eye[2]+=65;
    }
    /* Keeps the first act in sight. The first call chooses a place that stays free for the whole act as far as can be
       foreseen; later calls look again and cut to a better place as soon as something moves in between. */
    look(game,old,elapsed=0){
      if(this.checked!==undefined&&elapsed-this.checked<.12)return false;const first=this.checked===undefined;this.checked=elapsed;
      const early=elapsed<this.approach,when=[...(early?[{old}]:[]),...[0,.3,.6,1,1.5,2.1,2.8].map(t=>({ahead:Math.max(0,early?this.approach-elapsed:0)+t}))].filter((m,i)=>i<2||m.ahead<this.duration-elapsed+.3);
      if(!first&&(elapsed-this.cutAt<.45||!clipSight(game,when.slice(0,2))(this.target,this.eye)))return false;
      // A house that breaks at once is best seen from the side: hit and fall share one picture, and it never comes at the lens.
      const tower=first&&(game.topples||[]).filter(q=>q.age<.3&&q.height>=32).reduce((a,q)=>!a||q.count>a.count?q:a,null);
      if(tower){
        const [x,y,z]=towerPoints(game,tower,.6)[0],gap=Math.hypot(x-this.hit.x,z-this.hit.z),side=Math.atan2(-tower.dir.z,tower.dir.x),yaw=looking(this.eye,this.target).yaw;
        if(gap<130){this.target=[(x+this.hit.x)/2,(y+this.hit.y)/2+4,(z+this.hit.z)/2];this.wish={target:this.target,yaw:side+(Math.cos(side-yaw)<0?Math.PI:0),pitch:.5,distance:clamp(150+tower.height*.9+gap*.5,190,330)};}
      }
      const share=clipSight(game,when),wish=this.wish??={target:[...this.target],...looking(this.eye,this.target)};
      const pose=clearPose(game,wish,[],(target,eye)=>share(target,eye)*11);
      if(!first&&share(pose.target,eyeOf(pose))>=share(this.target,this.eye))return false;
      this.eye=eyeOf(pose);this.target=pose.target;this.cutAt=elapsed;return true;
    }
    /* Second act: after the explosion the picture moves on to a falling house and shows it from its first crack.
       at = moment in this clip at which the fall begins; the house stands for a breath before it goes. */
    follow(fall,elapsed=0){
      this.fall=fall;this.cut=Math.max(this.approach+1.15,elapsed);this.duration=this.cut+.4+(fall.duration||1)/.85+1.5;return this;
    }
    frame(elapsed){
      if(this.fall&&elapsed>=this.cut)return {fallAge:(elapsed-this.cut-.4)*.85,impactAge:2,point:{x:this.hit.x,y:this.hit.y,z:this.hit.z},done:elapsed>=this.duration,progress:clamp(elapsed/this.duration,0,1)};
      const t=clamp(elapsed/Math.max(.001,this.approach),0,1);
      const point=spatial.pointAt(this.shot,this.start+(this.shot.time-this.start)*t,this.wind,this.gravity,this.windZ);
      // Physics may stop at a sub-step collision point; use that exact point at contact.
      if(t===1)Object.assign(point,{x:this.hit.x,y:this.hit.y,z:this.hit.z});
      return {point,impactAge:(elapsed-this.approach)*1.7/this.explosionDuration,done:elapsed>=this.duration,progress:clamp(elapsed/this.duration,0,1)};
    }
  }
  // Decorative life owns no game state and never consumes the gameplay RNG.
  const hash=n=>{const h=Math.sin(n*127.1+37.7)*43758.5453;return h-Math.floor(h);};
  const vehicles=['car','taxi','bus','van','tram','firetruck'];
  const ALARM=6.5;
  class AmbientLife {
    constructor(game) {
      const layout=this.layout=streetLayout(game),{left,right,back,front,shore}=layout.bounds;
      const seed=(game.plots[0]?.seed||0)%1000,sailing=coastline(game);
      this.actors=[];this.alarms=[];this.lanes=[];this.truck=null;this.heli=null;
      const add=(kind,route,speed,offset,y=1.5,extra={})=>{
        const lengths=route.map((p,i)=>Math.hypot(p[0]-route[(i+1)%route.length][0],p[1]-route[(i+1)%route.length][1]));
        const actor={kind,route,lengths,length:lengths.reduce((a,b)=>a+b,0),speed,offset,y,travel:0,pace:1,panic:0,phase:offset*17,pose:[0,y,0],heading:0,...extra};
        actor.loop=route.length===2?lengths[0]:actor.length;this.actors.push(actor);return actor;
      };
      // Every circuit keeps its block on the right, so lanes never cross. Room for about fifty vehicles.
      const fleet=['car','taxi','van','car','bus','car','car'],rings=circuits(game,layout),middle=[(game.gorillas[0].x+game.gorillas[1].x)/2,(game.gorillas[0].z+game.gorillas[1].z)/2];
      const busy=c=>Math.hypot((c.box.x0+c.box.x1)/2-middle[0],(c.box.z0+c.box.z1)/2-middle[1]);let cars=0;
      rings.map((c,i)=>({c,i})).sort((a,b)=>busy(a.c)-busy(b.c)).forEach(({c,i},rank)=>{
        if(cars>=52)return;const size=(c.box.x1-c.box.x0+c.box.z1-c.box.z0)/PLOT,n=rank<12&&size>3?3:size>2?2:1,lane=[],start=hash(seed+i*7);cars+=n;
        for(let k=0;k<n;k++)lane.push(add(fleet[(i*3+k*2)%fleet.length],c.route,12+i%3,start+k/n+hash(seed+i*5+k)*.08));
        this.lanes.push(lane);
      });
      // A tram shuttles along the widest avenue; blocks never reach across it.
      const line=layout.streets.filter(s=>s.avenue).sort((a,b)=>b.width-a.width||b.length-a.length)[0];
      if(line){
        const at=(d,w)=>[line.x1+line.ux*d-line.uz*w,line.z1+line.uz*d+line.ux*w],a=42,b=line.length-42,route=[at(a,3.4),at(b,3.4),at(b,-3.4),at(a,-3.4)];
        this.tramLine=line;this.lanes.push([add('tram',route,15,.1),add('tram',route,15,.6)]);
      }
      // Wrapping happens in the distance haze, beyond the playable city.
      const coast=(z,dir,speed,list)=>this.lanes.push(list.map(([kind,offset])=>add(kind,[[-1750*dir,z],[1750*dir,z]],speed,offset)));
      coast(front-5,1,16,[['bus',.48],['car',.58],['van',.38],['car',.2],['taxi',.72]]);
      coast(front-13,-1,19,[['taxi',.57],['car',.47],['car',.67],['bus',.3]]);
      // On a river everything passes closer by, between the two banks.
      const [a1,a2,a3,a4]=game.landscape==='river'?[152,176,206,236]:[205,262,345,470];
      add('sailboat',[[-1600,shore+a1],[1600,shore+a1]],5,.53,-2);
      add('sailboat',[[1600,shore+a2],[-1600,shore+a2]],4,.61,-2);
      add('boat',[[1600,shore+a3],[-1600,shore+a3]],8,.44,-2);
      add('ferry',[[-1600,shore+a4],[1600,shore+a4]],10,.42,-2);
      // Launches go round and round in the canals.
      for(const [i,w] of layout.water.entries()){
        const along=w.z1-w.z0>w.x1-w.x0,x0=w.x0+(along?24:20),x1=w.x1-(along?24:20),z0=w.z0+(along?20:24),z1=w.z1-(along?20:24);
        if(x1-x0<8||z1-z0<8)continue;const lane=[0,.5].slice(0,Math.max(x1-x0,z1-z0)>140?2:1).map(k=>add('launch',rounded([[x0,z0],[x1,z0],[x1,z1],[x0,z1]],5),3.4,k+hash(i+seed)*.2,-2.2));this.lanes.push(lane);
      }
      // Pavement strolls around single blocks; the promenade is always busy.
      const blocks=game.plots.filter(p=>p.kind!=='water').filter((p,i)=>hash(seed+i*3.7)<.5).slice(0,30);
      blocks.forEach((p,i)=>{
        const a=p.x-1.2,b=p.x+73.2,c=p.z-1.2,d=p.z+73.2,ring=[[a,c],[b,c],[b,d],[a,d]];
        add('walker',i%2?ring:ring.reverse(),1.8+hash(i+seed)*1.1,hash(i*5+seed),3,{tone:i%6});
      });
      for(let i=0;i<9;i++)add('walker',[[left+45,front+6],[right-45,front+6],[right-45,front+12],[left+45,front+12]],2+i%3*.35,i/9+hash(i)*.05,4,{tone:i%6});
      this.guests(game,middle,seed);this.skies(game,seed);
      /* Birds travel: each flock follows a long, winding course over the roofs, one along the beach, and the starlings
         swarm on a course of their own. `x`, `z` name the place it has reached. */
      const top=Math.max(60,...game.buildings.map(b=>b.height)),wide=(right-left)/2,deep=(front-back)/2,cx=(left+right)/2,cz=(back+front)/2;
      const course=(i,options)=>({cx,cz,ax:wide*(.62+.3*hash(seed+i*11)),az:deep*(.55+.35*hash(seed+i*13)),a:hash(seed+i*3)*6.28,b:hash(seed+i*5)*6.28,speed:20,height:Math.min(230,Math.max(105,top*.8))+i*15,startle:0,gull:false,...options});
      this.flocks=[course(0,{}),course(1,{speed:17}),course(2,{speed:23}),course(3,{gull:true,cz:sailing(cx)+26,az:20,height:52,speed:15}),course(4,{swarm:true,ax:wide*.5,az:deep*.5,height:Math.max(150,top*.95),speed:26})];
      for(const flock of this.flocks)[flock.x,flock.z]=this.along(flock,0);
      this.flocks.forEach((flock,f)=>{for(let i=0;i<(flock.swarm?26:8);i++)this.actors.push({kind:'bird',flock,index:i,phase:hash(f*8+i)*6.28,pose:[flock.x,flock.height,flock.z],heading:0,panic:0,tone:flock.gull?1:0});});
      this.time=0;this.lastClock=null;
      this.update(0,true);
    }
    // Where a flock is at a time: two slow waves of different length, so the course never quite repeats, and small bends in it.
    along(flock,t) {
      const w=flock.speed/Math.hypot(flock.ax,flock.az*1.3);
      return [flock.cx+flock.ax*Math.sin(t*w+flock.a)+12*Math.sin(t*.31+flock.b),flock.cz+flock.az*Math.sin(t*w*1.31+flock.b)+(flock.gull?5:12)*Math.cos(t*.27+flock.a)];
    }
    /* Traffic in the sky, all of it outside the city and therefore never in the way of a banana. Something special stays
       special: one or two balloons over every third city, a sightseeing zeppelin over every eighth, and none where the
       zeppelin with the presents flies already. Only a small plane passes far away, over most of them. */
    skies(game,seed) {
      const {left,right,back,front}=this.layout.bounds,cx=(left+right)/2,cz=(back+front)/2,lift=game.landscape==='mountains'?70:0;
      const craft=(kind,tone,out,speed,height,start,bob=0)=>this.actors.push({kind,tone,sky:{cx,cz,rx:(right-left)/2+out,rz:(front-back)/2+out,speed,height:height+lift,start,bob},pose:[0,0,0],heading:0,panic:0,phase:start});
      const guest=hash(seed+31),gifts=(game.props||[]).some(p=>p.type==='airship');
      for(let i=0,n=guest<.10?2:guest<.33?1:0;i<n;i++)craft('balloon',Math.floor(hash(seed+i*17)*5),170+hash(seed+i*7)*130,(5+hash(seed+i)*2)*(hash(seed+3)<.5?-1:1),150+hash(seed+i*5)*130,hash(seed+13)*6.28+i*(1.3+hash(seed+i*9)),9);
      if(!gifts&&guest>.875)craft('skyship',0,340,-13,285,hash(seed+21)*6.28,4);
      if(hash(seed+37)<.7)craft('plane',seed%3,850,46,330,hash(seed+23)*6.28,8);
    }
    sail(craft) {
      const s=craft.sky,r=(s.rx+s.rz)/2,a=s.start+this.time*s.speed/r,turn=Math.sign(s.speed);
      craft.pose[0]=s.cx+Math.cos(a)*s.rx;craft.pose[2]=s.cz+Math.sin(a)*s.rz;craft.pose[1]=s.height+Math.sin(this.time*.13+s.start*4)*s.bob;
      craft.heading=craft.kind==='balloon'?s.start+this.time*.03:Math.atan2(-Math.sin(a)*s.rx*turn,Math.cos(a)*s.rz*turn);
    }
    // People on the roof terraces; the renderer seats them at the tables it has built. They jump up and run when it bangs.
    guests(game,middle,seed) {
      const cell=spatial.CELL,taken=(game.props||[]).filter(p=>p.building!==undefined);
      const roofs=game.buildings.map((b,i)=>({b,i,d:Math.hypot(b.x+b.width/2-middle[0],b.z+b.depth/2-middle[1])})).filter(({b,i})=>b.player===undefined&&!b.landmark&&b.ny>2&&b.nx>4&&b.nz>4&&!taken.some(p=>p.building===i)).sort((a,b)=>a.d-b.d).slice(0,40);
      roofs.forEach(({b,i},k)=>{
        if(hash(seed+k*5)<.22)return;const count=2+Math.floor(hash(seed+k*3)*3);
        for(let n=0;n<count;n++){
          const side=Math.floor(hash(seed+k*7)*4),t=.3+.4*hash(seed+k*11+n*3)+n*.05,x=side<2?b.x+b.width*t:side===2?b.x+4.4:b.x+b.width-4.4,z=side<2?(side?b.z+4.4:b.z+b.depth-4.4):b.z+b.depth*t;
          if(!spatial.occupied(b,Math.floor((x-b.x)/cell),b.ny-1,Math.floor((z-b.z)/cell)))continue;
          const inner=3.6;this.actors.push({kind:'guest',seat:n,building:i,house:b,box:[b.x+inner,b.z+inner,b.x+b.width-inner,b.z+b.depth-inner],face:0,flee:null,home:[x,b.height,z],pose:[x,b.height,z],heading:Math.atan2(middle[0]-x,middle[1]-z)+(hash(k+n)-.5),phase:hash(n*3+k)*6.28,tone:Math.floor(hash(k*5+n)*6),panic:0});
        }
      });
    }
    // A bang at a place: traffic brakes, people run, birds take off.
    react(place,radius=200){
      if(![place?.x,place?.z].every(Number.isFinite))return;
      this.alarms.push({x:place.x,z:place.z,radius,at:this.time});
      if(this.alarms.length>6)this.alarms.shift();
      for(const flock of this.flocks)if(Math.hypot(flock.x-place.x,flock.z-place.z)<radius*2.2)flock.startle=1;
      for(const a of this.actors)if(a.kind==='guest'&&Math.hypot(a.home[0]-place.x,a.home[2]-place.z)<radius)this.scare(a,place);
      if(radius>=180)this.waking={x:place.x,z:place.z,at:this.time,radius:radius*1.6};
    }
    // Away from the bang to the far side of the roof, as far as it still stands.
    scare(a,place) {
      const cell=spatial.CELL,b=a.house,[x0,z0,x1,z1]=a.box,dx=a.pose[0]-place.x,dz=a.pose[2]-place.z,d=Math.hypot(dx,dz)||1,held=k=>{const x=clamp(a.home[0]+dx/d*k,x0,x1),z=clamp(a.home[2]+dz/d*k,z0,z1);return spatial.occupied(b,Math.floor((x-b.x)/cell),b.ny-1,Math.floor((z-b.z)/cell))?[x,z]:null;};
      let to=null;for(const k of [8,16,24,32,40]){const p=held(k);if(!p)break;to=p;}
      if(to&&Math.hypot(to[0]-a.home[0],to[1]-a.home[2])<7){const s=hash(a.phase)>.5?1:-1,p=[clamp(a.home[0]-dz/d*22*s,x0,x1),clamp(a.home[2]+dx/d*22*s,z0,z1)];if(spatial.occupied(b,Math.floor((p[0]-b.x)/cell),b.ny-1,Math.floor((p[1]-b.z)/cell)))to=p;}
      if(!(a.panic>.3))a.flee=to;a.panic=1;
    }
    // Where windows light up after a bang, for the shader: centre, radius of the wave, share of rooms still awake.
    wake(dark=1) {
      const w=this.waking,t=w?this.time-w.at:0;if(!w||t>16||dark<.05)return [0,0,0,0];
      return [w.x,w.z,Math.min(w.radius,40+t*210),.75*smoothstep(t*2)*(1-smoothstep((t-5)/11))];
    }
    // A helicopter comes in from the sea after a large collapse, circles the place and leaves again.
    summon(place){
      if(![place?.x,place?.z].every(Number.isFinite))return null;
      const at=[place.x,Math.max(70,place.y||0)+62,place.z];
      if(this.heli){this.heli.goal=at;this.heli.until=this.time+45;return this.heli;}
      const {left,right,shore}=this.layout.bounds;
      this.heli={kind:'heli',pose:[place.x<(left+right)/2?left-260:right+260,190,shore+320],goal:at,until:this.time+45,heading:0,phase:0,panic:0,speed:0};
      this.actors.push(this.heli);return this.heli;
    }
    hover(h,step){
      const gone=this.time>h.until,{bounds:{left,shore}}=this.layout,turn=this.time*.32,goal=gone?[left-700,260,shore+500]:[h.goal[0]+Math.cos(turn)*78,h.goal[1]+Math.sin(turn*1.7)*6,h.goal[2]+Math.sin(turn)*78];
      const d=goal.map((v,i)=>v-h.pose[i]),l=Math.hypot(...d);h.speed+=(Math.min(95,l*.9)-h.speed)*(1-Math.exp(-step*1.4));
      const go=Math.min(l,h.speed*step);if(l>.01)for(let i=0;i<3;i++)h.pose[i]+=d[i]/l*go;
      const face=l>60?Math.atan2(d[0],d[2]):Math.atan2(h.goal[0]-h.pose[0],h.goal[2]-h.pose[2]);h.heading+=angleDelta(h.heading,face)*(1-Math.exp(-step*2));
      if(gone&&l<30){this.actors=this.actors.filter(a=>a!==h);this.heli=null;}
    }
    // One fire engine drives along real streets and stays at the last major damage.
    dispatch(place){
      const {nodes,streets,bounds}=this.layout;
      if(nodes.length<2||![place?.x,place?.z].every(Number.isFinite))return null;
      // Nearest point on any street, then the shortest way through the junctions.
      const foot=(x,z)=>{let best=null;for(const s of streets){const t=clamp((x-s.x1)*s.ux+(z-s.z1)*s.uz,0,s.length),p=[s.x1+s.ux*t,s.z1+s.uz*t],d=Math.hypot(p[0]-x,p[1]-z);if(s.junctions.length&&(!best||d<best.d))best={s,t,p,d};}return best;};
      const beside=f=>f.s.junctions.reduce((a,j)=>Math.abs(j.at-f.t)<Math.abs(a.at-f.t)?j:a).node;
      let truck=this.truck;
      if(!truck){
        const x=place.x<(bounds.left+bounds.right)/2?bounds.left+16.5:bounds.right-16.5;
        truck=this.truck={kind:'firetruck',pose:[x,1.5,bounds.front-24],heading:0,panic:0,phase:0};this.actors.push(truck);
      }
      const from=foot(truck.pose[0],truck.pose[2]),to=foot(place.x,place.z),start=beside(from),end=beside(to),cost=new Map([[start,0]]),back=new Map(),open=new Set([start]);
      while(open.size){
        let node=null;for(const n of open)if(!node||cost.get(n)<cost.get(node))node=n;if(node===end)break;open.delete(node);
        for(const {node:next,length} of node.links){const c=cost.get(node)+length;if(c<(cost.get(next)??Infinity)){cost.set(next,c);back.set(next,node);open.add(next);}}
      }
      const way=[];for(let n=end;n;n=back.get(n))way.unshift([n.x,n.z]);
      const path=[[truck.pose[0],truck.pose[2]],from.p,...way,to.p];
      // Do not overshoot the last junction only to turn round.
      if(path.length>4){const [a,b,c]=path.slice(-3);if((b[0]-a[0])*(c[0]-b[0])+(b[1]-a[1])*(c[1]-b[1])<-1)path.splice(-2,1);const [d,e,f]=path.slice(1,4);if((e[0]-d[0])*(f[0]-e[0])+(e[1]-d[1])*(f[1]-e[1])<-1)path.splice(2,1);}
      Object.assign(truck,{path,travel:0,arrived:false,goal:[place.x,place.y||0,place.z]});
      return truck;
    }
    drive(truck,step){
      truck.travel+=step*62;
      let left=truck.travel;
      for(let i=1;i<truck.path.length;i++){
        const a=truck.path[i-1],b=truck.path[i],length=Math.hypot(b[0]-a[0],b[1]-a[1]);
        if(length>.01)truck.heading=Math.atan2(b[0]-a[0],b[1]-a[1]);
        if(left<=length){const t=length?left/length:1;truck.pose[0]=a[0]+(b[0]-a[0])*t;truck.pose[2]=a[1]+(b[1]-a[1])*t;if(i===truck.path.length-1)this.pullOver(truck,length-left);return;}
        left-=length;
      }
      const end=truck.path.at(-1);truck.pose[0]=end[0];truck.pose[2]=end[1];truck.arrived=true;this.pullOver(truck,0);
    }
    // On the last metres everybody takes a side of the street, so that several fit in next to each other.
    pullOver(truck,left){const by=(truck.lane||0)*smoothstep(1-left/36);truck.pose[0]+=Math.cos(truck.heading)*by;truck.pose[2]-=Math.sin(truck.heading)*by;}
    place(actor){
      let distance=((actor.offset*actor.loop+actor.travel)%actor.loop+actor.loop)%actor.loop,index=0;
      while(index<actor.lengths.length-1&&distance>actor.lengths[index])distance-=actor.lengths[index++];
      const a=actor.route[index],b=actor.route[(index+1)%actor.route.length],t=distance/actor.lengths[index];
      actor.pose[0]=a[0]+(b[0]-a[0])*t;actor.pose[2]=a[1]+(b[1]-a[1])*t;
      const heading=Math.atan2(b[0]-a[0],b[1]-a[1]);
      actor.heading=actor.backwards?heading+Math.PI:heading;actor.pose[1]=actor.y;
      actor.progress=(actor.offset*actor.loop+actor.travel)%actor.loop;
    }
    update(clock,frozen=false) {
      const step=this.lastClock!==null&&!frozen?Math.max(0,Math.min(50,clock-this.lastClock))/1000:0;
      this.lastClock=clock;this.time+=step;
      this.alarms=this.alarms.filter(a=>this.time-a.at<ALARM);
      for(const actor of this.actors)if(actor.route){
        const alarm=this.alarms.length&&this.alarms.find(a=>Math.hypot(actor.pose[0]-a.x,actor.pose[2]-a.z)<a.radius);
        let goal=1;
        if(alarm&&actor.kind==='walker'){
          goal=5.5;actor.panic=1;
          if(!actor.fleeing){
            // Pick whichever way round the block leads away from the blast.
            const h=actor.heading,away=(actor.pose[0]-alarm.x)*Math.sin(h)+(actor.pose[2]-alarm.z)*Math.cos(h);
            if(away<0)actor.backwards=!actor.backwards;
            actor.fleeing=true;
          }
        } else if(alarm&&vehicles.includes(actor.kind))goal=0;
        else {actor.panic=Math.max(0,actor.panic-step*.5);if(actor.panic>0&&actor.kind==='walker')goal=3;else actor.fleeing=false;}
        actor.goal=goal;
      }
      for(const lane of this.lanes)for(const actor of lane)for(const other of lane)if(other!==actor){
        const gap=((other.progress-actor.progress)%actor.loop+actor.loop)%actor.loop;
        if(gap<24&&gap>0)actor.goal=Math.min(actor.goal,other.pace*(gap<19?0:.9));
      }
      for(const actor of this.actors)if(actor.route){
        // Settled traffic moves with exactly its nominal speed at any frame rate.
        if(actor.pace!==actor.goal){
          actor.pace+=(actor.goal-actor.pace)*(1-Math.exp(-step*(actor.goal<actor.pace?6:1.8)));
          if(Math.abs(actor.pace-actor.goal)<.004)actor.pace=actor.goal;
        }
        actor.braking=actor.goal<.5&&vehicles.includes(actor.kind);actor.alarmed=actor.braking&&this.alarms.length>0&&this.alarms.some(a=>Math.hypot(actor.pose[0]-a.x,actor.pose[2]-a.z)<a.radius*1.25);
        actor.travel+=step*actor.speed*actor.pace*(actor.backwards?-1:1);
        this.place(actor);
      }
      for(const a of this.actors)if(a.kind==='guest'){
        // Frightened guests start, run for the far side, tremble there and come back when it is quiet.
        a.panic=Math.max(0,a.panic-step*.13);const p=1-a.panic,shaky=smoothstep(a.panic*2),w=this.time*3.2+a.phase,out=a.panic>0&&a.flee?smoothstep((p-.05)/.24)*(1-smoothstep((p-.66)/.34)):0,to=a.flee||[a.home[0],a.home[2]],dx=to[0]-a.home[0],dz=to[1]-a.home[2];
        a.pose[0]=a.home[0]+dx*out+Math.sin(w)*1.6*shaky*(1-out*.5);a.pose[2]=a.home[2]+dz*out+Math.cos(w*.8)*1.6*shaky*(1-out*.5);a.running=a.panic>0&&a.flee&&(p>.05&&p<.29||p>.66&&p<.95)?1:0;
        a.rest??=a.heading;a.heading=a.running?Math.atan2(dx,dz)+(p>.5?Math.PI:0):a.rest;
      }
      if(this.truck&&!this.truck.arrived)this.drive(this.truck,step);
      if(this.heli&&step)this.hover(this.heli,step);
      for(const flock of this.flocks)flock.startle=Math.max(0,flock.startle-step*.085);
      for(const craft of this.actors)if(craft.sky)this.sail(craft);
      for(const bird of this.actors)if(bird.kind==='bird'){
        /* A loose arrow head: everyone flies where the leader was a moment ago, a little to the side. Starlings keep no
           order. Frightened birds climb and scatter, then close up again. */
        const {flock,index:i,phase}=bird,wild=smoothstep(flock.startle*1.4),rank=flock.swarm?1.2+1.2*Math.sin(i*2.4+this.time*.21):Math.ceil(i/2)*.34,at=this.time-rank,p=this.along(flock,at),q=this.along(flock,at+.12);
        const way=Math.atan2(q[0]-p[0],q[1]-p[1]),side=(flock.swarm?Math.sin(this.time*.5+i*1.7)*17+Math.sin(i*5.1)*9:(i%2?1:-1)*Math.ceil(i/2)*5+Math.sin(this.time*.6+phase)*1.6)*(1+wild*3.2)+wild*Math.sin(phase*3)*24;
        bird.pose[0]=p[0]+Math.cos(way)*side;bird.pose[2]=p[1]-Math.sin(way)*side;
        bird.pose[1]=flock.height+Math.sin(this.time*.45+rank)*(flock.swarm?5:3)+(flock.swarm?Math.sin(this.time*.7+i*1.3)*9:i%3*.8)+wild*(55+i%9*9);
        if(!i){flock.x=p[0];flock.z=p[1];}
        bird.heading=way;bird.panic=wild;bird.flap=this.time*(9+i%3+wild*9)+phase;
      }
      return this.actors;
    }
  }
  const api={daylight,explosionLight,streetLayout,coastline,weathers,hash,smoothstep,obstacle,eyeOf,clearPose,stretch,rect,overlap,panelLayout,lens,lensLift,frameDuel,overviewPose,surveyPose,foreground,towerView,decisiveFall,forecast,climax,canyonView,rubbleView,Film,smoothPath,strain,breakLine,fallingMass,clipSight,seenShare,findThrower,hitPose,fallHidden,towerPoints,circuits,CameraRig,ImpactReplay,AmbientLife};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.GorillaView3D=api;
})(typeof globalThis!=='undefined'?globalThis:this);
