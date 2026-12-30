// 抓手倾角用度，物体旋转用弧度。
const clamp=u=>Math.max(0,Math.min(1,u));
const bx=t=>3*(1-t)*t*(.58*(1-t)+.22*t)+t*t*t;
function curve(u) {
  if(u<=0||u>=1) return [clamp(u),0];
  let low=0,high=1;
  for(let i=0;i<32;i++){
    const t=(low+high)*.5;
    if(bx(t)<u) low=t; else high=t;
  }
  const t=(low+high)*.5, q=1-t;
  return [t*t*(3-2*t),2*q*t/(.58*q*q-.72*q*t+.78*t*t)];
}
// 拖拽曲线的进度峰速时刻。
const peakU=bx(Math.sqrt(.58)/(Math.sqrt(.58)+Math.sqrt(.78)));

const smooth=x=>clamp(x)**2*(3-2*clamp(x));
function position(leg,t) {
  const {from,to,start,end}=leg;
  const dx=to.x-from.x, dy=to.y-from.y, duration=end-start;
  const [v,d]=curve((t-start)/duration);
  const bow=2*leg.arc*v*(1-v), bend=2*leg.arc*(1-2*v);
  return {
    x:from.x+dx*v-dy*bow, y:from.y+dy*v+dx*bow,
    vx:(dx-dy*bend)*d/duration, vy:(dy+dx*bend)*d/duration, progress:v,
  };
}

// 抓手跟随接触点，物体的阻尼摆动由水平速度变化驱动。
function bake(legs,arm,tilt,swing,settle) {
  let wrist=0,angle=0,rate=0,body=0,prevV=0;
  const tracks=[];
  for(const [index,leg] of legs.entries()){
    const {start,end}=leg, finish=legs[index+1]?.start??end;
    const dir=Math.sign(leg.to.x-leg.from.x);
    // 停顿较长时，让物体逐渐摆正。
    const rest=finish-end>=0.5-1e-9, place=index===legs.length-1;
    function integrate(a,b,moving){
      const n=Math.min(16384,Math.max(4,Math.ceil((b-a)*240-1e-8)));
      const dt=(b-a)/n, hand=new Float64Array(n+1), angles=new Float64Array(n+1);
      // 分别积分移动和停顿，短停时保留惯性。
      const decay=6.35, freq=6.8, fall=Math.exp(-decay*dt);
      const c=fall*Math.cos(freq*dt), s=fall*Math.sin(freq*dt)/freq;
      const wristFollow=1-Math.exp(-dt/0.032), follow=1-Math.exp(-dt/0.084);
      angles[0]=body;
      for(let j=1;j<=n;j++){
        const t=j===n?b:a+j*dt;
        // 竖直拖动时不引入侧摆。
        const v=moving&&dir?position(leg,t).vx:0;
        wrist+=(v-wrist)*wristFollow;
        const closing=smooth((end-t)/Math.min(0.26,(end-start)*0.24));
        hand[j]=tilt*Math.tanh(wrist*0.042/arm)*closing;
        rate+=(v-prevV)/(0.55*arm);
        prevV=v;
        const next=(c+decay*s)*angle+s*rate;
        rate=(c-decay*s)*rate-(freq*freq+decay*decay)*s*angle;
        angle=next;
        const limit=dir*angle>=0?swing:Math.min(swing,settle);
        const target=limit?limit*Math.tanh(swing*angle/limit):0;
        body+=(target-body)*follow;
        const levelAt=dir?finish:Math.min(start+.55,end);
        const level=!dir||place||rest?smooth((levelAt-t)/Math.min(.16,(end-start)*.2)):1;
        angles[j]=body*level;
      }
      return t=>{
        const f=clamp((t-a)/(b-a))*n, i=Math.min(n-1,Math.floor(f));
        const read=values=>values[i]+(values[i+1]-values[i])*(f-i);
        return [read(hand),read(angles)];
      };
    }
    const move=integrate(start,end,true);
    wrist=0;
    if(!dir)angle=rate=body=0;
    const hold=finish>end?integrate(end,finish,false):null;
    if(rest)angle=rate=body=0;
    tracks.push(t=>hold&&t>=end?hold(t):move(t));
  }
  return tracks;
}

// 一次抓取可以经过多个位置，hold 表示到达下一段之前的停留时间。
export function dragSwing({from,to,via=[],at=0,duration=1.52,arc=-.09,pin={x:0,y:-82},tilt=30,swing=.33,settle=.075}){
  const point=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y);
  if(!point(from)||!point(to)||!point(pin)||!Array.isArray(via)||
     ![at,duration,arc,tilt,swing,settle].every(Number.isFinite)||
     duration<=0||tilt<0||swing<0||settle<0)throw RangeError('检查坐标、时长和幅度');
  const {x:px,y:py}=pin;
  let start=at, origin={x:from.x,y:from.y};
  const legs=[...via,to].map((p,i)=>{
    const hold=i<via.length?p?.hold??0:0;
    const end=start+duration;
    if(!point(p)||!Number.isFinite(hold)||hold<0||!Number.isFinite(end)||end<=start)
      throw RangeError('请检查拖拽途经点和停留时长');
    const target={x:p.x,y:p.y};
    const leg={from:origin,to:target,start,end,peak:start+peakU*duration,arc};
    origin=target;
    start=end+hold;
    return leg;
  });
  const end=legs.at(-1).end;
  const tracks=bake(legs,Math.max(48,Math.hypot(px,py)),tilt,swing,settle);
  function sample(t){
    if(!Number.isFinite(t))throw RangeError('采样时间须为有限数');
    // frame / fps 与分段秒数累加可能差几个浮点尾数。让松手和落点共用同一时刻。
    if(Math.abs(t-end)<Math.min(1e-10,duration/2))t=end;
    const i=Math.max(0,legs.findLastIndex(leg=>leg.start<=t));
    const {x,y,vx,vy,progress}=position(legs[i],t);
    const [tiltDeg,angle]=t<=at||t>=end?[0,0]:tracks[i](t);
    const co=Math.cos(angle),si=Math.sin(angle);
    return {x,y,vx,vy,progress:(i+progress)/legs.length,tiltDeg,
      body:{x:x-px*co+py*si,y:y-px*si-py*co,angle},released:t>=end};
  }
  return {sample,peak:legs[0].peak,end,legs};
}
