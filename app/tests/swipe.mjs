// Run with node --test app/tests/swipe.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { swipeAxis, palmContact } from '../ui/touch.js'

test('one-finger pan has a 25 degree tolerance on both axes in every quadrant', () => {
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) {
      for (const degrees of [0, 12, 24.9, 25.1, 35, 45, 60, 64.9, 65.1, 80, 90]) {
        const angle = degrees * Math.PI / 180
        const mode = swipeAxis(x * Math.cos(angle), y * Math.sin(angle))
        assert.equal(mode, degrees < 25 ? 'x' : degrees > 65 ? 'y' : 'free')
      }
    }
  }
})

test('large fingers remain usable, rapid palm growth is filtered', () => {
  for (const span of [64, 80, 96, 120]) {
    assert.equal(palmContact(span, span, true), false)
    assert.equal(palmContact(span, span, false, span), false)
  }
  assert.equal(palmContact(120, 110, false, 35), true)
  assert.equal(palmContact(96, 96, true, 28), true)
})

test('a widening contact cannot interrupt a lasso or pinch, cancellation releases pan', async () => {
  const { touchNavigation } = await import('../ui/touch.js')
  const handlers = {}
  let zoom, pan, cancelled = 0, finished = 0, select = true
  const canvas = { addEventListener(k, f) { handlers[k] = f }, setPointerCapture() {} }
  const view = { querySelector: () => ({style:{}}), getBoundingClientRect: () => ({left:0,top:0}),
    scrollLeft:0, scrollTop:100, classList:{add(){},remove(){}} }
  const mock = { addEventListener() {} }
  Object.assign(globalThis, { window:mock, document:mock, requestAnimationFrame:()=>1, cancelAnimationFrame(){} })
  try {
    touchNavigation(canvas,view,{scale:()=>1,zoomBase:()=>1,busy:()=>false,
      select:()=>!select ? undefined : ({move(){},finish(){finished++},cancel(){cancelled++}}),
      zoom:t=>{zoom=t.zoom},panTo:(_,y)=>{pan=y}})
    function point(type,id,x,y,size=80) {
      handlers[type]({type,pointerType:'touch',isPrimary:true,pointerId:id,clientX:x,clientY:y,width:size,height:size,
        timeStamp:10,stopImmediatePropagation(){}})
    }
    point('pointerdown',1,100,100,30)
    point('pointermove',1,130,140,120)
    point('pointerup',1,130,140)
    assert.equal(finished,1)
    point('pointerdown',2,100,100)
    point('pointerdown',3,200,100)
    point('pointermove',3,250,100,150)
    point('pointerup',3,250,100)
    point('pointercancel',2,100,100)
    assert.equal(zoom,'150%')
    assert.equal(cancelled,1)
    select=false
    point('pointerdown',4,100,100,24)
    point('pointermove',4,102,107,125)
    assert.equal(pan,undefined)
    point('pointerdown',5,100,100)
    point('pointermove',5,100,60)
    point('pointerup',5,100,60)
    assert.equal(pan,140)
  } finally {
    for (const key of ['window','document','requestAnimationFrame','cancelAnimationFrame']) delete globalThis[key]
  }
})

test('repeated flicks accelerate, reverse, tap, slow drag and axis changes reset', async () => {
  const { flickVelocity: flick } = await import('../ui/touch.js')
  const one = flick(0, 1.5, null, 100)
  const two = flick(0, 1.5, one, 100)
  const three = flick(0, 1.5, two, 100)
  assert.ok(one.y < two.y && two.y < three.y)
  assert.deepEqual(flick(0, -1.5, three, 100), { x: 0, y: -1.5 })
  assert.deepEqual(flick(1, 0, three, 100), { x: 1, y: 0 })
  assert.deepEqual(flick(0, 1.5, three, 390), one)
  assert.equal(flick(0, 0, three, 0).y, 0)
  assert.equal(flick(0, 0.25, three, 90).y, 0.25)
  assert.ok(flick(0, 5, three, 30).y <= 6.8)
  assert.equal(flick(0, 1.5, {x:0.15,y:1.5}, 90).x, 0)
})

test('actual one-finger events accumulate coast and brake on tap or a reverse flick', async () => {
  const { touchNavigation } = await import('../ui/touch.js')
  const handlers = {}
  const canvas = { addEventListener(k, f) { handlers[k] = f }, setPointerCapture() {} }
  const view = { querySelector: () => ({ style: {} }), getBoundingClientRect: () => ({left:0,top:0}),
    scrollLeft: 140, scrollTop: 3000, classList:{ add(){},remove(){} } }
  let callback, time = 0
  const mock = { addEventListener() {} }
  Object.assign(globalThis, { window:mock, document:mock,
    requestAnimationFrame(fn) { callback = fn; return 1 },
    cancelAnimationFrame() { callback = null } })
  function point(type, y, dt) {
    time += dt
    handlers[type]({ type, pointerType:'touch', pointerId:4, clientX:80, clientY:y,
      timeStamp:time, width:10, height:10, stopImmediatePropagation(){} })
  }
  function flick(dir) {
    point('pointerdown',400,80)
    point('pointermove',400-dir*80,40)
    point('pointerup',400-dir*100,10)
    const before = view.scrollTop
    callback(performance.now()+16)
    return view.scrollTop-before
  }
  try {
    touchNavigation(canvas,view,{scale:()=>1,busy:()=>false,select(){},clearSelection(){},
      panTo(x,y){ view.scrollLeft=x; view.scrollTop=y }})
    const a=flick(1), b=flick(1), c=flick(1)
    assert.ok(c>b && b>a && a>0)
    const reverse=flick(-1)
    assert.ok(reverse<0 && Math.abs(reverse)<b)
    assert.equal(view.scrollLeft,140)
    point('pointerdown',400,50)
    point('pointerup',400,50)
    assert.equal(callback,null)
  } finally {
    for (const key of ['window','document','requestAnimationFrame','cancelAnimationFrame']) delete globalThis[key]
  }
})
