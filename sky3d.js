/* Sky dome, sea and rain. Presentation only: own small shaders, no textures from the network. */
(function(root) {
  'use strict';
  const SIZE=256;
  let baked=null;
  // Tileable value noise: R clouds, G/B wave slopes, A fine grain. Baked once per page.
  function noiseTexture() {
    if(baked)return baked;
    const lattice=(cells,seed)=>{
      const v=new Float32Array(cells*cells);
      for(let i=0;i<v.length;i++){const h=Math.sin(i*127.1+seed*311.7)*43758.5453;v[i]=h-Math.floor(h);}
      return v;
    };
    const layer=(out,cells,seed,weight)=>{
      const v=lattice(cells,seed),scale=cells/SIZE;
      for(let y=0;y<SIZE;y++){
        const fy=y*scale,y0=Math.floor(fy),ty=fy-y0,sy=ty*ty*(3-2*ty),a=y0*cells,b=(y0+1)%cells*cells;
        for(let x=0;x<SIZE;x++){
          const fx=x*scale,x0=Math.floor(fx),tx=fx-x0,sx=tx*tx*(3-2*tx),x1=(x0+1)%cells;
          const top=v[a+x0]+(v[a+x1]-v[a+x0])*sx,low=v[b+x0]+(v[b+x1]-v[b+x0])*sx;
          out[y*SIZE+x]+=(top+(low-top)*sy)*weight;
        }
      }
    };
    const clouds=new Float32Array(SIZE*SIZE),waves=new Float32Array(SIZE*SIZE),grain=new Float32Array(SIZE*SIZE);
    [[4,.5],[8,.26],[16,.13],[32,.07],[64,.04]].forEach(([c,w],i)=>layer(clouds,c,i+1,w));
    [[8,.4],[16,.32],[32,.18],[64,.1]].forEach(([c,w],i)=>layer(waves,c,i+11,w));
    [[32,.3],[64,.3],[128,.4]].forEach(([c,w],i)=>layer(grain,c,i+21,w));
    baked=new Uint8Array(SIZE*SIZE*4);
    const byte=v=>Math.max(0,Math.min(255,Math.round(v*255)));
    for(let y=0;y<SIZE;y++)for(let x=0;x<SIZE;x++){
      const i=y*SIZE+x,right=waves[y*SIZE+(x+1)%SIZE],down=waves[(y+1)%SIZE*SIZE+x];
      baked[i*4]=byte((clouds[i]-.5)*1.7+.5);
      baked[i*4+1]=byte((right-waves[i])*7+.5);baked[i*4+2]=byte((down-waves[i])*7+.5);
      baked[i*4+3]=byte((grain[i]-.5)*1.4+.5);
    }
    return baked;
  }
  // Shared by city and sea so that reflections agree with the real sky.
  const skyFunction=`
    vec3 skyColor(vec3 d){
      float h=max(0.0,d.y);
      vec3 c=mix(uFog,uSky,smoothstep(0.0,.62,sqrt(h)*.8));
      float s=max(0.0,dot(d,uHalo));
      return c+uGlow*(pow(s,6.0)*.22+pow(s,48.0)*.3)*(1.0-h*.5);
    }
    // Distance fades into exactly the sky colour behind it, so no seam shows at the horizon.
    vec3 hazeColor(vec3 view){return skyColor(normalize(vec3(-view.x,.004,-view.z)));}`;
  const clampBytes=c=>c.map(v=>Math.max(0,Math.min(1,v)));
  class Sky {
    constructor(gl,compile) {
      this.gl=gl;
      this.noise=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,this.noise);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,SIZE,SIZE,0,gl.RGBA,gl.UNSIGNED_BYTE,noiseTexture());
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      this.dome=compile(`
        attribute vec2 aCorner;uniform vec3 uRight,uUp,uForward;varying vec3 vDir;
        void main(){vDir=uForward+uRight*aCorner.x+uUp*aCorner.y;gl_Position=vec4(aCorner,.99999,1.0);}`,`
        precision highp float;
        uniform vec3 uFog,uSky,uSun,uHalo,uGlow,uMoon,uCloudLight,uCloudShade;uniform float uTime,uCloud,uNight,uMoonlight;uniform sampler2D uNoise;
        varying vec3 vDir;
        ${skyFunction}
        float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
        void main(){
          vec3 d=normalize(vDir);vec3 c=d.y<.004?hazeColor(-d):skyColor(d);
          float up=max(0.0,d.y);
          if(uNight>.02&&d.y>0.0){
            // Two directions on a cube-like grid keep the stars evenly spread and round.
            vec2 g=vec2(atan(d.x,d.z)*52.0,d.y*46.0),id=floor(g),f=fract(g)-.5;
            float h=hash(id);vec2 offset=vec2(hash(id+7.0),hash(id+19.0))*.6-.3;
            float star=step(.86,h)*smoothstep(.13,.0,length((f-offset)*vec2(sqrt(1.0-d.y*d.y)+.05,1.0)));
            star*=(.45+.55*sin(uTime*(1.0+h*2.0)+h*90.0))*smoothstep(.02,.22,d.y);
            c+=star*vec3(1.0,.95,.82)*uNight*(.5+h*.7);
            float m=dot(d,uMoon);
            vec3 mx=normalize(cross(vec3(0.0,1.0,0.0),uMoon)),my=cross(uMoon,mx);
            vec2 p=vec2(dot(d,mx),dot(d,my))/.052;float r=length(p);
            float craters=texture2D(uNoise,p*.09+.3).r;
            vec3 moon=vec3(.98,.94,.82)*(.78+.34*craters)*(.72+.28*smoothstep(1.0,.2,length(p-vec2(-.35,.3))));
            c=mix(c,moon,smoothstep(1.0,.93,r)*step(0.0,m)*uMoonlight);
            c+=vec3(.32,.38,.55)*pow(max(0.0,m),90.0)*.32*uMoonlight;
          }
          if(d.y>.004){
            // Flat cloud deck in perspective, with a second, slower veil above it.
            vec2 p=d.xz/(d.y+.16);
            vec2 q=p*.19+uTime*vec2(.0021,.0008);
            float n=texture2D(uNoise,q).r*.66+texture2D(uNoise,q*2.7+uTime*.0011).r*.34;
            float cover=mix(.72,.30,uCloud);
            float body=smoothstep(cover,cover+.2,n);
            float lit=texture2D(uNoise,q+uSun.xz*.035).r*.66+texture2D(uNoise,(q+uSun.xz*.035)*2.7+uTime*.0011).r*.34;
            float shade=clamp(.62+(n-lit)*3.2-(n-cover)*.55,0.0,1.0);
            float veil=smoothstep(.45,.95,texture2D(uNoise,p*vec2(.05,.13)+uTime*.0007+.4).r)*.28;
            vec3 cloud=mix(uCloudShade,uCloudLight,shade);
            float rim=pow(max(0.0,dot(d,uHalo)),14.0);
            cloud+=uGlow*rim*(1.0-body)*1.1;
            float fade=smoothstep(.004,.13,d.y);
            c=mix(c,uCloudLight,veil*fade*(1.0-uNight*.6));
            c=mix(c,cloud,body*fade*mix(.9,.97,uCloud));
          }
          gl_FragColor=vec4(c,1.0);
        }`,['aCorner']);
      this.quad=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,this.quad);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
      this.sea=compile(`
        attribute vec4 aWater;uniform mat4 uMatrix,uLightMatrix;varying vec3 vWorld;varying float vShore;varying vec3 vShadow;
        void main(){vWorld=aWater.xyz;vShore=aWater.w;gl_Position=uMatrix*vec4(aWater.xyz,1.0);vShadow=(uLightMatrix*vec4(aWater.xyz,1.0)).xyz*.5+.5;}`,`
        precision highp float;
        uniform vec3 uFog,uSky,uSun,uHalo,uGlow,uDirect,uAmbient,uEye,uCenter;uniform vec4 uHaze;uniform float uTime,uArtificial,uRain,uShadowEnabled;uniform sampler2D uNoise,uShadowMap;
        uniform vec4 uFlash;uniform float uFlashRadius;
        varying vec3 vWorld;varying float vShore;varying vec3 vShadow;
        ${skyFunction}
        void main(){
          vec3 toEye=uEye-vWorld;float distance=length(toEye);vec3 v=toEye/distance;
          vec2 p=vWorld.xz;
          vec2 a=texture2D(uNoise,p*.0042+uTime*vec2(.006,.0095)).gb-.5;
          vec2 b=texture2D(uNoise,p*.0125+uTime*vec2(-.013,.008)).gb-.5;
          vec2 c=texture2D(uNoise,p*.041+uTime*vec2(.021,-.017)).gb-.5;
          float calm=exp(-distance*.0009);
          vec2 slope=(a*.9+b*.8*calm+c*(.55+uRain*.9)*calm)*mix(.42,.8,smoothstep(0.0,120.0,vShore));
          vec3 n=normalize(vec3(-slope.x,1.0,-slope.y));
          float shallow=exp(-max(0.0,vShore)*.021);
          vec3 light=uAmbient+uDirect*.85;
          vec3 deep=vec3(.20,.44,.49),shoal=vec3(.50,.72,.66);
          vec3 color=mix(deep,shoal,shallow)*light*(1.0+(a.x+b.y)*.55);
          vec3 r=reflect(-v,n);r.y=abs(r.y);
          float fresnel=.04+.70*pow(1.0-max(0.0,dot(n,v)),4.0);
          color=mix(color,skyColor(r),fresnel*(1.0-shallow*.35));
          vec3 h=normalize(uSun+v);
          float visible=1.0;
          if(uShadowEnabled>.5&&vShadow.x>0.0&&vShadow.x<1.0&&vShadow.y>0.0&&vShadow.y<1.0){vec2 s=texture2D(uShadowMap,vShadow.xy).rg;visible=step(vShadow.z-.003,s.x+s.y/255.0);}
          float spark=pow(max(0.0,dot(n,h)),190.0)*2.1+pow(max(0.0,dot(n,h)),30.0)*.16;
          color+=uDirect*vec3(1.35,1.25,1.05)*spark*visible;
          color*=mix(.80,1.0,visible);
          // Two foam lines roll onto the beach; the last one thins out into lace.
          float grain=texture2D(uNoise,p*.021+uTime*.004).a,wide=texture2D(uNoise,p*.0061).r;
          float swell=vShore+wide*17.0+grain*7.0;
          float roll=fract(uTime*.075+wide*1.5);
          float line=smoothstep(4.0,0.0,abs(swell-9.0-(1.0-roll)*34.0))*smoothstep(0.0,.3,roll)*(1.0-smoothstep(.85,1.0,roll));
          float edge=smoothstep(7.5,2.5,vShore+grain*6.0+sin(uTime*.7+p.x*.02)*1.6);
          float crest=smoothstep(.64,.86,b.x+c.y+grain*.6+wide*.5)*.40*smoothstep(40.0,220.0,vShore)*calm;
          color=mix(color,vec3(.96,.94,.87)*light*1.08,clamp(line*.62+edge*.8+crest,0.0,1.0)*(.4+.6*grain+.2));
          // At night the lit seafront leaves long broken reflections on the bay.
          float glitter=smoothstep(.40,.78,texture2D(uNoise,vec2(p.x*.0083+p.y*.0011,p.y*.0029-uTime*.004)).r*.7+wide*.3+(b.x+c.x)*.9);
          color+=uArtificial*vec3(1.0,.66,.33)*glitter*exp(-max(0.0,vShore)*.0105)*.34*smoothstep(900.0,380.0,abs(p.x-uCenter.x));
          float flash=max(0.0,1.0-length(vWorld-uFlash.xyz)/(uFlashRadius*1.6));color+=vec3(1.0,.57,.2)*flash*flash*uFlash.w*.5;
          float fog=smoothstep(uHaze.x,uHaze.y,length(p-uCenter.xz))*uHaze.z;
          fog=max(fog,1.0-exp(-distance*uHaze.w));
          gl_FragColor=vec4(mix(color,hazeColor(v),fog),1.0);
        }`,['aWater']);
      this.seaBuffer=gl.createBuffer();this.seaCount=0;
      this.shower=compile(`
        attribute vec4 aDrop;uniform mat4 uMatrix;uniform vec3 uFocus,uFall;uniform float uTime;varying float vFade;
        void main(){
          vec3 box=vec3(620.0,420.0,620.0);
          vec3 p=fract(aDrop.xyz+(uFall*uTime-uFocus)/box)*box-box*.5+uFocus;
          p-=uFall*aDrop.w*.028;vFade=aDrop.w;gl_Position=uMatrix*vec4(p,1.0);
        }`,`
        precision mediump float;uniform vec3 uTint;varying float vFade;
        void main(){gl_FragColor=vec4(uTint,.05+.24*vFade);}`,['aDrop']);
      this.drops=2600;const rain=new Float32Array(this.drops*8);
      for(let i=0;i<this.drops;i++){const h=n=>{const v=Math.sin(i*n)*43758.5453;return v-Math.floor(v);};
        for(let end=0;end<2;end++)rain.set([h(12.9898),h(78.233),h(37.719),end],(i*2+end)*4);}
      this.rainBuffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,this.rainBuffer);gl.bufferData(gl.ARRAY_BUFFER,rain,gl.STATIC_DRAW);
    }
    // Rows follow the shoreline, so foam and shallows hug the curved beach.
    buildSea(shore,ponds=[]) {
      const steps=[-40,-14,0,12,28,55,100,180,330,620,1200,2400,5200],data=[],columns=[];
      for(let x=-5600;x<5600;)columns.push(x),x+=Math.abs(x)<1500?28:Math.abs(x)<2600?90:400;
      columns.push(5600);
      const point=(x,d)=>[x,-2,shore(Math.max(-1700,Math.min(1700,x)))+d,d];
      for(let i=0;i<columns.length-1;i++)for(let j=0;j<steps.length-1;j++){
        const a=point(columns[i],steps[j]),b=point(columns[i],steps[j+1]),c=point(columns[i+1],steps[j+1]),d=point(columns[i+1],steps[j]);
        data.push(...a,...b,...c,...a,...c,...d);
      }
      for(const p of ponds)for(let i=0;i<24;i++)for(const [r,s] of [[0,1/2],[1/2,1]]){
        const at=(q,k)=>{const a=k*Math.PI/12;return [p.x+Math.cos(a)*p.rx*q,p.y,p.z+Math.sin(a)*p.rz*q,86+(1-q)*30];};
        data.push(...at(r,i),...at(s,i),...at(s,i+1),...at(r,i),...at(s,i+1),...at(r,i+1));
      }
      const gl=this.gl;gl.bindBuffer(gl.ARRAY_BUFFER,this.seaBuffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);
      this.seaCount=data.length/4;return this.seaCount;
    }
    // Colours that follow from daylight; shared with the city shader as uniforms.
    palette(light) {
      const day=1-light.night,cloudy=light.weather.grey;
      const glow=light.sun.y>0?[1.0,.80,.52].map(v=>v*(.55+.45*light.sunlight)*(1-cloudy*.85)):[.10,.12,.18].map(v=>v*light.moonlight*(1-cloudy));
      const lit=light.ambient.map((v,i)=>v*.86+light.direct[i]*.66+light.fog[i]*.10);
      return {glow,cloudLight:clampBytes(lit.map((v,i)=>v*(1-cloudy*.20)+(day*.03))),cloudShade:clampBytes(lit.map((v,i)=>v*(.70-cloudy*.16)*[.95,.98,1.06][i]))};
    }
    common(program,view) {
      const gl=this.gl,u=program.uniforms,l=view.light,p=view.palette;
      gl.useProgram(program.program);
      const set=(name,value)=>{if(u[name])gl.uniform3fv(u[name],value);};
      set('uFog',l.fog);set('uSky',l.sky);set('uSun',l.direction);set('uGlow',p.glow);set('uHalo',view.halo);
      gl.uniform1f(u.uTime,view.time);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,this.noise);if(u.uNoise)gl.uniform1i(u.uNoise,1);gl.activeTexture(gl.TEXTURE0);
      return u;
    }
    drawDome(view) {
      const gl=this.gl,u=this.common(this.dome,view),l=view.light,tan=Math.tan(Math.PI/8);
      gl.uniform3fv(u.uRight,view.right.map(v=>v*tan*view.aspect));gl.uniform3fv(u.uUp,view.up.map(v=>v*tan));gl.uniform3fv(u.uForward,view.forward);
      gl.uniform3fv(u.uMoon,l.direction);gl.uniform1f(u.uMoonlight,l.moonlight*(1-l.weather.grey));gl.uniform1f(u.uNight,l.night*(1-l.weather.grey));
      gl.uniform1f(u.uCloud,l.weather.cloud);gl.uniform3fv(u.uCloudLight,view.palette.cloudLight);gl.uniform3fv(u.uCloudShade,view.palette.cloudShade);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.quad);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
      gl.depthMask(false);gl.depthFunc(gl.LEQUAL);gl.disable(gl.BLEND);gl.drawArrays(gl.TRIANGLES,0,3);gl.enable(gl.BLEND);gl.depthFunc(gl.LESS);gl.depthMask(true);
    }
    drawSea(view) {
      if(!this.seaCount)return;
      const gl=this.gl,u=this.common(this.sea,view),l=view.light;
      gl.uniformMatrix4fv(u.uMatrix,false,view.matrix);gl.uniformMatrix4fv(u.uLightMatrix,false,view.lightMatrix);
      gl.uniform3fv(u.uDirect,l.direct);gl.uniform3fv(u.uAmbient,l.ambient);gl.uniform3fv(u.uEye,view.eye);gl.uniform3fv(u.uCenter,view.center);
      gl.uniform4fv(u.uHaze,view.haze);gl.uniform1f(u.uArtificial,l.artificial);gl.uniform1f(u.uRain,l.weather.rain);
      gl.uniform1f(u.uShadowEnabled,view.shadowTexture?1:0);gl.bindTexture(gl.TEXTURE_2D,view.shadowTexture||null);gl.uniform1i(u.uShadowMap,0);
      gl.uniform4fv(u.uFlash,view.flash);gl.uniform1f(u.uFlashRadius,view.flashRadius);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.seaBuffer);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,4,gl.FLOAT,false,0,0);
      gl.drawArrays(gl.TRIANGLES,0,this.seaCount);
    }
    drawRain(view,wind,windZ) {
      const amount=view.light.weather.rain;if(!amount)return;
      const gl=this.gl,u=this.shower.uniforms;gl.useProgram(this.shower.program);
      gl.uniformMatrix4fv(u.uMatrix,false,view.matrix);gl.uniform1f(u.uTime,view.time%600);
      gl.uniform3fv(u.uFall,[wind*4,-330,windZ*4]);gl.uniform3fv(u.uFocus,view.eye.map((v,i)=>v+view.forward[i]*270));
      gl.uniform3fv(u.uTint,view.light.fog.map(v=>Math.min(1,v*.55+.42)));
      gl.bindBuffer(gl.ARRAY_BUFFER,this.rainBuffer);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,4,gl.FLOAT,false,0,0);
      gl.depthMask(false);gl.drawArrays(gl.LINES,0,this.drops*2);gl.depthMask(true);
    }
  }
  const api={Sky,noiseTexture,skyFunction};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.GorillaSky3D=api;
})(typeof window!=='undefined'?window:globalThis);
