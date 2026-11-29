/* Exact PyTorch GRU gate convention, causal state, no future observations. */
'use strict';
let weights,features,hidden,state,model,control={paused:false,stop:false,speed:'1'},running=false;
const f32=Math.fround;
function tensor(spec){
  const bytes=Uint8Array.from(atob(spec.data),c=>c.charCodeAt(0));
  const result=new Float32Array(bytes.buffer);
  if(result.length!==spec.shape.reduce((n,v)=>n*v,1))throw Error('权重尺寸无效');
  if([...result].some(v=>!Number.isFinite(v)))throw Error('权重包含无效数值');
  return result;
}
function init(value){
  if(value.format!=='fluxscope.gru.fp32.v1')throw Error('浏览器仅支持FluxScope导出的GRU权重');
  weights={};for(const [k,v] of Object.entries(value.tensors))weights[k]=tensor(v);
  features=value.features;model=value;
  const w=weights;
  hidden=value.tensors['rnn.weight_hh_l0'].shape[1];
  if(!Number.isInteger(hidden)||hidden<1||hidden>1024)throw Error('不支持的隐藏维数');
  state=new Float32Array(hidden);
}
function linear(x,w,b,out){
  const y=new Float32Array(out),n=x.length;
  if(w.length!==out*n||b.length!==out)throw Error('模型结构与权重不兼容');
  for(let i=0;i<out;i++){let a=b[i];for(let j=0;j<n;j++)a+=w[i*n+j]*x[j];y[i]=a;}
  return y;
}
function infer(vector){
  const w=weights;
  const u=linear(vector,w['proj.0.weight'],w['proj.0.bias'],w['proj.0.bias'].length);
  for(let i=0;i<u.length;i++)u[i]=u[i]/(1+Math.exp(-u[i]));
  const gates=linear(u,w['rnn.weight_ih_l0'],w['rnn.bias_ih_l0'],3*hidden);
  const recurrent=linear(state,w['rnn.weight_hh_l0'],w['rnn.bias_hh_l0'],3*hidden);
  const next=new Float32Array(hidden);
  for(let i=0;i<hidden;i++){
    const reset=f32(1/(1+Math.exp(-f32(gates[i]+recurrent[i]))));
    const update=f32(1/(1+Math.exp(-f32(gates[hidden+i]+recurrent[hidden+i]))));
    const candidate=f32(Math.tanh(f32(gates[2*hidden+i]+f32(reset*recurrent[2*hidden+i]))));
    next[i]=f32(f32(candidate*f32(1-update))+f32(update*state[i]));
  }
  state=next;
  const z=linear(state,w['norm.0.weight'],w['norm.0.bias'],w['norm.0.bias'].length);
  for(let i=0;i<z.length;i++)z[i]=Math.tanh(z[i]);
  const head=linear(z,w['head.0.weight'],w['head.0.bias'],w['head.0.bias'].length);
  for(let i=0;i<head.length;i++)head[i]=head[i]/(1+Math.exp(-head[i]));
  return linear(head,w['head.3.weight'],w['head.3.bias'],1)[0]*model.output_factor;
}
function numericCell(value){
  if(typeof value==='number')return Number.isFinite(value)?value:NaN;
  if(typeof value!=='string'||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(value.trim()))return NaN;
  const n=Number(value);
  return Number.isFinite(n)?n:NaN;
}
function validateInput(req,columns,n){
  const data=req.data, target=req.target_column, time=req.time_column;
  const factor=target?numericCell(req.target_factor??100):1;
  const interval=time?1:numericCell(req.sample_interval??1);
  if(!Number.isFinite(factor)||factor===0)throw Error('真值倍率必须是有限非零数值');
  if(!Number.isFinite(interval)||interval<=0)throw Error('采样间隔必须为正的有限数值');
  if(new Set(columns).size!==columns.length)throw Error('每个模型输入必须对应不同的数据列');
  const scaling=columns.map((_,j)=>{
    if(req.input_kind!=='raw'||!req.scaler)return null;
    const f=features[j],offset=numericCell(req.scaler.offset?.[f]),scale=numericCell(req.scaler.scale?.[f]);
    if(!Number.isFinite(offset)||!Number.isFinite(scale)||scale===0)throw Error('归一化参数无效：'+f);
    return {offset,scale};
  });
  const rowCount=data.length,times=new Float64Array(n), truths=target?new Float64Array(n):null;
  let previousTime=-Infinity;
  function invalid(i,column,role,hint){
    throw Error('第'+(i+1)+'条数据，'+role+'列「'+column+'」缺失或不是有效数值。'+hint);
  }
  for(let i=0;i<rowCount;i++){
    const row=data[i];
    if(!row||typeof row!=='object'||Array.isArray(row))throw Error('第'+(i+1)+'条数据不是有效的数据记录');
    for(let j=0;j<columns.length;j++){
      const col=columns[j],raw=numericCell(row[col]),s=scaling[j];
      if(!Number.isFinite(raw))invalid(i,col,'输入','请修正原数据；不会自动填值或删行。');
      const value=s?(raw-s.offset)/s.scale:raw;
      if(!Number.isFinite(f32(value)))throw Error('第'+(i+1)+'条数据，输入列「'+col+'」数值超出模型范围。');
    }
    if(target){
      const truth=numericCell(row[target])*factor;
      if(!Number.isFinite(truth))invalid(i,target,'真值','请修正真值，或选择「不提供真实值」只看预测。');
      if(i<n)truths[i]=truth;
    }
    const t=time?numericCell(row[time]):i*interval;
    if(!Number.isFinite(t))invalid(i,time||'合成时间','时间','请修正数值秒；仅在数据等间隔时可改用采样间隔。');
    if(t<previousTime)throw Error('第'+(i+1)+'条数据，时间列「'+time+'」小于上一条，必须非递减。');
    if(i<n)times[i]=t;
    previousTime=t;
  }
  return {times,truths,scaling};
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function replay(req){
  if(running)throw Error('已有推理正在进行');
  running=true;control={paused:false,stop:false,speed:req.speed||'1'};
  try{
    const data=req.data;
    if(!Array.isArray(data)||!data.length)throw Error('数据为空');
    init(req.model);
    const columns=features.map(f=>req.mapping?.[f]||f);
    const warmup=numericCell(req.warmup??0),limit=numericCell(req.max_points??data.length);
    if(!Number.isInteger(warmup)||warmup<0)throw Error('不评分点数必须为非负整数');
    if(!Number.isInteger(limit)||limit<=0)throw Error('最大推理点数必须为正整数');
    const n=Math.min(limit,data.length);
    const {times,truths,scaling}=validateInput(req,columns,n);
    const started=performance.now(),points=[],durations=[];
    let sq=0,abs=0,scored=0;
    const runtime={status:'running',total:n,device:'browser-cpu',output_unit:model.output_unit,
      features,warmup,memory_sampling:'浏览器不提供可靠进程RSS，内存不显示'};
    postMessage({type:'runtime',runtime});
    const batch=[];let lastFlush=performance.now();
    for(let i=0;i<n;i++){
      while(control.paused&&!control.stop)await sleep(30);
      if(control.stop)break;
      const row=data[i],physical=columns.map(c=>numericCell(row[c]));
      const x=Float32Array.from(physical,(v,j)=>{
        const s=scaling[j];
        return s?(v-s.offset)/s.scale:v;
      });
      const tick=performance.now(),prediction=infer(x),dt=performance.now()-tick;
      if(!Number.isFinite(prediction))throw Error('模型输出无效');
      const truth=truths===null?null:truths[i],time=times[i];
      const error=truth===null?null:prediction-truth,is_scored=truth!==null&&i>=warmup;
      if(is_scored){sq+=error*error;abs+=Math.abs(error);scored++;}
      const p={row:i,time,prediction,truth,error,is_scored,inference_ms:dt,memory_MiB:null,memory_peak_MiB:null,
        features:physical,rmse:scored?Math.sqrt(sq/scored):null,mae:scored?abs/scored:null,scored};
      points.push(p);durations.push(dt);batch.push(p);
      if(control.speed!=='max'||performance.now()-lastFlush>35||i===n-1){postMessage({type:'points',points:batch.splice(0)});lastFlush=performance.now();}
      if(control.speed!=='max'&&i<n-1){
        const nextTime=times[i+1];
        const speed=Number(control.speed),until=performance.now()+Math.max(0,nextTime-time)*1000/speed;
        if(!Number.isFinite(speed)||speed<=0)throw Error('回放速度无效');
        while(performance.now()<until){await sleep(Math.min(30,Math.max(0,until-performance.now())));if(control.stop||control.paused||control.speed!==String(speed))break;}
      }else if(i%24===0)await sleep(0);
    }
    if(batch.length)postMessage({type:'points',points:batch.splice(0)});
    const sorted=durations.slice().sort((a,b)=>a-b),total=durations.reduce((a,b)=>a+b,0);
    const q=p=>sorted.length?sorted[Math.round((sorted.length-1)*p)]:null;
    const summary={...runtime,status:control.stop?'stopped':'completed',processed:points.length,scored,
      RMSE:scored?Math.sqrt(sq/scored):null,MAE:scored?abs/scored:null,
      inference_total_seconds:total/1000,inference_mean_ms:durations.length?total/durations.length:null,
      inference_min_ms:q(0),inference_max_ms:q(1),inference_p95_ms:q(.95),inference_p50_ms:q(.5),inference_p99_ms:q(.99),
      replay_wall_seconds:(performance.now()-started)/1000,memory_peak_MiB:null,memory_final_MiB:null,
      timing_scope:'浏览器Web Worker中的真实单点GRU计算；排除播放等待、图表渲染。不是Python/CUDA性能结果。'};
    postMessage({type:'summary',summary});
  }finally{running=false;}
}
onmessage=e=>{
 const msg=e.data;
 if(msg.type==='control')Object.assign(control,msg.control);
 if(msg.type==='start')replay(msg.request).catch(error=>postMessage({type:'error',error:error.message}));
};
