/* Billboard effects: fire, smoke, dust, spray, sparks and flight traces in one batch.
   Every effect is a pure function of its age, so pausing and replays need no simulation. */
(function(root) {
  'use strict';
  const STRIDE=28;
  const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
  const smooth=t=>{t=clamp(t);return t*t*(3-2*t);};
  const hash=n=>{const h=Math.sin(n*91.17+13.7)*43758.5453;return h-Math.floor(h);};
  const KIND={puff:0,dot:1,ring:2,glow:3,streak:4,arrow:5};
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
  const DURATION=3.4;
  function explosion(out,hit,light,reduced=false) {
    const t=hit.age,R=Math.max(5,hit.radius||12);
    if(!(t>=0)||t>=DURATION)return;
    if(hit.type==='water'){splash(out,hit,light,reduced);return;}
    if(reduced){if(t<.8)out.puff(hit.x,hit.y,hit.z,R*1.1,[1,.72,.36],.75*(1-t/.8),{kind:KIND.puff});return;}
    const seed=(hit.x*7.3+hit.z*3.1)%50;
    if(t<.22)out.puff(hit.x,hit.y,hit.z,R*(3+t*9),[1,.83,.5],.85*(1-t/.22),{add:1,kind:KIND.glow});
    if(t<.6){
      const r=R*(.8+t*5.2);out.flat(hit.x,hit.y+1,hit.z,r,[1,.88,.66],.55*(1-t/.6),{add:.6});
      out.puff(hit.x,hit.y,hit.z,r*.86,[1,.9,.74],.22*(1-t/.6),{add:.7,kind:KIND.ring});
    }
    for(let i=0;i<20;i++) {
      // Smoke comes first in the batch, so the fire still glows through it.
      const h=hash(i+seed),a=i*2.399,life=1.9+h*1.4,age=t-.10-h*.14;if(age<0||age>life)continue;
      const k=age/life,spread=R*(.35+.75*(1-Math.exp(-age*3))),lift=age*(15+h*13)+R*.2*(i%3);
      out.puff(hit.x+Math.cos(a)*spread*(.4+h*.7)+(hit.drift||0)*age,hit.y+lift,hit.z+Math.sin(a)*spread*(.4+h*.7),R*(.36+k*1.0+h*.2),scale([.36,.335,.32].map(v=>v+k*.24),light),.62*(1-k)*smooth(age*6),{seed:h,spin:a+age*(h-.5)});
    }
    for(let i=0;i<26;i++) {
      const h=hash(i*3+seed),a=i*2.399,up=.15+.85*hash(i*5+seed),life=.42+h*.5;if(t>life)continue;
      const k=t/life,r=R*(.18+.82*(1-Math.exp(-t*7)))*(1-up*.45);
      out.puff(hit.x+Math.cos(a)*r,hit.y+up*R*(.15+t*2.1),hit.z+Math.sin(a)*r,R*(.34+.34*Math.sqrt(k))*(1-k*.35),ramp(k*.95),(1-k*k)*.95,{add:.62-k*.4,seed:h,spin:a+t*2});
    }
    for(let i=0;i<24;i++) {
      const h=hash(i*7+seed),a=i*2.399+h,life=.6+h*.9;if(t>life)continue;
      const speed=R*(2.1+h*3.4),vy=22+hash(i*11+seed)*46,x=hit.x+Math.cos(a)*speed*t,z=hit.z+Math.sin(a)*speed*t,y=hit.y+vy*t-46*t*t;
      out.streak(x,y,z,[Math.cos(a)*speed,vy-92*t,Math.sin(a)*speed],1.6+2.2*(1-t/life),.55,[1,.78,.38],1-t/life);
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
  function smokeColumn(out,place,time,light,{strength=1,wind=0,windZ=0,count=11,height=95,tone=.25}={}) {
    for(let i=0;i<count;i++){
      const h=hash(i*7+place.x*.13+place.z*.07),k=(time*(.075+.02*strength)+i/count+h*.05)%1,rise=k*height*(.75+.35*strength);
      const lean=k*k*height*.075,sway=Math.sin(time*.6+i*1.9)*k*4;
      out.puff(place.x+wind*lean+sway,place.y+2+rise,place.z+windZ*lean+Math.cos(time*.5+i)*k*3,(3.4+k*17)*(.6+.5*strength),
        scale([tone,tone*.97,tone*.96].map(v=>v+k*.26),light),.60*strength*smooth(k*7)*(1-k)**1.25,{seed:h,spin:h*6.28+time*(h-.5)*.4});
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
  const api={Effects,Batch,KIND,explosion,splash,smokeColumn,flames,dust,waterJet,trace,impactMarker,DURATION};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.GorillaEffects3D=api;
})(typeof window!=='undefined'?window:globalThis);
