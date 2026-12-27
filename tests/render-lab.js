/* Shared by the renderer tests: loads the browser scripts and stands in for WebGL, canvas and DOM. */
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const engine=require('../engine3d.js'),view=require('../view3d.js'),gorilla=require('../gorilla3d.js');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
function load(){
 const node=()=>({style:{},hidden:false,addEventListener(){},append(){},setAttribute(){},querySelector:()=>node()});
 const window={Gorillas3D:engine,GorillaView3D:view,GorillaModel3D:gorilla,GorillaRocket3D:require('../rocket3d.js'),devicePixelRatio:1};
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
// Page elements over the picture as measured in the real layout: [left,top,width,height] in the arena.
const PAGE={
 1280:{width:1244,height:548,elements:{'#wind-3d':[12,12,246,54],'#district-label':[12,66,246,30],'.place-card':[12,12,246,84],'#view-tools':[12,504,228,32]}},
 900:{width:864,height:360,elements:{'#wind-3d':[12,12,246,54],'#district-label':[12,66,246,30],'.place-card':[12,12,246,84],'#view-tools':[12,316,228,32]}},
 390:{width:370,height:552,elements:{'#wind-3d':[8,8,118,36],'.place-card':[8,8,118,36],'#view-tools':[8,508,77,36]}},
 844:{width:528,height:302,elements:{'#wind-3d':[8,8,118,36],'.place-card':[8,8,118,36],'#view-tools':[8,258,77,36]}},
 320:{width:300,height:275,elements:{'#wind-3d':[8,8,118,36],'.place-card':[8,8,118,36],'#view-tools':[8,231,77,36]}}
};
function renderer(window=load(),{width=1000,height=600,elements={}}={}){
 const {gl,log}=fakeGL(),handlers={},text=[];
 const ctx=new Proxy({fillText(t){text.push(String(t));},measureText:t=>({width:String(t).length*6}),createLinearGradient:()=>({addColorStop(){}})},{get:(target,key)=>key in target?target[key]:()=>{},set(target,key,value){target[key]=value;return true;}});
 const canvas={clientWidth:width,clientHeight:height,width:0,height:0,style:{},getBoundingClientRect:()=>({left:0,top:0,right:width,bottom:height,width,height}),parentElement:{append(){},querySelectorAll:list=>list.split(',').filter(id=>elements[id]).map(id=>{const [left,top,w,h]=elements[id];return {getBoundingClientRect:()=>({left,top,width:w,height:h,right:left+w,bottom:top+h})};})},getContext:()=>gl,addEventListener(name,run){handlers[name]=run;},focus(){},setPointerCapture(){}};
 const hud={style:{},getContext:()=>ctx},city=new window.GorillaCity3D(canvas,hud);
 return {city,log,handlers,text,canvas,ctx};
}
// Repeatable cities in a requested district. Building one takes its time, so each is built once per test file and then restored.
const cities=new Map();
function game(district,seed=5,options={}){
 const key=JSON.stringify([district,seed,options]);let s=seed;const random=()=>((s=(Math.imul(s,1664525)+1013904223)>>>0)/4294967296),known=cities.get(key);
 if(known){const proto=engine.Game3D.prototype,build=proto.newRound;let g;proto.newRound=()=>{};try{g=new engine.Game3D({...options,seed:'LAB'},()=>.5);}finally{proto.newRound=build;}if(g.restore(structuredClone(known.state))){s=known.s;g.random=random;g.weather='clear';return g;}}
 const g=new engine.Game3D({...options,newCities:true},random);
 for(let i=0;district&&g.district.id!==district&&i<200;i++)g.newRound();
 g.options.newCities=options.newCities===true;g.weather='clear'; // From here on the match stays in its city.
 cities.set(key,{state:structuredClone(g.snapshot()),s});return g;
}
const AIM={angle:45,power:80,direction:0};
module.exports={load,renderer,game,engine,view,gorilla,AIM,PAGE};
