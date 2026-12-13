/* Shared WebGL model for the product and account pages. */
"use strict";
function createRenderer() {
  const canvas = document.createElement("canvas");
  canvas.className = "orbit-model";
  const gl = canvas.getContext("webgl2", {
    antialias: true, alpha: true, powerPreference: "low-power", depth: true
  });
  if (!gl) return null;

  // Left half of assets/crystal.png, in its 512px design space.
  // Each cut has its own depth and slope. Reflect them across the central ridge.
  const cuts = [
    [36, .44, -.32, [[252,10],[252,178],[167,105]]],
    [40, .52, .11, [[168,117],[252,199],[252,277],[212,333]]],
    [21, .22, -.46, [[99,124],[156,160],[138,205]]],
    [15, -.4, -.05, [[89,124],[132,209],[83,198]]],
    [22, -.33, .11, [[161,167],[201,337],[143,214]]],
    [18, .24, .12, [[82,206],[137,217],[200,347],[185,372],[131,277],[111,267]]],
    [9, .06, -.55, [[52,254],[124,281],[112,320]]],
    [8, -.56, .28, [[49,263],[104,321],[63,325]]],
    [9, .41, .02, [[129,286],[171,363],[120,325]]],
    [25, -.13, -.48, [[42,330],[170,386],[182,382],[206,445],[77,390]]],
    [16, .08, .39, [[87,402],[215,455],[244,506],[115,449]]],
    [64, .64, -.21, [[252,290],[252,403],[191,380]]],
    [52, .37, .27, [[187,387],[252,411],[252,504]]]
  ];
  const mesh = [], triangles = [];
  function face(points, normal, kind) {
    const first = mesh.length / 7;
    for (const p of points) mesh.push(...p, ...normal, kind);
    for (let k=2; k<points.length; k++) triangles.push(first, first+k-1, first+k);
  }
  for (const sign of [1,-1]) {
    for (const [depth, dx, dy, outline] of cuts) {
      const cx = outline.reduce((s,p)=>s+p[0],0)/outline.length;
      const cy = outline.reduce((s,p)=>s+p[1],0)/outline.length;
      const edge = outline.map(([x,y])=>[
        sign*(x-256), 258-y, Math.max(7,depth+10+dx*(x-cx)+dy*(y-cy))
      ]);
      const cap = edge.map(([x,y,z])=>[
        x*.94+sign*(cx-256)*.06, y*.94+(258-cy)*.06, z+3
      ]);
      const back = ([x,y,z])=>[x,y,-z];
      face(cap, [-dx*sign,dy,1], 0);
      face(cap.map(back), [-dx*sign,dy,-1], 0);
      for (let i=0;i<edge.length;i++) {
        const j=(i+1)%edge.length, a=edge[i], b=edge[j];
        const horizontal=b[1]-a[1], vertical=a[0]-b[0];
        const len=Math.hypot(horizontal,vertical);
        const outer=(horizontal*(a[0]-sign*(cx-256))+vertical*(a[1]-258))<0 ? -1 : 1;
        const nx=outer*horizontal/len, ny=outer*vertical/len;
        face([a,b,cap[j],cap[i]],[nx,ny,.6],1);
        face([a,b,cap[j],cap[i]].map(back),[nx,ny,-.6],1);
        face([a,b,back(b),back(a)],[nx,ny,0],2);
      }
    }
  }
  const vertices = new Float32Array(mesh);
  const indices = new Uint16Array(triangles);

  const vs = `#version 300 es
    layout(location=0) in vec3 position;
    layout(location=1) in vec3 normal;
    layout(location=2) in float kind;
    flat out float cut;
    uniform vec3 spin;
    uniform float clock;
    out vec3 N, P;
    mat2 turn(float t) { return mat2(cos(t),sin(t),-sin(t),cos(t)); }
    vec3 rotate(vec3 p) {
      p.xy = turn(spin.z)*p.xy;
      p.xz = turn(spin.y)*p.xz;
      p.yz = turn(spin.x)*p.yz;
      return p;
    }
    void main() {
      cut=kind;
      P=rotate(position/256.);
      P.y+=.027*sin(clock*1.1);
      N=rotate(normal);
      gl_Position=vec4(P.xy/1.26,-P.z*.5,1.-P.z/9.);
    }`;
  const fs = `#version 300 es
    precision highp float;
    in vec3 N, P;
    flat in float cut;
    uniform float clock;
    out vec4 pixel;
    float band(float y,float width,float edge){
      return 1.-smoothstep(width,width+edge,abs(y));
    }
    void main(){
      vec3 eye=normalize(vec3(0.,0.,5.)-P);
      vec3 n=normalize(N);
      vec3 r=reflect(-eye,n);
      float y=P.y+.28*P.x;
      float horizon=.52*r.x+.32*r.y+.64*y+.10*sin(.8*clock);
      float light=.49+.29*n.y-.28*n.x+.20*y
        +.32*band(horizon-.38,.07,.29)
        +.25*band(horizon+.27,.04,.16)
        -.25*band(horizon+.025,.05,.22);
      float sweep=band(y-1.6*sin(.62*clock),.025,.22);
      vec3 tint=.5+.5*cos(vec3(3.2,1.9,.15)+4.*r.x+3.2*y+.53*clock);
      vec3 silver=vec3(.87,.92,1.)*max(.13,light)+.12;
      silver+=tint*(.16*band(horizon+.32,.1,.22)+.12*sweep);
      silver+=.24*sweep+.28*band(horizon-.55,.012,.09);
      if (cut>.5) {
        float shine=.52+.48*cos(4.*r.y+2.*P.x+clock);
        silver = cut>1.5 ? vec3(.11,.14,.19)+.34*shine :
          vec3(.53+.47*shine)+.27*tint+.28*sweep;
      }
      pixel=vec4(silver,1.);
    }`;
  function shader(kind, source) {
    const s = gl.createShader(kind);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    return s;
  }
  let program, spin, clock;
  function upload() {
    program = gl.createProgram();
    const stages = [shader(gl.VERTEX_SHADER,vs),shader(gl.FRAGMENT_SHADER,fs)];
    for (const stage of stages) gl.attachShader(program, stage);
    gl.linkProgram(program);
    const linked = gl.getProgramParameter(program,gl.LINK_STATUS);
    if (!linked) console.warn(stages.map(s=>gl.getShaderInfoLog(s)), gl.getProgramInfoLog(program));
    for (const stage of stages) gl.deleteShader(stage);
    if (!linked) return false;
    gl.useProgram(program);
    spin = gl.getUniformLocation(program, "spin");
    clock = gl.getUniformLocation(program, "clock");
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
    for (let lane=0; lane<3; lane++) {
      gl.vertexAttribPointer(lane,lane===2 ? 1 : 3,gl.FLOAT,false,28,lane*12);
      gl.enableVertexAttribArray(lane);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0,0,0,0);
    return true;
  }
  if (!upload()) return null;
  let ready=true, mount=null;
  function paint(time, pitch, yaw) {
    if (!ready || !mount || !mount.isConnected) return;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(clock, time);
    gl.uniform3f(spin, pitch, yaw, .012*Math.sin(time*.6));
    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
  }
  function resize(width) {
    const side = Math.min(820, Math.round(width*Math.min(devicePixelRatio*1.5,2)));
    if (side && (canvas.width!==side || canvas.height!==side)) {
      canvas.width=canvas.height=side;
      gl.viewport(0,0,side,side);
    }
  }
  function attach(next) {
    mount?.classList.remove("has-orbit");
    mount=next;
    if (!mount) { canvas.remove(); return; }
    mount.append(canvas);
    mount.classList.toggle("has-orbit",ready);
  }
  canvas.addEventListener("webglcontextlost", e=>{
    e.preventDefault();
    ready=false;
    mount?.classList.remove("has-orbit");
  });
  canvas.addEventListener("webglcontextrestored", ()=>{
    ready=upload();
    mount?.classList.toggle("has-orbit",ready);
    mount?.dispatchEvent(new Event("repaint"));
  });
  return {attach,paint,resize};
}


