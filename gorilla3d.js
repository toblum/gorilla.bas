/* Cached, smooth-shaded gorilla rig. Presentation only; no gameplay state or RNG. */
(function(root) {
  'use strict';
  const rgb = hex => [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
  const clamp = x => Math.max(0,Math.min(1,x));
  const smooth = x => { x=clamp(x); return x*x*(3-2*x); };
  const step = (a,b,x) => smooth((x-a)/(b-a));
  const bell = (v,w) => Math.exp(-v*v/(w*w));
  const hash = n => { const h=Math.sin(n*127.1+37.7)*43758.5453; return h-Math.floor(h); };
  // Coat, shaded coat, silver saddle, leather, lit leather, lips and nails.
  // Natural coats; the player's colour is worn: kerchief, headband and cuffs (cloth, its shaded folds and the hem).
  const coats=[
    {fur:'#7a5842',deep:'#432e25',silver:'#a3968a',skin:'#4a3631',light:'#8d6a5b',dark:'#1f1514',cloth:'#ff7226',fold:'#bd4412',hem:'#ffc27a'},
    {fur:'#666c75',deep:'#33373e',silver:'#b9bec3',skin:'#363539',light:'#77747a',dark:'#17171a',cloth:'#3fd98a',fold:'#1b8a5c',hem:'#d8ffe0'}
  ].map(c=>Object.fromEntries(Object.entries(c).map(([k,v])=>[k,rgb(v)])));

  /* ---- One body from one distance field ----
     Muscles, bones and fingers are soft shapes tied to a bone. Their exponential sum is a single closed skin, so no
     ball shows where parts meet; the same sum gives every point its share of each bone, so joints bend smoothly. */
  const SPREAD=.42,SHIFT={leg:7,eyes:9};
  // The body is modelled with the arms held away from the flanks.
  const BIND=[[-1,[0,0,0],0,0],[0,[0,0,0],0,0],[1,[0,24,-.1],0,0],
    ...[-1,1].flatMap((side,arm)=>[[1,[side*8,19,-.5],0,side*SPREAD],[3+arm*2,[0,-6.1,0],0,0]]),
    ...[-1,1].map(side=>[0,[side*4.6,6,-.6],0,0]),[2,[0,1.1,4.1],0,0]];
  function shapes() {
    const list=[],ball=(bone,c,r)=>list.push({bone,c,r}),limb=(bone,a,b,ra,rb)=>list.push({bone,a,b,ra,rb});
    // Trunk: heavy belly, deep chest, trapezius running up into the neck.
    ball(1,[0,8.4,-1.2],[5.3,4.2,4.1]);ball(1,[0,11.4,.1],[6.1,5.4,4.9]);ball(1,[0,16.2,-1.2],[7.1,5.3,4.9]);
    ball(1,[0,20.2,-2.5],[5.6,2.9,3.1]);limb(1,[0,20.6,-1.7],[0,23.6,-1.2],3.3,3.2);
    for(const s of [-1,1]){
      ball(1,[s*3.3,17,2.1],[3.5,2.5,1.7]);ball(1,[s*6.9,19.2,-1.1],[2.7,2.6,2.9]);
      ball(1,[s*5.3,14.4,-2],[2.3,4.6,2.8]);ball(1,[s*2.7,7,-3.1],[2.8,2.7,2.2]);
    }
    // Skull with crest, heavy brow, broad nose and long upper lip.
    ball(2,[0,.5,-1.1],[4.1,4.1,4.1]);ball(2,[0,3.1,-2],[1.7,2,3.3]);ball(2,[0,2.5,2.75],[3.6,.75,1.25]);
    ball(2,[0,-1.9,2.9],[2.75,1.9,2.2]);ball(2,[0,-3.2,2.1],[2.4,1.3,2.3]);ball(2,[0,-.35,4.5],[1.5,.62,.75]);
    for(const s of [-1,1]){ball(2,[s*2.7,-.7,1.9],[1.5,1.9,1.5]);ball(2,[s*4.75,.6,-.5],[.55,1.15,.8]);}
    for(let arm=0;arm<2;arm++){
      const s=arm?1:-1,up=3+arm*2,fore=up+1;
      ball(up,[0,-.3,0],[3.2,3.3,3.3]);limb(up,[0,-1.4,-.1],[0,-5.6,0],2.75,2.15);ball(up,[0,-3,1.1],[1.8,2.4,1.5]);
      limb(fore,[0,.2,-.1],[0,-5.2,.4],2.15,1.75);ball(fore,[0,-2.1,-.1],[2.65,3,2.55]);
      ball(fore,[0,-6.6,.75],[1.85,1.6,1.15]);
      ball(fore,[0,-7.5,1.2],[1.9,.8,1]);
    }
    for(let leg=0;leg<2;leg++){
      const s=leg?1:-1,b=7+leg;
      limb(b,[-s*.5,2.2,-.2],[s*.1,-2.4,.4],3.1,2.1);limb(b,[s*.1,-2.4,.4],[s*.1,-4.6,-.6],2,1.5);
      ball(b,[s*.25,-5.1,1.3],[2.05,1.05,3.4]);
      for(let t=0;t<4;t++)limb(b,[s*(.05+t*.78),-5.35,3.7-t*.25],[s*(.05+t*.86),-5.5,5.35-t*.35],.6,.5);
      limb(b,[-s*1.3,-5.3,2.4],[-s*1.9,-5.45,4.1],.7,.6);
    }
    return list;
  }
  const SOFT=.62,FAR=SOFT*5.5;
  function body() {
    const bind=transforms(BIND),place=(bone,l)=>{const {r,p}=bind[bone];return [0,1,2].map(i=>p[i]+r[i*3]*l[0]+r[i*3+1]*l[1]+r[i*3+2]*l[2]);};
    const list=shapes().map(q=>{
      if(q.c){const {r}=bind[q.bone],c=place(q.bone,q.c),R=Math.max(...q.r);return {...q,m:r,c,box:[0,1,2].map(i=>{const e=Math.hypot(r[i*3]*q.r[0],r[i*3+1]*q.r[1],r[i*3+2]*q.r[2]);return [c[i]-e-FAR,c[i]+e+FAR];}),R};}
      const a=place(q.bone,q.a),b=place(q.bone,q.b),d=b.map((v,i)=>v-a[i]),R=Math.max(q.ra,q.rb);return {...q,a,d,l2:d[0]**2+d[1]**2+d[2]**2,box:[0,1,2].map(i=>[Math.min(a[i],b[i])-R-FAR,Math.max(a[i],b[i])+R+FAR])};
    });
    const distance=(q,x,y,z)=>{
      if(q.c){
        const {m,c,r}=q,X=x-c[0],Y=y-c[1],Z=z-c[2],a=(m[0]*X+m[3]*Y+m[6]*Z)/r[0],b=(m[1]*X+m[4]*Y+m[7]*Z)/r[1],e=(m[2]*X+m[5]*Y+m[8]*Z)/r[2],k=Math.sqrt(a*a+b*b+e*e);
        const g=Math.sqrt((a/r[0])**2+(b/r[1])**2+(e/r[2])**2);return g<1e-6?-Math.min(...r):k*(k-1)/g;
      }
      const {a,d}=q,X=x-a[0],Y=y-a[1],Z=z-a[2],t=clamp((X*d[0]+Y*d[1]+Z*d[2])/q.l2);return Math.sqrt((X-d[0]*t)**2+(Y-d[1]*t)**2+(Z-d[2]*t)**2)-(q.ra+(q.rb-q.ra)*t);
    };
    // Folds and hollows carved after the shapes have merged.
    const carve=(x,y,z)=>{
      let d=0;const ax=Math.abs(x);
      if(y>18&&z>1){d+=.95*bell(ax-1.72,.92)*bell(y-25.0,.62)*bell(z-4.1,1.5);d+=.34*bell(y-(21.05+ax*ax*.035),.26)*step(3.1,4.4,z)*step(2.6,2,ax);d+=.32*bell(ax-.62,.3)*bell(y-23.42,.26)*step(4.2,5,z);}
      if(z>0&&y<20&&y>9){d+=.42*bell(x,.8)*step(13,15.5,y)*step(20,18,y);d+=.24*bell(y-(14.3+ax*.1),.7)*step(6,3.2,ax);}
      if(z<0&&y>7&&y<21)d+=.34*bell(x,1.2)*step(7,10,y)*step(21,17.5,y);
      return d;
    };
    // Shapes that matter near a point, found by slices of height and side.
    const shelf=new Map(),near=(x,y)=>{const i=Math.floor(x/3),j=Math.floor(y/3),k=i*100+j;let set=shelf.get(k);if(!set)shelf.set(k,set=list.filter(({box:b})=>b[0][0]<i*3+3.5&&b[0][1]>i*3-.5&&b[1][0]<j*3+3.5&&b[1][1]>j*3-.5));return set;};
    const field=(set,x,y,z)=>{let sum=1e-30;for(const q of set){const b=q.box;if(x>b[0][0]&&x<b[0][1]&&y>b[1][0]&&y<b[1][1]&&z>b[2][0]&&z<b[2][1])sum+=Math.exp(-distance(q,x,y,z)/SOFT);}return -SOFT*Math.log(sum)+carve(x,y,z);};
    // Grid lines lie closer together across face, hands and feet.
    const lines=(from,...parts)=>{const out=[from];for(const [to,size] of parts){const a=out.at(-1),n=Math.max(1,Math.round((to-a)/size));for(let i=1;i<=n;i++)out.push(a+(to-a)*i/n);}return out;};
    const side=[[9.5,1.45],[17.3,1.12]],xs=[...lines(0,[4.4,.66],...side).slice(1).reverse().map(v=>-v),...lines(0,[4.4,.66],...side)],ys=lines(-1.4,[1.2,.7],[3.6,1.1],[20,1.32],[27.2,.62],[30.4,1]),zs=lines(-7.6,[-1.2,1.3],[6.8,.72]);
    const nx=xs.length,ny=ys.length,nz=zs.length,grid=new Float32Array(nx*ny*nz).fill(1e-30),at=(i,j,k)=>i+nx*(j+ny*k),first=(l,v)=>{let i=0;while(i<l.length&&l[i]<=v)i++;return i;};
    for(const q of list){const b=q.box,i0=first(xs,b[0][0]),i1=first(xs,b[0][1]),j0=first(ys,b[1][0]),j1=first(ys,b[1][1]),k0=first(zs,b[2][0]),k1=first(zs,b[2][1]);for(let k=k0;k<k1;k++)for(let j=j0;j<j1;j++)for(let i=i0;i<i1;i++)grid[at(i,j,k)]+=Math.exp(-distance(q,xs[i],ys[j],zs[k])/SOFT);}
    for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){const o=at(i,j,k);grid[o]=-SOFT*Math.log(grid[o]);if(Math.abs(grid[o])<2)grid[o]+=carve(xs[i],ys[j],zs[k]);}
    const close=(l,v)=>{let a=0,b=l.length-1;while(b-a>1){const m=a+b>>1;if(l[m]>v)b=m;else a=m;}return v-l[a]<l[b]-v?a:b;},sample=(x,y,z)=>grid[at(close(xs,x),close(ys,y),close(zs,z))];
    // Surface nets: one point per crossed cell, one quad per crossed edge.
    const points=[],index=new Map(),quads=[],corner=[0,1,nx,nx+1,nx*ny,nx*ny+1,nx*ny+nx,nx*ny+nx+1],edges=[0,1,2,3,4,5,6,7,0,2,1,3,4,6,5,7,0,4,1,5,2,6,3,7];
    for(let k=0;k<nz-1;k++)for(let j=0;j<ny-1;j++)for(let i=0;i<nx-1;i++){
      const o=i+nx*(j+ny*k),g=grid[o];if(g>3||g<-3)continue;let n=0,x=0,y=0,z=0,inside=0;for(let c=0;c<8;c++)if(grid[o+corner[c]]<0)inside++;if(inside===0||inside===8)continue;
      for(let e=0;e<24;e+=2){const a=edges[e],b=edges[e+1],u=grid[o+corner[a]],v=grid[o+corner[b]];if(u<0===v<0)continue;const t=u/(u-v);n++;x+=(a&1)+((b&1)-(a&1))*t;y+=(a>>1&1)+((b>>1&1)-(a>>1&1))*t;z+=(a>>2)+((b>>2)-(a>>2))*t;}
      index.set(o,points.length);points.push([xs[i]+(xs[i+1]-xs[i])*x/n,ys[j]+(ys[j+1]-ys[j])*y/n,zs[k]+(zs[k+1]-zs[k])*z/n]);
    }
    const steps=[1,nx,nx*ny];for(let k=1;k<nz-1;k++)for(let j=1;j<ny-1;j++)for(let i=1;i<nx-1;i++){
      const o=i+nx*(j+ny*k),here=grid[o]<0;for(let e=0;e<3;e++){const d=steps[e];if(here===grid[o+d]<0)continue;const u=steps[(e+1)%3],v=steps[(e+2)%3];const q=[o-u-v,o-v,o,o-u].map(c=>index.get(c));if(q.some(c=>c===undefined))continue;quads.push(here?q:q.reverse());}
    }
    // First skin met from the front, for lines drawn on the face.
    const front=(x,y)=>{const set=list.filter(({box:b})=>x>b[0][0]&&x<b[0][1]&&y>b[1][0]&&y<b[1][1]);let z=7.5;for(let i=0;i<24;i++){const d=field(set,x,y,z);z-=Math.max(.02,Math.min(.8,d*.8));if(d<.03)break;}return z;};
    // Where a ray towards a point inside the body meets the skin; the cloth is laid on there. Some bones can be left out.
    const cast=(o,d,far,skip=[])=>{const set=list.filter(q=>!skip.includes(q.bone));let t=far;for(let i=0;i<40;i++){const v=field(set,o[0]+d[0]*t,o[1]+d[1]*t,o[2]+d[2]*t);t-=Math.max(.02,Math.min(.8,v*.8));if(v<.03||t<.3)break;}return t;};
    const out={points:[],normals:[],shade:[],faces:[],weights:[],front,cast};
    const share=new Float64Array(10);for(const p of points){
      const set=near(p[0],p[1]),e=.12,f=(x,y,z)=>field(set,p[0]+x*e,p[1]+y*e,p[2]+z*e),A=f(1,-1,-1),B=f(-1,-1,1),C=f(-1,1,-1),D=f(1,1,1),g=[A-B-C+D,-A-B+C+D,-A+B-C+D].map(v=>v/(4*e)),l=Math.hypot(...g)||1;const d=field(set,...p)/l;if(Math.abs(d)<.8)for(let i=0;i<3;i++)p[i]-=g[i]/l*d;
      // Soles are flat and stand exactly on the ground.
      if(p[1]<.12)p[1]=0;const n=g.map(v=>v/l);out.points.push(p);out.normals.push(n);
      // Light that still reaches armpits, neck and crotch.
      let dark=0;for(const [far,w] of [[1.2,.55],[3,.45]])dark+=w*clamp((far-sample(p[0]+n[0]*far,p[1]+n[1]*far,p[2]+n[2]*far))/far);out.shade.push(1-.72*dark);
      const w=share.fill(0);for(const q of set)w[q.bone]+=Math.exp(-distance(q,p[0],p[1],p[2])/1.05);
      const top=[];let sum=0;for(let k=0;k<3;k++){let b=0;for(let i=1;i<10;i++)if(w[i]>w[b])b=i;if(!(w[b]>0)||k&&w[b]<top[0][1]*.03)break;top.push([b,w[b]]);sum+=w[b];w[b]=0;}for(const t of top)t[1]/=sum;out.weights.push(top);
    }
    for(const [a,b,c,d] of quads){const P=out.points,far=(i,j)=>Math.hypot(P[i][0]-P[j][0],P[i][1]-P[j][1],P[i][2]-P[j][2]);far(a,c)<=far(b,d)?out.faces.push([a,b,c],[a,c,d]):out.faces.push([a,b,d],[b,c,d]);}
    return out;
  }
  // 1 = coat, 0 = bare leather: face, chest, palms, fingers, soles and ears.
  function hairy([x,y,z],bone) {
    const ax=Math.abs(x);
    if(bone===2||y>20.6&&ax<5.4){
      const face=Math.hypot(ax/3.35,(y-(23.1+.3*Math.cos(ax*.9)))/3.55),bare=step(1.10,.94,face)*step(1.1,2,z);return 1-Math.max(bare,step(4.35,4.7,ax)*step(-2,-1,z)*step(22.6,23.2,y)*step(26.4,25.8,y));
    }
    if(bone===4||bone===6){const l=reach(x,y);return 1-step(12.1,12.9,l);}
    if(bone>=7)return step(1.25,2.1,y);
    const chest=step(1.12,.86,Math.hypot(ax/5.6,(y-16.9)/2.9))*step(1.2,2.6,z),belly=step(1.1,.7,Math.hypot(ax/3.6,(y-11.7)/3.4))*step(2.2,3.6,z)*.55;return 1-Math.max(chest,belly);
  }
  const reach=(x,y)=>(Math.abs(x)-8)*Math.sin(SPREAD)+(19-y)*Math.cos(SPREAD);
  const mix=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
  function paint(coat,[x,y,z],n,bone,fur) {
    const ax=Math.abs(x),spots=.5+.25*Math.sin(x*.9+Math.sin(y*.7)*1.7)+.25*Math.sin(y*.55+z*.8+x*.3);let c=coat.fur;
    // Limbs, belly and the lower back of the head are darker, crown and shoulders catch the sun.
    const limb=bone===4||bone===6?.62*step(5.5,10.5,reach(x,y)):bone>=7?.55*step(7.5,3.5,y):0,low=bone===1?.34*step(14,7,y)*step(-2,2,z):0;c=mix(c,coat.deep,Math.max(limb,low)+.16*spots);
    if(bone<=1||bone===3||bone===5||bone>=7){const rag=.9*Math.sin(x*1.9+y*.4)+.6*Math.sin(x*4.1-y*.7),saddle=step(0,-2.8,z)*step(3.8,9.5,y+rag)*step(20.8,15.6,y+rag+ax*.35)*step(9.2,4.2,ax+rag*.4);c=mix(c,coat.silver,saddle*(.66+.26*spots));}
    if(bone===2)c=mix(c,coat.deep,.30*step(23,20.5,y)+.22*step(1,3,z));
    let leather=mix(coat.skin,coat.light,.18+.22*spots);
    if(bone===2||y>20.6&&ax<5.4){
      const muzzle=step(1.15,.55,Math.hypot(ax/2.5,(y-21.7)/1.7)),brow=step(.75,.2,Math.abs(y-26.2));leather=mix(coat.skin,coat.light,.06+.86*muzzle+.62*brow+.3*step(1.1,.2,Math.hypot((ax-2.7)/1.1,(y-23.3)/.9)));
      const socket=bell(ax-1.72,1.05)*bell(y-25,.8),nostril=bell(ax-.62,.34)*bell(y-23.42,.3),mouth=bell(y-(21.05+ax*ax*.035),.26)*step(2.5,2,ax)*step(3,4,z);leather=mix(leather,coat.dark,Math.min(.95,Math.max(socket*.8,nostril,mouth*.85)));
    } else if(bone===1||bone===3||bone===5)leather=mix(mix(mix(coat.fur,coat.skin,.62),coat.light,.45),coat.skin,Math.min(.85,.75*bell(x,.55)*step(12,15,y)+.6*bell(y-(14.5+ax*.1),.6)));
    return mix(leather,c,fur);
  }
  // Small rigid parts: the eyes.
  function eyes(add) {
    for(const side of [-1,1])for(const [c,r,color] of [[[side*1.72,0,-.28],[.86,.66,.62],'#f6ead0'],[[side*1.66,0,.2],[.46,.5,.24],'#5a3014'],[[side*1.66,0,.36],[.24,.27,.14],'#120c0a'],[[side*1.5,.2,.47],[.11,.12,.06],'#ffffff']]){
      const ink=rgb(color),large=r[0]>.4,slices=large?10:6,stacks=large?6:4,start=[];
      for(let j=0;j<=stacks;j++)for(let i=0;i<slices;i++){const u=i*2*Math.PI/slices,v=j*Math.PI/stacks,n=[Math.sin(v)*Math.cos(u),Math.cos(v),Math.sin(v)*Math.sin(u)],m=n.map((q,k)=>q/r[k]),l=Math.hypot(...m);start.push(add.point(c.map((q,k)=>q+r[k]*n[k]),m.map(q=>q/l),[[9,1]],()=>ink));}
      for(let j=0;j<stacks;j++)for(let i=0;i<slices;i++){const a=start[j*slices+i],b=start[j*slices+(i+1)%slices],d=start[(j+1)*slices+i],e=start[(j+1)*slices+(i+1)%slices];if(j)add.face(a,b,d);if(j<stacks-1)add.face(b,e,d);}
    }
  }
  // Lips, nostrils and the folds under the eyes as thin lines lying on the skin.
  let MOUTH=5.5; // where the lips meet, measured while the ape is built
  function features(add,front) {
    const stroke=(line,width,ink,bone=2)=>{
      const rows=line.map(([x,y],i)=>{const a=line[Math.max(0,i-1)],b=line[Math.min(line.length-1,i+1)],l=Math.hypot(b[0]-a[0],b[1]-a[1])||1,w=width*Math.sin(Math.PI*(.08+.84*i/(line.length-1)));return [-1,1].map(s=>{const X=x-(b[1]-a[1])/l*w*s,Y=y+(b[0]-a[0])/l*w*s;return add.point([X,Y-24,front(X,Y)+.05+.1],[X*.12,.1,.99],[[bone,1]],c=>ink(coats[c]),0,.9);});});
      for(let i=1;i<rows.length;i++){add.face(rows[i-1][0],rows[i][0],rows[i][1]);add.face(rows[i-1][0],rows[i][1],rows[i-1][1]);}
    };
    const curve=(n,f)=>Array.from({length:n},(_,i)=>f(i/(n-1)*2-1)),dark=c=>c.dark;
    stroke(curve(11,t=>[t*2.05,21.0+t*t*.42]),.15,dark);stroke(curve(9,t=>[t*1.3,20.42+t*t*.16]),.1,c=>mix(c.skin,c.dark,.45));
    for(const s of [-1,1]){
      stroke(curve(6,t=>[s*(.72+t*.4),23.36+t*.12-t*t*.16]),.24,dark);
      stroke(curve(7,t=>[s*(1.75+t*.95),24.05-(1-t*t)*.22]),.17,c=>mix(c.skin,c.dark,.8),11);
      stroke(curve(6,t=>[s*(1.55+t*.45),22.7-t*.62]),.08,c=>mix(c.skin,c.dark,.5));
    }
    // The open mouth: dark throat, tongue and two rows of teeth. Closed it is as thin as the line between the lips.
    const base=front(0,21)+.1;MOUTH=base;const spot=(x,y,lift,color)=>add.point([x,y,front(x,21+y*.8)+.1-base+lift],[x*.12,.1,.99],[[10,1]],()=>color,0,.9);
    const oval=(cx,cy,rx,ry,lift,color)=>{const mid=spot(cx,cy,lift+.05,color),rim=Array.from({length:14},(_,i)=>spot(cx+rx*Math.cos(i*Math.PI/7),cy+ry*Math.sin(i*Math.PI/7),lift,color));rim.forEach((a,i)=>add.face(mid,a,rim[(i+1)%14]));};
    oval(0,-.35,1.62,1.12,.17,[.17,.05,.05]);oval(0,-.95,.95,.42,.24,[.72,.30,.27]);
    for(const [y,w,h] of [[.42,1.12,.17],[-1.12,.62,.10]])for(let i=0;i<4;i++){const a=(i/2-1)*w,b=((i+1)/2-1)*w,q=[spot(a,y-h,.27,[.94,.90,.78]),spot(b,y-h,.27,[.94,.90,.78]),spot(b,y+h,.27,[.94,.90,.78]),spot(a,y+h,.27,[.94,.90,.78])];add.face(q[0],q[1],q[2]);add.face(q[0],q[2],q[3]);}
  }
  /* What tells the players apart: a kerchief round the neck with its point down the back, a headband with two loose
     ends and a cuff on each forearm. Everything lies on the skin and moves with trunk, head and arms. */
  const NECK=[0,16.6,-1.1],hemOf=a=>{const back=Math.abs(Math.PI-a);return .98+1.32*Math.max(0,1-back/1.05)+.52*Math.max(0,1-a/.85);};
  function covered([x,y,z]){
    const d=[x-NECK[0],y-NECK[1],z-NECK[2]],l=Math.hypot(...d),up=Math.acos(d[1]/l);return Math.abs(x)<7.6&&up>.55&&up<hemOf(Math.abs(Math.atan2(d[0],d[2])))-.05&&y<22.4||y>25.4&&y<28&&Math.hypot(x,z+1)<5.4;
  }
  function clothes(add,cast) {
    const sheet=(rows,cols,at,closed)=>{const net=Array.from({length:rows+1},(_,j)=>Array.from({length:cols+(closed?0:1)},(_,i)=>at(i/cols,j/rows)));
      const n=(j,i)=>{const w=net[0].length,L=net[j][closed?(i+w-1)%w:Math.max(0,i-1)].p,R=net[j][closed?(i+1)%w:Math.min(w-1,i+1)].p,U=net[Math.max(0,j-1)][i].p,D=net[Math.min(rows,j+1)][i].p,a=R.map((v,k)=>v-L[k]),b=D.map((v,k)=>v-U[k]),c=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],o=net[j][i].out,s=(c[0]*o[0]+c[1]*o[1]+c[2]*o[2]<0?-1:1)/(Math.hypot(...c)||1);return c.map(v=>v*s);};
      const id=net.map((row,j)=>row.map((q,i)=>add.point(q.p,n(j,i),[[q.bone,1]],c=>mix(mix(coats[c].cloth,coats[c].fold,q.fold),coats[c].hem,q.hem||0),0,q.shade??1,q.local||false)));
      for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){const k=closed?(i+1)%cols:i+1,[a,b,c,d]=[id[j][i],id[j][k],id[j+1][k],id[j+1][i]];add.face(a,b,c);add.face(a,c,d);}};
    sheet(9,44,(u,v)=>{
      const a=u*2*Math.PI-Math.PI,far=Math.abs(a),end=hemOf(far),up=.62+(end-.62)*v,d=[Math.sin(up)*Math.sin(a),Math.cos(up),Math.sin(up)*Math.cos(a)],crease=Math.sin(a*7+Math.sin(a*3)*1.2),t=cast(NECK,d,14,[2,3,4,5,6])+.62+.16*crease*(.35+.65*v)+(v<.08?.35:0);
      return {p:NECK.map((n,k)=>n+d[k]*t),out:d,bone:1,fold:clamp(.30-.34*crease+(v<.12?.35:0)),hem:v>.93?1:0,shade:.92};
    },true);
    // The knot under the chin.
    const knot=cast([0,18.6,-1],[0,0,1],12,[2])+.75;for(const s of [-1,1])sheet(3,6,(u,v)=>{const a=u*Math.PI*2,r=.75*Math.sin(Math.PI*(.12+.76*v)),d=[Math.cos(a)*.4,Math.sin(a),.6+Math.abs(Math.cos(a))*.4];return {p:[s*(.1+v*1.9),18.6-v*.5+Math.sin(a)*r,-1+knot+Math.cos(a)*r*.8],out:d,bone:1,fold:.2+.4*v};},true);
    const band=(a,y)=>{const d=[Math.sin(a),0,Math.cos(a)],o=[0,y+.75*Math.cos(a)+.35,-1];return o.map((n,k)=>n+d[k]*(cast(o,d,10,[1,3,5])+.34));};
    sheet(4,30,(u,v)=>{const a=u*2*Math.PI,p=band(a,27.1-v*1.75);return {p:p.map((n,k)=>n+(v>0&&v<1?[Math.sin(a),0,Math.cos(a)][k]*.12:0)),out:[Math.sin(a),0,Math.cos(a)],bone:2,fold:.12+.25*Math.abs(v-.5),hem:v===0||v===1?.85:0};},true);
    const nape=band(Math.PI,26.2);for(const s of [-1,1])sheet(6,2,(u,v)=>({p:[s*(.35+v*2.3)+(u-.5)*(1+v*1.1),nape[1]-v*5.4,nape[2]-.35-Math.sin(v*2.4)*1.5],out:[0,.2,-1],bone:2,fold:.1+.4*Math.abs(Math.sin(v*5+s)),hem:v===1?1:0}),false);
    for(const bone of [4,6])sheet(4,12,(u,v)=>{const a=u*2*Math.PI,r=2.62+.16*Math.sin(v*Math.PI);return {p:[Math.sin(a)*r,-3.3-v*2.1,.2+Math.cos(a)*r],out:[Math.sin(a),0,Math.cos(a)],bone,fold:.12+.2*Math.abs(Math.sin(a*3)),hem:v===0||v===1?.85:0,local:true};},true);
  }
  // Loosely curled fingers and a thumb: bent tapering tubes that grow out of the palm.
  function fingers(add) {
    for(let arm=0;arm<2;arm++){
      const s=arm?1:-1,digits=[0,1,2,3].map(f=>{const x=(f-1.5)*1.04,l=f===0||f===3?.35:0;return {way:[[x*.9,-6.9,1.1],[x,-7.9+l*.4,1.5],[x*1.03,-8.75+l,1.95],[x*1.02,-9.0+l,2.7],[x*.96,-8.6+l,3.35]],r:[.52,.6,.56,.5,.36]};});
      digits.push({way:[[-s*1.2,-6.1,1.1],[-s*1.85,-6.8,1.7],[-s*2.05,-7.5,2.5],[-s*1.85,-7.9,3.1]],r:[.6,.62,.55,.36]});
      for(const {way,r} of digits){
        const sides=6,rings=way.map((c,j)=>{
          const a=way[Math.max(0,j-1)],b=way[Math.min(way.length-1,j+1)],d=b.map((v,i)=>v-a[i]),l=Math.hypot(...d),t=d.map(v=>v/l),u=[1-t[0]*t[0],-t[0]*t[1],-t[0]*t[2]],ul=Math.hypot(...u),U=u.map(v=>v/ul),V=[t[1]*U[2]-t[2]*U[1],t[2]*U[0]-t[0]*U[2],t[0]*U[1]-t[1]*U[0]];
          return Array.from({length:sides},(_,i)=>{const q=i*2*Math.PI/sides,n=U.map((v,k)=>v*Math.cos(q)+V[k]*Math.sin(q));return add.point(c.map((v,k)=>v+n[k]*r[j]),n,[[4+arm*2,1]],k=>mix(coats[k].skin,coats[k].light,j===2?.5:.16),0,.72+.07*j);});
        }),tip=add.point(way.at(-1).map((v,i)=>v+(v-way.at(-2)[i])*.35),[0,0,1],[[4+arm*2,1]],k=>coats[k].dark);
        for(let j=0;j<rings.length-1;j++)for(let i=0;i<sides;i++){const n=(i+1)%sides;add.face(rings[j][i],rings[j][n],rings[j+1][i]);add.face(rings[j][n],rings[j+1][n],rings[j+1][i]);}
        for(let i=0;i<sides;i++)add.face(rings.at(-1)[i],rings.at(-1)[(i+1)%sides],tip);
      }
    }
  }
  /* The finished model: every point once with up to three bones, plus the corners of all triangles. Both apes share
     the shape and differ in colour. Built when first needed, in well under a tenth of a second. */
  let model=null;
  function build() {
    if(model)return model;const skin=body(),bind=transforms(BIND),influences=[],starts=[0],colors=[[],[]],coatOf=[],ao=[],rest=[],normals=[],corners=[],uv=[];
    const add={
      point(p,n,weights,color,fur=0,shade=1,local=true){
        for(const [bone,w] of weights){
          if(local){influences.push(bone,w,p[0],p[1],p[2],n[0],n[1],n[2]);continue;}
          const {r,p:o}=bind[bone],x=p[0]-o[0],y=p[1]-o[1],z=p[2]-o[2];influences.push(bone,w,r[0]*x+r[3]*y+r[6]*z,r[1]*x+r[4]*y+r[7]*z,r[2]*x+r[5]*y+r[8]*z,r[0]*n[0]+r[3]*n[1]+r[6]*n[2],r[1]*n[0]+r[4]*n[1]+r[7]*n[2],r[2]*n[0]+r[5]*n[1]+r[8]*n[2]);
        }
        starts.push(influences.length/8);coatOf.push(fur);ao.push(shade);rest.push(p);normals.push(n);for(let i=0;i<2;i++)colors[i].push(color(i));return rest.length-1;
      },
      // Strands run down the body: each triangle takes the flatter of two projections.
      face(a,b,c){const flat=Math.abs(normals[a][0]+normals[b][0]+normals[c][0])>Math.abs(normals[a][2]+normals[b][2]+normals[c][2]);for(const i of [a,b,c]){corners.push(i);uv.push(flat?rest[i][2]+31:rest[i][0],rest[i][1]);}}
    };
    const main=skin.weights.map(w=>w[0][0]),fur=skin.points.map((p,i)=>hairy(p,main[i]));
    skin.points.forEach((p,i)=>{const n=skin.normals[i],b=main[i],clump=fur[i]*(.20*Math.sin(p[0]*3.1+p[2]*2.3+Math.sin(p[1]*.8)*1.4)*step(1.4,3,p[1]));add.point(p.map((v,k)=>v+n[k]*clump),n,skin.weights[i],c=>paint(coats[c],p,n,b,fur[i]),fur[i],skin.shade[i],false);});
    for(const f of skin.faces)add.face(...f);
    // Tufts break up the outline: along forearms, shoulders, crest, flanks and thighs, lying with the coat.
    let last=0;skin.points.forEach((p,i)=>{
      if(fur[i]<.4||p[1]<1.6||covered(p))return;const b=main[i],n=skin.normals[i],arm=b===4||b===6,crest=b===2,chance=arm?.72:crest?.45:b===3||b===5?.6:.5;if(hash(i*1.7)>chance)return;last++;
      const down=arm||b===3||b===5?[Math.sign(p[0])*Math.sin(SPREAD),-Math.cos(SPREAD),-.25]:crest?[0,-.55,-.85]:[0,-1,-.12],k=down[0]*n[0]+down[1]*n[1]+down[2]*n[2],lay=down.map((v,j)=>v-n[j]*k),l=Math.hypot(...lay)||1,h=hash(i*3.1),length=(arm?2.2:crest?1.3:1.75)*(.7+.6*h),out=.22+.24*hash(i*5.3),dir=lay.map((v,j)=>v/l*(1-out*.4)+n[j]*out),wide=[dir[1]*n[2]-dir[2]*n[1],dir[2]*n[0]-dir[0]*n[2],dir[0]*n[1]-dir[1]*n[0]],wl=Math.hypot(...wide)||1,w=.26+.14*h,tone=.93+.14*hash(i*7.7);
      const tones=coats.map(c=>paint(c,p,n,b,1).map(v=>Math.min(1,v*tone))),tips=tones.map(c=>c.map(v=>Math.min(1,v*1.07))),root=s=>add.point(p.map((v,j)=>v-n[j]*.12+wide[j]/wl*w*s),n,skin.weights[i],c=>tones[c],1,skin.shade[i],false);
      add.face(root(-1),root(1),add.point(p.map((v,j)=>v+dir[j]*length),n,skin.weights[i],c=>tips[c],1,Math.min(1,skin.shade[i]+.1),false));
    });
    eyes(add);fingers(add);features(add,skin.front);clothes(add,skin.cast);
    return model={influences:new Float32Array(influences),starts:new Uint32Array(starts),colors,fur:coatOf,ao,corners:new Uint16Array(corners),uv,count:corners.length,skin:skin.faces.length,tufts:last,templates:[null,null],P:new Float32Array(rest.length*3),N:new Float32Array(rest.length*3)};
  }
  // Deterministic gestures do not consume the game's random sequence.
  function pulse(t,start,duration,period) {
    const phase=((t%period)+period)%period;
    return phase>start&&phase<start+duration?Math.sin((phase-start)/duration*Math.PI)**2:0;
  }
  // leap: 0…1 on the way to another roof, landed: seconds since touching down, dazed: seeing stars.
  const RUN=.22;
  function pose(time=0, celebration=0, throwAge=-1, reduced=false, fallAge=-1, {leap=-1,landed=-1,dazed=false,fright=0}={}) {
    const t=reduced?0:time/1000,motion=reduced?0:1;
    // Losing the roof: arms shoot up and paddle, legs kick, the body tips back a little.
    const fall=fallAge>=0?(reduced?1:smooth(fallAge/.22)):0,paddle=Math.sin(t*19)*fall*motion;
    // Seeing the banana come: leaning back, arms half up, eyes and mouth wide open.
    const c=clamp(celebration)*(1-fall),scare=clamp(fright)*(1-fall)*(1-c),shiver=scare*Math.sin(t*31)*.03*motion;
    const release=!reduced&&throwAge>=0 ? (1-smooth(throwAge/.72))*(1-fall) : 0;
    const jump=leap>=0?1:0,air=jump*smooth((leap-RUN)/.12),run=jump*(1-air)*smooth(leap/.05),reach=air*smooth((leap-.72)/.2);
    // Knees give way before the take-off and once more on the new roof.
    const squat=Math.max(jump*(1-smooth(Math.abs(leap-RUN+.02)/.06))*.5,landed>=0&&!reduced?(1-smooth((landed-.10)/.45))*smooth(landed/.05+.4):0);
    const woozy=dazed?(1-c)*(1-release)*(1-fall)*(1-jump):0,idle=(1-c)*(1-release)*(1-fall)*(1-jump)*(1-woozy)*motion;
    const breath=Math.sin(t*2.1)*.55*motion;
    const look=pulse(t,5.5,2.3,11)*idle,scratch=pulse(t,8,2.4,15)*idle;
    const hop=Math.max(0,Math.sin(t*5))**2*2.8*c*motion;
    const sway=(Math.sin(t*2)*.035*idle+Math.sin(t*3.6)*.055*c)*motion;
    const stagger=woozy*motion,knee=1-.34*squat-.14*woozy,stride=Math.sin(leap*88);
    const bones=[[-1,[Math.sin(t*1.3)*1.1*stagger,hop,0],0,Math.sin(t*1.3)*.03*stagger],
      [0,[Math.sin(t*2)*.45*idle,breath-4.3*squat-1.9*woozy,0],.018*Math.sin(t*1.4)*idle-.2*fall-.16*scare+.42*run+air*(.62-.95*reach)+.46*squat+woozy*(.17+.07*Math.sin(t*1.7)*motion),sway+shiver+paddle*.06+Math.sin(t*1.3+.6)*.11*stagger],
      [1,[0,24,-.1],-.035+breath*.06+look*.12-.22*fall-.35*air*(1-reach)-.2*squat+woozy*(.20+.10*Math.sin(t*2.6)*motion),look*.12+woozy*(.20+.16*Math.sin(t*1.9)*motion)]];
    for(let arm=0;arm<2;arm++){
      const side=arm===0?-1:1;
      const cheer=c*(1.95+.3*Math.sin(t*4.5+side*.7)*motion);
      const follow=arm===1?release:0,gesture=arm===0?scratch:0;
      const dizzy=arm===0?woozy:0,swing=run*stride*side*1.1;
      bones.push([1,[side*8,19,-.5],swing-air*(2.75-1.25*reach)-squat*1.05-dizzy*2.35-.08-follow*2.65-gesture*1.1+.055*Math.sin(t*2+side)*idle+side*paddle*.5,side*(.12+cheer+scare*.95+gesture*.2+fall*2.05+air*.28+squat*.35+dizzy*.12+woozy*.05)]);
      bones.push([3+arm*2,[0,-6.1,0],-.14-c*.5-scare*1.25-follow*.35-gesture*1.7-fall*(.35+.25*Math.sin(t*19+side)*motion)-run*.7-air*.25-dizzy*1.15-squat*.5,0]);
    }
    for(const side of [-1,1]){
      const step=Math.max(0,Math.sin(t*5+side*Math.PI/2))*c*motion;
      const pitch=step*.32+side*(.35*fall+paddle*.4)-run*stride*side*.55+air*(.75-1.35*reach+side*.22*(1-reach)),lift=air?0:Math.abs(Math.sin(pitch))*(jump?4.7:0);
      bones.push([0,[side*(4.6+.9*squat+.5*woozy),6*knee+step*1.2+(jump?lift:Math.sin(pitch)*4.7),-.6],pitch,0,knee]);
    }
    const blink=(pulse(t,2.4,.24,4.7)+pulse(t,2.77,.18,9.4))*motion;
    bones.push([2,[0,1.1,4.1],0,0,(1-blink*.96)*(1-woozy*(.42+.18*Math.sin(t*2.3)*motion))*(1-.38*release-.25*c*motion+.28*fall+.12*air+.32*scare)]);
    // Faces: teeth bared in the throw, a shout of joy after a hit, fright in the fall; at rest the mouth is shut.
    const open=clamp(release*.95+c*(.62+.26*Math.sin(t*6)*motion)+fall+scare*.9+air*.45+woozy*.22),brow=.42*fall+.5*scare+.22*c+.2*air-.34*release-.12*woozy+.16*look;
    bones.push([2,[0,-3,MOUTH],0,0,.04+.96*open],[2,[0,brow,0],0,0]);
    return bones;
  }
  function transforms(bones) {
    return bones.reduce((result,[parent,p,rx,rz,sy=1])=>{
      const cx=Math.cos(rx),sx=Math.sin(rx),cz=Math.cos(rz),sz=Math.sin(rz);
      const local=[cz,-sz*cx,sz*sx,sz,cz*cx,-cz*sx,0,sx,cx];
      const previous=result[parent];
      if(!previous){result.push({r:local,p,sy});return result;}
      const r=Array(9).fill(0),a=previous.r;
      for(let i=0;i<3;i++)for(let j=0;j<3;j++)for(let k=0;k<3;k++)r[i*3+j]+=a[i*3+k]*local[k*3+j];
      result.push({r,sy,p:p.map((_,i)=>previous.p[i]+a[i*3]*p[0]+a[i*3+1]*p[1]+a[i*3+2]*p[2])});return result;
    },[]);
  }
  /* Where a leaping ape is drawn: a short run-up across the roof, then the arc. Start and end are those of the
     engine, only the way between them is shaped. */
  function leapPlace(l) {
    const k=Math.max(0,Math.min(1,l.age/(l.duration||1))),d=Math.hypot(l.to.x-l.from.x,l.to.z-l.from.z),start=Math.min(.12,9/Math.max(1,d)),j=Math.max(0,(k-RUN)/(1-RUN)),s=k<RUN?start*(k/RUN)**1.6:start+(1-start)*j,at=c=>l.from[c]+(l.to[c]-l.from[c])*s;
    // After the take-off the ape follows the arc the engine has checked against all houses.
    const up=Math.min(1,j/.18),rise=up*up*(3-2*up);
    return {x:at('x'),z:at('z'),y:k<RUN?l.from.y:l.from.y+(l.to.y-l.from.y)*s*rise+4*s*(1-s)*(l.height??14+d*.15)*rise,air:j};
  }
  // Moves every point with its bones, then turns the ape to its heading and puts it in its place.
  function skinned(g,player,time,celebration,reduced,throwAge) {
    // Soles that would sink into the roof while running, landing or dancing are pressed flat.
    const floor=g.fall||g.leap&&g.leap.age/(g.leap.duration||1)>RUN?-Infinity:0,m=build(),{influences:q,starts,P,N}=m,co=Math.sin(g.heading??player*Math.PI),si=Math.cos(g.heading??player*Math.PI);
    const bones=transforms(pose(time+player*1370,celebration,throwAge,reduced,g.fall?Math.max(0,g.fall.age||0):-1,{leap:g.leap?Math.max(0,Math.min(1,g.leap.age/(g.leap.duration||1))):-1,landed:g.landed??-1,dazed:Boolean(g.dazed),fright:g.fright||0}));
    for(let v=0,o=0;v<starts.length-1;v++,o+=3){
      let x=0,y=0,z=0,nx=0,ny=0,nz=0;
      for(let i=starts[v]*8,end=starts[v+1]*8;i<end;i+=8){
        const {r,p,sy}=bones[q[i]],w=q[i+1],a=q[i+2],b=q[i+3]*sy,c=q[i+4],d=q[i+5],e=q[i+6]/sy,f=q[i+7];
        x+=w*(p[0]+r[0]*a+r[1]*b+r[2]*c);y+=w*(p[1]+r[3]*a+r[4]*b+r[5]*c);z+=w*(p[2]+r[6]*a+r[7]*b+r[8]*c);
        nx+=w*(r[0]*d+r[1]*e+r[2]*f);ny+=w*(r[3]*d+r[4]*e+r[5]*f);nz+=w*(r[6]*d+r[7]*e+r[8]*f);
      }
      const l=1/(Math.sqrt(nx*nx+ny*ny+nz*nz)||1);
      P[o]=g.x+x*co+z*si;P[o+1]=g.y+(y>floor?y:floor);P[o+2]=g.z-x*si+z*co;N[o]=(nx*co+nz*si)*l;N[o+1]=ny*l;N[o+2]=(nz*co-nx*si)*l;
    }
    return m;
  }
  function append(destination,g,player,time,celebration=0,reduced=false,throwAge=-1) {
    if(!g.alive)return;
    const m=skinned(g,player,time,celebration,reduced,throwAge),{corners,uv,count,P,N,fur,ao}=m,colors=m.colors[player];
    if(!destination.vertex){
      // The portrait takes a plain list, with coat data in a second one if it asks for it.
      for(let k=0;k<count;k++){const i=corners[k],o=i*3;destination.data.push(P[o],P[o+1],P[o+2],N[o],N[o+1],N[o+2],...colors[i]);destination.coat?.push(uv[k*2],uv[k*2+1],fur[i],ao[i]);}
      return;
    }
    // Everything but place and normal stays the same from frame to frame and is copied in one go.
    const STRIDE=28,start=destination.count,template=m.templates[player];
    if(!template||!destination.u8){
      for(let k=0;k<count;k++){const i=corners[k],o=i*3;destination.seed=Math.round(fur[i]*255);destination.vertex(P[o],P[o+1],P[o+2],N[o],N[o+1],N[o+2],...colors[i],ao[i],uv[k*2],uv[k*2+1]);}
      destination.seed=0;if(destination.u8)m.templates[player]=destination.u8.slice(start*STRIDE,destination.count*STRIDE);return;
    }
    destination.ensure(count);destination.u8.set(template,start*STRIDE);const {f32,i8}=destination;
    for(let k=0,f=start*7,b=start*STRIDE+12;k<count;k++,f+=7,b+=STRIDE){const o=corners[k]*3;f32[f]=P[o];f32[f+1]=P[o+1];f32[f+2]=P[o+2];i8[b]=N[o]*127;i8[b+1]=N[o+1]*127;i8[b+2]=N[o+2]*127;}
    destination.count+=count;
  }
  class Portrait {
    constructor(canvas) {
      this.canvas=canvas;
      const gl=this.gl=canvas.getContext('webgl',{alpha:true,antialias:true,powerPreference:'low-power'});
      if(!gl)throw new Error('WebGL portrait unavailable');
      const shader=(type,source)=>{
        const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
        if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const vertex=shader(gl.VERTEX_SHADER,`
        attribute vec3 aPosition,aNormal,aColor;attribute vec4 aCoat;
        varying vec3 vNormal,vColor;varying vec4 vCoat;
        void main(){
          gl_Position=vec4((aPosition.x+aPosition.z*.18)*.0445,(aPosition.y-14.0)*.041,-aPosition.z*.018,1.0);
          vNormal=aNormal;vColor=aColor;vCoat=aCoat;
        }`);
      const fragment=shader(gl.FRAGMENT_SHADER,`
        #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
        #else
        precision mediump float;
        #endif
        varying vec3 vNormal,vColor;varying vec4 vCoat;
        float dice(vec2 p){return fract(sin(dot(p,vec2(12.99,78.23)))*4375.85);}
        float noise(vec2 p){vec2 i=floor(p),f=fract(p);f*=f*(3.0-2.0*f);return mix(mix(dice(i),dice(i+vec2(1,0)),f.x),mix(dice(i+vec2(0,1)),dice(i+vec2(1,1)),f.x),f.y);}
        void main(){
          // Strands run down the coat; leather keeps a faint shine.
          float strand=(noise(vec2(vCoat.x*2.2,vCoat.y*.45))-.5)*.5+(noise(vec2(vCoat.x*7.0,vCoat.y*.9))-.5)*.6;
          vec3 light=normalize(vec3(.35,.7,1.0)),n=normalize(normalize(vNormal)+vec3(strand*.7*vCoat.z,0.0,0.0));
          float diffuse=max(0.0,dot(n,light)),rim=1.0-max(0.0,n.z),shine=pow(max(0.0,dot(n,normalize(light+vec3(0,0,1)))),24.0)*(1.0-vCoat.z)*.16;
          gl_FragColor=vec4(vColor*(1.0+strand*.75*vCoat.z)*(.62*vCoat.w+.56*diffuse)+vColor*rim*rim*rim*.30+shine,1.0);
        }`);
      const program=gl.createProgram();gl.attachShader(program,vertex);gl.attachShader(program,fragment);
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
      gl.deleteShader(vertex);gl.deleteShader(fragment);gl.useProgram(program);
      this.attributes=['aPosition','aNormal','aColor','aCoat'].map(name=>gl.getAttribLocation(program,name));
      this.buffer=gl.createBuffer();gl.enable(gl.DEPTH_TEST);gl.clearColor(0,0,0,0);
      this.lost=false;
      canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();this.lost=true;});
    }
    draw(player,time,reduced=false) {
      if(this.lost)return false;
      const gl=this.gl,canvas=this.canvas;
      const ratio=Math.min(root.devicePixelRatio||1,2),width=Math.round(canvas.clientWidth*ratio),height=Math.round(canvas.clientHeight*ratio);
      if(!width||!height)return false;
      if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
      const mesh={data:[],coat:[]};
      append(mesh,{x:0,y:0,z:0,heading:Math.PI/2,alive:true},player,time,1,reduced);
      gl.viewport(0,0,width,height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);const list=new Float32Array(mesh.data.length+mesh.coat.length);list.set(mesh.data);list.set(mesh.coat,mesh.data.length);gl.bufferData(gl.ARRAY_BUFFER,list,gl.DYNAMIC_DRAW);
      this.attributes.forEach((location,index)=>{gl.enableVertexAttribArray(location);if(index<3)gl.vertexAttribPointer(location,3,gl.FLOAT,false,36,index*12);else gl.vertexAttribPointer(location,4,gl.FLOAT,false,0,mesh.data.length*4);});
      gl.drawArrays(gl.TRIANGLES,0,mesh.data.length/9);
      return true;
    }
  }
  const api={append,pose,leapPlace,RUN,Portrait,skinCorners:()=>build().skin*3};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else{root.GorillaModel3D=api;
    // The skin is computed while the page idles, not when a match starts.
    if(root.requestIdleCallback)root.requestIdleCallback(()=>build(),{timeout:4000});else root.setTimeout?.(build,600);}
})(typeof window!=='undefined'?window:globalThis);
