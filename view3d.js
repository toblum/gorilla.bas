/* Presentation state only: independent of scoring, physics updates and WebGL. */
(function(root) {
  'use strict';
  const spatial=typeof module!=='undefined'&&module.exports?require('./engine3d.js'):root.Gorillas3D;
  const copy=value=>JSON.parse(JSON.stringify(value));
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  const angleDelta=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
  const smoothstep=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
  // How each kind of weather changes light and visibility. Purely optical.
  const weathers={
    clear:{direct:1,ambient:1,cloud:.36,haze:1,mist:0,wet:0,rain:0,grey:0},
    cloudy:{direct:.55,ambient:1.05,cloud:.74,haze:.86,mist:0,wet:0,rain:0,grey:.35},
    rain:{direct:.24,ambient:.98,cloud:.96,haze:.66,mist:.00035,wet:1,rain:1,grey:.72},
    fog:{direct:.34,ambient:1.06,cloud:.62,haze:.56,mist:.00105,wet:.25,rain:0,grey:.6}
  };
  function daylight(game) {
    const sun=spatial.sunPosition(game),bounds=spatial.cityBounds(game),z=(bounds.back+bounds.front)/2;
    const weather=weathers[game.weather]||weathers.clear;
    const night=clamp(-sun.y/200,0,1),sunlight=clamp(sun.y/110,0,1);
    // The moon stands opposite the sun; both fade out while they swap at the horizon.
    const moonlight=clamp((-sun.y-25)/180,0,1);
    const direction=sun.y>0?[sun.x,sun.y,sun.z-z]:[-sun.x,-sun.y+60,(z-sun.z)*.8],length=Math.hypot(...direction);
    const warmth=clamp(Math.abs(sun.hour-12)/6.5,0,1),artificial=clamp((warmth-.55)/.3,0,1);
    const overnight=sun.hour<12?sun.hour+24:sun.hour;
    const sleeping=smoothstep((overnight-22)/4)*(1-smoothstep((overnight-28)/2));
    const mix=(a,b)=>a.map((n,i)=>n+(b[i]-n)*warmth*warmth);
    const darken=(color,nightColor)=>color.map((n,i)=>n+(nightColor[i]-n)*night);
    const grey=color=>{const l=color[0]*.3+color[1]*.55+color[2]*.15,to=[l*.93,l*.97,l];return color.map((n,i)=>clamp(n+(to[i]-n)*weather.grey,0,1));};
    return {sun,direction:direction.map(v=>v/length),
      ambient:grey(darken(mix([.67,.70,.75],[.60,.54,.60]),[.245,.29,.43]).map(v=>v*weather.ambient)),
      direct:sun.y>0?mix([.55,.50,.40],[.62,.37,.19]).map(v=>v*sunlight*weather.direct):[.12,.155,.25].map(v=>v*moonlight*weather.direct),
      artificial,night,sunlight,moonlight,weather,
      fog:grey(darken(mix([.72,.82,.85],[.89,.62,.47]),[.075,.11,.20])),
      sky:grey(darken(mix([.33,.58,.77],[.30,.33,.52]),[.02,.035,.09])),
      windowRate:(.07+.51*Math.max(artificial,weather.rain*.45))*(1-.8*sleeping),seed:(game.plots[0]?.seed||0)%997,
      label:sun.y<=0?'Nacht':sun.hour<7?'Morgengrauen':sun.hour<11?'Vormittag':sun.hour<14?'Mittag':sun.hour<17?'Nachmittag':'Sonnenuntergang'};
  }
  // Streets are derived from the gaps between plots, so avenues of any width work.
  const PLOT=72,KERB=3;
  function streetLayout(game) {
    const bounds=spatial.cityBounds(game),unique=key=>[...new Set(game.plots.map(p=>p[key]))].sort((a,b)=>a-b);
    const columns=unique('x'),rows=unique('z');
    const gaps=list=>list.slice(0,-1).map((n,i)=>{
      const from=n+PLOT+KERB,to=list[i+1]-KERB,width=to-from;
      return {from,to,width,centre:(from+to)/2,lane:width>30?width*.27:width/4,avenue:width>30};
    });
    return {bounds,columns,rows,vertical:gaps(columns),horizontal:gaps(rows)};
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
    const pulse=1+.22*Math.sin(hit.age*28);
    return {strength:2.7*Math.exp(-hit.age*3.5)*(1-hit.age/1.35)*pulse,radius:Math.max(110,Math.min(250,hit.radius*10))};
  }
  class CameraRig {
    constructor(){
      this.pose={yaw:.42,pitch:.6,distance:1080,target:[0,55,30]};this.views=[null,null];this.player=null;this.round=null;this.game=null;this.time=0;
      // 'follow' chases a flying banana and then hands back the thrower's own view.
      this.mode='follow';this.chase=null;this.shake=0;this.skipped=null;
    }
    get following(){return Boolean(this.chase);}
    setMode(mode){if(mode!=='free'&&mode!=='follow')return;this.mode=mode;if(mode==='free')this.release();}
    defaultPose(game){
      const a=game.gorillas[game.turn],b=game.gorillas[1-game.turn],gap=Math.hypot(a.x-b.x,a.z-b.z),t=.4;
      return {yaw:Math.atan2(a.x-b.x,a.z-b.z),pitch:.33,distance:clamp(gap*.8+180,470,880),target:[a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t+14,a.z+(b.z-a.z)*t]};
    }
    remember(pose=this.pose){
      if(this.player===null||!this.anchor)return;
      // Stored relative to the regular view behind the thrower, so it still fits after the next round's new starting places.
      const base=this.anchor,c=Math.cos(base.yaw),s=Math.sin(base.yaw),[x,y,z]=pose.target.map((n,i)=>n-base.target[i]);
      this.views[this.player]={yaw:angleDelta(base.yaw,pose.yaw),pitch:pose.pitch-base.pitch,zoom:pose.distance/base.distance,offset:[x*c-z*s,y,x*s+z*c]};
    }
    moveTo(pose,instant=false){
      this.transition=instant?null:{from:copy(this.pose),to:copy(pose),start:this.time};
      if(instant)this.pose=copy(pose);
    }
    home(){return this.chase?.home||this.transition?.to||this.pose;}
    // The impact phase is short; the camera stays long enough to see what the hit has done.
    lingers(game){
      if(!this.chase||this.chase.landed===undefined)return false;
      return this.time-this.chase.landed<(game.collapses?.length?2700:1600);
    }
    // Leaves the chase; the regular view is restored smoothly.
    release(){if(!this.chase)return;const home=this.chase.home;this.chase=null;this.moveTo(home);}
    kick(amount){this.shake=Math.min(1.6,Math.max(this.shake,amount));}
    jolt(){
      const s=this.shake*this.shake,t=this.time/1000;
      return s<.0004?[0,0,0]:[Math.sin(t*41)*s*7,Math.sin(t*53+1.7)*s*6,Math.sin(t*47+4.1)*s*7];
    }
    follow(game,elapsed){
      const chase=this.chase,shot=game.shot,flying=game.phase==='flying'&&shot;
      const ease=1-Math.exp(-elapsed*(flying?4.2:2.6));
      let focus,distance,pitch,yaw=chase.heading;
      if(flying){
        const drift=(shot.windScale??1)/5*shot.time,vx=shot.vx+(game.wind||0)*drift,vz=shot.vz+(game.windZ||0)*drift;
        if(Math.hypot(vx,vz)>6)yaw=Math.atan2(-vx,-vz);
        const goal=game.gorillas[1-game.turn],gap=Math.hypot(goal.x-shot.x,goal.z-shot.z),lead=.3*clamp(gap/260,0,1);
        focus=[shot.x+(goal.x-shot.x)*lead,shot.y+(goal.y-shot.y)*lead*.7,shot.z+(goal.z-shot.z)*lead];
        distance=250+clamp(gap*.22,0,120);pitch=clamp(.34+(shot.y-goal.y)/900,.3,.62);
      } else {
        const hero=game.winner!==null&&game.phase!=='impact'?game.gorillas[game.winner]:null,hit=hero||game.impact||chase.hit||shot;
        if(!hit)return;
        if(!hero)chase.hit={x:hit.x,y:hit.y,z:hit.z};
        yaw=chase.heading+elapsed*.1;focus=[hit.x,hit.y+(hero?14:2),hit.z];distance=hero?210:265;pitch=hero?.3:.46;
      }
      chase.heading+=angleDelta(chase.heading,yaw)*(flying?1-Math.exp(-elapsed*3):1);
      const pose=this.pose;
      pose.yaw+=angleDelta(pose.yaw,chase.heading+chase.yaw)*ease;
      pose.pitch+=(clamp(pitch+chase.pitch,.12,1.35)-pose.pitch)*ease;
      pose.distance+=(distance*chase.zoom-pose.distance)*ease;
      for(let i=0;i<3;i++)pose.target[i]+=(focus[i]-pose.target[i])*ease;
    }
    update(game,time,reduced=false){
      const elapsed=clamp((time-this.time)/1000,0,.1);this.time=time;
      this.shake=reduced?0:this.shake*Math.exp(-elapsed*4.5);
      const fresh=this.game!==game;
      if(fresh||this.round!==game.round||(game.phase==='aiming'&&this.player!==game.turn)){
        if(!fresh)this.remember(this.home());
        else if(this.game)this.views=[null,null];
        // The next player's turn begins while the camera still lingers on the damage.
        const linger=!fresh&&this.round===game.round&&!reduced&&this.lingers(game)?this.chase:null;
        this.chase=null;
        this.game=game;this.round=game.round;this.player=game.turn;
        const destination=this.defaultPose(game),base=this.anchor=copy(destination),saved=this.views[this.player];
        if(saved){
          const c=Math.cos(base.yaw),s=Math.sin(base.yaw),[x,y,z]=saved.offset;
          Object.assign(destination,{yaw:base.yaw+saved.yaw,pitch:clamp(base.pitch+saved.pitch,.12,1.35),distance:clamp(base.distance*saved.zoom,300,1600),target:[base.target[0]+x*c+z*s,base.target[1]+y,base.target[2]-x*s+z*c]});
        }
        if(linger){linger.home=destination;this.chase=linger;}
        else this.moveTo(destination,fresh||reduced);
      }
      if(this.chase&&game.phase==='flying'&&this.chase.shot!==game.shot){const home=this.chase.home;this.chase=null;this.pose=copy(this.pose);this.transition={from:copy(this.pose),to:home,start:time};}
      if(this.chase&&game.phase!=='flying')this.chase.landed??=time;
      if(reduced||(game.phase==='aiming'&&!this.lingers(game)))this.release();
      else if(!this.chase&&this.mode==='follow'&&game.phase==='flying'&&game.shot&&this.skipped!==game.shot){
        this.chase={shot:game.shot,home:copy(this.home()),yaw:0,pitch:0,zoom:1,heading:Math.atan2(-game.shot.vx,-game.shot.vz)};
        if(Math.hypot(game.shot.vx,game.shot.vz)<6)this.chase.heading=this.pose.yaw;
        this.transition=null;
      }
      if(this.chase)this.follow(game,elapsed);
      else if(this.transition){
        const {from,to,start}=this.transition,t=reduced?1:clamp((time-start)/1400,0,1),s=t*t*t*(t*(t*6-15)+10);
        this.pose={yaw:from.yaw+angleDelta(from.yaw,to.yaw)*s,pitch:from.pitch+(to.pitch-from.pitch)*s,distance:from.distance+(to.distance-from.distance)*s,target:from.target.map((n,i)=>n+(to.target[i]-n)*s)};
        if(t===1)this.transition=null;
      }
      return this.pose;
    }
    orbit(yaw,pitch){
      if(this.chase){this.chase.yaw+=yaw;this.chase.pitch=clamp(this.chase.pitch+pitch,-.4,1);return;}
      this.transition=null;this.pose.yaw+=yaw;this.pose.pitch=clamp(this.pose.pitch+pitch,.14,1.35);this.remember();
    }
    zoom(factor){
      if(this.chase){this.chase.zoom=clamp(this.chase.zoom*factor,.5,3);return;}
      this.transition=null;this.pose.distance=clamp(this.pose.distance*factor,330,1500);this.remember();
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
    leaveChase(){if(!this.chase)return;this.skipped=this.game?.shot||null;this.pose=copy(this.chase.home);this.chase=null;}
    overview(){this.leaveChase();const pose={yaw:.42,pitch:.6,distance:1080,target:[0,55,30]};this.moveTo(pose);this.remember(pose);}
    behind(game){this.leaveChase();const pose=this.defaultPose(game);this.moveTo(pose);this.remember(pose);}
    snapshot(){this.remember(this.home());return copy(this.views);}
    restore(views){
      if(!Array.isArray(views)||views.length!==2||views.some(v=>v&&(!['yaw','pitch','zoom'].every(k=>Number.isFinite(v[k]))||Math.abs(v.pitch)>1.4||v.zoom<.2||v.zoom>5||!Array.isArray(v.offset)||v.offset.length!==3||!v.offset.every(n=>Number.isFinite(n)&&Math.abs(n)<3000))))return false;
      this.views=copy(views);return true;
    }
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
    frame(elapsed){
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
      this.actors=[];this.alarms=[];this.lanes=[];this.truck=null;
      const add=(kind,route,speed,offset,y=1.5,extra={})=>{
        const lengths=route.map((p,i)=>Math.hypot(p[0]-route[(i+1)%route.length][0],p[1]-route[(i+1)%route.length][1]));
        const actor={kind,route,lengths,length:lengths.reduce((a,b)=>a+b,0),speed,offset,y,travel:0,pace:1,panic:0,phase:offset*17,pose:[0,y,0],heading:0,...extra};
        actor.loop=route.length===2?lengths[0]:actor.length;this.actors.push(actor);return actor;
      };
      // Concentric circuits in separate districts: right-hand traffic, no crossing lanes.
      const {vertical:v,horizontal:h}=layout,count=Math.max(1,Math.min(3,Math.floor(v.length/2)));
      const fleet=['car','taxi','van','car','bus','car'];
      if(v.length>1&&h.length>1)for(let i=0;i<count;i++) {
        const a=v[Math.floor(i*v.length/count)],b=v[Math.floor((i+1)*v.length/count)-1],t=h[0],u=h[h.length-1];
        for(const side of [1,-1]) {
          const x0=a.centre+side*a.lane,x1=b.centre-side*b.lane,z0=t.centre+side*t.lane,z1=u.centre-side*u.lane;
          const route=side>0?[[x0,z1],[x0,z0],[x1,z0],[x1,z1]]:[[x1,z1],[x1,z0],[x0,z0],[x0,z1]];
          const lane=[];
          for(let n=0;n<5;n++)lane.push(add(fleet[(n+i*2+(side>0?0:3))%fleet.length],route,side>0?12:14,.06+n/5+hash(seed+i*7+n)*.05));
          this.lanes.push(lane);
        }
      }
      // Wrapping happens in the distance haze, beyond the playable city.
      const coast=(z,dir,speed,list)=>this.lanes.push(list.map(([kind,offset])=>add(kind,[[-1750*dir,z],[1750*dir,z]],speed,offset)));
      coast(front-5,1,16,[['bus',.48],['car',.58],['van',.38],['car',.2],['taxi',.72]]);
      coast(front-13,-1,19,[['taxi',.57],['car',.47],['car',.67],['bus',.3]]);
      add('sailboat',[[-1600,shore+205],[1600,shore+205]],5,.53,-2);
      add('sailboat',[[1600,shore+262],[-1600,shore+262]],4,.61,-2);
      add('boat',[[1600,shore+345],[-1600,shore+345]],8,.44,-2);
      add('ferry',[[-1600,shore+470],[1600,shore+470]],10,.42,-2);
      // Pavement strolls around single blocks; the promenade is always busy.
      const blocks=game.plots.filter((p,i)=>hash(seed+i*3.7)<.42).slice(0,26);
      blocks.forEach((p,i)=>{
        const a=p.x-1.2,b=p.x+73.2,c=p.z-1.2,d=p.z+73.2,ring=[[a,c],[b,c],[b,d],[a,d]];
        add('walker',i%2?ring:ring.reverse(),1.8+hash(i+seed)*1.1,hash(i*5+seed),3,{tone:i%6});
      });
      for(let i=0;i<9;i++)add('walker',[[left+45,front+6],[right-45,front+6],[right-45,front+12],[left+45,front+12]],2+i%3*.35,i/9+hash(i)*.05,4,{tone:i%6});
      // Birds circle above green spots and along the beach until something bangs.
      const parks=game.plots.filter(p=>p.kind==='park'||p.kind==='plaza');
      this.flocks=[0,1,2,3].map(i=>{
        const p=parks[Math.floor(hash(seed+i*11)*parks.length)],sea=i===3||!p;
        const x=sea?left+(right-left)*(.3+hash(seed+i)*.4):p.x+36;
        return {x,z:sea?sailing(x)+30:p.z+36,height:sea?52:44+i*13,radius:30+i*7,startle:0,gull:sea};
      });
      this.flocks.forEach((flock,f)=>{for(let i=0;i<8;i++)this.actors.push({kind:'bird',flock,index:i,phase:hash(f*8+i)*6.28,pose:[flock.x,flock.height,flock.z],heading:0,panic:0,tone:flock.gull?1:0});});
      this.time=0;this.lastClock=null;
      this.update(0,true);
    }
    // A bang at a place: traffic brakes, people run, birds take off.
    react(place,radius=200){
      if(![place?.x,place?.z].every(Number.isFinite))return;
      this.alarms.push({x:place.x,z:place.z,radius,at:this.time});
      if(this.alarms.length>6)this.alarms.shift();
      for(const flock of this.flocks)if(Math.hypot(flock.x-place.x,flock.z-place.z)<radius*2.2)flock.startle=1;
    }
    // One fire engine drives along real streets and stays at the last major damage.
    dispatch(place){
      const {vertical:v,horizontal:h,bounds}=this.layout;
      if(!v.length||!h.length||![place?.x,place?.z].every(Number.isFinite))return null;
      const nearest=(list,n)=>list.reduce((best,s)=>Math.abs(s.centre-n)<Math.abs(best.centre-n)?s:best);
      const goal=nearest(h,place.z),x=clamp(place.x,bounds.left+20,bounds.right-20);
      let truck=this.truck,from;
      if(truck){
        from=[truck.pose[0],truck.pose[2]];const cross=nearest(v,(from[0]+x)/2).centre;
        truck.path=Math.abs(from[1]-goal.centre)<9?[from,[x,from[1]]]:[from,[cross,from[1]],[cross,goal.centre],[x,goal.centre]];
      } else {
        const start=place.x<(bounds.left+bounds.right)/2?bounds.left+17:bounds.right-17;
        truck=this.truck={kind:'firetruck',pose:[start,1.5,bounds.front-18],heading:0,panic:0,phase:0};
        truck.path=[[start,bounds.front-18],[start,goal.centre],[x,goal.centre]];this.actors.push(truck);
      }
      truck.travel=0;truck.arrived=false;truck.goal=[place.x,place.y||0,place.z];
      return truck;
    }
    drive(truck,step){
      truck.travel+=step*62;
      let left=truck.travel;
      for(let i=1;i<truck.path.length;i++){
        const a=truck.path[i-1],b=truck.path[i],length=Math.hypot(b[0]-a[0],b[1]-a[1]);
        if(length>.01)truck.heading=Math.atan2(b[0]-a[0],b[1]-a[1]);
        if(left<=length){const t=length?left/length:1;truck.pose[0]=a[0]+(b[0]-a[0])*t;truck.pose[2]=a[1]+(b[1]-a[1])*t;return;}
        left-=length;
      }
      const end=truck.path.at(-1);truck.pose[0]=end[0];truck.pose[2]=end[1];truck.arrived=true;
    }
    place(actor){
      let distance=((actor.offset*actor.loop+actor.travel)%actor.loop+actor.loop)%actor.loop,index=0;
      while(index<actor.lengths.length-1&&distance>actor.lengths[index])distance-=actor.lengths[index++];
      const a=actor.route[index],b=actor.route[(index+1)%actor.route.length],t=distance/actor.lengths[index];
      actor.pose[0]=a[0]+(b[0]-a[0])*t;actor.pose[2]=a[1]+(b[1]-a[1])*t;
      const heading=Math.atan2(b[0]-a[0],b[1]-a[1]);
      actor.heading=actor.backwards?heading+Math.PI:heading;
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
        actor.braking=actor.goal<.5&&vehicles.includes(actor.kind);
        actor.travel+=step*actor.speed*actor.pace*(actor.backwards?-1:1);
        this.place(actor);
      }
      if(this.truck&&!this.truck.arrived)this.drive(this.truck,step);
      for(const flock of this.flocks)flock.startle=Math.max(0,flock.startle-step*.085);
      for(const bird of this.actors)if(bird.kind==='bird'){
        const {flock,index:i,phase}=bird,wild=smoothstep(flock.startle*1.4),turn=this.time*(.34+i*.012)*(i%2||!flock.gull?1:-1)+phase+wild*2;
        const radius=flock.radius*(.7+i%4*.16)*(1+wild*2.4);
        bird.pose[0]=flock.x+Math.cos(turn)*radius;bird.pose[2]=flock.z+Math.sin(turn)*radius*.8;
        bird.pose[1]=flock.height+Math.sin(this.time*.7+phase)*5+i*2+wild*(55+i*9);
        const way=i%2||!flock.gull?1:-1;bird.heading=Math.atan2(-Math.sin(turn)*way,Math.cos(turn)*.8*way);
        bird.panic=wild;bird.flap=this.time*(9+i%3+wild*9)+phase;
      }
      return this.actors;
    }
  }
  const api={daylight,explosionLight,streetLayout,coastline,weathers,hash,smoothstep,CameraRig,ImpactReplay,AmbientLife};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.GorillaView3D=api;
})(typeof globalThis!=='undefined'?globalThis:this);