// Reuse a single WebGL context across SPA navigation.
export function createOrbit() {
  let renderer;
  try { renderer=createRenderer(); }
  catch (error) { console.warn("Using the CSS crystal",error); }
  let mount, pose, drag, active=false, frame=0, previous=0, time=0;
  let maxX=0, maxY=0, pointerX=0, pointerY=0, tiltX=0, tiltY=0;
  const origin=()=>({x:0,y:0,pitch:0,yaw:0});
  const reduced=window.matchMedia("(prefers-reduced-motion: reduce)");
  const idle=()=>active && renderer && !reduced.matches && mount?.classList.contains("has-orbit");
  function schedule() {
    if (!frame) frame=requestAnimationFrame(draw);
  }
  function draw(now) {
    frame=0;
    if (!mount || !mount.isConnected) return;
    if (idle() && !drag && previous && now-previous<32) { schedule(); return; }
    const dt=previous ? Math.min(.055,(now-previous)*.001) : .016;
    previous=now;
    if (idle()) time+=dt;
    const ease=1-Math.exp(-9*dt);
    tiltX+=(pointerX-tiltX)*ease;
    tiltY+=(pointerY-tiltY)*ease;
    const pitch=pose.pitch+.04*Math.sin(time*.66)+tiltY*.082;
    const yaw=pose.yaw+.065*Math.sin(time*.73)+tiltX*.11;
    if (mount.classList.contains("has-orbit")) renderer.paint(time,pitch,yaw);
    else mount.querySelector(".crystal").style.transform=
      `perspective(580px) rotateX(${-pitch}rad) rotateY(${-yaw}rad)`;
    if (idle()) schedule();
  }
  function position() {
    pose.x=Math.max(-maxX, Math.min(maxX,pose.x));
    pose.y=Math.max(-maxY, Math.min(maxY,pose.y));
    mount.style.transform=`translate3d(calc(-50% + ${pose.x}px),calc(-50% + ${pose.y}px),0)`;
    schedule();
  }
  function resize() {
    if (!mount) return;
    const scene=mount.parentElement, size=mount.clientWidth;
    if (!size) return;
    maxX=Math.max(0, (scene.clientWidth-size*.84)/2-4);
    maxY=Math.max(0, (scene.clientHeight-32-size*.84)/2-3);
    renderer?.resize(size);
    position();
  }
  function reset() {
    Object.assign(pose,origin());
    pointerX=pointerY=tiltX=tiltY=0;
    position();
  }
  function end(e) {
    if (!drag || (e && e.pointerId!==drag.id)) return;
    const id=drag.id;
    drag=null;
    mount.classList.remove("grabbing");
    if (mount.hasPointerCapture(id)) mount.releasePointerCapture(id);
  }
  const observer=new ResizeObserver(resize);
  function attach(next) {
    if (next===mount) return;
    end();
    observer.disconnect();
    renderer?.attach(next);
    mount=next;
    if (!mount) return;
    pose=origin();
    pointerX=pointerY=tiltX=tiltY=0;
    bindControls();
    resize();
    observer.observe(mount.parentElement);
    observer.observe(mount);
    schedule();
  }
  function bindControls() {
    mount.addEventListener("repaint",schedule);
    mount.addEventListener("contextmenu",e=>e.preventDefault());
    mount.parentElement.querySelector(".reset-model")?.addEventListener("click",reset);
    mount.addEventListener("dblclick",reset);
    mount.addEventListener("pointerdown",e=>{
      if (drag || (e.button!==0 && e.button!==2)) return;
      e.preventDefault();
      mount.setPointerCapture(e.pointerId);
      drag={id:e.pointerId, move:e.button===2 || e.shiftKey,
        startX:e.clientX, startY:e.clientY, ...pose};
      mount.classList.add("grabbing");
    });
    mount.addEventListener("pointermove",e=>{
      if (!drag) {
        if (!reduced.matches) {
          pointerX=e.clientX/window.innerWidth*2-1;
          pointerY=e.clientY/window.innerHeight*2-1;
        }
        return;
      }
      if (e.pointerId!==drag.id) return;
      const x=e.clientX-drag.startX, y=e.clientY-drag.startY;
      if (drag.move) {
        pose.x=drag.x+x;
        pose.y=drag.y+y;
        position();
      } else {
        pose.yaw=drag.yaw-x*.016;
        pose.pitch=drag.pitch+y*.016;
        schedule();
      }
    });
    mount.addEventListener("pointerleave",()=>{pointerX=pointerY=0;});
    for (const type of ["pointerup","pointercancel","lostpointercapture"]) mount.addEventListener(type,end);
    mount.addEventListener("keydown",e=>{
      if (e.key==="Home") { e.preventDefault(); reset(); return; }
      const x=Number(e.key==="ArrowRight")-Number(e.key==="ArrowLeft");
      const y=Number(e.key==="ArrowDown")-Number(e.key==="ArrowUp");
      if (!x && !y) return;
      e.preventDefault();
      if (e.shiftKey) { pose.x+=x*10; pose.y+=y*10; position(); }
      else { pose.yaw-=x*.15; pose.pitch+=y*.15; schedule(); }
    });
  }
  function setActive(value) {
    if (active===value) return;
    active=value;
    mount?.parentElement.classList.toggle("sky-active",active);
    previous=0;
    if (!active) {
      end();
      cancelAnimationFrame(frame);
      frame=0;
    } else schedule();
  }
  reduced.addEventListener("change",()=>{pointerX=pointerY=tiltX=tiltY=0; schedule();});
  return {attach,setActive};
}
