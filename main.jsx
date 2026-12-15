import {plan,offsetMM} from './presentation.js'
import React,{useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {Bot,Play,Square,RotateCw,RotateCcw,Radio,Gamepad2,Maximize,Video,FileText,History,Box} from 'lucide-react'
import {speech,history} from './notes.js'
import Camera from './Camera.jsx'
import Scene from './Scene.jsx'
import './style.css'
const presentation=import.meta.env.MODE==='presentation'
const HOME=[0,0,0,0,0,0]
const SIM_RATE=3
const SIM_MAX=12
const SIM_ROLL_SPEED=15
const SIM_ROLL_LIMIT=130
const SIM_DEMO_ANGLE=30
const post=async data=>{
 if(presentation)return plan(data)
 const r=await fetch('/api/control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),keepalive:data.op==='stop',signal:AbortSignal.timeout(['verify','calibrate','compare'].includes(data.op)?12000:1800)})
 if(!r.ok)throw Error(r.status)
 return r.json()
}
const dirs=[['f','앞 ↑'],['l','← 왼쪽'],['','정지'],['r','오른쪽 →'],['b','뒤 ↓']]
const xyzText=v=>v?'앞 '+v[0].toFixed(1)+'　왼쪽 '+v[1].toFixed(1)+'　위 '+v[2].toFixed(1)+' mm':''
function App(){
 const [s,status]=useState({rows:[]}),[view,mode]=useState(()=>['#inspect','#calibration'].includes(location.hash)?location.hash.slice(1):'sim'),[tab,show]=useState(0)
 const stationTab=view==='inspect'||view==='calibration'
 const stationLabel=view==='calibration'?'캘리브레이션':'실측 전용'
 const localLink='http://127.0.0.1:8617/#'+view
 const live=view!=='sim',readOnly=stationTab
 const [angles,set]=useState(HOME),[message,say]=useState('시뮬레이션 대기'),[active,mark]=useState('')
 const [note,edit]=useState(localStorage.getItem('talk')||speech)
 const cmd=useRef(null),state=useRef(s),q=useRef(HOME)
 const measured=s.rows.slice(0,6).map(r=>(r.angle??r.q)*180/Math.PI)
 const ready=!presentation&&!s.inspection&&s.hardware&&s.calibrated&&s.profile===4&&!s.reason&&s.rows.length===7
 const [jaw,setJaw]=useState(0),[xyz,setXYZ]=useState([0,0,0])
 const holding=!!(live&&cmd.current?.jog&&s.active===cmd.current.id)
 const lift=live?s.xyz?.[2]??0:xyz[2]
 const canJog=readOnly?false:live?(holding||(ready&&s.cartesian&&!s.active)):true
 const blocked=readOnly||(live&&!holding&&!ready)
 const hint=readOnly?'실측 전용 · 모터 구동 명령을 보내지 않습니다.':!live&&message.startsWith('모의 이동 끝')?message:s.inspection&&live?s.reason:holding&&s.message?.includes('한계')?s.message:live&&!s.cartesian?'실물 다관절 시험 보류 · 지지 장치 점검 필요':blocked?s.reason||'실물 잠금':lift<5?'먼저 ↑ 위로를 길게 누르세요 · 5 mm부터 전후·좌우 이동':live?'손을 떼면 위치 유지 · 정지 시 모터 해제':'누르는 동안 이동합니다.'
 const [rate,speed]=useState(SIM_RATE),rateRef=useRef(SIM_RATE)
 const minRate=live?1:SIM_RATE,maxRate=live?1.5:SIM_MAX
 function changeRate(value){
  rateRef.current=Math.min(maxRate,Math.max(minRate,value))
  speed(rateRef.current)
 }
 function switchMode(next){
  if(cmd.current)return
  rateRef.current=next?1:SIM_RATE
  speed(rateRef.current);mode(typeof next==='string'?next:next?'drive':'sim')
 }
 const [calBusy,calWait]=useState(false),calRef=useRef(false)
 const lastLive=useRef(null),lastGrip=useRef(0)
 async function measure(op){
  if(presentation||cmd.current||calRef.current)return
  const intro=op==='verify'?'저장된 기준과 일치하면 운전 잠금이 풀립니다.':'현재 자세를 맥북 영점으로 저장합니다. 기존 기준은 백업됩니다.'
  if(op!=='compare'&&!confirm(intro+' 모터 영점은 그대로입니다. 정지 원인을 점검하고 제조사 기준대로 팔을 접어 받치고 손목을 정렬한 뒤 빈 집게를 완전히 닫았나요?'))return
  calRef.current=true;calWait(true)
  if(op!=='compare'){switchMode(false);position(HOME)}
  try{
   const x=await post({op,confirmed:true})
   update(x);say(x.message||'저장값 확인 필요')
  }catch{
   try{const x=await (await fetch('/api/status')).json();update(x);say(x.message||'저장값 확인 필요')}
   catch{say('연결 확인 필요')}
  }finally{calWait(false);calRef.current=false}
 }
 function update(x){
  if(x.rows?.length===7){
   lastLive.current=x.rows.slice(0,6).map(r=>(r.angle??r.q)*180/Math.PI)
   lastGrip.current=(x.rows[6].angle??x.rows[6].q)*180/Math.PI
  }
  state.current=x;status(x)
 }
 function position(a){q.current=a;set(a);if(a===HOME){setJaw(0);setXYZ([0,0,0])}}
 function end(text,halt=true){
  const c=cmd.current
  if(c){clearInterval(c.timer);cmd.current=null;mark('')}
  if(halt&&(c?.live||state.current.active))post({op:'stop',id:c?.id||state.current.active}).catch(()=>say('통신 끊김 · 전원 차단으로 정지 확인'))
  if(text)say(text)
 }
 useEffect(()=>{
  let busy=false,last=0,closed=false
  async function sync(){
   if(busy||cmd.current?.live||calRef.current)return
   busy=true
   try{
    if(presentation||import.meta.env.DEV)return
    let x
    if((readOnly||Date.now()-last>2500)&&!document.hidden&&!state.current.active){
     last=Date.now();x=await post({op:'probe'})
    }else x=await (await fetch('/api/status',{signal:AbortSignal.timeout(1500)})).json()
    if(!closed&&!cmd.current?.live&&!calRef.current)update(x)
   }catch{if(!closed&&!cmd.current?.live&&!calRef.current){update({rows:[]});say('로컬 서버 확인 필요')}}
   finally{busy=false}
  }
  const interval=presentation?null:setInterval(sync,readOnly?250:500);if(!presentation)sync()
  if(!presentation&&!localStorage.getItem('talk')&&!import.meta.env.DEV)fetch('/api/notes').then(r=>r.text()).then(t=>{if(t&&!localStorage.getItem('talk'))edit(t)})
  const stop=()=>{if(cmd.current)end('조작 중지')}
  const key=e=>{if(e.key==='Escape')end('정지')}
  window.addEventListener('blur',stop);window.addEventListener('pagehide',stop);window.addEventListener('keydown',key)
  document.addEventListener('visibilitychange',stop)
  return()=>{closed=true;clearInterval(interval);if(cmd.current?.op!=='preview')stop();window.removeEventListener('blur',stop);window.removeEventListener('pagehide',stop);window.removeEventListener('keydown',key);document.removeEventListener('visibilitychange',stop)}
 },[readOnly])
 async function beat(c,urgent=false){
  if(cmd.current!==c||(!urgent&&c.pending))return
  const seq=++c.seq
  c.pending=seq
  try{
   const x=await post({op:'beat',id:c.id,rate:rateRef.current,at:Date.now(),dir:c.op,seq})
   if(cmd.current!==c||seq!==c.seq)return
   update(x)
   if(x.active!==c.id)end(x.message,false)
  }catch{
   if(cmd.current!==c||seq!==c.seq)return
   end('구동 종료 · 정지 상태 확인')
  }finally{if(c.pending===seq)c.pending=0}
 }
 // Visual playback only. Never enqueue a controller action or write a reference.
 function returnPreview(){
  if(cmd.current||s.active||calRef.current||(live&&(!fresh||!s.cal)))return
  const from=live?measured:q.current.slice()
  const opening=live?s.rows[6].angle*180/Math.PI:jaw
  const origin=offsetMM(from)
  if(!origin)return say('한팔 모델을 불러온 뒤 다시 시도해 주세요')
  switchMode(false);show(0)
  position(from);setXYZ(origin);setJaw(opening)
  const c={op:'preview',live:false}
  cmd.current=c;mark(c.op)
  say('영점 복귀 미리보기 · 실물 동작 없음')
  const start=performance.now()
  const weight=t=>(1+Math.cos(Math.PI*Math.max(0,Math.min(t,1))))/2
  c.timer=setInterval(()=>{
   if(cmd.current!==c)return
   const phase=Math.min(2,(performance.now()-start)/1200)
   const next=from.map((v,i)=>v*weight(phase-(i===1||i===2?1:0)))
   position(next);setXYZ(offsetMM(next));setJaw(opening*weight(phase-1))
   if(phase===2){position(HOME);end('모의 영점 복귀 완료 · 실물과 저장값은 그대로입니다',false)}
  },25)
 }
 async function start(op){
  const demo=['one','two'].includes(op),wrist=['minus','plus'].includes(op),grip=['open','close'].includes(op)
  const jog=!demo&&!wrist&&!grip
  if(readOnly||calRef.current||!op)return
  const current=cmd.current
  if(current?.jog&&!current.op&&!demo&&holding){
   current.op=op;mark(op);beat(current,true);return
  }
  if(current||s.active)return
  const sign=['one','minus','close'].includes(op)?-1:1
  const c={id:crypto.randomUUID(),op,live,jog:live&&jog,seq:0}
  cmd.current=c;mark(op)
  if(live){
   if(!ready||(jog&&(!s.cartesian||op!=='u')))return end('실물 시작 자세 확인 필요',false)
   try{
    const res=await post({op:jog?'jog':op,dir:op,id:c.id,at:Date.now(),clear:true,profile:4,rate:rateRef.current})
    if(cmd.current!==c)return
    update(res);say('실물 구동 중')
    if(res.active!==c.id)return end(res.message,false)
    c.timer=setInterval(()=>beat(c),75)
    beat(c)
   }catch{if(cmd.current===c)end('구동 차단 · 연결과 시작 자세 확인')}
   return
  }
  const from=q.current.slice();let last=performance.now(),t=0
  say(demo?'시연 재생 중':'수동 이동 중')
  c.timer=setInterval(async()=>{
   if(c.wait)return
   const now=performance.now(),seconds=Math.min(.09,(now-last)/1000);t+=seconds*rateRef.current;last=now
   if(grip){
    const next=Math.min(4,Math.max(0,jaw+sign*1.5*t))
    setJaw(next)
    if(next===0||next===4||t>=3)end('집게 시험 범위 끝',false)
   }else if(demo||wrist){
    const a=from.slice()
    const room=SIM_ROLL_LIMIT-sign*from[5]
    const span=demo?Math.min(room,SIM_DEMO_ANGLE):room
    if(span<=0)return end('손목 회전 끝 · 반대쪽으로 돌리세요',false)
    const turn=demo?span*(1-Math.cos(Math.PI*Math.min(6,t)/3))/2:Math.min(span,SIM_ROLL_SPEED*t)
    a[5]+=sign*turn
    position(a)
    if(demo&&t>=6)end('시뮬레이션 왕복 완료',false)
    if(wrist&&turn>=span)end('손목 회전 끝 · 반대쪽으로 돌리세요',false)
   }else{
    c.wait=true
    try{
     const next=await post({op:'plan',q:q.current,dir:op,rate:rateRef.current,seconds})
     if(cmd.current!==c)return
     if(next.limit)return end('모의 이동 끝 · '+({f:'앞',b:'뒤',u:'위',d:'아래',l:'왼쪽',r:'오른쪽'}[op])+' 방향으로 더 이동할 수 없습니다.',false)
     position(next.q);setXYZ(next.xyz)
    }catch{if(cmd.current===c)end(presentation?'한팔 모델이 표시되면 다시 눌러 주세요':'모의 위치 계산 실패 · 로컬 서버를 확인하세요',false)}
    finally{c.wait=false}
   }
  },jog?30:25)
 }
 function held(op,label,disabled=false){
  const release=()=>{
   const c=cmd.current
   if(c?.op!==op)return
   if(c.jog&&state.current.active===c.id){
    c.op='';mark('');beat(c,true);return
   }
   end('수동 정지')
  }
  return <button key={op} disabled={disabled} className={'hold '+(active===op?'on':'')} onPointerDown={e=>{if(e.button!==0||!e.isPrimary)return;e.currentTarget.setPointerCapture(e.pointerId);start(op)}} onPointerUp={release} onPointerCancel={()=>end('조작 중지')} onLostPointerCapture={release} onContextMenu={e=>e.preventDefault()} onKeyDown={e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();if(!e.repeat)start(op)}}} onKeyUp={release} onBlur={release}>{label}</button>
 }
 const roll=s.rows[5]
 const tracking=s.rows.flatMap((r,i)=>{
  if(!Number.isFinite(r.target))return []
  const origin=r.base??s.cal?.zero?.[i]
  if(!Number.isFinite(origin))return []
  const deg=a=>(a*180/Math.PI).toFixed(2)+'°'
  return [{label:i===6?'집게':'J'+(i+1),goal:deg(r.target-origin),actual:deg(r.q-origin),diff:deg(r.target-r.q)}]
 })
 const fresh=readOnly&&!calBusy&&s.rows.length===7&&s.fresh!=null&&s.fresh<.75&&
  s.rows.every((r,i)=>r.id===i+1&&Number.isFinite(s.cal?r.angle:r.q)&&!r.fault&&!r.warning&&r.mode===0&&Math.abs(r.amp)<=.15&&Math.abs(r.v)<=.18&&r.voltage>=42&&r.voltage<=53)
 const beyond=r=>Math.abs(r.angle)>s.referenceDeg*Math.PI/180
 const pending=fresh&&s.cal?s.rows.filter(beyond):[]
 const pose=live?lastLive.current||HOME:angles
 const aperture=live?lastGrip.current:jaw
 const stop=()=>end('정지')
 return <main>
 <header><div className="brand"><Bot/> reBot <span>B601-RS</span></div><div className="row">{presentation?<span className="good"><Box size={16}/> 공개 콘솔</span>:<span className={s.rows.length?'good':'muted'}><Radio size={16}/> {s.rows.length?'모터 7 / 7':'연결 대기'}</span>}<button className="icon" title="전체 화면" onClick={()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()}><Maximize size={18}/></button><button className="stop" onClick={stop}><Square size={15} fill="currentColor"/>정지 <small>Esc</small></button></div></header>
 <div className="top"><h1>로봇 암 제어</h1><div className="switch">
 <button disabled={!!active||holding||calBusy} className={!live?'selected':''} onClick={()=>{switchMode(false);position(HOME);say('시뮬레이션 대기')}}>시뮬레이션</button>
 {['inspect','calibration'].map(key=><button key={key} disabled={!!active||holding||calBusy||!!s.active} aria-pressed={view===key} className={view===key?'selected':''} onClick={()=>{switchMode(key);show(0)}}>{key==='inspect'?'실측 전용':'캘리브레이션'}</button>)}
 {!presentation&&<button disabled={!ready||!!active||calBusy||holding} className={view==='drive'?'selected':''} onClick={()=>{if(confirm('수동 운전은 팔 6축과 집게를 움직입니다. 팔의 낙하 방지 받침과 비상 정지 수단, 빈 집게, 주변과 가동 범위, 다른 제어 앱 종료를 확인하세요. 정지·통신 단절 시 모터가 해제되며 팔이 내려올 수 있습니다.')){switchMode(true);say('실물 조작 준비 · 저속')}}}>실물 구동</button>}
 </div></div>
 {stationTab&&(presentation||!s.hardware)&&<section className="panel station">
 <h2>{view==='inspect'?<Radio/>:<RotateCcw/>}{stationLabel}</h2>
 <p>{view==='inspect'?'J1~J6와 집게의 엔코더 각도, 전류와 저장 기준 편차를 확인합니다.':'접힌 기준 자세에서 빈 집게와 손목 정렬을 확인한 뒤 저장값을 재검사합니다. 재검사는 영점을 변경하지 않습니다.'}</p>
 {view==='calibration'&&<a target="_blank" rel="noreferrer" href="https://files.seeedstudio.com/wiki/robotics/projects/rebot_arm/tutorial_1/chapter-11/ch11-01.png">제조사 기준 자세 보기 ↗</a>}
 <p>{presentation?'이 컴퓨터에서 USB-CAN과 로컬 서버를 연결한 뒤 아래 버튼을 누르세요. 공개 페이지는 모터에 접근하지 않습니다.':'이 서버에서 장치 계측을 사용할 수 없습니다. USB 연결과 실측 서버 실행 상태를 확인하세요.'}</p>
 {presentation&&<a className="stationLink" href={localLink} target="_blank" rel="noreferrer">이 컴퓨터에서 {stationLabel} 열기 ↗</a>}
 <a target="_blank" rel="noreferrer" href="https://github.com/nirvanasangsara-AI/rebot-b601-rs-console/blob/main/HANDOFF.md">팀원용 설치·연결 안내 ↗</a>
 </section>}
 {!presentation&&s.hardware&&<details className="zero" open={stationTab||calBusy||!s.calibrated}>

 <summary>{s.inspection?s.reason:calBusy?'영점 측정 중 · 움직이지 마세요':s.calibrated?'영점 확인 완료':'실물 잠금 · 기준 자세를 확인하세요'}{s.calibrated&&s.cal&&<small>　재측정 차이 {s.cal.error.toFixed(3)}°</small>}</summary>
 {s.inspection?<p>실물 운전과 영점 저장이 잠겼습니다. 모터가 해제되면 팔이 내려올 수 있습니다. {s.cal?'저장 시각 '+s.cal.stamp+' · 맥북 기준 ±'+s.referenceDeg+'°':'이 컴퓨터에 저장 기준 없음 · 엔코더 원시 각도 표시'}</p>:<p>팔을 접어 받치고 손목을 정렬한 뒤 빈 집게를 완전히 닫으세요. <a target="_blank" rel="noreferrer" href="https://files.seeedstudio.com/wiki/robotics/projects/rebot_arm/tutorial_1/chapter-11/ch11-01.png">제조사 영점 사진</a> · {s.cal?'저장 시각 '+s.cal.stamp+' · 표시 각도는 저장 기준과의 차이입니다.':'맥북 기준만 저장합니다.'}</p>}
 {view==='calibration'&&<p>저장 기준과 자세를 비교합니다. 재검사로 모터 영점은 바뀌지 않습니다. <a target="_blank" rel="noreferrer" href="https://files.seeedstudio.com/wiki/robotics/projects/rebot_arm/tutorial_1/chapter-11/ch11-01.png">제조사 기준 자세 ↗</a></p>}
 {readOnly&&s.cal&&<div className="alignment">
 {!fresh?<strong>{calBusy?'재검사 중':'실측 상태 확인 중 · 조정 중지'}</strong>:
 pending.length===0?<strong className="match">현재 7축 모두 기준 안 · 운전 잠금은 별도 점검 필요</strong>:
 <><small>기준 초과 {pending.length}축 · 표시값은 영점까지 남은 각도 · 허용 범위 ±{s.referenceDeg}°</small>
 <div>{pending.map(r=>{
   const d=-r.angle*180/Math.PI
   return <strong key={r.id}>{r.id===7?'집게':'J'+r.id}　{d>0?'＋ 증가 ':'− 감소 '}{Math.abs(d).toFixed(3)}°</strong>
 })}</div></>}
 {s.inspection&&<p>운전 잠금 · J6 보호 정지 원인과 정지 시 하중 지지 확인 필요</p>}
 </div>}
 <div className="values">{s.rows.map((r,i)=>{
   const deg=x=>(x*180/Math.PI).toFixed(3)+'°'
   const outside=s.inspection&&s.cal&&beyond(r)
   return <div key={i} className={outside?'outside':''}><small>{i===6?'집게':'J'+(i+1)}{outside?' · 초과':''}</small>
   {s.inspection&&s.cal&&<><small>저장 {deg(s.cal.zero[i])}</small><small>현재 {deg(r.q)}</small>차이 </>}{deg(r.angle??r.q)}
   <small>{r.torque!=null?r.torque.toFixed(2)+' N·m':s.active?'구동 중':r.amp?.toFixed(2)+' A'}</small></div>
 })}</div>
 {readOnly&&s.cal&&<div className="pair">
 <button disabled={!fresh||!!active||!!s.active} onClick={returnPreview}>실측 → 모의 영점 복귀</button>
 <button disabled title="복귀 후 도달 검증과 하중 지지 점검 필요">실물 영점 복귀 · 잠금</button>
 </div>}
 {s.inspection&&s.cal&&<div className="pair">
 <button disabled={calBusy||!!active||!!s.active} onClick={()=>measure('compare')}>{calBusy?'측정 중…':'저장값 재검사 · 읽기 전용'}</button>
 </div>}
 {view==='calibration'&&!s.inspection&&<div className="pair">{s.cal&&<button disabled={calBusy||!!active||!!s.active} onClick={()=>measure('verify')}>저장값 확인 후 잠금 해제</button>}<button disabled={calBusy||!!active||!!s.active} onClick={()=>measure('calibrate')}>현재 자세로 영점 저장</button></div>}<p>{s.inspection&&s.events?.length?'이전 기록 (실시간 값과 별개) '+s.events[0][0]+' · ':''}{s.message}</p></details>}
 <div className="layout" hidden={stationTab&&(presentation||!s.hardware)}><section className="panel controls">
 <h2><Play/> {live?'저속 시연':'모의 시연'} <small>손목 · {live?'3':'최대 '+SIM_DEMO_ANGLE}° 왕복 / {Number((6/rate).toFixed(1))}초</small></h2>
 <div className="demos">{['one','two'].map((op,i)=><button key={op} className={active===op?'on':''} disabled={!!active||!!s.active||blocked||holding} onClick={()=>start(op)}><b>{i+1}</b>{i?<RotateCw/>:<RotateCcw/>}{i?'＋ 방향':'− 방향'}</button>)}</div>
 {!live&&<button className="homePreview" disabled={!!active||!!s.active||calBusy} onClick={returnPreview}><RotateCcw/>모의 영점 복귀</button>}
 <div className="slider"><label htmlFor="rate">{live?'실물 속도':'모의 재생 속도'} <b>{rate.toFixed(2)}배</b></label>
 <input disabled={blocked} id="rate" type="range" min={minRate} max={maxRate} step={live ? .01 : .25} value={rate} onChange={e=>changeRate(Number(e.target.value))}/>
 <div><small>최저 {minRate}배</small><small>{live?'손목 최대 '+(Math.PI*3*rate/6).toFixed(2):'손목 수동 '+Number((SIM_ROLL_SPEED*rate).toFixed(2))}°/초</small><small>최고 {maxRate}배</small></div></div>
 <h2><Gamepad2/> 수동 운전 <small>누르는 동안 이동</small></h2>
 <p className="hint" role="status">{hint}</p>
 <div className="pad">{dirs.map(([k,label])=>k?held(k,label,!canJog||lift<5):<button className="halt" key="halt" onClick={stop}>정지</button>)}</div>
 <div className="pair">{held('u','↑ 위로',!canJog)}{held('d','↓ 아래로',!canJog||(live?lift<=0:angles.every(a=>Math.abs(a)<.001)))}</div>
 <div className="pair">{held('minus',<><RotateCcw/>손목 −</>,blocked)}{held('plus',<><RotateCw/>손목 ＋</>,blocked)}</div>
 <div className="pair">{held('open','집게 열기',blocked)}{held('close','집게 닫기',blocked)}</div>
 <p>앞뒤·좌우는 집게 높이와 방향을 유지합니다.<br/>손목은 집게를 돌립니다. 집게 모터 {aperture.toFixed(2)}°</p>
 </section>
 <section className="panel monitor"><div className="tabs">{['한팔 보기','카메라','발표 노트','개발 이력'].map((a,i)=>{const I=[Box,Video,FileText,History][i];return <button key={i} className={tab===i?'tab':''} onClick={()=>show(i)}><I/>{a}</button>})}</div>
 <div hidden={tab!==0}><Scene angles={pose} jaw={aperture} live={live} stale={readOnly?!fresh:live&&!measured.length}/></div>
 {tab===1&&<Camera/>}
 {tab===2&&<textarea aria-label="발표 노트" value={note} onChange={e=>{edit(e.target.value);localStorage.setItem('talk',e.target.value)}}/>}
 {tab===3&&<div className="log">{history.map(x=><p key={x}>{x}</p>)}{s.events?.map(([t,m],i)=><p key={i}>{t}　{m}</p>)}</div>}
 <div className="readout">{active==='preview'||(!live&&message.startsWith('모의 영점'))?message:readOnly?(fresh?(s.cal?'엔코더 수신 중 · 저장 기준 대비 관절 각도':'엔코더 수신 중 · 원시 각도 · 영점 미검증'):'실측 갱신 대기'):holding?xyzText(s.xyz)+' · '+s.message:live&&roll?.target!=null?'손목 목표 '+((roll.target-roll.base)*180/Math.PI).toFixed(2)+'°　실측 '+((roll.q-roll.base)*180/Math.PI).toFixed(2)+'°':live?s.message:xyzText(xyz)}</div>
 {live&&tracking.length>0&&<table className="tracking"><thead><tr><th>{holding?'영점 기준':roll?.base!=null?'시작점 기준':'영점 기준'}</th><th>목표</th><th>실측</th><th>차이</th></tr></thead>
 <tbody>{tracking.map(t=><tr key={t.label}><th>{t.label}</th><td>{t.goal}</td><td>{t.actual}</td><td>{t.diff}</td></tr>)}</tbody></table>}
 <div className="meters">{pose.map((a,i)=><div key={i}><small>J{i+1}</small><strong>{a.toFixed(1)}°</strong></div>)}</div></section></div>
 <footer><b>{readOnly?stationLabel:live?'실물':'모의'}</b> {stationTab&&(presentation||!s.hardware)?'로컬 연결 필요':holding?s.message:blocked?s.reason||'통신 확인 필요':message} <span>{presentation?<a href="https://github.com/nirvanasangsara-AI/rebot-b601-rs-console" target="_blank" rel="noreferrer">시연 코드 · 기구 모델 출처</a>:<>{s.sdk?'Dream Labs '+s.sdk+' 설치 · ':''}AI 미연결</>}</span></footer>
 </main>
}
createRoot(document.getElementById('root')).render(<App/>)
