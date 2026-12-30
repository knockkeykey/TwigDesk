// 在相邻动作的衔接区匹配两端的姿态和速度，避开需要准时命中的点。
import { restAngle, tipRadius } from './flight.js';
import { sample } from './interpolate.js';

const gap=(p,q)=>Math.hypot(q.x-p.x,q.y-p.y);
const align=(pose,angle)=>pose.tiltDeg+360*Math.round((angle-pose.tiltDeg)/360);
const start=path=>path.sfx.at_sec;
const end=path=>start(path)+path.sfx.duration_sec;

function corner(a,b,radius){
  const time=start(b), left=time-radius, right=time+radius;
  const eps=Math.min(.0001,radius*.01);
  function key(path,t,angle){
    const p=path(t),before=path(t-eps),after=path(t+eps);
    const tilt=align(p,angle);
    return [t,p.x,p.y,tilt,p.scale,(after.x-before.x)/(2*eps),(after.y-before.y)/(2*eps),
      (align(after,tilt)-align(before,tilt))/(2*eps),(after.scale-before.scale)/(2*eps)];
  }
  const entry=key(a,left,a(left).tiltDeg);
  const keys=[entry,key(b,right,entry[3])];
  const size=a(left).size;
  return {left,right,pose(t){
    const [x,y,tiltDeg,scale]=sample(keys,t);
    return {x,y,tiltDeg,scale:Math.max(.001,Math.min(1,scale)),size};
  }};
}

export function linkCursorMoves(moves,{blendSec=.12}={}){
  if(!Array.isArray(moves)||moves.length<2||moves.some(m=>typeof m!=='function'||m.motion!=='route'))
    throw RangeError('连续穿行需要至少两段 route');
  // 跨越 ±180° 时展开角度，避免插值多转一圈。
  const paths=[];
  for(const move of moves){
    const prev=paths.at(-1);
    const p=move(start(move));
    const shift=prev ? 360*Math.round((prev(end(prev)).tiltDeg-p.tiltDeg)/360) : 0;
    paths.push(shift ? Object.assign(t=>{
      const q=move(t);
      return {...q,tiltDeg:q.tiltDeg+shift};
    },{sfx:move.sfx,contacts:move.contacts}) : move);
  }
  const radii=Array.isArray(blendSec)?blendSec.slice():Array(paths.length-1).fill(blendSec);
  if(radii.length!==paths.length-1 || radii.some(v=>!Number.isFinite(v)||v<=0))
    throw RangeError('每个交接点需要正数过渡半径（秒）');
  const joins=radii.map((r,i)=>{
    const a=paths[i],b=paths[i+1],p=a(end(a)),q=b(start(b));
    if(Math.abs(end(a)-start(b))>1e-7 || gap(p,q)>1e-5 || p.size!==q.size)
      throw RangeError('请对齐两段的时刻、热点与尺寸');
    if((radii[i-1]??0)+r>=a.sfx.duration_sec || r>=b.sfx.duration_sec)
      throw RangeError('过渡区间不能重叠或越过起止点');
    if(a.contacts.some(t=>t>end(a)-r) || b.contacts.some(t=>t<start(b)+r))
      throw RangeError('过渡区间内有定时途经点，请缩小 blendSec 或分开动作');
    return corner(a,b,r);
  });
  const first=start(paths[0]), last=end(paths.at(-1)),duration=last-first;
  function at(t){
    if(!Number.isFinite(t))throw RangeError('采样时间须为秒数');
    for(let i=0;i<joins.length;i++){
      const join=joins[i];
      if(t<join.left)return paths[i](t);
      if(t<=join.right)return join.pose(t);
    }
    return paths.at(-1)(t);
  }
  at.motion='sequence';
  at.centerAt=t=>{
    const p=at(t),a=restAngle+p.tiltDeg*Math.PI/180,r=p.size*p.scale*tipRadius;
    return {x:p.x-r*Math.cos(a),y:p.y-r*Math.sin(a)};
  };
  const step=Math.min(.004*duration,.005);
  const speeds=Array.from({length:25},(_,i)=>{
    const t=first+i*duration/24,lo=Math.max(first,t-step),hi=Math.min(last,t+step);
    return gap(at(lo),at(hi))/(hi-lo);
  });
  const peak=Math.max(...speeds,1e-7);
  at.sfx={action:'whoosh',at_sec:first,duration_sec:duration,
    direction:at(last).x>=at(first).x?'ltr':'rtl',velocity_curve:speeds.map(s=>+(s/peak).toFixed(4))};
  return at;
}
