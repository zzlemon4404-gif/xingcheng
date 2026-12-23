'use strict';

function createScene(canvas, onDraw) {
  const ctx = canvas.getContext('2d');
  const anchors = {racket:[-5.2,0,-3.7], shoes:[.3,0,-4.15], bags:[5.15,0,-3.6], apparel:[4.5,0,.05], checkout:[-3.8,0,2.6]};
  const scene = [];
  const make = (x,z,w,d,h,color,id=null,y=0) => scene.push({x,z,w,d,h,color,id,y});
  make(0,0,16.8,11.4,.22,[87,90,82],null,-.22);
  make(-7.35,-1,.2,7,1.8,[98,99,92]);
  make(-.4,-5.3,14.3,.16,1.7,[100,101,93]);
  make(7.85,.1,.18,9.65,.65,[92,107,99]);
  make(.3,5.23,14.9,.16,.54,[102,120,111]);
  const wood=[133,105,74], iron=[69,79,75], fabric=[89,108,112];
  const book=[[145,129,102],[84,113,114],[120,86,66],[115,116,94],[78,94,111]];
  function shelving(id,w,d) {
    const [x,,z]=anchors[id];
    make(x,z,w,d,.16,wood,id);
    make(x,z-d/2+.1,w,.18,2.15,iron,id);
    for(const side of [-1,1]) make(x+side*(w/2-.08),z,.16,d,2.08,wood,id);
    for(const y of [.57,1.12,1.67]) {
      make(x,z,w,d,.085,wood,id,y);
      for(let i=0;i<5;i++)make(x+w*(i-2)/5.5,z+.09,w*.125,.32,.22,book[(i+Math.round(y*2))%book.length],id,y+.085);
    }
  }
  shelving('racket',3.55,.65);shelving('shoes',3.6,.7);shelving('bags',3.1,.78);
  make(4.5,.05,1.95,1.6,.12,wood,'apparel');
  make(4.5,.05,.1,1.5,1.55,iron,'apparel');
  make(4.5,.05,1.85,.08,.08,iron,'apparel',1.52);
  for(let i=0;i<7;i++)make(3.73+i*.24,.05,.18,.52,.69,book[i%book.length],'apparel',.76);
  make(-3.8,2.6,3.15,.96,.91,wood,'checkout');
  make(-3.8,2.6,3.22,1.06,.12,[149,134,105],'checkout',.91);
  make(-4.36,2.5,.56,.34,.08,iron,'checkout',1.03);
  make(-4.36,2.45,.41,.1,.33,[48,61,58],'checkout',1.1);
  make(-3.21,2.59,.31,.25,.10,[204,193,166],'checkout',1.04);
  make(-.15,.65,2,1.12,.75,fabric);
  make(-.15,.65,2.08,1.16,.1,wood,null,.75);
  make(2.12,3.03,1.9,.78,.44,iron);
  make(5.88,3.91,1.23,.79,.78,wood);
  for(const [x,z] of [[-6.9,4.7],[6.9,-4.5],[-6.8,-2.4]]){
    make(x,z,.43,.43,.46,[113,101,80]);
    make(x,z,.49,.46,.52,[86,111,83],null,.46);
  }
  const origin={yaw:-.36,zoom:1,x:0,z:0,panX:0,panY:0,cx:.5,cy:.5};
  const shots={
    racket:{yaw:.22,zoom:1.88}, shoes:{yaw:-.18,zoom:1.75}, bags:{yaw:-.29,zoom:1.78},
    apparel:{yaw:.38,zoom:1.82}, checkout:{yaw:-.13,zoom:1.76},
  };
  const nearest=(angle,from)=>from+Math.atan2(Math.sin(angle-from),Math.cos(angle-from));
  let state={...origin},goal={...origin},frame=0,selected=null,faces=[],motion=null;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const compact=()=>canvas.clientWidth<680;
  function paint(){
    const W=canvas.clientWidth,H=canvas.clientHeight;if(!W||!H)return;
    const px=Math.min(devicePixelRatio||1,2);
    if(canvas.width!==Math.round(W*px)||canvas.height!==Math.round(H*px)){
      canvas.width=Math.round(W*px);canvas.height=Math.round(H*px);
    }
    ctx.setTransform(px,0,0,px,0,0);ctx.clearRect(0,0,W,H);
    const c=Math.cos(state.yaw),s=Math.sin(state.yaw);
    const unit=Math.min(W/18.6,H/11.8)*state.zoom;
    const cx=W*state.cx+state.panX;
    const cy=H*state.cy+state.panY;
    function project(x,y,z){
      const u=x-state.x,v=z-state.z;
      const depth=u*s+v*c;
      return [cx+(u*c-v*s)*unit,cy+(depth*.55-y*.84)*unit,depth*.84+y*.55];
    }
    faces=[];
    const projection = (shape) => {
      const {x,z,w,d,h,y,color,id}=shape;
      const a=x-w/2,b=x+w/2,g=z-d/2,k=z+d/2,top=y+h;
      const [A,B,C,D,E,F,G,H]=[[a,y,g],[b,y,g],[b,y,k],[a,y,k],[a,top,g],[b,top,g],[b,top,k],[a,top,k]].map(v=>project(...v));
      const add=(vertices,shade)=>faces.push({vertices,id,color:color.map(n=>Math.round(n*shade)),depth:vertices.reduce((sum,v)=>sum+v[2],0)/vertices.length,floor:shape===scene[0]});
      if(c>=0)add([D,C,G,H],.77);else add([A,B,F,E],.86);
      if(s>=0)add([B,C,G,F],.65);else add([A,D,H,E],.71);
      add([E,F,G,H],1);
    };
    for(const b of scene)projection(b);
    faces.sort((a,b)=>a.floor!==b.floor?(a.floor?-1:1):a.depth-b.depth);
    for(const [index,f] of faces.entries()){
      ctx.beginPath();ctx.moveTo(...f.vertices[0].slice(0,2));
      for(const p of f.vertices.slice(1))ctx.lineTo(p[0],p[1]);ctx.closePath();
      ctx.fillStyle=`rgb(${f.color.join(',')})`;ctx.fill();
      ctx.strokeStyle=selected&&f.id===selected?'#a0d7b1':'#252b25';ctx.lineWidth=selected&&f.id===selected?1.15:.55;ctx.stroke();
      if(f.floor&&!faces[index+1]?.floor){
        ctx.beginPath();ctx.strokeStyle='#596158';ctx.lineWidth=.7;
        for(let x=-8;x<=8;x++){const a=project(x,.005,-5.65),b=project(x,.005,5.65);ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);}
        for(let z=-5;z<=5;z++){const a=project(-8.36,.005,z),b=project(8.36,.005,z);ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);}
        ctx.stroke();
      }
    }
    const relativeAngle=Math.round((state.yaw-origin.yaw)*180/Math.PI);
    const angle=((relativeAngle+180)%360+360)%360-180;
    onDraw(Object.fromEntries(Object.entries(anchors).map(([id,[x,,z]])=>[id,project(x,id==='checkout'?1.52:id==='apparel'?1.84:2.4,z)])),{W,H,angle,zoom:Math.round(state.zoom*100),panned:Math.abs(state.panX)+Math.abs(state.panY)>1});
  }
  function update(timestamp){
    frame=0;
    if(motion){
      const ratio=Math.max(0,Math.min(1,(timestamp-motion.start)/motion.duration));
      const ease=1-(1-ratio)**3;
      for(const k of Object.keys(state))state[k]=motion.from[k]+(goal[k]-motion.from[k])*ease;
      if(ratio===1)motion=null;
    }else state={...goal};
    paint();if(motion)frame=requestAnimationFrame(update);
  }
  function render(){if(!frame)frame=requestAnimationFrame(update);}
  function move(next,duration=310){
    goal=next;
    motion=reduced.matches?null:{from:{...state},start:performance.now(),duration};
    render();
  }
  function immediate(key,value){state[key]=goal[key]=value;if(motion)motion.from[key]=value;}
  new ResizeObserver(render).observe(canvas);
  return {
    focus(id,refocus=false){
      if(selected===id&&!refocus){render();return;}
      selected=id;const p=anchors[id];
      if(!p){move({...origin});return;}
      const shot=shots[id];
      move({...goal,x:p[0],z:p[2],panX:0,panY:0,zoom:compact()?shot.zoom*.91:shot.zoom,
        cx:id!=='checkout'&&!compact() ? .43 : .5,cy:id==='checkout' ? .56 : .63,yaw:nearest(shot.yaw,state.yaw)});
    },
    reset(){selected=null;move({...origin,yaw:nearest(origin.yaw,state.yaw)});},
    orient(degrees){
      const angle=origin.yaw+degrees*Math.PI/180;
      immediate('yaw',nearest(angle,state.yaw));render();
    },
    pan(dx,dy){
      const w=canvas.clientWidth,h=canvas.clientHeight;
      immediate('panX',Math.max(-w*.82,Math.min(w*.82,goal.panX+dx)));
      immediate('panY',Math.max(-h*.82,Math.min(h*.82,goal.panY+dy)));render();
    },
    zoom(step,x,y){
      const zoom=Math.min(2.65,Math.max(.72,goal.zoom+step));
      const factor=1-zoom/goal.zoom;
      const w=canvas.clientWidth,h=canvas.clientHeight;
      const dx=x==null?0:(x-w*goal.cx-goal.panX)*factor;
      const dy=y==null?0:(y-h*goal.cy-goal.panY)*factor;
      move({...goal,zoom,panX:Math.max(-w*.82,Math.min(w*.82,goal.panX+dx)),
        panY:Math.max(-h*.82,Math.min(h*.82,goal.panY+dy))},135);
    },
    refresh:render,
    hit(x,y){
      for(let i=faces.length-1;i>=0;i--){
        const {vertices,id}=faces[i];let inside=false;
        for(let j=0,k=vertices.length-1;j<vertices.length;k=j++){
          const [ax,ay]=vertices[j],[bx,by]=vertices[k];
          if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)inside=!inside;
        }
        if(inside)return id;
      }
      return null;
    }
  };
}
