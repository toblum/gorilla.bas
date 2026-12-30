const test=require('node:test'),assert=require('node:assert/strict');
const {Studio,SCORES}=require('../sound3d.js'),{CITY}=require('../sound.js');
// Stands in for the browser's audio: checks every automation and counts what plays.
function audio({hall=true}={}){
 const log={started:0,open:0,bad:[]},param=()=>({value:0,setValueAtTime(v,t){if(!Number.isFinite(v)||!Number.isFinite(t))log.bad.push(['set',v,t]);},linearRampToValueAtTime(v,t){if(!Number.isFinite(v)||!Number.isFinite(t))log.bad.push(['linear',v,t]);},exponentialRampToValueAtTime(v,t){if(!(v>0)||!Number.isFinite(t))log.bad.push(['exponential',v,t]);}});
 const node=()=>({gain:param(),frequency:param(),Q:param(),pan:param(),playbackRate:param(),threshold:param(),knee:param(),ratio:param(),attack:param(),release:param(),connect(to){if(!to)log.bad.push(['connect']);},disconnect(){}});
 const source=()=>({...node(),start(t=0){log.started++;log.open++;if(!Number.isFinite(t))log.bad.push(['start',t]);},stop(){if(!this.done){this.done=true;log.open--;}}});
 const context={state:'running',currentTime:5,sampleRate:4000,destination:node(),resume:()=>Promise.resolve(),createGain:node,createBiquadFilter:node,createStereoPanner:node,createOscillator:source,createBufferSource:source,createBuffer:(n,l)=>({getChannelData:()=>new Float32Array(l)})};
 if(hall)Object.assign(context,{createConvolver:node,createDynamicsCompressor:node});return {context,log};
}
test('The studio has a score for every sound of the city and plays all of them cleanly',()=>{
 for(const effect of [...Object.keys(CITY),'throw','building','gorilla','miss','round','match','cheer','champion','finale'])assert.equal(typeof SCORES[effect],'function',effect);
 for(const effect of Object.keys(SCORES)){const {context,log}=audio(),s=new Studio(()=>context);s.studio=true;s.play(effect,0,{pan:-3,volume:.6,delay:.2});assert.ok(log.started>0,effect);assert.deepEqual(log.bad,[],effect);assert.ok(log.started<700,`${effect} ${log.started}`);s.stop();assert.equal(s.voices.size,0);}
});
test('The music goes on where the finale was interrupted',()=>{
 const count=offset=>{const {context,log}=audio(),s=new Studio(()=>context);s.studio=true;s.play('finale',offset);return log.started;};
 assert.ok(count(9)<count(0)*.75);assert.equal(count(60),0);
});
test('Outside Bananapolis, and in browsers without an echo, the PC speaker plays as before',()=>{
 const a=audio(),b=audio({hall:false}),old=new Studio(()=>a.context),poor=new Studio(()=>b.context);poor.studio=true;old.play('blast');poor.play('blast');assert.equal(old.desk,null);assert.equal(a.log.started,CITY.blast.tones.length+CITY.blast.noise.length);assert.equal(b.log.started,a.log.started);
 const mute=audio(),off=new Studio(()=>mute.context);off.studio=true;off.enabled=false;off.play('blast');assert.equal(mute.log.started,0);
});
test('The background of the city never opens audio by itself, keeps an unchanged mix and falls silent',()=>{
 let made=0;const {context,log}=audio(),s=new Studio(()=>{made++;return context;});s.studio=true;const layers={traffic:1,wind:.5,sea:1,rain:1,birds:1};s.setAmbience(layers);assert.equal(made,0);
 s.unlock();s.setAmbience(layers);const started=log.started;assert.ok(started>8);s.setAmbience({...layers});assert.equal(log.started,started);
 context.currentTime+=20;s.setAmbience({...layers});assert.ok(log.started>started,'a bird, a horn or a gust');assert.deepEqual(log.bad,[]);s.setAmbience(null);s.stop();assert.equal(s.ambience,null);assert.equal(log.open,0);
});
test('Without an echo the city still has its simple background',()=>{
 const {context,log}=audio({hall:false}),s=new Studio(()=>context);s.studio=true;s.unlock();const layers={traffic:1,wind:.5,sea:1,rain:1};s.setAmbience(layers);assert.ok(s.ambience);const n=log.started;assert.ok(n>0);s.setAmbience({...layers});assert.equal(log.started,n);s.setAmbience(null);assert.equal(s.ambience,null);
});
