// 用箭尖的接触点定义连续路径。
import { restAngle, tipRadius } from './flight.js';
import { sample } from './interpolate.js';
import {
  CURSOR_CURVES, makeArcControlPoint, evalQuadBezier, computeAdaptiveTiltDeg, sampleCurveVelocity,
} from './cursor-rig.js';

const rad = Math.PI / 180;
const distance = (a,b) => Math.hypot(b.x-a.x,b.y-a.y);
const unwrap = (a,ref) => a + 360 * Math.round((ref-a)/360);

// 按弦长参数化的自然三次样条，端点的二阶导数为零。姿态不改变路径。
function spline(points) {
  const n = points.length-1;
  const h = points.slice(1).map((p,i) => distance(p,points[i]));
  if (h.some(d => d < 1e-6)) throw RangeError('连续路径的相邻坐标不能重合');
  function axis(key) {
    const values = points.map(p => p[key]);
    const slope = h.map((d,i) => (values[i+1]-values[i])/d);
    const upper = [], second = [];
    for (let i=0; i<=n; i++) {
      const left = h[i-1] ?? 0, right = h[i] ?? 0;
      if (!i || i===n) {
        upper[i] = second[i] = 0;
        continue;
      }
      const delta = slope[i] - slope[i-1];
      const pivot = 2*(left+right) - left*(upper[i-1] ?? 0);
      upper[i] = right/pivot;
      second[i] = (6*delta - left*(second[i-1] ?? 0))/pivot;
    }
    for (let i=n-1; i>=0; i--) second[i] -= upper[i]*second[i+1];
    return (i,u) => {
      const v = 1-u, d = h[i], a = second[i], b = second[i+1];
      return [
        v*values[i]+u*values[i+1] + d*d/6*((v*v*v-v)*a+(u*u*u-u)*b),
        slope[i] + d/6*((1-3*v*v)*a+(3*u*u-1)*b),
      ];
    };
  }
  const X = axis('x'), Y = axis('y');
  return (i,u) => {
    const [x,dx] = X(i,u), [y,dy] = Y(i,u);
    return {x,y,tiltDeg:(Math.atan2(dy,dx)-restAngle)/rad};
  };
}

// 按弧长建立查找表，同时展开角度，使正向和反向采样一致。
function measure(points, evaluate) {
  const steps = 192;
  const lengths = [0], turns = [], knots = [0];
  let p = evaluate(0,0), total = 0;
  turns.push(unwrap(p.tiltDeg,0));
  for (let i=0; i<points.length-1; i++) {
    for (let j=1; j<=steps; j++) {
      const q = evaluate(i,j/steps);
      total += distance(p,q);
      lengths.push(total);
      turns.push(unwrap(q.tiltDeg,turns.at(-1)));
      p = q;
    }
    knots.push(total);
  }
  function pose(s) {
    if (s <= 0) return {x:points[0].x,y:points[0].y,tiltDeg:turns[0]};
    if (s >= total) return {x:p.x,y:p.y,tiltDeg:turns.at(-1)};
    let lo=0, hi=lengths.length-1;
    while (hi-lo>1) {
      const mid = (lo+hi)>>1;
      if (lengths[mid]<s) lo=mid;
      else hi=mid;
    }
    const fraction = (s-lengths[lo])/(lengths[hi]-lengths[lo]);
    const q = evaluate(Math.floor(lo/steps),((lo%steps)+fraction)/steps);
    q.tiltDeg = unwrap(q.tiltDeg,turns[lo]);
    return q;
  }
  return {pose,total,knots};
}

// 两点间使用与普通移动相同的二次贝塞尔弧线。
function arcPath(from,to,arc) {
  const total = distance(from,to);
  if (total < 1e-6) throw RangeError('连续路径的相邻坐标不能重合');
  const ctrl = makeArcControlPoint(from,to,arc);
  const chord = unwrap((Math.atan2(to.y-from.y,to.x-from.x)-restAngle)/rad,0);
  function pose(s) {
    const {x,y,dxdu,dydu} = evalQuadBezier(from,ctrl,to,s/total);
    return {x,y,tiltDeg:unwrap((Math.atan2(dydu,dxdu)-restAngle)/rad,chord)};
  }
  return {pose,total,knots:[0,total]};
}

// 在缓动进度上匹配指定的到达时刻，用调和平均保持途经点两侧的速度连续。
function clock(points,knots,duration,progress,entering,exiting,keyframes) {
  const total = knots.at(-1), keys = [[0,0]];
  const phase = keyframes ? t => t : t => progress(t/duration);
  let last = 0;
  points.forEach(({at},i) => {
    if (at === undefined) return;
    const u = Number.isFinite(at) ? phase(at) : NaN;
    if (!Number.isFinite(u) || at <= last || at >= duration || u <= keys.at(-1)[0] || u >= phase(duration))
      throw RangeError('途经时刻须在动作内逐个递增，单位为相对起点的秒数');
    keys.push([u,knots[i]]);
    last = at;
  });
  if (!keyframes && keys.length===1) return t => phase(t)*total;
  keys.push([phase(duration),total]);
  const slopes = keys.slice(1).map(([t,s],i) => (s-keys[i][1])/(t-keys[i][0]));
  for (let i=0; i<keys.length; i++) {
    const a=slopes[i-1], b=slopes[i];
    const v = !i ? (!keyframes || entering ? b : 0)
      : i===slopes.length ? (!keyframes || exiting ? a : 0) : 2*a*b/(a+b);
    keys[i].push(v);
  }
  return time => sample(keys,phase(time))[0];
}

const smooth = u => {
  const t = Math.min(1,Math.max(0,u));
  return t*t*(3-2*t);
};

