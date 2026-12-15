import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
try{
 const page=await browser.newPage()
 const errors=[]
 page.on('pageerror',err=>errors.push(String(err)))
 await page.goto('http://127.0.0.1:8618')
 const btn=text=>page.getByRole('button',{name:text,exact:true})
 await page.locator('canvas').waitFor({timeout:8000})
 await page.waitForFunction(()=>document.querySelector('canvas').width>300)
 assert.equal(await btn('실물 구동').isDisabled(),true)
 fs.mkdirSync('screens',{recursive:true})
 for(const width of [1440,1920,768,360]){
  await page.setViewportSize({width,height:width===360?820:960})
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const over=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
  assert.ok(over<=0,'overflow '+width+': '+over)
  await page.screenshot({path:'screens/'+width+'.png',fullPage:true})
 }
 await page.setViewportSize({width:1280,height:900})
 const joint=()=>page.locator('.meters strong').allTextContents()
 const original=await joint()
 for(const i of [0,1]){
  await page.locator('.demos button').nth(i).click()
  await page.waitForFunction(()=>document.querySelector('.meters strong:last-of-type')&&Math.abs(parseFloat(document.querySelectorAll('.meters strong')[5].innerText))>.4)
  assert.equal(Math.sign(parseFloat((await joint())[5])),i?1:-1)
  await btn('정지').click()
  await btn('시뮬레이션').click()
 }
 assert.ok(original.every(a=>parseFloat(a)===0))
 for(const text of ['↑ 위로','앞 ↑','↗','손목 ＋']){
  const cur=await joint()
  const b=btn(text);await b.hover();await page.mouse.down()
  await page.waitForFunction(a=>[...document.querySelectorAll('.meters strong')].some((el,i)=>el.innerText!==a[i]),cur,{timeout:4000})
  if(text==='↑ 위로')await page.waitForTimeout(560)
  await page.mouse.up()
  const stopped=await joint()
  await page.waitForTimeout(220)
  assert.deepEqual(await joint(),stopped)
 }
 assert.notDeepEqual(original,await joint())
 await btn('발표 노트').click()
 assert.ok((await page.locator('textarea').inputValue()).length>20)
 await btn('카메라').click();await btn('카메라 검색').click()
 await page.locator('select option').nth(2).waitFor({state:'attached',timeout:5000})
 await page.locator('select').first().selectOption({index:1})
 await page.waitForFunction(()=>document.querySelector('video').videoWidth>0)
 assert.ok(await page.locator('select').last().locator('option').nth(1).evaluate(el=>el.disabled))
 // Drop telemetry at the end of a mocked motion. Never bind this check to the physical server.
 let missing=false
 const reply=async route=>{
  const req=route.request(),body=req.postDataJSON?.()
  if(body?.op==='beat')missing=true
  const rows=missing?[]:Array.from({length:7},(_,i)=>({q:(i+1)*.01}))
  await route.fulfill({json:{profile:3,calibrated:true,hardware:true,rows,reason:missing?'수신 대기':'',active:body?.op==='one'?body.id:'',events:[]}})
 }
 await page.route('**/api/control',reply)
 await page.route('**/api/status',reply)
 await btn('한팔 보기').click()
 page.on('dialog',d=>d.accept())
 await btn('실물 구동').click({timeout:6000})
 const before=await joint()
 const canvas=await page.locator('canvas').elementHandle()
 await page.locator('.demos button').first().click()
 await page.getByText(/마지막 실측 자세/).waitFor({timeout:5000})
 assert.deepEqual(await joint(),before)
 assert.ok(await canvas.evaluate(el=>el===document.querySelector('canvas')&&document.querySelectorAll('canvas').length===1))
 assert.deepEqual(errors,[])
 console.log('OK: 4 viewports, two demo directions, stop, manual hold/release, notes and camera isolation')
}finally{await browser.close()}
