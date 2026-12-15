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
 for(const text of ['앞 ↑','↗','↑ 위로','손목 ＋']){
  const cur=await joint()
  const b=btn(text);await b.hover();await page.mouse.down()
  await page.waitForFunction(a=>[...document.querySelectorAll('.meters strong')].some((el,i)=>el.innerText!==a[i]),cur,{timeout:4000})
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
 assert.deepEqual(errors,[])
 console.log('OK: 4 viewports, two demo directions, stop, manual hold/release, notes and camera isolation')
}finally{await browser.close()}
