import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--use-fake-device-for-media-stream=device-count=2','--use-fake-ui-for-media-stream']})
try{
 const page=await browser.newPage()
 const errors=[]
 page.on('pageerror',err=>errors.push(String(err)))
 const site=process.env.DEMO_URL
 if(site)page.on('request',r=>{if(r.url().includes('/api/')||r.method()!=='GET')errors.push(r.url())})
 await page.goto(site||'http://127.0.0.1:8618')
 const btn=text=>page.getByRole('button',{name:text,exact:true})
 await page.locator('canvas').waitFor({timeout:8000})
 await page.waitForFunction(()=>document.querySelector('canvas').width>300)
 if(site)assert.equal(await btn('실물 구동').count(),0)
 else assert.equal(await btn('실물 구동').isDisabled(),true)
 fs.mkdirSync('screens',{recursive:true})
 for(const width of [1440,1920,768,360]){
  await page.setViewportSize({width,height:width===360?820:960})
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const over=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
  assert.ok(over<=0,'overflow '+width+': '+over)
  await page.screenshot({path:'screens/'+width+'.png',fullPage:true})
  for(const [name,key] of [['실측 전용','inspect'],['캘리브레이션','calibration']]){
   await btn(name).click()
   assert.equal(await btn(name).getAttribute('aria-pressed'),'true')
   if(site)assert.equal(await page.locator('.stationLink').getAttribute('href'),'http://127.0.0.1:8617/#'+key)
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   await btn('시뮬레이션').click()
  }
 }
 await page.setViewportSize({width:1280,height:900})
 const joint=()=>page.locator('.meters strong').allTextContents()
 const original=await joint()
 const slider=page.locator('#rate')
 assert.equal(await slider.inputValue(),'3')
 await slider.press('End')
 assert.equal(await slider.inputValue(),'12')
 await btn('시뮬레이션').click()
 assert.equal(await slider.inputValue(),'3')
 for(const i of [0,1]){
  await page.locator('.demos button').nth(i).click()
  await page.waitForFunction(()=>document.querySelector('.meters strong:last-of-type')&&Math.abs(parseFloat(document.querySelectorAll('.meters strong')[5].innerText))>.4)
  assert.equal(Math.sign(parseFloat((await joint())[5])),i?1:-1)
  await btn('정지').click()
  await btn('시뮬레이션').click()
 }
 assert.ok(original.every(a=>parseFloat(a)===0))
 const roll=()=>parseFloat(document.querySelectorAll('.meters strong')[5].innerText)
 await btn('손목 ＋').hover();await page.mouse.down()
 await page.waitForFunction(()=>parseFloat(document.querySelectorAll('.meters strong')[5].innerText)>35,undefined,{timeout:3200})
 await page.mouse.up()
 const heldAngle=await page.evaluate(roll)
 await page.waitForTimeout(250)
 assert.equal(await page.evaluate(roll),heldAngle)
 await slider.press('End')
 await btn('손목 −').hover();await page.mouse.down()
 await page.waitForFunction(()=>parseFloat(document.querySelectorAll('.meters strong')[5].innerText)===-130,undefined,{timeout:3500})
 await page.mouse.up()
 await page.locator('.demos button').nth(1).click()
 await page.waitForFunction(()=>parseFloat(document.querySelectorAll('.meters strong')[5].innerText)>-120,undefined,{timeout:2000})
 await page.waitForFunction(()=>parseFloat(document.querySelectorAll('.meters strong')[5].innerText)===-130,undefined,{timeout:2000})
 await btn('시뮬레이션').click()
 assert.equal(await page.locator('.pad button').count(),5)
 assert.equal(await btn('앞 ↑').isDisabled(),true)
 let lifted
 for(const text of ['↑ 위로','앞 ↑','뒤 ↓','← 왼쪽','오른쪽 →','↓ 아래로','손목 ＋']){
  const cur=await joint()
  const b=btn(text);await b.hover();await page.mouse.down()
  await page.waitForFunction(a=>[...document.querySelectorAll('.meters strong')].some((el,i)=>el.innerText!==a[i]),cur,{timeout:4000})
  if(text==='↑ 위로')await page.waitForFunction(()=>parseFloat(document.querySelectorAll('.meters strong')[1].innerText)>27,undefined,{timeout:7500})
  if(text==='앞 ↑')await page.waitForFunction(()=>parseFloat(document.querySelectorAll('.meters strong')[1].innerText)>90,undefined,{timeout:7500})
  await page.mouse.up()
  const stopped=await joint()
  const track=(await page.locator('.readout').innerText()).match(/-?[0-9.]+/g).map(Number)
  if(text==='↑ 위로')lifted=track[2]
  if(text==='앞 ↑'){
   assert.ok(track[0]>150)
   assert.equal(track[2],lifted)
   assert.ok([1,2,3].every(i=>Math.abs(parseFloat(cur[i])-parseFloat(stopped[i]))>2))
   await page.screenshot({path:'screens/extended.png',fullPage:true})
  }
  await page.waitForTimeout(220)
  assert.deepEqual(await joint(),stopped)
 }
 assert.notDeepEqual(original,await joint())
 for(const action of ['집게 열기','집게 닫기']){
  await btn(action).hover();await page.mouse.down()
  await page.waitForTimeout(action==='집게 열기'?400:620)
  await page.mouse.up()
  assert.equal((await page.locator('.controls p').last().innerText()).includes('0.00°'),action==='집게 닫기')
 }
 await btn('모의 영점 복귀').click()
 await page.locator('.readout').getByText(/모의 영점 복귀 완료/).waitFor({timeout:5000})
 assert.deepEqual(await joint(),original)
 await btn('발표 노트').click()
 assert.ok((await page.locator('textarea').inputValue()).length>20)
 await btn('카메라').click();await btn('카메라 검색').click()
 await page.waitForFunction(()=>[...document.querySelectorAll('video')].filter(v=>v.videoWidth>0).length===2,null,{timeout:7000})
 assert.equal(new Set(await page.locator('select').evaluateAll(els=>els.map(e=>e.value))).size,2)
 assert.ok(await page.locator('video').evaluateAll(els=>els.every(v=>!v.srcObject.getAudioTracks().length)))
 await btn('카메라 검색').click()
 await btn('카메라 검색').waitFor({state:'visible',timeout:5000})
 await page.locator('select').first().selectOption({index:0})
 await page.waitForFunction(()=>!document.querySelector('video').srcObject)
 await page.locator('select').first().selectOption({index:1})
 await page.waitForFunction(()=>document.querySelector('video').videoWidth>0,null,{timeout:5000})
 assert.ok(await page.locator('select').last().locator('option').nth(1).evaluate(el=>el.disabled))
 if(site){
  assert.deepEqual(errors,[])
  console.log('OK: presentation, 4 viewports, 6 directions, wrist, gripper, camera, no API')
 }else{
 // Drop telemetry at the end of a mocked motion. Never bind this check to the physical server.
 let missing=false,active='',jogging=false,inspection=false,unreferenced=false,aligned=false
 const commands=[]
 const reply=async route=>{
  const req=route.request(),body=req.postDataJSON?.()
  if(body)commands.push(body)
  if(['jog','one','open','close'].includes(body?.op)){active=body.id;jogging=body.op==='jog'}
  if(body?.op==='stop'){active='';jogging=false}
  if(body?.op==='beat'&&!jogging&&body.dir==='one'){missing=true;active=''}
  const rows=missing?[]:Array.from({length:7},(_,i)=>({q:(i+1)*.01}))
  if(inspection)rows.forEach((r,i)=>{r.q=r.angle=aligned?0:i===4?.08:i===3?-.016:0;r.id=i+1;r.mode=0;r.amp=0;r.voltage=48;r.v=0})
  if(unreferenced)rows.forEach(r=>{delete r.angle})
  if(jogging)rows.forEach(r=>r.target=r.q+.01)
  await route.fulfill({json:{profile:4,inspection,fresh:0,referenceDeg:.45,calibrated:!inspection,cal:unreferenced?null:{error:0,zero:Array(7).fill(0)},cartesian:true,hardware:true,rows,reason:missing?'수신 대기':'',active,jogging,xyz:jogging?[0,0,7]:null,events:[]}})
 }
 await page.route('**/api/control',reply)
 await page.route('**/api/status',reply)
 await btn('한팔 보기').click()
 page.on('dialog',d=>d.accept())
 await btn('실물 구동').click({timeout:6000})
 assert.equal(await slider.inputValue(),'1')
 assert.equal(await slider.getAttribute('max'),'1.5')
 for(const [name,dir] of [['↑ 위로','u'],['앞 ↑','f'],['뒤 ↓','b'],['← 왼쪽','l'],['오른쪽 →','r'],['↓ 아래로','d'],['손목 −','minus'],['손목 ＋','plus'],['집게 열기','open'],['집게 닫기','close']]){
  const last=commands.length
  await btn(name).hover({timeout:3000});await page.mouse.down()
  await page.waitForTimeout(180);await page.mouse.up();await page.waitForTimeout(120)
  assert.ok(commands.slice(last).some(x=>x.op==='beat'&&x.dir===dir),name)
  assert.equal(commands.at(-1).dir,'')
 }
 assert.equal(commands.filter(x=>x.op==='jog').length,1)
 assert.equal(await page.locator('.tracking tbody tr').count(),7)
 assert.equal(await page.locator('.tracking tr td:last-child').first().innerText(),'0.57°')
 await page.keyboard.press('Escape')
 await page.waitForTimeout(650)
 assert.equal(active,'')
 const before=await joint()
 const canvas=await page.locator('canvas').elementHandle()
 await page.locator('.demos button').first().click()
 await page.getByText(/마지막 실측 자세/).waitFor({timeout:5000})
 assert.deepEqual(await joint(),before)
 assert.ok(await canvas.evaluate(el=>el===document.querySelector('canvas')&&document.querySelectorAll('canvas').length===1))
 inspection=true;missing=false
 await btn('시뮬레이션').click()
 await page.getByText(/실물 운전과 영점 저장이 잠겼습니다/).waitFor({timeout:4000})
 assert.equal(await btn('실물 구동').isDisabled(),true)
 assert.equal(await btn('현재 자세로 영점 저장').count(),0)
 assert.equal(await page.locator('.values .outside').count(),2)
 await btn('저장값 재검사 · 읽기 전용').click()
 await page.waitForFunction(()=>document.querySelector('.zero button').disabled===false)
 assert.ok(commands.some(c=>c.op==='compare'))
 const inspectionStart=commands.length
 await btn('실측 전용').click()
 await page.getByText(/관절 측정값/).waitFor()
 assert.equal(await btn('실측 전용').getAttribute('aria-pressed'),'true')
 assert.equal(await btn('실측 전용').isEnabled(),true)
 assert.equal(await btn('실물 구동').isDisabled(),true)
 assert.match(await page.locator('.alignment').innerText(),/J4\s+＋ 증가 0.917°/)
 assert.match(await page.locator('.alignment').innerText(),/J5\s+− 감소 4.584°/)
 missing=true
 await page.getByText(/실측 상태 확인 중 · 조정 중지/).waitFor({timeout:3000})
 assert.equal(await page.locator('.alignment .match').count(),0)
 missing=false
 await page.getByText(/엔코더 수신 중/).waitFor({timeout:3000})
 assert.ok(commands.slice(inspectionStart).every(c=>c.op==='probe'))
 assert.equal(await page.locator('.demos button').first().isDisabled(),true)
 assert.equal(await btn('손목 ＋').isDisabled(),true)
 assert.equal(await page.locator('.alignment strong').count(),2)
 assert.equal(await btn('실물 영점 복귀 · 잠금').isDisabled(),true)
 await btn('실측 → 모의 영점 복귀').click()
 await page.locator('.readout').getByText(/영점 복귀 미리보기/).waitFor({timeout:3000})
 await page.locator('.readout').getByText(/모의 영점 복귀 완료/).waitFor({timeout:5000})
 assert.deepEqual(await joint(),original)
 await btn('실측 전용').click()
 await page.getByText(/엔코더 수신 중/).waitFor({timeout:3000})
 aligned=true
 await page.getByText(/현재 7축 모두 기준 안/).waitFor({timeout:3000})
 assert.equal(await page.locator('.alignment strong').count(),1)
 assert.equal(await page.locator('.values .outside').count(),0)
 assert.equal(await btn('실물 구동').isDisabled(),true)
 unreferenced=true
 await page.getByText(/원시 각도 · 영점 미검증/).waitFor({timeout:3000})
 assert.equal(await page.locator('.alignment').count(),0)
 assert.equal(await page.locator('.zero button').count(),0)
 assert.equal(await btn('실물 구동').isDisabled(),true)
 assert.equal(await page.locator('.values>div').count(),7)
 assert.ok(commands.slice(inspectionStart).every(c=>c.op==='probe'))
 for(const width of [360,768,1440,1920]){
  await page.setViewportSize({width,height:900})
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 }
 assert.deepEqual(errors,[])
 console.log('OK: 4 viewports, simulated motion, mocked live direction/roll/jaw, hold/release, Esc, stale readings, notes and camera')
 }
}finally{await browser.close()}