// 对称采样速度，只平滑倾角，保持箭尖的位置和时序。
function adaptivePose(position,duration,fromTiltDeg,toTiltDeg,maxTiltDeg) {
  const taps = [[-2,.14],[-1,.23],[0,.26],[1,.23],[2,.14]];
  const step = Math.min(.012,duration/32);
  const derivative = t => {
    const a=position(t-step/2), b=position(t+step/2);
    return {x:b.x-a.x,y:b.y-a.y};
  };
  let refSpeed=0;
  for(let j=0;j<=96;j++){
    const {x,y}=derivative(duration*j/96);
    refSpeed=Math.max(refSpeed,Math.hypot(x,y));
  }
  const first=fromTiltDeg ?? position(0).tiltDeg;
  const last=unwrap(toTiltDeg ?? position(duration).tiltDeg,first);
  return t => {
    const u=t/duration;
    if(u<=0)return first;
    if(u>=1)return last;
    let vx=0,vy=0;
    for(const [i,w] of taps){
      const v=derivative(t+i*step);
      vx+=v.x*w; vy+=v.y*w;
    }
    const bank=computeAdaptiveTiltDeg({vx,vy,refSpeed,maxTiltDeg,coordSystem:'canvas2d'});
    return first+(last-first)*smooth(u/.85)+bank*smooth(u/.14)*smooth((1-u)/.18);
  };
}

// 沿路径方向转动，仅在起止区间混合指定姿态。
function travelPose(position,duration,fromTiltDeg,toTiltDeg,turnSec) {
  const span=Math.min(duration*.45,turnSec);
  const step=Math.min(.047,duration/36);
  // 对局部切线方向加权，减弱急弯处的抖动。
  const weights=[1,16,120,560,1820,4368,8008,11440,12870,11440,8008,4368,1820,560,120,16,1];
  const first=position(0).tiltDeg;
  const shift=fromTiltDeg==null ? 0 : unwrap(first,fromTiltDeg)-first;
  const last=position(duration).tiltDeg+shift;
  const landing=toTiltDeg==null ? null : unwrap(toTiltDeg,last);
  return t=>{
    let bearing=shift;
    for(let j=-8;j<=8;j++)bearing+=weights[j+8]*position(t+j*step).tiltDeg/65536;
    if(fromTiltDeg!=null && t<span)return fromTiltDeg+(bearing-fromTiltDeg)*smooth(t/span);
    if(landing!=null && t>duration-span)return landing+(bearing-landing)*smooth((duration-t)/span);
    return bearing;
  };
}

export function cursorRoute({from,to,via=[],entering,exiting,start,duration,size,curve,arc,
  timing='curve',carry=[0,0],heading='pointer',turnSec=.30,
  fromTiltDeg=heading==='travel'?null:0,toTiltDeg=heading==='travel'?null:0,minScale=1,maxTiltDeg=18}) {
  if (!Array.isArray(via) || via.some(p => !Number.isFinite(p?.x) || !Number.isFinite(p?.y))
      || [fromTiltDeg,toTiltDeg].some(v => v !== null && !Number.isFinite(v))
      || !Number.isFinite(minScale) || minScale<=0 || minScale>1
      || !['pointer','travel'].includes(heading) || !Number.isFinite(turnSec) || turnSec<=0
      || !['curve','keyframes'].includes(timing) || !Array.isArray(carry) || carry.length!==2
      || !carry.every(v=>Number.isFinite(v)&&v>=0&&v<=1) || carry[0]+carry[1]>=2)
    throw RangeError('请检查连续路径的途经点、朝向、时序与缩放');
  const points = [from,...via.map(({x,y,at}) => ({x,y,at})),to];
  const {pose,total,knots} = via.length ? measure(points,spline(points)) : arcPath(from,to,arc);
  const [a,b]=carry, ease=CURSOR_CURVES[curve];
  // 起止速度的积分与剩余位移的缓动相加，保持途经点数量不影响节奏。
  const progress = u => u<=0 ? 0 : u>=1 ? 1
    : a*u*(1-u/2)+b*u*u/2+(1-(a+b)/2)*ease.progress(u);
  const travel = clock(points,knots,duration,progress,entering,exiting,timing==='keyframes');
  const position = t => pose(t<=0 ? 0 : t>=duration ? total : travel(t));
  const tilt = heading==='travel' ? travelPose(position,duration,fromTiltDeg,toTiltDeg,turnSec)
    : fromTiltDeg===null && toTiltDeg===null ? null
    : adaptivePose(position,duration,fromTiltDeg,toTiltDeg,maxTiltDeg);
  function at(t) {
    if (!Number.isFinite(t)) throw RangeError('采样时间须为秒数');
    const age = t<=start ? 0 : t>=start+duration ? duration : t-start;
    const s = age<=0 ? 0 : age>=duration ? total : travel(age);
    const scale = 1-(1-minScale)*Math.sin(Math.PI*s/total)**2;
    const q=pose(s);
    if (tilt) q.tiltDeg=tilt(age);
    return {...q,size,scale};
  }
  at.motion = 'route';
  at.contacts = Object.freeze(points.filter(p=>p.at!==undefined).map(p=>start+p.at));
  at.centerAt = t => {
    const {x,y,tiltDeg,scale}=at(t), a=restAngle+tiltDeg*rad, r=size*scale*tipRadius;
    return {x:x-r*Math.cos(a),y:y-r*Math.sin(a)};
  };
  at.sfx = {action:'whoosh',at_sec:start,duration_sec:duration,direction:to.x>=from.x?'ltr':'rtl',
    velocity_curve:sampleCurveVelocity({progress:u=>travel(u*duration)/total})};
  return at;
}
