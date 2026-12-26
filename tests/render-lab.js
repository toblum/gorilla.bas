/* Shared by the renderer tests: loads the browser scripts and stands in for WebGL, canvas and DOM. */
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const engine=require('../engine3d.js'),view=require('../view3d.js'),gorilla=require('../gorilla3d.js');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
function load(){
 const node=()=>({style:{},hidden:false,addEventListener(){},append(){},setAttribute(){},querySelector:()=>node()});
 const window={Gorillas3D:engine,GorillaView3D:view,GorillaModel3D:gorilla,devicePixelRatio:1};
 const document={createElement:node,getElementById:()=>null};
 // Same realm as the tests: a separate vm context makes every global lookup slow and would falsify timings.
 for(const file of ['sky3d.js','effects3d.js','city3d.js'])vm.compileFunction(read(file),['window','document'],{filename:file})(window,document);
 return window;
}
// Records uploads, draw calls and uniforms; locations are the uniform names themselves.
function fakeGL(){
 const log={uploads:0,partial:0,bytes:0,draws:0,vertices:0,uniforms:{},bound:null,sizes:new Map()};let id=0;
 const own={
  getParameter:()=>4096,getShaderPrecisionFormat:()=>({precision:23}),getExtension:()=>null,getShaderParameter:()=>true,
  checkFramebufferStatus:()=>'FRAMEBUFFER_COMPLETE',getError:()=>0,createBuffer:()=>({id:++id}),createTexture:()=>({id:++id}),
  createShader:()=>({}),createProgram:()=>({names:[]}),shaderSource(shader,source){shader.source=source;},
  attachShader(program,shader){for(const m of shader.source.matchAll(/uniform\s+\w+\s+([^;]+);/g))for(const n of m[1].split(','))program.names.push(n.trim());},
  getProgramParameter:(program,what)=>what==='ACTIVE_UNIFORMS'?program.names.length:true,
  getActiveUniform:(program,i)=>({name:program.names[i]}),getUniformLocation:(program,name)=>name,
  bindBuffer(target,buffer){log.bound=buffer;},
  bufferData(target,data){const size=typeof data==='number'?data:data.byteLength;log.uploads++;log.bytes+=size;log.sizes.set(log.bound,size);},
  bufferSubData(target,at,data){log.partial++;log.bytes+=data.byteLength;if(at+data.byteLength>log.sizes.get(log.bound))throw Error('write beyond the buffer');},
  drawArrays(mode,first,count){if(mode==='TRIANGLES'&&(count%3||first%3))throw Error('broken triangle '+first+' '+count);log.draws++;log.vertices+=count;}
 };
 const gl=new Proxy(own,{get(target,key){
  if(key in target)return target[key];
  if(/^uniform/.test(key))return(name,...values)=>{log.uniforms[name]=values.length===1?values[0]:values;};
  return /^[A-Z0-9_]+$/.test(key)?key:()=>{};
 }});
 return {gl,log};
}
function renderer(window=load(),{width=1000,height=600}={}){
 const {gl,log}=fakeGL(),handlers={},text=[];
 const ctx=new Proxy({fillText(t){text.push(String(t));},measureText:t=>({width:String(t).length*6}),createLinearGradient:()=>({addColorStop(){}})},{get:(target,key)=>key in target?target[key]:()=>{},set(target,key,value){target[key]=value;return true;}});
 const canvas={clientWidth:width,clientHeight:height,width:0,height:0,style:{},parentElement:{append(){}},getContext:()=>gl,addEventListener(name,run){handlers[name]=run;},focus(){},setPointerCapture(){}};
 const hud={style:{},getContext:()=>ctx},city=new window.GorillaCity3D(canvas,hud);
 return {city,log,handlers,text,canvas};
}
// Repeatable cities in a requested district.
function game(district,seed=5,options={}){
 let s=seed;const random=()=>((s=(Math.imul(s,1664525)+1013904223)>>>0)/4294967296),g=new engine.Game3D(options,random);
 for(let i=0;district&&g.district.id!==district&&i<200;i++)g.newRound();
 g.weather='clear';return g;
}
const AIM={angle:45,power:80,direction:0};
module.exports={load,renderer,game,engine,view,gorilla,AIM};
