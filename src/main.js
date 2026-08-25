import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import RAPIER from '@dimforge/rapier3d-compat'
import { gsap } from 'gsap'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const lerp = (a, b, t) => a + (b - a) * t
const smooth = (current, target, speed, dt) => current + (target - current) * (1 - Math.exp(-speed * dt))
const rand = (a, b) => a + Math.random() * (b - a)

// Original Bruno Simon public assets. No replacement model pack is used.
const BRUNO_ASSETS = 'https://bruno-simon.com/'

async function loadOriginalAsset(path){
  const gltf = new GLTFLoader()
  const draco = new DRACOLoader().setDecoderPath(BRUNO_ASSETS + 'draco/')
  const ktx2 = new KTX2Loader().setTranscoderPath(BRUNO_ASSETS + 'basis/')
  gltf.setDRACOLoader(draco).setKTX2Loader(ktx2)
  const asset = await gltf.loadAsync(BRUNO_ASSETS + path)
  asset.scene.traverse(o => { if(o.isMesh){ o.castShadow = true; o.receiveShadow = true } })
  return asset.scene
}

const ui = {
  position: document.querySelector('#position'), lap: document.querySelector('#lap'), speed: document.querySelector('#speed'),
  boostFill: document.querySelector('#boostFill'), countdown: document.querySelector('#countdown'), message: document.querySelector('#message'),
  finish: document.querySelector('#finish'), finishTitle: document.querySelector('#finishTitle'), finishStats: document.querySelector('#finishStats'), restart: document.querySelector('#restart'), error: document.querySelector('#error')
}

const input = { f:0, b:0, l:0, r:0, nitro:false, jump:false, respawn:false, honk:false }
const held = new Set()
addEventListener('keydown', e => {
  held.add(e.code)
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) e.preventDefault()
  if(e.code === 'KeyR') input.respawn = true
  if(e.code === 'KeyH') input.honk = true
})
addEventListener('keyup', e => held.delete(e.code))
function sampleInput(){
  input.f = (held.has('KeyW') || held.has('ArrowUp')) ? 1 : 0
  input.b = (held.has('KeyS') || held.has('ArrowDown')) ? 1 : 0
  input.l = (held.has('KeyA') || held.has('ArrowLeft')) ? 1 : 0
  input.r = (held.has('KeyD') || held.has('ArrowRight')) ? 1 : 0
  input.nitro = held.has('ShiftLeft') || held.has('ShiftRight')
  input.jump = held.has('Space')
}
ui.restart.onclick = () => location.reload()

class Particles {
  constructor(scene){
    this.scene = scene; this.items=[]
    this.geo = new THREE.SphereGeometry(.055, 6, 6)
    this.mat = new THREE.MeshBasicMaterial({transparent:true,opacity:.9})
  }
  burst(pos, count=18, color=0xffffff, power=4, life=.8){
    for(let i=0;i<count;i++){
      const m=new THREE.Mesh(this.geo,this.mat.clone()); m.material.color.setHex(color); m.position.copy(pos)
      m.userData.v=new THREE.Vector3(rand(-1,1),rand(.2,1.4),rand(-1,1)).normalize().multiplyScalar(rand(.3,power))
      m.userData.life=life*rand(.5,1.2); m.userData.max=m.userData.life; this.scene.add(m); this.items.push(m)
    }
  }
  update(dt){
    for(let i=this.items.length-1;i>=0;i--){ const p=this.items[i]; p.userData.life-=dt; p.position.addScaledVector(p.userData.v,dt); p.userData.v.y-=7*dt; p.material.opacity=clamp(p.userData.life/p.userData.max,0,1); p.scale.setScalar(.6+.8*(1-p.userData.life/p.userData.max)); if(p.userData.life<=0){this.scene.remove(p);p.material.dispose();this.items.splice(i,1)} }
  }
}

