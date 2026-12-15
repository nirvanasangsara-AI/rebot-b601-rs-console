import {prepare} from './presentation.js'
import React,{useEffect,useRef,useState} from 'react'
import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {Focus, Box} from 'lucide-react'

const paint={rs_base_black:0x25282b,rs_motor_black:0x222628,rs_anodized_silver:0xd1d5d6,rs_seeed_green:0xb6db24,rs_pla_black:0x394046,rs_wordmark_black:0x17191b}
export default function Scene({angles,jaw,live,stale}){
 const mount=useRef(),pose=useRef(),reset=useRef(),[error,set]=useState(false)
 pose.current=[...angles,jaw]
 useEffect(()=>{
  let closed=false,el=mount.current,renderer,observer,frame,orbit
  async function init(){
   const [data,buf]=await Promise.all([fetch('./model/rs.json').then(x=>x.json()),fetch('./model/rs.bin').then(x=>x.arrayBuffer())])
   if(closed)return
   if(import.meta.env.MODE==='presentation')prepare(data.joints)
   renderer=new T.WebGLRenderer({alpha:true,antialias:true})
   renderer.setPixelRatio(Math.min(2,devicePixelRatio));el.append(renderer.domElement)
   const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.01,20)
   camera.up.set(0,0,1)
   orbit=new OrbitControls(camera,renderer.domElement);orbit.minZoom=.5;orbit.maxZoom=4;orbit.enablePan=false
   const grid=new T.GridHelper(5,100,0x455456,0x303b40)
   grid.rotation.x=Math.PI/2;grid.position.z=-.002;grid.material.transparent=true;grid.material.opacity=.5;scene.add(grid)
   const hemi=new T.HemisphereLight(0xf2fbff,0x849da2,1.5)
   hemi.position.set(0,0,1);scene.add(hemi)
   for(const [x,y,z,p] of [[1,-2,3,2.3],[-2,2,1,3],[0,2,3,1.1]]){
    const light=new T.DirectionalLight(0xffffff,p);light.position.set(x,y,z);scene.add(light)
   }
   const links={},joints=[],fingers=[]
   let offset=0
   function place(o,f){o.position.fromArray(f.xyz);o.rotation.set(...f.rpy,'ZYX')}
   for(const [name,parts] of Object.entries(data.links)){
    const group=links[name]=new T.Group()
    for(const part of parts){
     const geom=new T.BufferGeometry()
     geom.setAttribute('position',new T.BufferAttribute(new Float32Array(buf,offset,part.vertices),3));offset+=part.vertices*4
     geom.setIndex(new T.BufferAttribute(new Uint32Array(buf,offset,part.indices),1));offset+=part.indices*4
     geom.computeVertexNormals()
     const mesh=new T.Mesh(geom,new T.MeshStandardMaterial({color:paint[part.color],metalness:.22,roughness:.52,side:T.DoubleSide}))
     place(mesh,part);group.add(mesh)
    }
   }
   scene.add(links.base_link)
   for(const entry of data.joints){
    const group=new T.Group();place(group,entry);links[entry.parent].add(group)
    const child=links[entry.child];group.add(child)
    if(entry.kind==='revolute')joints.push([child,new T.Vector3(...entry.axis)])
    if(entry.kind==='prismatic')fingers.push(child)
   }
   function update(){joints.forEach(([o,axis],i)=>o.quaternion.setFromAxisAngle(axis,pose.current[i]*Math.PI/180));fingers.forEach(o=>o.position.z=Math.max(0,Math.min(1,pose.current[6]/270))*.05)}
   const ring=new T.Mesh(new T.RingGeometry(.105,.107,100),new T.MeshBasicMaterial({color:0xbbe642,transparent:true,opacity:.5}));scene.add(ring)
   reset.current=()=>{
    if(!el.clientWidth||!el.clientHeight)return
    update()
    const box=new T.Box3().setFromObject(links.base_link),target=box.getCenter(new T.Vector3())
    orbit.target.copy(target);camera.position.copy(target).add(new T.Vector3(.9,-2.7,1.15));camera.zoom=1;orbit.update()
    const h=Math.max(.36,box.getSize(new T.Vector3()).length()*1.16),w=el.clientWidth,hh=el.clientHeight,aspect=w/hh
    const half=h/2*Math.max(1,1/aspect)
    Object.assign(camera,{left:-half*aspect,right:half*aspect,top:half,bottom:-half});camera.updateProjectionMatrix();renderer.setSize(w,hh);renderer.render(scene,camera)
   }
   observer=new ResizeObserver(reset.current);observer.observe(el);reset.current()
   // Enlarge the orthographic field only when the moving arm needs room.
   // Preserve the operator's chosen zoom and orbit.
   const bounds=new T.Box3(),corner=new T.Vector3()
   function frameArm(){
    bounds.setFromObject(links.base_link)
    camera.updateMatrixWorld()
    let scale=1
    for(let i=0;i<8;i++){
     corner.set((i&1?bounds.max:bounds.min).x,(i&2?bounds.max:bounds.min).y,(i&4?bounds.max:bounds.min).z)
     corner.applyMatrix4(camera.matrixWorldInverse)
     scale=Math.max(scale,Math.abs(corner.x)/camera.right/.93,Math.abs(corner.y)/camera.top/.83)
    }
    if(scale>1.0001){
     for(const edge of ['left','right','top','bottom'])camera[edge]*=scale
     camera.updateProjectionMatrix()
    }
   }
   let prev=''
   function render(){
    if(closed)return
    const signature=[...pose.current,...camera.position.toArray(),camera.zoom,el.clientWidth,el.clientHeight].join(',')
    if(signature!==prev){update();frameArm();renderer.render(scene,camera);prev=signature}
    frame=requestAnimationFrame(render)
   }
   render()
  }
  init().catch(()=>set(true))
  return()=>{closed=true;cancelAnimationFrame(frame);observer?.disconnect();orbit?.dispose();renderer?.dispose();el.replaceChildren()}
 },[])
 useEffect(()=>{reset.current?.()},[live])
 return <div className="scene"><div ref={mount} className="canvas"/><span className="caption"><Box size={15}/>{live?(stale?'마지막 실측 자세 · 수신 대기':'관절 측정값'):'시뮬레이션'} · B601-RS</span>
 <button className="icon focus" title="시점 초기화" onClick={()=>reset.current?.()}><Focus size={18}/></button>
 {error&&<span className="fallback">3D 화면을 열 수 없습니다</span>}<small className="legend">드래그로 회전 · 휠로 확대　/　집게 간격은 예시</small></div>
}
