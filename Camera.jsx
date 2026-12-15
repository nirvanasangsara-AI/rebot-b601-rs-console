import React,{useEffect,useRef,useState} from 'react'
import {Video,VideoOff} from 'lucide-react'
export default function Camera(){
 const [devices,set]=useState([]),[msg,say]=useState('카메라를 허용한 뒤 정면과 측면을 지정하세요.')
 const [pick,choose]=useState(['','']),videos=useRef([]),streams=useRef([]),seq=useRef([0,0])
 async function scan(){
  try{
   const access=await navigator.mediaDevices.getUserMedia({video:true,audio:false})
   access.getTracks().forEach(t=>t.stop())
   const inputs=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput')
   set(inputs);say('영상 입력 '+inputs.length+'개 · 정면과 측면은 서로 다른 장치를 선택하세요.')
  }catch{say('카메라 권한과 USB 연결을 확인하세요.')}
 }
 function stop(i){seq.current[i]++;streams.current[i]?.getTracks().forEach(t=>t.stop());streams.current[i]=null}
 async function start(i,id){
  stop(i);const tag=seq.current[i]
  choose(old=>old.map((v,j)=>i===j?id:v))
  if(!id)return
  try{
   const stream=await navigator.mediaDevices.getUserMedia({video:{deviceId:{exact:id}},audio:false})
   if(tag!==seq.current[i]){stream.getTracks().forEach(t=>t.stop());return}
   streams.current[i]=stream;videos.current[i].srcObject=stream
   stream.getVideoTracks()[0].onended=()=>{start(i,'');say('영상 입력이 끊겼습니다. 다시 검색하세요.')}
  }catch{choose(old=>old.map((v,j)=>i===j?'':v));say('장치를 열 수 없습니다. 다른 앱의 카메라 사용을 확인하세요.')}
 }
 useEffect(()=>()=>{stop(0);stop(1)},[])
 return <div className="camera"><button onClick={scan}><Video size={17}/>카메라 검색</button><p>{msg}</p>{['정면','측면 · 90°'].map((name,i)=><div key={name}><label>{name}<select value={pick[i]} onChange={e=>start(i,e.target.value)}><option value="">연결 안 함</option>{devices.map(d=><option key={d.deviceId} disabled={pick[1-i]===d.deviceId} value={d.deviceId}>{d.label}</option>)}</select></label><div className="feed">{!pick[i]&&<VideoOff/>}<video muted autoPlay playsInline ref={e=>videos.current[i]=e}/></div></div>)}</div>
}
