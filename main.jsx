import React,{useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {Bot,Play,Square,RotateCw,RotateCcw,Radio,Gamepad2,Maximize,Video,FileText,History,Box} from 'lucide-react'
import {speech,history} from './notes.js'
import Camera from './Camera.jsx'
import Scene from './Scene.jsx'
import './style.css'
const HOME=[0,112,98,-12,6,0]
const post=async data=>{
 const r=await fetch('/api/control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),keepalive:data.op==='stop',signal:AbortSignal.timeout(1800)})
 if(!r.ok)throw Error(r.status)
 return r.json()
}
const dirs=[['fl','↖'],['f','앞 ↑'],['fr','↗'],['l','← 왼쪽'],['','정지'],['r','오른쪽 →'],['bl','↙'],['b','뒤 ↓'],['br','↘']]
function App(){
 const [s,status]=useState({rows:[]}),[live,mode]=useState(false),[tab,show]=useState(0)
 const [angles,set]=useState(HOME),[message,say]=useState('시뮬레이션 대기'),[active,mark]=useState('')
 const [note,edit]=useState(localStorage.getItem('talk')||speech)
 const cmd=useRef(null),state=useRef(s),q=useRef(HOME)
 const measured=s.rows.slice(0,6).map(r=>r.q*180/Math.PI)
 const ready=s.hardware&&!s.reason&&measured.length===6
 function update(x){state.current=x;status(x)}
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
   if(busy||cmd.current?.live)return
   busy=true
   try{
    if(import.meta.env.DEV)return
    if(Date.now()-last>2500&&!document.hidden&&!state.current.active){
     last=Date.now();update(await post({op:'probe'}))
    }else update(await (await fetch('/api/status',{signal:AbortSignal.timeout(1500)})).json())
   }catch{update({rows:[]});mode(false);say('로컬 서버 확인 필요')}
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
  if(cmd.current||s.active||!op)return
  const demo=['one','two'].includes(op),wrist=['minus','plus'].includes(op)
  const sign=['one','minus'].includes(op)?-1:1
  const c={id:crypto.randomUUID(),op,live,manual:!demo}
  cmd.current=c;mark(op)
  if(live){
   if(!ready||(!wrist&&!demo))return end('실물 시작 자세 확인 필요',false)
   try{
    const res=await post({op,id:c.id,at:Date.now(),clear:true})
    if(cmd.current!==c)return
    update(res);say('실물 구동 중')
    c.timer=setInterval(async()=>{
     if(c.wait)return
     c.wait=true
     try{
      const x=await post({op:'beat',id:c.id}).catch(()=>fetch('/api/status').then(r=>r.json()))
      if(cmd.current!==c)return
      update(x)
      if(x.active!==c.id)end(x.message,false)
     }catch{if(cmd.current===c)end('연결 끊김 · 실물 확인 필요')}
     finally{c.wait=false}
    },85)
   }catch{if(cmd.current===c)end('구동 차단 · 연결과 시작 자세 확인')}
   return
  }
  const from=q.current.slice(),t0=performance.now()
  say(demo?'시연 재생 중':'수동 이동 중')
  c.timer=setInterval(async()=>{
   if(c.wait)return
   const t=(performance.now()-t0)/1000
   if(demo||wrist){
    const a=from.slice()
    a[5]+=sign*(demo?1.5*(1-Math.cos(Math.PI*Math.min(4,t)/2)):1.5*Math.min(2,t))
    if(Math.abs(a[5])>130)return end('손목 범위 제한')
    position(a)
    if(t>=(demo?4:2))end(demo?'시뮬레이션 왕복 완료':'한 번의 이동 한도',false)
   }else{
    c.wait=true
    try{const next=await post({op:'plan',q:q.current,dir:op});if(cmd.current===c)position(next)}
    catch{if(cmd.current===c)end('위치 한계 또는 계산 서버 확인',false)}
    finally{c.wait=false}
   }
  },demo||wrist?25:55)
 }
 function held(op,label,disabled=false){
  const release=()=>{if(cmd.current?.op===op)end('수동 정지')}
  return <button key={op} disabled={disabled} className={'hold '+(active===op?'on':'')} onPointerDown={e=>{if(e.button!==0||!e.isPrimary)return;e.currentTarget.setPointerCapture(e.pointerId);start(op)}} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onContextMenu={e=>e.preventDefault()} onKeyDown={e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();if(!e.repeat)start(op)}}} onKeyUp={release} onBlur={release}>{label}</button>
 }
 const pose=live&&measured.length===6?measured:angles
 const stop=()=>end('정지')
 return <main>
 <header><div className="brand"><Bot/> reBot <span>B601-RS</span></div><div className="row"><span className={s.rows.length?'good':'muted'}><Radio size={16}/> {s.rows.length?'모터 7 / 7':'연결 대기'}</span><button className="icon" title="전체 화면" onClick={()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()}><Maximize size={18}/></button><button className="stop" onClick={stop}><Square size={15} fill="currentColor"/>정지 <small>Esc</small></button></div></header>
 <div className="top"><h1>로봇 암 제어</h1><div className="switch"><button disabled={!!active} className={!live?'selected':''} onClick={()=>{mode(false);position(HOME);say('시뮬레이션 대기')}}>시뮬레이션</button><button disabled={!ready||!!active} className={live?'selected':''} onClick={()=>{if(confirm('실물 손목이 움직입니다. 팔이 안정적으로 받쳐져 있고, 집게가 비어 있으며 다른 제어 앱이 꺼져 있고 주변이 비었는지 확인하세요. 비상시 물리 전원을 차단하세요.')){mode(true);say('실물 조작 준비 · 손목 저속')}}}>실물 구동</button></div></div>
 <div className="layout"><section className="panel controls">
 <h2><Play/> 저속 시연 <small>손목 · 3° 왕복</small></h2>
 <div className="demos">{['one','two'].map((op,i)=><button key={op} className={active===op?'on':''} disabled={!!active||!!s.active||(live&&!ready)} onClick={()=>start(op)}><b>{i+1}</b>{i?<RotateCw/>:<RotateCcw/>}{i?'＋ 방향':'− 방향'}</button>)}</div>
 <h2><Gamepad2/> 수동 운전 <small>누르는 동안 이동</small></h2>
 <div className="pad">{dirs.map(([k,label])=>k?held(k,label,live):<button className="halt" key="halt" onClick={stop}>정지</button>)}</div>
 <div className="pair">{held('u','↑ 위로',live)}{held('d','↓ 아래로',live)}</div>
 <div className="pair">{held('minus',<><RotateCcw/>손목 −</>,live&&!ready)}{held('plus',<><RotateCw/>손목 ＋</>,live&&!ready)}</div>
 <p>{live?'실물은 손목만 가능 · 어깨와 팔꿈치 시작 각도 확인 필요':'그리퍼 방향을 유지하며 끝점을 이동합니다.'}</p>
 </section>
 <section className="panel monitor"><div className="tabs">{['한팔 보기','카메라','발표 노트','개발 이력'].map((a,i)=>{const I=[Box,Video,FileText,History][i];return <button key={i} className={tab===i?'tab':''} onClick={()=>show(i)}><I/>{a}</button>})}</div>
 <div hidden={tab!==0}><Scene angles={pose} live={live&&measured.length===6}/></div>
 {tab===1&&<Camera/>}
 {tab===2&&<textarea aria-label="발표 노트" value={note} onChange={e=>{edit(e.target.value);localStorage.setItem('talk',e.target.value)}}/>}
 {tab===3&&<div className="log">{history.map(x=><p key={x}>{x}</p>)}{s.events?.map(([t,m],i)=><p key={i}>{t}　{m}</p>)}</div>}
 <div className="meters">{pose.map((a,i)=><div key={i}><small>J{i+1}</small><strong>{a.toFixed(1)}°</strong></div>)}</div></section></div>
 <footer><b>{live?'실물':'모의'}</b> {live&&!ready?s.reason||'통신 확인 필요':message} <span>{s.sdk?'Dream Labs '+s.sdk+' 설치 · ':''}AI 미연결</span></footer>
 </main>
}
createRoot(document.getElementById('root')).render(<App/>)