class CarVisual {
  constructor(scene, color=0xff3355){
    this.root=new THREE.Group(); scene.add(this.root); this.model=null; this.original=false
    const bodyMat=new THREE.MeshStandardMaterial({color,roughness:.26,metalness:.62,emissive:0x13030a,emissiveIntensity:1.2})
    const dark=new THREE.MeshStandardMaterial({color:0x090b10,roughness:.45,metalness:.5})
    this.body=new THREE.Mesh(new THREE.BoxGeometry(2.7,.65,1.6),bodyMat); this.body.position.y=.55; this.root.add(this.body)
    const roof=new THREE.Mesh(new THREE.BoxGeometry(1.2,.45,1.28),dark); roof.position.set(.15,.98,0); this.root.add(roof)
    this.wheels=[]
    for(const [x,z] of [[.95,.78],[.95,-.78],[-.95,.78],[-.95,-.78]]){ const w=new THREE.Mesh(new THREE.CylinderGeometry(.34,.34,.22,12),dark); w.rotation.x=Math.PI/2; w.position.set(x,.35,z); this.root.add(w); this.wheels.push(w) }
    const glow=new THREE.MeshBasicMaterial({color:0x6bdcff})
    this.boostL=new THREE.Mesh(new THREE.ConeGeometry(.13,.55,8),glow); this.boostL.rotation.z=-Math.PI/2; this.boostL.position.set(-1.45,.55,.48); this.root.add(this.boostL)
    this.boostR=this.boostL.clone(); this.boostR.position.z=-.48; this.root.add(this.boostR)
    this.boostL.visible=this.boostR.visible=false
    this.lights=[]
    for(const z of [-.55,.55]){ const s=new THREE.Mesh(new THREE.BoxGeometry(.24,.12,.12),new THREE.MeshBasicMaterial({color:0xff3b20})); s.position.set(-1.4,.62,z); this.root.add(s); this.lights.push(s) }
  }
  async useOriginalModel(){
    try{
      const model = await loadOriginalAsset('vehicle/default-compressed.glb')
      this.root.clear()
      this.root.add(model)
      this.model=model
      this.original=true
    }catch(e){ console.warn('Original vehicle asset unavailable, using fallback visual.', e) }
  }
  update(state,dt){
    this.root.position.copy(state.position); this.root.quaternion.copy(state.quaternion)
    if(this.original){ this.root.scale.setScalar(1 + state.boostMix*.025); return }
    const steer=state.steerSmooth
    this.wheels[0].rotation.y=steer; this.wheels[1].rotation.y=steer
    const spin=state.forwardSpeed*dt/.34
    for(const w of this.wheels) w.rotation.z += spin
    const bob=(state.suspension[0]+state.suspension[1]+state.suspension[2]+state.suspension[3])*.003
    this.root.position.y += bob
    this.boostL.visible=this.boostR.visible=state.boosting
    this.boostL.scale.y=this.boostR.scale.y=.55+state.boostMix*2.4
    for(const l of this.lights) l.material.color.setHex(state.braking?0xffb4a6:0xff3b20)
  }
}

