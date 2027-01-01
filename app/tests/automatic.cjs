
const assert=require('node:assert/strict')
module.exports=async({p,click,wait,shot,flush,errors})=>{
 await click('[data-note="Notebook/Scratchpad"]')
 await wait(200)
 const temp=await p.context().browser().newPage()
 await temp.setContent('<p>Test WhyNote 25</p>')
 const pdf=await temp.pdf()
 await temp.close()
 const text = await p.evaluate(async data=>{
 const d=await import('./drawing.js'),s=await import('./store.js')
 await d.insertPDF(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'test.pdf'))
 return s.doc.items.map(i=>i.text).slice(-3)
 },pdf.toString('base64'))
 assert.ok(text.join('').includes('Test WhyNote 25'))
 const colors = await p.evaluate(async()=>{
 const d=await import('./drawing.js'),s=await import('./store.js')
 d.step(true)
 const c=document.createElement('canvas');c.width=500;c.height=220
 const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,250,220);ctx.fillStyle='black';ctx.fillRect(250,0,250,220)
 await d.addImage(await new Promise(r=>c.toBlob(r)))
 await new Promise(r=>setTimeout(r,180))
 const canvas=d.canvas, img=s.doc.items.at(-1)
 canvas.setPointerCapture=()=>{}
 const pen=(x,y)=>{const r=canvas.getBoundingClientRect();for(const type of ['pointerdown','pointerup'])canvas.dispatchEvent(new PointerEvent(type,{pointerId:9,clientX:r.left+x*d.scale,clientY:r.top+y*d.scale,buttons:type==='pointerup'?0:1,pointerType:'pen',bubbles:true}))}
 s.prefs.fixedInk=false
 d.choose('pen')
 for(const f of [.25,.25,.75])pen(img.x+f*img.w,img.y+20)
 s.prefs.fixedInk=true;s.prefs.pen='#212121'
 pen(img.x+20,img.y+20)
 return s.doc.items.slice(-4).map(o=>[o.color,o.fixedInk])
 })
 assert.deepEqual(colors,[['#212121',true],['#212121',true],['#f4eee5',true],['#212121',true]])
 await click('#colors')
 await shot('Palette25','#popup')
 assert.deepEqual(errors,[])
 console.log('PASS PDF text, automatic contrast, overlapping ink and explicit black')
}
