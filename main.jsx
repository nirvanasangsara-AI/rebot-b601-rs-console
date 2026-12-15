import React,{useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {Bot,Play,Square,RotateCw,RotateCcw,Radio,Gamepad2,Maximize,Video,FileText,History,Box} from 'lucide-react'
import {speech,history} from './notes.js'
import Camera from './Camera.jsx'
import Scene from './Scene.jsx'
import './style.css'
const HOME=[0,0,0,0,0,0]
const post=async data=>{
 const r=await fetch('/api/control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),keepalive:data.op==='stop',signal:AbortSignal.timeout(['verify','calibrate'].includes(data.op)?12000:1800)})
 if(!r.ok)throw Error(r.status)
 return r.json()
}
const dirs=[['fl','↖'],['f','앞 ↑'],['fr','↗'],['l','← 왼쪽'],['','정지'],['r','오른쪽 →'],['bl','↙'],['b','뒤 ↓'],['br','↘']]
function App(){
 const [s,status]=useState({rows:[]}),[live,mode]=useState(false),[tab,show]=useState(0)
 const [angles,set]=useState(HOME),[message,say]=useState('시뮬레이션 대기'),[active,mark]=useState('')
 const [note,edit]=useState(localStorage.getItem('talk')||speech)
 const cmd=useRef(null),state=useRef(s),q=useRef(HOME)
 const measured=s.rows.slice(0,6).map(r=>(r.angle??r.q)*180/Math.PI)
 const ready=s.hardware&&s.calibrated&&s.profile===3&&!s.reason&&measured.length===6
 const [rate,speed]=useState(1),rateRef=useRef(1)
 const [calBusy,calWait]=useState(false),calRef=useRef(false)
 const lastLive=useRef(null)
 async function measure(op){
  if(cmd.current||calRef.current)return
  if(!confirm('모터 내부 영점은 변경하지 않습니다. 제조사 기준처럼 팔을 완전히 접어 받치고 손목을 정렬한 뒤 빈 집게를 완전히 닫았나요? 측정이 끝날 때까지 그대로 두세요.'))return
  calRef.current=true;calWait(true);mode(false);position(HOME);speed(1);rateRef.current=1
  try{
   const x=await post({op,confirmed:true})
   update(x);say(x.message)
  }catch{
   try{const x=await (await fetch('/api/status')).json();update(x);say(x.message)}
   catch{say('연결 확인 필요')}
  }finally{calWait(false);calRef.current=false}
 }
 function update(x){
  if(x.rows?.length===7)lastLive.current=x.rows.slice(0,6).map(r=>(r.angle??r.q)*180/Math.PI)
  state.current=x;status(x)
 }
 function position(a){q.current=a;set(a)}
 function end(text,halt=true){
  const c=cmd.current
  if(c){clearInterval(c.timer);cmd.current=null;mark('')}
  if(halt&&(c?.live||state.current.active))post({op:'stop',id:c?.id||state.current.active}).catch(()=>say('통신 끊김 · 전원 차단으로 정지 확인'))
  if(text)say(text)
 }
 useEffect(()=>{
  let busy=false,last=0
  async function sync(){
   if(busy||cmd.current?.live||calRef.current)return
   busy=true
   try{
    if(import.meta.env.DEV)return
    if(Date.now()-last>2500&&!document.hidden&&!state.current.active){
     last=Date.now();update(await post({op:'probe'}))
    }else update(await (await fetch('/api/status',{signal:AbortSignal.timeout(1500)})).json())
   }catch{update({rows:[]});say('로컬 서버 확인 필요')}
   finally{busy=false}
  }
  sync();const interval=setInterval(sync,500)
  if(!localStorage.getItem('talk')&&!import.meta.env.DEV)fetch('/api/notes').then(r=>r.text()).then(t=>{if(t&&!localStorage.getItem('talk'))edit(t)})
  const stop=()=>{if(cmd.current)end('조작 중지')}
  const key=e=>{if(e.key==='Escape')end('정지')}
  window.addEventListener('blur',stop);window.addEventListener('pagehide',stop);window.addEventListener('keydown',key)
  document.addEventListener('visibilitychange',stop)
  return()=>{clearInterval(interval);stop();window.removeEventListener('blur',stop);window.removeEventListener('pagehide',stop);window.removeEventListener('keydown',key);document.removeEventListener('visibilitychange',stop)}
 },[])
 async function start(op){
  if(cmd.current||calRef.current||s.active||!op)return
  const demo=['one','two'].includes(op),wrist=['minus','plus'].includes(op)
  const sign=['one','minus'].includes(op)?-1:1
  const c={id:crypto.randomUUID(),op,live,manual:!demo}
  cmd.current=c;mark(op)
  if(live){
   if(!ready||(!wrist&&!demo))return end('실물 시작 자세 확인 필요',false)
   try{
    const res=await post({op,id:c.id,at:Date.now(),clear:true,profile:3,rate:rateRef.current})
    if(cmd.current!==c)return
    update(res);say('실물 구동 중')
    c.timer=setInterval(async()=>{
     if(c.wait)return
     c.wait=true
     try{
      const x=await post({op:'beat',id:c.id,rate:rateRef.current}).catch(()=>fetch('/api/status').then(r=>r.json()))
      if(cmd.current!==c)return
      update(x)
      if(x.active!==c.id)end(x.message,false)
     }catch{if(cmd.current===c)end('연결 끊김 · 실물 확인 필요')}
     finally{c.wait=false}
    },85)
   }catch{if(cmd.current===c)end('구동 차단 · 연결과 시작 자세 확인')}
   return
  }
  const from=q.current.slice();let last=performance.now(),t=0
  say(demo?'시연 재생 중':'수동 이동 중')
  c.timer=setInterval(async()=>{
   if(c.wait)return
   const now=performance.now();t+=(now-last)*rateRef.current/1000;last=now
   if(demo||wrist){
    const a=from.slice()
    a[5]+=sign*(demo?1.5*(1-Math.cos(Math.PI*Math.min(6,t)/3)):1.5*Math.min(2,t))
    if(Math.abs(a[5])>130)return end('손목 범위 제한')
    position(a)
    if(t>=(demo?6:2))end(demo?'시뮬레이션 왕복 완료':'한 번의 이동 한도',false)
   }else{
    c.wait=true
    try{const next=await post({op:'plan',q:q.current,dir:op});if(cmd.current===c)position(next)}
    catch{if(cmd.current===c)end('위치 한계 · 먼저 위로 이동하세요',false)}
    finally{c.wait=false}
   }
  },demo||wrist?25:55)
 }
 function held(op,label,disabled=false){
  const release=()=>{if(cmd.current?.op===op)end('수동 정지')}
  return <button key={op} disabled={disabled} className={'hold '+(active===op?'on':'')} onPointerDown={e=>{if(e.button!==0||!e.isPrimary)return;e.currentTarget.setPointerCapture(e.pointerId);start(op)}} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onContextMenu={e=>e.preventDefault()} onKeyDown={e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();if(!e.repeat)start(op)}}} onKeyUp={release} onBlur={release}>{label}</button>
 }
 const roll=s.rows[5]
 const pose=live?lastLive.current:angles
 const stop=()=>end('정지')
 return <main>
 <header><div className="brand"><Bot/> reBot <span>B601-RS</span></div><div className="row"><span className={s.rows.length?'good':'muted'}><Radio size={16}/> {s.rows.length?'모터 7 / 7':'연결 대기'}</span><button className="icon" title="전체 화면" onClick={()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()}><Maximize size={18}/></button><button className="stop" onClick={stop}><Square size={15} fill="currentColor"/>정지 <small>Esc</small></button></div></header>
 <div className="top"><h1>로봇 암 제어</h1><div className="switch"><button disabled={!!active} className={!live?'selected':''} onClick={()=>{mode(false);position(HOME);say('시뮬레이션 대기')}}>시뮬레이션</button><button disabled={!ready||!!active||calBusy} className={live?'selected':''} onClick={()=>{if(confirm('실물 손목이 움직입니다. 손목·집게가 작업대에 닿지 않고 팔이 안정적으로 지지되며, 집게가 비어 있고 다른 제어 앱이 꺼져 있고 주변이 비었는지 확인하세요. 비상시 물리 전원을 차단하세요.')){mode(true);say('실물 조작 준비 · 손목 저속')}}}>실물 구동</button></div></div>
 {s.hardware&&<details className="zero" open={calBusy||!s.calibrated}>
 <summary>{calBusy?'영점 측정 중 · 움직이지 마세요':s.calibrated?'영점 확인 완료 · 접힌 자세':'실물 잠금 · 기준 자세를 확인하세요'}{s.calibrated&&s.cal&&<small>　재측정 차이 {s.cal.error.toFixed(3)}°</small>}</summary>
 <p>팔을 접어 받치고 손목을 정렬한 뒤 빈 집게를 완전히 닫으세요. <a target="_blank" rel="noreferrer" href="https://files.seeedstudio.com/wiki/robotics/projects/rebot_arm/tutorial_1/chapter-11/ch11-01.png">제조사 영점 사진</a> · 맥북 기준만 저장합니다.</p>
 <div className="values">{s.rows.map((r,i)=><div key={i}><small>{i===6?'집게':'J'+(i+1)}</small>　{((r.angle??r.q)*180/Math.PI).toFixed(2)}° <small>{r.amp?.toFixed(2)} A</small></div>)}</div>
 <div className="pair">{s.cal&&<button disabled={calBusy||!!active||!!s.active} onClick={()=>measure('verify')}>저장값 확인</button>}<button disabled={calBusy||!!active||!!s.active} onClick={()=>measure('calibrate')}>접힌 자세로 영점 저장</button></div><p>{s.message}</p></details>}
 <div className="layout"><section className="panel controls">
 <h2><Play/> 저속 시연 <small>손목 · 3° 왕복 / {Number((6/rate).toFixed(1))}초</small></h2>
 <div className="demos">{['one','two'].map((op,i)=><button key={op} className={active===op?'on':''} disabled={!!active||!!s.active||(live&&!ready)} onClick={()=>start(op)}><b>{i+1}</b>{i?<RotateCw/>:<RotateCcw/>}{i?'＋ 방향':'− 방향'}</button>)}</div>
 <div className="slider"><label htmlFor="rate">저속 범위 <b>{rate.toFixed(2)}배</b></label>
 <input id="rate" type="range" min="1" max="1.5" step=".01" value={rate} onChange={e=>{rateRef.current=Number(e.target.value);speed(rateRef.current)}}/>
 <div><small>최저 · 6초</small><small>시연 최대 목표 {(Math.PI*3*rate/6).toFixed(2)}°/초</small><small>최고 · 4초</small></div></div>
 <h2><Gamepad2/> 수동 운전 <small>누르는 동안 이동</small></h2>
 <div className="pad">{dirs.map(([k,label])=>k?held(k,label,live):<button className="halt" key="halt" onClick={stop}>정지</button>)}</div>
 <div className="pair">{held('u','↑ 위로',live)}{held('d','↓ 아래로',live)}</div>
 <div className="pair">{held('minus',<><RotateCcw/>손목 −</>,live&&!ready)}{held('plus',<><RotateCw/>손목 ＋</>,live&&!ready)}</div>
 <p>{live?'실물 손목 시험 · 그리퍼 좌표 이동은 모의 전용':'접힌 자세에서는 먼저 위로 이동하세요.'}</p>
 </section>
 <section className="panel monitor"><div className="tabs">{['한팔 보기','카메라','발표 노트','개발 이력'].map((a,i)=>{const I=[Box,Video,FileText,History][i];return <button key={i} className={tab===i?'tab':''} onClick={()=>show(i)}><I/>{a}</button>})}</div>
 <div hidden={tab!==0}><Scene angles={pose} live={live} stale={live&&!measured.length}/></div>
 {tab===1&&<Camera/>}
 {tab===2&&<textarea aria-label="발표 노트" value={note} onChange={e=>{edit(e.target.value);localStorage.setItem('talk',e.target.value)}}/>}
 {tab===3&&<div className="log">{history.map(x=><p key={x}>{x}</p>)}{s.events?.map(([t,m],i)=><p key={i}>{t}　{m}</p>)}</div>}
 <div className="readout">{live&&roll?.target!=null?'손목 목표 '+((roll.target-roll.base)*180/Math.PI).toFixed(2)+'°　실측 '+((roll.q-roll.base)*180/Math.PI).toFixed(2)+'°':live?s.events?.[0]?.[1]||'손목 무부하 확인 후 시작':'방향 기준 · 로봇 전방이 앞'}</div>
 <div className="meters">{pose.map((a,i)=><div key={i}><small>J{i+1}</small><strong>{a.toFixed(1)}°</strong></div>)}</div></section></div>
 <footer><b>{live?'실물':'모의'}</b> {live&&!ready?s.reason||'통신 확인 필요':message} <span>{s.sdk?'Dream Labs '+s.sdk+' 설치 · ':''}AI 미연결</span></footer>
 </main>
}
createRoot(document.getElementById('root')).render(<App/>)