class Vehicle {
  constructor(world, scene, spawn, color, particles, isPlayer=false){
    this.world=world; this.particles=particles; this.isPlayer=isPlayer; this.visual=new CarVisual(scene,color); this.visual.useOriginalModel()
    this.position=new THREE.Vector3(...spawn); this.quaternion=new THREE.Quaternion(); this.speed=0; this.forwardSpeed=0; this.steerSmooth=0; this.boost=1; this.boosting=false; this.boostMix=0; this.suspension=[0,0,0,0]
    const rbDesc=RAPIER.RigidBodyDesc.dynamic().setTranslation(...spawn).setCanSleep(false).setLinearDamping(.10).setAngularDamping(.10)
    this.body=world.createRigidBody(rbDesc)
    const collider=RAPIER.ColliderDesc.cuboid(1.3,.4,.85).setMass(2.5).setFriction(.4).setRestitution(.15)
    this.collider=world.createCollider(collider,this.body)
    this.controller=world.createVehicleController(this.body)
    const settings={offset:{x:.9,z:.75},radius:.4,dir:{x:0,y:-1,z:0},axle:{x:0,y:0,z:1},friction:.9,maxSusp:150,travel:2,side:3,compression:10,relaxation:2.7,stiffness:25}
    for(let i=0;i<4;i++){ this.controller.addWheel(new RAPIER.Vector3(0,0,0),new RAPIER.Vector3(0,-1,0),new RAPIER.Vector3(0,0,1),1,1); const x=i<2?settings.offset.x:-settings.offset.x; const z=i%2===0?settings.offset.z:-settings.offset.z; this.controller.setWheelDirectionCs(i,settings.dir); this.controller.setWheelAxleCs(i,settings.axle); this.controller.setWheelRadius(i,settings.radius); this.controller.setWheelChassisConnectionPointCs(i,{x,y:0,z}); this.controller.setWheelFrictionSlip(i,settings.friction); this.controller.setWheelMaxSuspensionForce(i,settings.maxSusp); this.controller.setWheelMaxSuspensionTravel(i,settings.travel); this.controller.setWheelSideFrictionStiffness(i,settings.side); this.controller.setWheelSuspensionCompression(i,settings.compression); this.controller.setWheelSuspensionRelaxation(i,settings.relaxation); this.controller.setWheelSuspensionStiffness(i,settings.stiffness) }
    this.pathIndex=0; this.respawn= new THREE.Vector3(...spawn)
  }
  jump(force=5){ this.body.applyImpulse({x:0,y:force*this.body.mass(),z:0},true); this.particles.burst(this.body.translation(),16,0x91efff,3,.55) }
  reset(pos=this.respawn, rot=0){ this.body.setTranslation(pos,true); this.body.setRotation({x:0,y:Math.sin(rot/2),z:0,w:Math.cos(rot/2)},true); this.body.setLinvel({x:0,y:0,z:0},true); this.body.setAngvel({x:0,y:0,z:0},true) }
  update(dt, targetSteer, accel, brake, nitro){
    this.boosting=nitro && this.boost>.02 && accel>0; if(this.boosting)this.boost=clamp(this.boost-dt*.16,0,1); else this.boost=clamp(this.boost+dt*.045,0,1)
    const top=lerp(5,40,this.boosting?1:0); const overflow=Math.max(0,this.speed-top); let engine=accel*(1+(this.boosting?2:0))*300/(1+overflow)*dt
    let braking=brake; if(!brake && Math.abs(accel)<.1) braking=.06; braking*=35*dt
    const reverseBrake=this.speed>.5 && ((accel>0&&this.forwardSpeed<0)||(accel<0&&this.forwardSpeed>0)); if(reverseBrake){braking=.4*35*dt;engine=0}
    const steer=targetSteer*.5; this.steerSmooth=smooth(this.steerSmooth,steer,16,dt)
    this.controller.setWheelSteering(0,steer); this.controller.setWheelSteering(1,steer)
    for(let i=0;i<4;i++){ this.controller.setWheelBrake(i,braking); this.controller.setWheelEngineForce(i,engine); this.controller.setWheelSuspensionRestLength(i,.88); this.controller.setWheelSuspensionStiffness(i,25+(Math.abs(targetSteer)*12)); this.suspension[i]=this.controller.wheelSuspensionLength(i)||0 }
    this.controller.updateVehicle(Math.min(1/60,dt))
    const t=this.body.translation(), r=this.body.rotation(); this.position.set(t.x,t.y,t.z); this.quaternion.set(r.x,r.y,r.z,r.w)
    const lv=this.body.linvel(); this.speed=Math.hypot(lv.x,lv.y,lv.z); const fwd=new THREE.Vector3(1,0,0).applyQuaternion(this.quaternion); this.forwardSpeed=lv.x*fwd.x+lv.y*fwd.y+lv.z*fwd.z
    this.visual.update({position:this.position,quaternion:this.quaternion,forwardSpeed:this.forwardSpeed,steerSmooth:this.steerSmooth,boosting:this.boosting,boostMix:this.boost,braking:brake,suspension:this.suspension},dt)
  }
}

