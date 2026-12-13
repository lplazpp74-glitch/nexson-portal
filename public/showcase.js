import {createOrbit} from "./fx3d.js";

const paths={
  cube:"M12 2 3 7v10l9 5 9-5V7z M3 7l9 5 9-5M12 12v10m-4.5-17.5 9 5",
  arrow:"M4 12h16m-6-6 6 6-6 6",out:"M5 19 19 5M6 5h13v13",
  down:"M12 3v17m-6-6 6 6 6-6",
  clock:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2",
  book:"M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14",
  launch:"M3 4h18v16H3z M3 10h18 M10 10v10",
  settings:"M3 7h8m5 0h5M3 17h3m5 0h10M11 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M6 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0",
  cloud:"M6 18a5 5 0 0 1 0-10 7 7 0 0 1 13 2 4 4 0 1 1 0 8z",
  download:"M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  infinity:"M12 12C-1-6-1 30 12 12S25 30 12 12",
  rotate:"M5 16C-4 9 12 5 21 11M19 6l2 5-5 1M19 15q-3 3-10 2",
  reset:"M4 11a8 8 0 1 1 2 7M4 5v6h6"
};
export const icon=name=>`<svg class="symbol" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
export const screens=[
  ["dashboard","Быстрый запуск","Проверяй файлы перед игрой, читай список изменений и следи за сроком подписки.","launch"],
  ["cloud","Облако и друзья","Делись конфигами с друзьями, выбирай ресурспаки и добавляй их в игру из лаунчера.","cloud"],
  ["settingsTest","Настройки","Выбери объём памяти и параметры Java. Включи лёгкий режим, чтобы убрать фоновые анимации.","settings"]
];

export function crystalStage(){
  return `<div class="exhibit">
    <div class="rings" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    <div class="sculpture" tabindex="0" role="group" aria-label="Кристалл Nexson. Вращай мышью или стрелками. Для перемещения удерживай Shift. Home сбрасывает положение.">
      <img class="crystal" alt="" src="/crystal.png" width="512" height="512" draggable="false">
    </div>
    <div class="model-controls">${icon("rotate")} <span>Вращай кристалл</span>
      <button type="button" class="reset-model" title="Сбросить положение" aria-label="Сбросить положение кристалла">${icon("reset")}</button>
    </div>
  </div>`;
}

// One static layer of contour lines and stars. Only the model animates.
function drawSky(canvas) {
  const ctx=canvas.getContext("2d");
  if (!ctx) return;
  const w=canvas.width=1920, h=canvas.height=960;
  let seed=812;
  const rand=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  for(let i=0;i<1100;i++){
    const x=rand()*w,y=rand()*h,r=.4+rand()**5*1.65;
    ctx.fillStyle=`rgba(211,225,255,${.16+rand()*.65})`;
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
    if(i%70===0) {ctx.fillRect(x-4,y,8,.95);ctx.fillRect(x,y-5,.95,10)}
  }
  for(const [phase,baseline,amplitude] of [[1.8,.87,.10],[4.4,.91,.095],[2.5,.985,.08]]) {
    for(let i=0;i<94;i++){
      const d=i/93;
      ctx.beginPath();
      for(let x=0;x<=w;x+=4){
        const t=x/w;
        const y=baseline+.15*d+amplitude*(.55*Math.cos(11*t+phase+3*d)
          +.28*Math.cos(17*t+phase-1.6*d)+.18*Math.sin(t*32-1.9*d+phase))
          -.23*Math.pow(Math.abs(2*t-1),3)+.052*Math.cos(6*t-1.5+phase+d);
        ctx.lineTo(x,h*y);
      }
      ctx.strokeStyle=`rgba(182,204,244,${(.15*(1-d)+.03)*(i%5===0?1.6:.83)})`;
      ctx.lineWidth=i%5===0?1.2:.85;
      ctx.stroke();
    }
  }
}

let orbit, sky, observer, stage;
const visible=()=>stage?.isConnected && stage.classList.contains("in-frame") && !document.hidden;
const sync=()=>orbit?.setActive(Boolean(visible()));
document.addEventListener("visibilitychange",sync);
window.addEventListener("pagehide",()=>orbit?.setActive(false));
window.addEventListener("pageshow",sync);

export function bindShowcase(root){
  observer?.disconnect();
  orbit?.setActive(false);
  orbit?.attach(null);
  stage=root.querySelector(".exhibit");
  if (!stage) return;
  const skyNode=root.querySelector(".night");
  if(!sky){ sky=skyNode; drawSky(sky); }
  else skyNode.replaceWith(sky);
  const sculpture=stage.querySelector(".sculpture");
  const controls=[...root.querySelectorAll(".screen-btn")];
  const previews=[...root.querySelectorAll(".screen-preview img")];
  function select(index){
    controls.forEach((button,i)=>{
      button.setAttribute("aria-pressed",String(index===i));
      button.nextElementSibling.hidden=previews[i].hidden=i!==index;
    });
  }
  controls.forEach((button,index)=>{
    button.addEventListener("click",()=>select(index));
    button.addEventListener("keydown",event=>{
      if(!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      const next=(index+(/Up|Left/.test(event.key)?-1:1)+controls.length)%controls.length;
      controls[next].focus();select(next);
    });
  });

  if(controls.length){
    let x,y;
    const frame=root.querySelector(".screen-preview");
    const dialog=root.querySelector(".full-screen");
    frame.addEventListener("click",()=>{
      const img=previews.find(node=>!node.hidden);
      const full=dialog.querySelector("img");
      full.src=img.src;
      full.alt=img.alt;
      dialog.showModal();
    });
    dialog.addEventListener("click",event=>{
      if(event.target===dialog || event.target.closest("button")) dialog.close();
    });
    frame.addEventListener("touchstart",event=>{
      x=event.touches[0].clientX;
      y=event.touches[0].clientY;
    },{passive:true});
    frame.addEventListener("touchend",event=>{
      const dx=event.changedTouches[0].clientX-x;
      const dy=event.changedTouches[0].clientY-y;
      if(Math.abs(dx)>44 && Math.abs(dx)>Math.abs(dy)*1.6){
        const index=previews.findIndex(img=>!img.hidden);
        select((index+(dx<0?1:-1)+previews.length)%previews.length);
      }
    },{passive:true});
  }
  requestAnimationFrame(()=>{
    if (!sculpture.isConnected) return;
    orbit??=createOrbit();
    orbit.attach(sculpture);
    if (!("IntersectionObserver" in window)) {
      stage.classList.add("in-frame");sync();return;
    }
    observer=new IntersectionObserver(([entry])=>{
      if (entry.target!==stage) return;
      stage.classList.toggle("in-frame",entry.isIntersecting);
      sync();
    });
    observer.observe(stage);
  });
}

