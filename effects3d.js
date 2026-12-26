/* Billboard effects: fire, smoke, dust, spray, sparks and flight traces in one batch.
   Every effect is a pure function of its age, so pausing and replays need no simulation. */
(function(root) {
  'use strict';
  const STRIDE=28;
  const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
  const smooth=t=>{t=clamp(t);return t*t*(3-2*t);};
  const hash=n=>{const h=Math.sin(n*91.17+13.7)*43758.5453;return h-Math.floor(h);};
  const KIND={puff:0,dot:1,ring:2,glow:3,streak:4,arrow:5,star:7};
  class Batch {
    constructor(capacity=1024){this.count=0;this.right=[1,0,0];this.up=[0,1,0];this.grow(capacity);}
    grow(capacity){
      const bytes=new ArrayBuffer(capacity*6*STRIDE);
      if(this.bytes)new Uint8Array(bytes).set(this.bytes);
      this.capacity=capacity;this.buffer=bytes;this.floats=new Float32Array(bytes);this.bytes=new Uint8Array(bytes);
    }
    clear(){this.count=0;}
    corner(index,p,ox,oy,color,alpha,add,u,v,kind,seed){
      const at=index*STRIDE,f=at/4,F=this.floats,B=this.bytes,c=n=>clamp(n)*alpha*255;
      F[f]=p[0];F[f+1]=p[1];F[f+2]=p[2];F[f+3]=ox;F[f+4]=oy;
      B[at+20]=c(color[0]);B[at+21]=c(color[1]);B[at+22]=c(color[2]);B[at+23]=clamp(alpha*(1-add))*255;
      B[at+24]=u;B[at+25]=v;B[at+26]=kind;B[at+27]=seed;
    }
    // A quad given by four corner offsets in the camera plane.
    push(p,offsets,color,alpha,add,kind,seed=0){
      if(alpha<=.004)return;
      if(this.count===this.capacity)this.grow(this.capacity*2);
      const start=this.count++*6,uv=[[0,0],[255,0],[255,255],[0,255]];
      [0,1,2,0,2,3].forEach((k,i)=>this.corner(start+i,p,offsets[k][0],offsets[k][1],color,clamp(alpha),add,uv[k][0],uv[k][1],kind,seed));
    }
    puff(x,y,z,size,color,alpha,{add=0,kind=KIND.puff,seed=0,spin=0}={}){
      const c=Math.cos(spin)*size,s=Math.sin(spin)*size;
      this.push([x,y,z],[[-c+s,-s-c],[c+s,s-c],[c-s,s+c],[-c-s,-s+c]],color,alpha,add,kind,Math.floor(seed*255)&255);
    }
    // Stretched along a world direction as seen by the camera.
    streak(x,y,z,direction,length,width,color,alpha,add=1){
      const dot=v=>v[0]*direction[0]+v[1]*direction[1]+v[2]*direction[2];
      let a=dot(this.right),b=dot(this.up);const d=Math.hypot(a,b)||1;a/=d;b/=d;const L=Math.max(width,length*Math.min(1,d));
      this.push([x,y,z],[[-a*L+b*width,-b*L-a*width],[a*L+b*width,b*L-a*width],[a*L-b*width,b*L+a*width],[-a*L-b*width,-b*L+a*width]],color,alpha,add,KIND.streak);
    }
    // World-space ribbon that always shows its broad side; fades towards the far end.
    beam(a,b,wa,wb,eye,color,alpha,add=1){
      if(alpha<=.004)return;
      if(this.count===this.capacity)this.grow(this.capacity*2);
      const d=b.map((v,i)=>v-a[i]),e=a.map((v,i)=>eye[i]-(v+b[i])/2),n=[d[1]*e[2]-d[2]*e[1],d[2]*e[0]-d[0]*e[2],d[0]*e[1]-d[1]*e[0]],l=Math.hypot(...n)||1;
      const at=(p,w)=>p.map((v,i)=>v+n[i]/l*w),c=[at(a,-wa),at(b,-wb),at(b,wb),at(a,wa)],start=this.count++*6,uv=[[127,0],[255,0],[255,255],[127,255]];
      [0,1,2,0,2,3].forEach((k,i)=>this.corner(start+i,c[k],0,0,color,k===1||k===2?0:clamp(alpha),add,uv[k][0],uv[k][1],6,0));
    }
    // A quad lying flat in the world, for shock rings and ripples.
    flat(x,y,z,radius,color,alpha,{add=0,kind=KIND.ring}={}){
      if(alpha<=.004)return;
      if(this.count===this.capacity)this.grow(this.capacity*2);
      const start=this.count++*6,c=[[-1,-1],[1,-1],[1,1],[-1,1]];
      [0,1,2,0,2,3].forEach((k,i)=>this.corner(start+i,[x+c[k][0]*radius,y,z+c[k][1]*radius],0,0,color,clamp(alpha),add,(c[k][0]+1)*127.5,(c[k][1]+1)*127.5,kind,0));
    }
  }
  const fire=[[1,.95,.72],[1,.76,.34],[.94,.42,.16],[.42,.20,.15]];
  const ramp=t=>{const x=clamp(t)*(fire.length-1),i=Math.min(fire.length-2,Math.floor(x)),f=x-i;return fire[i].map((v,k)=>v+(fire[i+1][k]-v)*f);};
  const scale=(c,l)=>c.map((v,i)=>v*l[i]);
  const DURATION=5.2;
  // Where a thrown piece of masonry is: shared by the solid lumps and the smoke they trail.
  function fragment(hit,i,t) {
    const R=Math.max(5,hit.radius||12),seed=(hit.x*7.3+hit.z*3.1)%50,h=hash(i*7.7+seed),k=hash(i*3.1+seed),a=i*2.399+h,v=R*(1.0+h*2.9),up=18+k*44,s=R*(.035+.13*hash(i*11.3+seed)**3);
    return [hit.x+Math.cos(a)*(R*.3+v*t),hit.y+up*t-44*t*t,hit.z+Math.sin(a)*(R*.3+v*t),s];
  }
  function explosion(out,hit,light,reduced=false) {
    const t=hit.age,R=Math.max(5,hit.radius||12);
    if(!(t>=0)||t>=DURATION)return;
    if(hit.type==='water'){splash(out,hit,light,reduced);return;}
    if(reduced){if(t<.8)out.puff(hit.x,hit.y,hit.z,R*1.1,[1,.72,.36],.75*(1-t/.8),{kind:KIND.puff});return;}
    /* Fire adds up: many puffs seen from close by would bleach the whole picture. The nearer the camera and the bigger
       the blast, the smaller, thinner and redder the glowing parts, so that the ape and the damage stay visible. */
    const near=clamp((hit.away??1e9)/(R*11),.3,1),F=Math.min(R,15+(R-15)*.4)*(.62+.38*near),glow=(.35+.65*near)*(1-.2*(hit.night||0)),heat=.16*(1-near);
    const seed=(hit.x*7.3+hit.z*3.1)%50,wind=hit.drift||0,rise=R*(.6+3.3*(1-Math.exp(-t*.95))),low=hit.y<R*1.4;
    // Smoke comes first in the batch, so the fire still glows through it. Dust skirt, stem, then the rolling cap.
    for(let i=0;i<18;i++) {
      const h=hash(i*1.7+seed),a=i*2.399,life=1.5+h*1.3,k=t/life;if(k>=1)continue;const r=R*(.5+2.3*(1-Math.exp(-t*2.4)))*(.7+h*.5);
      out.puff(hit.x+Math.cos(a)*r,hit.y+(low?R*.1:-R*.25)+t*3*h,hit.z+Math.sin(a)*r,R*(.26+k*.55),scale([.70,.62,.52],light),.46*(1-k)*smooth(t*7),{seed:h,spin:a+t*(h-.5)});
    }
    for(let i=0;i<14;i++) {
      const h=hash(i*2.9+seed),f=i/13,life=2.4+h*1.5,age=t-.12-f*.25;if(age<0||age>life)continue;const k=age/life,y=rise*f*.86,sway=Math.sin(i*1.9+t*1.4)*R*.13;
      out.puff(hit.x+sway+wind*age*f,hit.y+y,hit.z+Math.cos(i*2.7+t)*R*.13,R*(.34+.36*k+.2*Math.abs(f-.45)),scale([.24,.215,.20].map(v=>v+k*.26+f*.04),light),.74*(1-k)*smooth(age*6),{seed:h,spin:i+age*(h-.5)*1.6});
    }
    for(let i=0;i<26;i++) {
      // The cap turns inside out: puffs climb in the middle, roll over the rim and sink on the outside.
      const h=hash(i*4.3+seed),a=i*2.399,life=2.9+h*1.9,age=t-.10-h*.10;if(age<0||age>life)continue;
      const k=age/life,wide=R*(.5+1.25*(1-Math.exp(-age*1.3))),roll=i*1.7-age*3.1*Math.exp(-age*.5),r=wide*(.55+.38*Math.cos(roll)),y=rise+R*.36*Math.sin(roll),under=.5-.5*Math.sin(roll);
      const smoke=[.34,.315,.30].map((v,j)=>v+k*.28+(.10*(1-under)));out.puff(hit.x+Math.cos(a)*r+wind*age,hit.y+y,hit.z+Math.sin(a)*r,R*(.44+k*.62+h*.18),scale(smoke,light),.80*(1-k)**1.1*smooth(age*7),{seed:h,spin:a+age*(h-.5)*1.4});
      // Embers inside the cap die out within a second.
      const ember=(1-under*.2)*(1-smooth(age/(1.0+h*.5)));if(ember>.03&&i%2)out.puff(hit.x+Math.cos(a)*r*.8+wind*age,hit.y+y-R*.10,hit.z+Math.sin(a)*r*.8,F*(.24+.12*h),ramp(.38+heat+age*.45),ember*.8*glow,{add:.55,seed:h,spin:a});
    }
    for(let i=0;i<8;i++) {
      // Larger fragments draw a thin line of smoke.
      const born=.02,n=7;for(let j=0;j<n;j++){const s=t-j*.055-born;if(s<=0||s>1.7)continue;const p=fragment(hit,i*3,s),w=1-j/n;if(p[1]<3)continue;out.puff(p[0],p[1],p[2],R*(.05+j*.018+.04*s),scale([.34,.31,.29],light),.42*w*(1-t/2.2),{seed:hash(i+j),spin:j});}
    }
    for(let i=0;i<30;i++) {
      const h=hash(i*3+seed),a=i*2.399,up=.10+.9*hash(i*5+seed),life=.30+h*.42;if(t>life)continue;
      const k=t/life,r=F*(.14+.80*(1-Math.exp(-t*8)))*(1-up*.45);
      out.puff(hit.x+Math.cos(a)*r,hit.y+up*F*(.15+t*2.6),hit.z+Math.sin(a)*r,F*(.20+.30*Math.sqrt(k))*(1-k*.3),ramp(.10+heat+k*(.88-heat)),(1-k*k)*.95*(.55+.45*glow),{add:(.45-k*.35)*glow,seed:h,spin:a+t*2});
    }
    // A short white flash and a thin pressure wave instead of a yellow veil over the whole quarter.
    if(t<.13)out.puff(hit.x,hit.y,hit.z,F*(1.5+t*7),[1,.93,.78],.9*glow*(1-t/.13),{add:1,kind:KIND.glow});
    if(t<.75){
      const k=t/.75,r=R*(.9+5.2*(1-(1-k)**2));out.flat(hit.x,hit.y+1,hit.z,r,[1,.95,.86],.50*glow*(1-k)**1.4,{add:.35*glow});out.flat(hit.x,hit.y+1.4,hit.z,r*.78,scale([.78,.70,.60],light),.34*(1-k));
      out.puff(hit.x,hit.y,hit.z,r*.80,[1,.97,.9],.26*glow*(1-k)**1.5,{add:.5,kind:KIND.ring});
    }
    for(let i=0;i<46;i++) {
      const h=hash(i*7+seed),a=i*2.399+h,life=.5+h*1.25;if(t>life)continue;
      const k=t/life,speed=R*(1.4+hash(i*13+seed)*4.6),drag=(1-Math.exp(-t*1.5))/1.5,vy=26+hash(i*11+seed)*62,x=hit.x+Math.cos(a)*speed*drag,z=hit.z+Math.sin(a)*speed*drag,y=hit.y+vy*drag-26*t*t;if(y<2)continue;
      out.streak(x,y,z,[Math.cos(a)*speed*Math.exp(-t*1.5),vy*Math.exp(-t*1.5)-52*t,Math.sin(a)*speed*Math.exp(-t*1.5)],(1+F*.16)*(1-k*.6),.16+.36*(1-k),ramp(heat+k*.62),(1-k*k),.85*glow);
      if(i%4===0)out.puff(x,y,z,F*.16*(1-k),[1,.62,.24],.5*glow*(1-k),{add:1,kind:KIND.glow});
    }
  }
  function splash(out,hit,light,reduced=false) {
    const t=hit.age,white=scale([.93,.97,.95],light);
    for(const delay of [0,.25,.55]){const s=t-delay;if(s>0&&s<2)out.flat(hit.x,-1.5,hit.z,4+s*24,white,.55*(1-s/2));}
    if(reduced)return;
    for(let i=0;i<34;i++){
      const h=hash(i*3+1),a=i*2.399,vy=30+h*42,r=(2+h*9)*t,y=-1+vy*t-40*t*t;if(y<-3)continue;
      out.puff(hit.x+Math.cos(a)*r,y,hit.z+Math.sin(a)*r,2.2+t*3.2,white,.72*(1-t/2.2),{seed:h});
      if(i%2)out.streak(hit.x+Math.cos(a)*r*1.7,y*1.15,hit.z+Math.sin(a)*r*1.7,[Math.cos(a)*8,vy-80*t,Math.sin(a)*8],2.4,.5,white,.8*(1-t/2),0);
    }
  }
  // Slow column that leans with the wind and never pops: puffs recycle at zero opacity.
  function smokeColumn(out,place,time,light,{strength=1,wind=0,windZ=0,count=11,height=95,tone=.25,glow=0}={}) {
    for(let i=0;i<count;i++){
      const h=hash(i*7+place.x*.13+place.z*.07),k=(time*(.075+.02*strength)+i/count+h*.05)%1,rise=k*height*(.75+.35*strength);
      const lean=k*k*height*.075,sway=Math.sin(time*.6+i*1.9)*k*4;
      out.puff(place.x+wind*lean+sway,place.y+2+rise,place.z+windZ*lean+Math.cos(time*.5+i)*k*3,(3.4+k*17)*(.6+.5*strength),
        scale([tone,tone*.97,tone*.96].map(v=>v+k*.26),light).map((v,c)=>v+[.95,.36,.10][c]*glow*(1-k)**4),.60*strength*smooth(k*7)*(1-k)**1.25,{seed:h,spin:h*6.28+time*(h-.5)*.4});
    }
  }
  function flames(out,place,time,strength=1) {
    for(let i=0;i<7;i++){
      const h=hash(i*5+place.x),k=(time*(1.1+h*.5)+h)%1;
      out.puff(place.x+(h-.5)*9+Math.sin(time*5+i)*.8,place.y+k*9,place.z+(hash(i*9+place.z)-.5)*9,(3.4-k*2.4)*strength,ramp(.12+k*.7),.8*(1-k)*smooth(k*8),{add:.75,seed:h,spin:h*6});
    }
    out.puff(place.x,place.y+3,place.z,17*strength*(1+.08*Math.sin(time*11)),[1,.5,.18],.22,{add:1,kind:KIND.glow});
  }
  function dust(out,c,light,reduced=false) {
    // Collapse clouds roll outwards along the street, then settle.
    const t=c.age;if(!(t>=0)||t>5.5||reduced)return;
    const size=clamp((c.amount||30)/90,.35,1.5),n=Math.round(20+size*22);
    for(let i=0;i<n;i++){
      const h=hash(i*3+c.x),a=i*2.399,delay=h*.9+.25,s=t-delay,life=2.7+h*1.9;if(s<0||s>life)continue;
      const k=s/life,r=(9+30*size*(1-Math.exp(-s*1.5)))*(.45+h*.75);
      out.puff(c.x+Math.cos(a)*r,(c.ground||2)+4+h*10+s*5.5*h,c.z+Math.sin(a)*r,(8+15*k)*(.6+size*.5),scale([.74,.67,.57],light),.66*smooth(s*3.5)*(1-k)**1.2,{seed:h,spin:a});
    }
    for(let i=0;i<18;i++){
      const h=hash(i*13+c.z),s=t-i*.06;if(s<0||s>1.8)continue;
      out.puff(c.x+(h-.5)*34,c.y+6-s*s*22,c.z+(hash(i*17+c.x)-.5)*34,9+s*8,scale([.68,.62,.54],light),.45*(1-s/1.8)*smooth(s*6),{seed:h});
    }
  }
  function waterJet(out,from,to,time,light) {
    const white=scale([.86,.95,.98],light);
    for(let i=0;i<20;i++){
      const k=(time*.9+i/20)%1,arc=Math.sin(k*Math.PI)*22;
      const at=q=>[from[0]+(to[0]-from[0])*q,from[1]+(to[1]-from[1])*q+Math.sin(q*Math.PI)*22,from[2]+(to[2]-from[2])*q],p=at(k),n=at(k+.03);
      out.streak(p[0],p[1],p[2],n.map((v,j)=>v-p[j]),3.4,.45+k*1.3,white,.62*(1-k*.6),0);
      if(k>.86)out.puff(p[0],p[1]-arc*0,p[2],3+(k-.86)*22,white,.34*(1-(k-.86)/.14),{seed:hash(i)});
    }
  }
  // Constant size on screen, so an old throw is legible from any camera distance.
  function trace(out,path,color,eye,time,{alpha=.9,spacing=17}={}) {
    if(!Array.isArray(path)||path.length<2)return 0;
    let carry=0,drawn=0;
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i],d=Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);if(!(d>0))continue;
      for(let s=spacing-carry;s<=d;s+=spacing){
        const x=a.x+(b.x-a.x)*s/d,y=a.y+(b.y-a.y)*s/d,z=a.z+(b.z-a.z)*s/d,far=Math.hypot(x-eye[0],y-eye[1],z-eye[2]);
        const near=smooth((far-60)/90);
        out.puff(x,y,z,far*.0056,[.10,.16,.19],alpha*.55*near,{kind:KIND.dot});
        out.puff(x,y,z,far*.0038,color,alpha*near,{kind:KIND.dot});
        if(++drawn>=260)return drawn;
      }
      carry=(carry+d)%spacing;
    }
    return drawn;
  }
  // Little stars circle the head of a dazed ape.
  function stars(out,g,time,reduced=false) {
    const t=reduced?0:time,y=g.y+33;
    for(let i=0;i<5;i++){const a=t*2.6+i*1.2566,r=9.5;out.puff(g.x+Math.cos(a)*r,y+Math.sin(a*2+i)*1.2,g.z+Math.sin(a)*r,3.1+.5*Math.sin(t*5+i*2),i%2?[1,.95,.72]:[1,.82,.30],.98,{kind:KIND.star,spin:Math.sin(t*3+i)*.5});}
    if(!reduced)for(let i=0;i<10;i++){const a=t*2.6-i*.13;out.puff(g.x+Math.cos(a)*9.5,y+Math.sin(a*2)*1.2,g.z+Math.sin(a)*9.5,1.3-i*.09,[1,.9,.55],.40*(1-i/10),{kind:KIND.dot});}
  }
  // Roofs a jump may lead to: a ring on each, arrow and arc for the chosen one.
  function jumpMarks(out,list,index,from,eye,time,reduced=false) {
    list.forEach((q,i)=>{
      const on=i===index,beat=reduced?.5:.5+.5*Math.sin(time*4),far=Math.hypot(q.x-eye[0],q.y-eye[1],q.z-eye[2]),c=on?[1,.86,.36]:[.62,.92,.98],w=Math.max(1.6,far*.0034);
      // High enough to clear saw-tooth and mansard roofs.
      out.flat(q.x,q.y+7.6,q.z,on?21+beat*3:16,[.08,.14,.17],on?.55:.4);out.flat(q.x,q.y+7.9,q.z,on?20+beat*3:15,c,on?1:.75);
      if(on)out.flat(q.x,q.y+7.7,q.z,10,c,.45,{kind:KIND.dot});
      out.beam([q.x,q.y+2,q.z],[q.x,q.y+(on?62:34),q.z],w*(on?1.5:1),w*.5,eye,c,on?.8:.5,.35);
    });
    const to=list[index];if(!to||!from)return;
    const d=Math.hypot(to.x-from.x,to.z-from.z),path=[];for(let i=0;i<=24;i++){const k=i/24;path.push({x:from.x+(to.x-from.x)*k,y:from.y+12+(to.y-from.y-8)*k+4*k*(1-k)*(14+d*.15),z:from.z+(to.z-from.z)*k});}
    trace(out,path,[1,.86,.36],eye,time,{alpha:1,spacing:8});
  }
  function impactMarker(out,hit,color,eye,time) {
    const far=Math.hypot(hit.x-eye[0],hit.y-eye[1],hit.z-eye[2]),pulse=1+.07*Math.sin(time*3),s=far*.017*pulse;
    out.puff(hit.x,hit.y,hit.z,s*1.18,[.10,.16,.19],.7,{kind:KIND.ring});out.puff(hit.x,hit.y,hit.z,s,color,.95,{kind:KIND.ring});
    out.puff(hit.x,hit.y,hit.z,s*.30,color,1,{kind:KIND.dot});
  }
  class Effects {
    constructor(gl,compile) {
      this.gl=gl;this.batch=new Batch(1500);this.buffer=gl.createBuffer();
      this.shader=compile(`
        attribute vec3 aCentre;attribute vec2 aOffset;attribute vec4 aTint,aTile;
        uniform mat4 uMatrix;uniform vec3 uRight,uUp;varying vec4 vTint;varying vec2 vUV;varying float vKind,vSeed;
        void main(){vTint=aTint;vUV=aTile.xy/127.5-1.0;vKind=aTile.z;vSeed=aTile.w/255.0;
          gl_Position=uMatrix*vec4(aCentre+uRight*aOffset.x+uUp*aOffset.y,1.0);}`,`
        precision mediump float;uniform sampler2D uNoise;varying vec4 vTint;varying vec2 vUV;varying float vKind,vSeed;
        void main(){
          float r=length(vUV),a;
          if(vKind<.5){
            // Two noise reads carve billows out of the disc; upper side catches more light.
            float n=texture2D(uNoise,vUV*.11+vSeed*7.0).r*.6+texture2D(uNoise,vUV*.27+vSeed*3.0).r*.4;
            a=smoothstep(1.0,.35,r+(.5-n)*.95);
            gl_FragColor=vec4(vTint.rgb*(.82+.34*n+.10*vUV.y),vTint.a)*a;return;
          }
          if(vKind<1.5)a=smoothstep(1.0,.72,r);
          else if(vKind<2.5)a=smoothstep(1.0,.93,r)*smoothstep(.70,.80,r);
          else if(vKind<3.5){a=max(0.0,1.0-r);a*=a;}
          else if(vKind>6.5){
            // Five-pointed star with a dark rim.
            float w=atan(vUV.x,vUV.y),q=abs(fract(w/1.2566+.5)-.5)*1.2566,k=r*(cos(q)+sin(q)*1.05);
            a=smoothstep(.62,.52,k);gl_FragColor=vec4(mix(vec3(.13,.16,.18)*vTint.a,vTint.rgb,smoothstep(.45,.36,k)),vTint.a)*a;return;}
          else if(vKind<4.5)a=smoothstep(1.0,.2,abs(vUV.y))*smoothstep(1.0,.55,abs(vUV.x));
          else a=smoothstep(1.0,.0,abs(vUV.y));
          gl_FragColor=vTint*a;
        }`,['aCentre','aOffset','aTint','aTile']);
    }
    begin(right,up){this.batch.clear();this.batch.right=right;this.batch.up=up;return this.batch;}
    flush(matrix,noise,{through=false}={}) {
      const {gl,batch}=this,u=this.shader.uniforms;if(!batch.count)return 0;
      gl.useProgram(this.shader.program);gl.uniformMatrix4fv(u.uMatrix,false,matrix);gl.uniform3fv(u.uRight,batch.right);gl.uniform3fv(u.uUp,batch.up);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,noise);gl.uniform1i(u.uNoise,1);gl.activeTexture(gl.TEXTURE0);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);gl.bufferData(gl.ARRAY_BUFFER,batch.bytes.subarray(0,batch.count*6*STRIDE),gl.DYNAMIC_DRAW);
      [[3,gl.FLOAT,false,0],[2,gl.FLOAT,false,12],[4,gl.UNSIGNED_BYTE,true,20],[4,gl.UNSIGNED_BYTE,false,24]].forEach(([n,type,norm,at],i)=>{gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,n,type,norm,STRIDE,at);});
      gl.depthMask(false);if(through)gl.disable(gl.DEPTH_TEST);
      gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.drawArrays(gl.TRIANGLES,0,batch.count*6);
      gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);if(through)gl.enable(gl.DEPTH_TEST);gl.depthMask(true);
      return batch.count;
    }
  }
  /* Works on the finished picture: contact shade in corners, under trees and cars, mirror images on wet streets, and a
     soft glow round bright lamps. The scene keeps its own antialiasing, for the canvas is only read and blended over.
     Without depth textures, or once the picture had to be made coarser, all of it is simply left out. */
  const NEAR=6,FAR=6500;
  class Lens {
    constructor(gl,compile) {
      this.gl=gl;this.compile=compile;this.ready=!!gl.getExtension('WEBGL_depth_texture');this.size='';
    }
    program(name) {
      this.programs??={};if(this.programs[name])return this.programs[name];
      const head='precision highp float;varying vec2 vAt;',depth=`
        uniform sampler2D uDepth;uniform vec2 uLens,uStep;uniform vec2 uRange;
        float away(vec2 q){float d=texture2D(uDepth,q).r;return uRange.x*uRange.y/(uRange.y-d*(uRange.y-uRange.x));}
        vec3 place(vec2 q){float d=away(q);return vec3((q*2.0-1.0)*uLens*d,-d);}`;
      const source={
        shade:`${head}${depth}
        uniform sampler2D uPicture;uniform mat4 uTurn;uniform float uWet,uEyeHeight,uReach;
        void main(){
          float raw=texture2D(uDepth,vAt).r;if(raw>.99999){gl_FragColor=vec4(0.0,0.0,0.0,1.0);return;}
          vec3 p=place(vAt),r=place(vAt+vec2(uStep.x,0.0))-p,l=p-place(vAt-vec2(uStep.x,0.0)),u=place(vAt+vec2(0.0,uStep.y))-p,d=p-place(vAt-vec2(0.0,uStep.y));
          vec3 n=normalize(cross(abs(r.z)<abs(l.z)?r:l,abs(u.z)<abs(d.z)?u:d));
          float far=-p.z,turn=6.2832*fract(52.9829*fract(dot(floor(gl_FragCoord.xy),vec2(.06711,.00584)))),sum=0.0;
          // Twelve samples on a spiral, each telling how much of the sky its neighbour hides.
          vec2 disc=min(uReach/(uLens*far)*.5,vec2(.10));
          for(int i=0;i<12;i++){float k=(float(i)+.5)/12.0,a=turn+float(i)*2.4;vec3 v=place(vAt+vec2(cos(a),sin(a))*disc*k)-p;float q=dot(v,v);sum+=max(0.0,dot(v,n)-.02*far*.12-.10)*max(0.0,1.0-q/(uReach*uReach*1.6))/(q*.16+.6);}
          float shade=1.0-min(.62,sum*.20)*(1.0-smoothstep(500.0,1900.0,far));
          vec3 mirror=vec3(0.0);float share=0.0;
          #ifdef WET
          vec3 up=(uTurn*vec4(0.0,1.0,0.0,0.0)).xyz;float level=dot(p,up)+uEyeHeight,flat_=smoothstep(.93,.985,dot(n,up))*(1.0-smoothstep(1.6,3.2,abs(level-.6)));
          if(flat_>.01&&uWet>.01){
            vec3 v=normalize(p),ray=reflect(v,up);float t=3.0+fract(turn)*3.0;
            for(int i=0;i<18;i++){
              vec3 q=p+ray*t;if(q.z>-2.0)break;vec2 at=q.xy/(-q.z*uLens)*.5+.5;if(at.x<0.0||at.x>1.0||at.y>1.0||at.y<0.0)break;
              float gap=-q.z-away(at);
              if(gap>0.0&&gap<8.0+t*.30){vec2 edge=smoothstep(vec2(0.0),vec2(.10),min(at,1.0-at));mirror=texture2D(uPicture,at).rgb;share=edge.x*edge.y*(1.0-t/620.0);break;}
              t*=1.36;
            }
            float slope=1.0-max(0.0,-dot(v,up));share*=flat_*uWet*(.16+.62*slope*slope)*(1.0-smoothstep(700.0,1500.0,far));
          }
          #endif
          gl_FragColor=vec4(mirror*share,shade*(1.0-share*.8));
        }`,
        // Sixteen neighbours at the same distance smooth the grain and never bleed over an edge.
        blend:`${head}${depth}uniform sampler2D uSource;
        void main(){float far=away(vAt),all=.0001;vec4 sum=vec4(0.0);
          for(int i=0;i<4;i++)for(int j=0;j<4;j++){vec2 q=vAt+(vec2(float(i),float(j))-1.5)*uStep;float w=max(0.0,1.0-abs(away(q)-far)/(1.0+far*.02))+.0001;sum+=texture2D(uSource,q)*w;all+=w;}
          gl_FragColor=sum/all;}`,
        bright:`${head}uniform sampler2D uSource;uniform vec2 uStep;uniform float uFloor;
        void main(){vec3 c=vec3(0.0);for(int i=0;i<4;i++){vec2 o=vec2(i==0||i==2?-1.0:1.0,i<2?-1.0:1.0);vec3 s=texture2D(uSource,vAt+o*uStep).rgb;c+=s*smoothstep(uFloor,1.0,max(s.r,max(s.g,s.b)));}gl_FragColor=vec4(c*.25,1.0);}`,
        blur:`${head}uniform sampler2D uSource;uniform vec2 uStep;
        void main(){vec3 c=texture2D(uSource,vAt).rgb*.20;c+=(texture2D(uSource,vAt+uStep*1.4).rgb+texture2D(uSource,vAt-uStep*1.4).rgb)*.24;c+=(texture2D(uSource,vAt+uStep*3.3).rgb+texture2D(uSource,vAt-uStep*3.3).rgb)*.12;c+=(texture2D(uSource,vAt+uStep*5.4).rgb+texture2D(uSource,vAt-uStep*5.4).rgb)*.04;gl_FragColor=vec4(c,1.0);}`,
        glow:`${head}uniform sampler2D uSource;uniform float uFloor;void main(){gl_FragColor=vec4(texture2D(uSource,vAt).rgb*uFloor,1.0);}`
      }[name.replace('+wet','')];
      const quad='attribute vec2 aCorner;varying vec2 vAt;void main(){vAt=aCorner*.5+.5;gl_Position=vec4(aCorner,0.0,1.0);}';
      return this.programs[name]=name==='depth'
        ?this.compile('attribute vec3 aPosition;uniform mat4 uMatrix;void main(){gl_Position=uMatrix*vec4(aPosition,1.0);}','precision mediump float;void main(){gl_FragColor=vec4(1.0);}',['aPosition'])
        :this.compile(quad,(name.endsWith('+wet')?'#define WET\n':'')+source,['aCorner']);
    }
    // One small program per frame, so that the first picture of a city does not have to wait for them.
    prepare(){if(!this.ready)return false;const next=['depth','shade','blend','bright','blur','glow','shade+wet'].find(n=>!this.programs?.[n]);if(!next)return true;this.program(next);return false;}
    resize(w,h) {
      const key=`${w}x${h}`;if(this.size===key)return this.ready;this.size=key;const gl=this.gl;
      this.texture=(old,W,H,format,type,smooth)=>{const t=old||gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,format,W,H,0,format,type,null);for(const [k,v] of [[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE],[gl.TEXTURE_MIN_FILTER,smooth?gl.LINEAR:gl.NEAREST],[gl.TEXTURE_MAG_FILTER,smooth?gl.LINEAR:gl.NEAREST]])gl.texParameteri(gl.TEXTURE_2D,k,v);return t;};
      const half=[Math.ceil(w/2),Math.ceil(h/2)],small=[Math.ceil(w/5),Math.ceil(h/5)];Object.assign(this,{w,h,half,small});gl.activeTexture(gl.TEXTURE0);
      this.picture=this.texture(this.picture,w,h,gl.RGB,gl.UNSIGNED_BYTE,true);
      const target=(t,[W,H],smooth,depth)=>{t??={};t.id??=gl.createFramebuffer();t.color=this.texture(t.color,W,H,gl.RGBA,gl.UNSIGNED_BYTE,smooth);if(depth)t.depth=this.texture(t.depth,W,H,gl.DEPTH_COMPONENT,gl.UNSIGNED_INT,false);gl.bindFramebuffer(gl.FRAMEBUFFER,t.id);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t.color,0);if(depth)gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,t.depth,0);if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)this.ready=false;return t;};
      this.scene=target(this.scene,half,false,true);this.shadow=target(this.shadow,half,true,false);this.glowA=target(this.glowA,small,true,false);this.glowB=target(this.glowB,small,true,false);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);return this.ready;
    }
    copy(){const gl=this.gl;gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.picture);gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,this.w,this.h);}
    // One full-screen triangle into a target, or onto the canvas without one.
    pass(name,target,size,textures,values,quad) {
      const gl=this.gl,p=this.program(name);gl.bindFramebuffer(gl.FRAMEBUFFER,target?target.id:null);gl.viewport(0,0,...size);gl.useProgram(p.program);
      Object.entries(textures).forEach(([key,t],i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);if(p.uniforms[key])gl.uniform1i(p.uniforms[key],i);});gl.activeTexture(gl.TEXTURE0);
      for(const [key,v] of Object.entries(values))if(p.uniforms[key])typeof v==='number'?gl.uniform1f(p.uniforms[key],v):v.length===16?gl.uniformMatrix4fv(p.uniforms[key],false,v):gl[`uniform${v.length}fv`](p.uniforms[key],v);
      gl.bindBuffer(gl.ARRAY_BUFFER,quad);for(let i=1;i<5;i++)gl.disableVertexAttribArray(i);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);gl.drawArrays(gl.TRIANGLES,0,3);
    }
    // `solid(program)` draws what stands still once more, into the small depth picture. Returns the number of draw calls.
    shade(view,quad,w,h,wet,solid) {
      if(!this.ready||!this.resize(w,h))return 0;const gl=this.gl,tan=Math.tan(Math.PI/8),[W,H]=this.half,{right:x,up:y,forward:f}=view;if(wet)this.copy();
      gl.bindFramebuffer(gl.FRAMEBUFFER,this.scene.id);gl.viewport(0,0,W,H);gl.clear(gl.DEPTH_BUFFER_BIT);gl.colorMask(false,false,false,false);
      const p=this.program('depth');gl.useProgram(p.program);gl.uniformMatrix4fv(p.uniforms.uMatrix,false,view.matrix);solid();gl.colorMask(true,true,true,true);
      gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);
      const lens={uLens:[tan*view.aspect,tan],uRange:[NEAR,FAR],uStep:[1/W,1/H]},turn=[x[0],y[0],-f[0],0,x[1],y[1],-f[1],0,x[2],y[2],-f[2],0,0,0,0,1];
      this.pass(wet?'shade+wet':'shade',this.shadow,this.half,{uDepth:this.scene.depth,uPicture:this.picture},{...lens,uTurn:turn,uWet:wet,uEyeHeight:view.eye[1],uReach:11},quad);
      gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.SRC_ALPHA);this.pass('blend',null,[w,h],{uDepth:this.scene.depth,uSource:this.shadow.color},lens,quad);
      gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.enable(gl.DEPTH_TEST);return 2;
    }
    glow(quad,w,h,strength,floor) {
      if(!this.ready||!(strength>0)||!this.resize(w,h))return 0;const gl=this.gl,[W,H]=this.small;this.copy();gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);
      this.pass('bright',this.glowA,this.small,{uSource:this.picture},{uStep:[1.2/w,1.2/h],uFloor:floor},quad);
      this.pass('blur',this.glowB,this.small,{uSource:this.glowA.color},{uStep:[1/W,0]},quad);this.pass('blur',this.glowA,this.small,{uSource:this.glowB.color},{uStep:[0,1/H]},quad);
      this.pass('blur',this.glowB,this.small,{uSource:this.glowA.color},{uStep:[2.6/W,0]},quad);this.pass('blur',this.glowA,this.small,{uSource:this.glowB.color},{uStep:[0,2.6/H]},quad);
      gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_COLOR);this.pass('glow',null,[w,h],{uSource:this.glowA.color},{uFloor:strength},quad);
      gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.enable(gl.DEPTH_TEST);return 6;
    }
  }
  const api={Effects,Lens,Batch,KIND,explosion,fragment,splash,smokeColumn,flames,dust,waterJet,trace,stars,jumpMarks,impactMarker,DURATION};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.GorillaEffects3D=api;
})(typeof window!=='undefined'?window:globalThis);