class Race {
  constructor(scene, world, particles){
    this.scene=scene; this.world=world; this.particles=particles; this.totalLaps=3; this.started=false; this.finished=false; this.time=0; this.cpIndex=0; this.lap=1
    this.points=[]; const n=48; const rx=30, rz=18; for(let i=0;i<n;i++){ const a=(i/n)*Math.PI*2; this.points.push(new THREE.Vector3(Math.cos(a)*rx,0,Math.sin(a)*rz)) }
    this.buildTrack(); this.loadOriginalEnvironment()
    this.player=new Vehicle(world,scene,[28,1.2,0],0xff2e65,particles,true)
    this.opponents=[new Vehicle(world,scene,[25,1.2,2],0x41d7ff,particles),new Vehicle(world,scene,[22,1.2,-2],0xffcf48,particles),new Vehicle(world,scene,[19,1.2,4],0x9a66ff,particles)]
    this.opponents.forEach((v,i)=>v.pathIndex=4+i*2)
    this.checkpoints=[]
    for(let i=0;i<8;i++){ const p=this.points[Math.floor(i*this.points.length/8)].clone(); const g=new THREE.TorusGeometry(2.4,.08,8,24); const m=new THREE.MeshBasicMaterial({color:0x69e7ff,transparent:true,opacity:.18}); const gate=new THREE.Mesh(g,m); gate.rotation.x=Math.PI/2; gate.position.copy(p); scene.add(gate); this.checkpoints.push({p,mesh:gate}) }
    this.spawnCrates(); this.buildStartLine()
  }
  buildTrack(){
    const ground=new THREE.Mesh(new THREE.PlaneGeometry(140,100),new THREE.MeshStandardMaterial({color:0x0d1a1b,roughness:1})); ground.rotation.x=-Math.PI/2; this.scene.add(ground)
    const roadMat=new THREE.MeshStandardMaterial({color:0x252a32,roughness:.92,metalness:.05})
    for(let i=0;i<this.points.length;i++){ const a=this.points[i], b=this.points[(i+1)%this.points.length]; const mid=a.clone().lerp(b,.5); const len=a.distanceTo(b); const road=new THREE.Mesh(new THREE.BoxGeometry(len,0.16,8.6),roadMat); road.position.copy(mid); road.rotation.y=Math.atan2(b.z-a.z,b.x-a.x); this.scene.add(road) }
  }
  async loadOriginalEnvironment(){
    const paths=['terrain/terrain-compressed.glb','playground/playgroundVisual-compressed.glb','scenery/scenery-compressed.glb','areas/areas-compressed.glb']
    for(const path of paths){ try{ const model=await loadOriginalAsset(path); this.scene.add(model) }catch(e){ console.warn('Could not load original world asset',path,e) } }
  }
  buildStartLine(){ const stripe=new THREE.Mesh(new THREE.BoxGeometry(1,.03,8.9),new THREE.MeshBasicMaterial({color:0xffffff})); stripe.position.set(30,.09,0); stripe.rotation.y=Math.PI/2; this.scene.add(stripe) }
  spawnCrates(){ this.crates=[]; for(let i=0;i<16;i++){ const p=this.points[(i*3+7)%this.points.length].clone(); p.y=.6; const m=new THREE.Mesh(new THREE.BoxGeometry(1.1,1.1,1.1),new THREE.MeshStandardMaterial({color:0xff8c32,emissive:0x4d1a00,emissiveIntensity:.55})); m.position.copy(p); this.scene.add(m); this.crates.push({mesh:m,alive:true,vel:new THREE.Vector3(),t:0}) } }
  updateCrates(dt){ for(const c of this.crates){ if(!c.alive){ c.t+=dt; c.mesh.rotation.x+=dt*4; c.mesh.rotation.z+=dt*5; c.mesh.scale.multiplyScalar(Math.pow(.18,dt)); if(c.t>2)c.mesh.position.set(999,999,999) } } }
  checkPlayer(){ const p=this.player.position; const cp=this.checkpoints[this.cpIndex]; if(p.distanceTo(cp.p)<4){ this.particles.burst(cp.p,24,0x6bdcff,4,.7); cp.mesh.material.opacity=.6; this.cpIndex++; if(this.cpIndex>=this.checkpoints.length){ this.cpIndex=0; this.lap++; if(this.lap>this.totalLaps){this.finish();return} ui.message.textContent=`LAP ${this.lap}`; gsap.to(ui.message,{opacity:1,duration:.15,yoyo:true,repeat:3,onComplete:()=>ui.message.textContent=''}) } } }
  hitCrates(){ for(const c of this.crates){ if(!c.alive)continue; if(c.mesh.position.distanceTo(this.player.position)<2){ c.alive=false; const hit=this.player.body.linvel(); this.player.body.applyImpulse({x:hit.x*.2,y:2.5,z:hit.z*.2},true); this.particles.burst(c.mesh.position,40,0xff8c32,7,1); c.mesh.position.y+=.2 } for(const o of this.opponents){ if(c.alive && c.mesh.position.distanceTo(o.position)<1.7){ c.alive=false; this.particles.burst(c.mesh.position,32,0xff8c32,6,.9) } } } }
  updateAI(dt){ for(const car of this.opponents){ const target=this.points[car.pathIndex%this.points.length]; if(car.position.distanceTo(target)<5) car.pathIndex++; const next=this.points[(car.pathIndex+2)%this.points.length]; const desired=next.clone().sub(car.position).normalize(); const forward=new THREE.Vector3(1,0,0).applyQuaternion(car.quaternion); const cross=forward.x*desired.z-forward.z*desired.x; const dot=clamp(forward.dot(desired),-1,1); const steer=clamp(cross*2.8,-1,1); const accel=dot>.2?1:0; car.update(dt,steer,accel,0,car.speed>16); } }
  async start(){ ui.countdown.textContent='3'; await new Promise(r=>setTimeout(r,650)); ui.countdown.textContent='2'; await new Promise(r=>setTimeout(r,650)); ui.countdown.textContent='1'; await new Promise(r=>setTimeout(r,650)); ui.countdown.textContent='GO!'; this.started=true; gsap.to(ui.countdown,{opacity:0,duration:.55}); setTimeout(()=>ui.countdown.textContent='',650) }
  finish(){ this.finished=true; ui.finish.style.display='grid'; ui.finishTitle.textContent='FINISH!'; ui.finishStats.textContent=`Completed ${this.totalLaps} laps in ${this.time.toFixed(2)} seconds.` }
  update(dt){ if(!this.started||this.finished)return; this.time+=dt; sampleInput(); const accel=input.f-input.b, steer=input.r-input.l; this.player.update(dt,steer,accel,input.b,input.nitro); if(input.jump){this.player.jump();input.jump=false} if(input.respawn){this.player.reset();input.respawn=false} this.updateAI(dt); this.checkPlayer(); this.hitCrates(); this.updateCrates(dt); this.position=1+this.opponents.filter(o=>o.pathIndex>this.cpIndex).length }
}

