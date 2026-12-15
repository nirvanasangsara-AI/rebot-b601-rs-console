import React,{useEffect,useRef,useState} from 'react'
import {Video,VideoOff} from 'lucide-react'

function cameraError(e){
 if(e.name==='NotAllowedError'||e.name==='SecurityError')return '브라우저의 사이트 권한과 macOS 개인정보 보호 설정에서 카메라를 허용하세요.'
 if(e.name==='NotFoundError'||e.name==='OverconstrainedError')return '카메라가 보이지 않습니다. USB 연결 후 다시 검색하세요.'
 return '카메라를 열지 못했습니다. Photo Booth 등 다른 앱에서 사용 중인지 확인하세요.'
}

export default function Camera(){
 const [devices,set]=useState([]),[msg,say]=useState('검색하면 정면과 측면 카메라가 자동으로 연결됩니다. 영상은 이 브라우저에서만 표시됩니다.')
 const [pick,choose]=useState(['','']),videos=useRef([]),streams=useRef([]),seq=useRef([0,0])
 const [busy,wait]=useState(false),epoch=useRef(0)
 function stop(i){
  seq.current[i]++
  streams.current[i]?.getTracks().forEach(t=>{t.onended=null;t.stop()})
  streams.current[i]=null
  if(videos.current[i])videos.current[i].srcObject=null
 }
 async function start(i,id){
  stop(i)
  const tag=seq.current[i]
  choose(old=>old.map((v,j)=>i===j?id:v))
  if(!id)return
  try{
   const stream=await navigator.mediaDevices.getUserMedia({video:{deviceId:{exact:id}},audio:false})
   if(tag!==seq.current[i]){stream.getTracks().forEach(t=>t.stop());return}
   streams.current[i]=stream
   videos.current[i].srcObject=stream
   stream.getVideoTracks()[0].onended=()=>{if(tag===seq.current[i]){start(i,'');say('영상 입력이 끊겼습니다. 다시 검색하세요.')}}
   await videos.current[i].play()
  }catch(e){
   if(tag!==seq.current[i])return
   stop(i)
   choose(old=>old.map((v,j)=>i===j?'':v))
   say(cameraError(e))
  }
 }
 async function scan(){
  if(busy)return
  const tag=++epoch.current
  wait(true);say('카메라를 확인하고 있습니다.')
  let access
  try{
   if(!navigator.mediaDevices?.getUserMedia){say('카메라를 지원하는 브라우저에서 열어 주세요.');return}
   if(!streams.current.some(Boolean))access=await navigator.mediaDevices.getUserMedia({video:true,audio:false})
   if(tag!==epoch.current)return
   const inputs=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput'&&d.deviceId)
   if(tag!==epoch.current)return
   access?.getTracks().forEach(t=>t.stop());access=null
   const internal=d=>/MacBook|FaceTime|Built.in|내장/i.test(d.label)
   inputs.sort((a,b)=>Number(internal(a))-Number(internal(b)))
   set(inputs)
   const ids=pick.map(id=>inputs.some(d=>d.deviceId===id)?id:'')
   for(let i=0;i<2;i++)if(!ids[i])ids[i]=inputs.find(d=>!ids.includes(d.deviceId))?.deviceId||''
   say(!inputs.length?'카메라가 없습니다. USB 연결 후 다시 검색하세요.':inputs.length===1?'영상 입력 1개 · 두 번째 카메라를 연결한 뒤 다시 검색하세요.':'정면과 측면이 바뀌면 목록에서 연결을 해제한 후 다시 지정하세요.')
   for(let i=0;i<2;i++){
    if(tag!==epoch.current)return
    if(ids[i]!==pick[i]||!streams.current[i])await start(i,ids[i])
   }
  }catch(e){if(tag===epoch.current)say(cameraError(e))}
  finally{
   access?.getTracks().forEach(t=>t.stop())
   if(tag===epoch.current)wait(false)
  }
 }
 useEffect(()=>()=>{epoch.current++;stop(0);stop(1)},[])
 return <div className="camera"><button disabled={busy} onClick={scan}><Video size={17}/>{busy?'연결 중…':'카메라 검색'}</button><p role="status">{msg}</p>
 {['정면','측면 · 90°'].map((name,i)=><div key={name}><label>{name}<select disabled={busy} value={pick[i]} onChange={e=>start(i,e.target.value)}>
 <option value="">연결 안 함</option>{devices.map((d,j)=><option key={d.deviceId} disabled={pick[1-i]===d.deviceId} value={d.deviceId}>{d.label||'카메라 '+(j+1)}</option>)}
 </select></label><div className="feed">{!pick[i]&&<VideoOff/>}<video muted autoPlay playsInline ref={e=>videos.current[i]=e}/></div></div>)}</div>
}
