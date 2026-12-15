// Browser-only equivalent of kinematics.move and server.simulate.
// It uses the viewer's RS transforms and has no hardware or network interface.
import {Vector3,Quaternion,Euler} from 'three'

const rad=Math.PI/180
const lower=[-145*rad,0,0,-80*rad,-1.57,-130*rad]
const upper=[145*rad,170*rad,3.14,1.57,1.57,130*rad]
const dirs={u:[0,0,1],d:[0,0,-1],f:[1,0,0],b:[-1,0,0],l:[0,1,0],r:[0,-1,0]}
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0)

function fk(chain,q){
 const p=new Vector3(),rotation=new Quaternion(),axes=[],origins=[]
 for(const [i,j] of chain.entries()){
  p.add(j.offset.clone().applyQuaternion(rotation))
  rotation.multiply(j.rest)
  if(i<6){
   origins.push(p.clone())
   axes.push(j.axis.clone().applyQuaternion(rotation))
   rotation.multiply(new Quaternion().setFromAxisAngle(j.axis,q[i]))
  }
 }
 const columns=axes.map((axis,i)=>[...axis.clone().cross(p.clone().sub(origins[i])).toArray(),...axis.toArray()])
 return {p,rotation,columns}
}

// Gaussian elimination on the damped positive-definite normal equations.
function solve(columns,error){
 const rows=columns.map((a,i)=>[...columns.map((b,j)=>dot(a,b)+(i===j?1e-6:0)),dot(a,error)])
 for(let i=0;i<6;i++){
  const scale=rows[i][i]
  for(let k=i;k<=6;k++)rows[i][k]/=scale
  for(let j=0;j<6;j++){
   if(j===i)continue
   const f=rows[j][i]
   for(let k=i;k<=6;k++)rows[j][k]-=f*rows[i][k]
  }
 }
 return rows.map(r=>r[6])
}

function step(chain,q,axis,distance){
 const start=fk(chain,q)
 const target=start.p.clone().addScaledVector(axis,distance)
 if(target.z<.10)return
 let a=q
 for(let i=0;i<14;i++){
  const {p,rotation,columns}=fk(chain,a)
  const dr=start.rotation.clone().multiply(rotation.invert())
  const error=[...target.clone().sub(p).toArray(),2*dr.x,2*dr.y,2*dr.z]
  if(Math.hypot(...error)<1e-10)return a
  const delta=solve(columns,error)
  const scale=Math.max(1,...delta.map(v=>Math.abs(v)/.045))
  a=a.map((v,j)=>v+delta[j]/scale)
  if(a.some((v,j)=>!Number.isFinite(v)||v<lower[j]||v>upper[j]||Math.abs(v-q[j])>3*rad))return
 }
}

let chain,home
export function prepare(joints){
 chain=joints.slice(0,7).map(j=>({
  offset:new Vector3(...j.xyz),axis:new Vector3(...j.axis),
  rest:new Quaternion().setFromEuler(new Euler(...j.rpy,'ZYX'))
 }))
 home=fk(chain,Array(6).fill(0)).p
}

export function offsetMM(angles){
 if(!chain)return null
 return fk(chain,angles.map(v=>v*rad)).p.sub(home).toArray().map(v=>Math.round(v*1e5)/100)
}

export function plan(data){
 if(!chain||data.op!=='plan'||!dirs[data.dir])throw Error('모의 계산 대기')
 const axis=new Vector3(...dirs[data.dir])
 let q=data.q.map(v=>v*rad),remaining=.08*data.rate*data.seconds,limit=true
 while(remaining>1e-7){
  let d=Math.min(.002,remaining),next
  while(d>=.00001&&!(next=step(chain,q,axis,d)))d*=.5
  if(!next)break
  q=next
  remaining-=d
  limit=false
 }
 return {q:q.map(v=>v/rad),xyz:fk(chain,q).p.sub(home).toArray().map(v=>Math.round(v*1e5)/100),limit}
}