async function createGame(){
  await RAPIER.init()
  const scene=new THREE.Scene(); scene.fog=new THREE.Fog(0x071018,30,120); scene.background=new THREE.Color(0x071018)
  const camera=new THREE.PerspectiveCamera(55,innerWidth/innerHeight,.1,220); camera.position.set(12,10,18)
  const renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'}); renderer.setPixelRatio(Math.min(devicePixelRatio,2)); renderer.setSize(innerWidth,innerHeight); renderer.shadowMap.enabled=true; document.body.appendChild(renderer.domElement)
  const hemi=new THREE.HemisphereLight(0x9ec7ff,0x0a0e13,1.4); scene.add(hemi); const sun=new THREE.DirectionalLight(0xffffff,3.2); sun.position.set(20,35,10); sun.castShadow=true; scene.add(sun)
  const world=new RAPIER.World({x:0,y:-9.81,z:0}); const particles=new Particles(scene); const race=new Race(scene,world,particles)
  await race.start()
  const clock=new THREE.Clock();
  function frame(){ const dt=Math.min(clock.getDelta(),1/30); world.step(); race.update(dt); particles.update(dt); const target=race.player.position.clone(); const desired=new THREE.Vector3(target.x-9,target.y+6,target.z+11); camera.position.lerp(desired,.08); camera.lookAt(target.x,target.y+1,target.z); ui.speed.textContent=Math.round(race.player.speed*12); ui.lap.textContent=`${Math.min(race.lap,race.totalLaps)} / ${race.totalLaps}`; ui.position.textContent=`${race.position} / 4`; ui.boostFill.style.transform=`scaleX(${race.player.boost})`; renderer.render(scene,camera); requestAnimationFrame(frame) }
  requestAnimationFrame(frame)
  addEventListener('resize',()=>{ camera.aspect=innerWidth/innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth,innerHeight) })
}
createGame().catch(err=>{ console.error(err); ui.error.style.display='block'; ui.error.textContent=String(err?.stack||err) })
