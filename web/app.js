'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = (n, digits=2) => n == null || !Number.isFinite(Number(n)) ? '—' : Number(n).toLocaleString('en-US',{maximumFractionDigits:digits,minimumFractionDigits:0,useGrouping:false});
const speedValues = ['0.1','0.5','1','2','5','20','max'];
const S = {token:'',catalog:{models:[],weights:[],datasets:[]},points:[],offset:0,run:null,active:false,paused:false,summary:null,runtime:{},total:0,events:0,started:0,timer:null,latencyTotal:0,min:Infinity,max:0,peak:null,frame:false};
const selectedModel = () => S.catalog.models.find(x=>x.id === $('modelSelect').value);
const selectedWeight = () => S.catalog.weights.find(x=>x.id === $('weightSelect').value);
const selectedData = () => S.catalog.datasets.find(x=>x.id === $('dataSelect').value);
const python = () => $('pythonPath').value.trim() || $('envSelect').value;
const speed = () => speedValues[Number($('speedRange').value)];
const unit = () => S.active || S.points.length ? (S.runtime.output_unit ?? S.runModel?.output_unit ?? '%') : (selectedModel()?.output_unit ?? '%');
const metricUnit = () => unit();
const displayName = value => String(value??'').replace(/final8/g,'Bottleneck-level').replace(/final128|GRU128|all128/g,'GRU-level').replace(/\bpp\b/g,'%');
const visibleWeight = w => !/输入组合|起始长度/.test(w.collection);
async function api(path, body) {
  const response = await fetch(path, body === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json','X-Flux-Token':S.token},body:JSON.stringify(body)});
  let value;
  try { value=await response.json(); } catch { throw new Error('本地服务没有返回有效数据。请检查启动窗口。'); }
  if (!response.ok) throw new Error(value.error || '请求失败');
  return value;
}
function toast(text, error=false) {
  const el=$('toast');el.textContent=text;el.title=text;el.classList.toggle('feedback-error',error);
  el.style.visibility='visible';el.style.opacity='1';
  clearTimeout(S.toast);S.toast=setTimeout(()=>{el.style.opacity='0';el.style.visibility='hidden';},error?11000:4500);
}
function log(text,error=false) {
  const row=document.createElement('div');row.innerHTML='<time>'+esc(new Date().toLocaleTimeString())+'</time><span>'+esc(text)+'</span>';
  if(error)row.className='error-text';$('eventLog').prepend(row);$('eventCount').textContent=++S.events;
}
const guard = fn => async (...args) => {
  const target=args[0]?.target?.closest?.('button')||args[0]?.currentTarget;
  const button=target?.tagName==='BUTTON'?target:null;
  if(button?.getAttribute('aria-busy')==='true')return;
  if(button){button.setAttribute('aria-busy','true');button.classList.add('pending');}
  try {return await fn(...args);}
  catch(e){toast(e.message,true);log(e.message,true);console.error(e);}
  finally{if(button){button.removeAttribute('aria-busy');button.classList.remove('pending');}}
};
function options(el, rows, value, blank) {
  el.replaceChildren();
  if(blank !== undefined)el.add(new Option(blank,''));
  for(const row of rows)el.add(new Option(displayName(row.name ?? row.id ?? row), row.id ?? row.path ?? row));
  if(value!=null && [...el.options].some(x=>x.value===String(value)))el.value=String(value);
}
function showTab(tab) {
  for(const name of ['studio','assets','history','guide'])$(name+'Page').classList.toggle('hidden',name!==tab);
  document.querySelectorAll('.nav').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));
  $('pageTitle').textContent={studio:'推理观测台',assets:'资源与扩展',history:'运行档案',guide:'使用指南'}[tab];
  if(tab==='history')guard(loadHistory)();
  if(tab==='assets')renderLibrary();
  if(tab==='studio')scheduleDraw();
}

function syncSelection(origin='group', preferred){
  if(S.active)return;
  const all=S.catalog.weights.filter(visibleWeight);
  let group=$('collectionSelect').value,mid=$('modelSelect').value,d=selectedData(),wid=$('weightSelect').value;
  if(origin==='preferredModel'){
    mid=preferred;
    if(!all.some(w=>w.collection===group&&w.model_id===mid))group=all.find(w=>w.model_id===mid)?.collection||group;
  }
  const groups=[...new Set(all.map(w=>w.collection))];
  if(origin==='data'&&d&&d.dataset!=='custom'){
    const compatible=all.filter(w=>w.dataset===d.dataset&&w.temperature===d.temperature&&w.condition===d.condition);
    const domain=compatible.length?compatible:all.filter(w=>w.dataset===d.dataset);
    if(!domain.some(w=>w.collection===group)){
      const sameLayer=domain.find(w=>group.includes('GRU128')===w.collection.includes('GRU128')&&w.collection.startsWith(d.dataset==='lg'?'LG':'Panasonic'));
      group=(sameLayer||domain[0])?.collection||group;
    }
  }
  if(origin==='collection')group=preferred;
  options($('collectionSelect'),groups.map(x=>({id:x,name:x})),group);
  group=$('collectionSelect').value;
  const groupWeights=all.filter(w=>w.collection===group);
  const supported=S.catalog.models.filter(m=>groupWeights.some(w=>w.model_id===m.id));
  options($('modelSelect'),supported.map(m=>({...m,name:m.architecture||m.name})),origin==='model'?preferred:mid);
  mid=$('modelSelect').value;
  const rows=groupWeights.filter(w=>w.model_id===mid);
  if(origin==='weight')wid=preferred;
  // Explicit group/weight changes also select the corresponding test file.
  if(d?.dataset!=='custom'&&origin!=='data'){
    const chosen=origin==='weight'?rows.find(w=>w.id===wid):
      rows.find(w=>w.dataset===d?.dataset&&w.temperature===d?.temperature&&w.condition===d?.condition)||
      rows.find(w=>w.temperature===d?.temperature&&w.condition===d?.condition)||rows[0];
    if(chosen&&chosen.dataset!=='custom'){
      $('datasetGroup').value=chosen.dataset;
      const ds=S.catalog.datasets.filter(x=>x.dataset===chosen.dataset&&x.kind===$('inputKind').value);
      options($('dataSelect'),ds,ds.find(x=>x.temperature===chosen.temperature&&x.condition===chosen.condition)?.id);
      d=selectedData();
    }
  }
  const matches=d?.dataset==='custom'?rows:rows.filter(w=>w.dataset===d?.dataset&&w.temperature===d?.temperature&&w.condition===d?.condition);
  const choice=origin==='weight'?matches.find(w=>w.id===wid):matches.find(w=>w.id===wid)||matches[0];
  const names=rows.map(w=>(w.temperature?w.temperature+'℃ · ':'')+w.condition);
  options($('weightSelect'),rows.map((w,i)=>({...w,name:names[i]+(names.filter(n=>n===names[i]).length>1?' · '+({best:'最优',common533:'固定轮次'}[w.method]||w.method||'方案'):'')})),choice?.id,'先选实验分组，再选权重');
  $('weightSelect').value=choice?.id||'';
  const w=selectedWeight(),m=selectedModel();
  $('weightSelect').disabled=!rows.length;
  $('weightNote').hidden=!!w&&!w.imported&&!m?.imported;
  $('weightNote').innerHTML=!w?'此分组没有对应数据的权重，请选择其他分组。':
    (w.imported||m.imported?'<label class="trusted-box"><input id="trustedModel" type="checkbox">信任此模型 / 适配器</label>':'');
  if(d){
    $('dataNote').textContent=(d.rows||0)+' 行';
    $('flowData').textContent=d.name;
    $('warmup').value=w?.warmup??d.warmup??0;
    $('targetFactor').value=d.target_factor??1;
  }
  if(m)$('flowModel').textContent=m.architecture||m.name;
  const key=[group,m?.id,w?.id,d?.id].join('|');
  if(S.selectionKey&&S.selectionKey!==key&&S.points.length){
    clearTimeout(S.timer);S.points=[];S.summary=null;S.run=null;S.runtime={};S.cursorRow=null;S.cursorPinned=false;
    $('chartTip').style.display='none';$('resultActions').classList.add('hidden');$('chartEmpty').classList.remove('hidden');
    $('chartEmpty').querySelector('b').textContent='等待数据流入';
    S.runModel=m;if(m)resetReadout();setStatus('ready');
    $('flowOutput').textContent='等待第一条观测';
  }
  S.selectionKey=key;
  buildMappings();
  $('startBtn').disabled=!w||!d||!m;
}
function renderModels(preferred){
  syncSelection(preferred?'preferredModel':'group',preferred);
}
function renderCollections(preferred){syncSelection(preferred?'collection':'data',preferred);}
function renderWeights(preferred){syncSelection(preferred?'weight':'group',preferred);}
function weightChanged(chooseData=true){syncSelection(chooseData?'weight':'group',$('weightSelect').value);}
function renderDatasets(preferred,recommend=true){
  const old=selectedData();
  const rows=S.catalog.datasets.filter(d=>d.dataset===$('datasetGroup').value&&d.kind===$('inputKind').value);
  options($('dataSelect'),rows,preferred||rows.find(d=>d.temperature===old?.temperature&&d.condition===old?.condition)?.id);
  syncSelection('data');
}
function dataChanged(){syncSelection('data');}
function buildMappings() {
  const m=selectedModel(), d=selectedData(), w=selectedWeight();
  if(!m||!d)return;
  const cols=d.columns || [];
  $('featureMapping').replaceChildren();
  m.features.forEach((feature,i)=>{
    const label=document.createElement('label');label.textContent='特征 '+(i+1)+' · '+feature;
    const el=document.createElement('select');el.dataset.feature=feature;
    options(el,cols.map(x=>({id:x,name:x})),feature,'请选择输入列');
    label.append(el);$('featureMapping').append(label);
  });
  options($('targetColumn'),cols.map(x=>({id:x,name:x})),d.target || (cols.includes('SOC')?'SOC':''),'不提供真实值');
  options($('timeColumn'),cols.map(x=>({id:x,name:x})),d.time || (cols.includes('Step_Runtime_sec')?'Step_Runtime_sec':''),'按行生成时间');
  const paths=[...new Set([...S.catalog.datasets.map(x=>x.scaler),...S.catalog.weights.map(x=>x.scaler)].filter(Boolean))];
  options($('scalerSelect'),paths.map(x=>({id:x,name:x.replace('library/scalers/','')})),d.scaler || w?.scaler || '','不使用归一化转换');
  if($('inputKind').value==='normalized')$('scalerSelect').disabled=true;else $('scalerSelect').disabled=S.active;
  updateScoreNote();
  if(!S.active && !S.points.length)buildFeatureCharts(m.features);
  $('inputSignalNote').textContent=$('inputKind').value==='raw'?'输入文件原始数值':'已归一化数值';
}
function updateScoreNote(){
  const warmup=Number($('warmup').value);
  $('scoreNote').textContent=!$('targetColumn').value?'仅预测，不计算 RMSE 或 MAE':
    (warmup?'前'+warmup+'点积累状态，不计入误差':'从第一条观测开始评分');
}
function buildFeatureCharts(features) {
  $('featureCharts').replaceChildren();
  $('featureCharts').style.gridTemplateColumns='repeat('+Math.min(features.length,4)+',minmax(0,1fr))';
  features.forEach((feature,i)=>{
    const c=document.createElement('div');c.className='feature-chart';
    c.innerHTML='<header><span>'+esc({Voltage_V:'电压 / V',Current_A:'电流 / A',T:'温度 / ℃'}[feature]||feature)+'</span><b id="featureValue'+i+'">—</b></header><canvas id="featureCanvas'+i+'"></canvas>';
    $('featureCharts').append(c);
  });scheduleDraw();
}
function requestBody() {
  const mapping={};
  $('featureMapping').querySelectorAll('select').forEach(el=>mapping[el.dataset.feature]=el.value);
  if(Object.values(mapping).some(x=>!x))throw new Error('请为每个模型特征选择对应数据列。');
  const d=selectedData(),m=selectedModel(),w=selectedWeight();
  if(!d||!m||!w)throw new Error('请选择模型、权重和测试序列。');
  const warmup=Number($('warmup').value),factor=$('targetColumn').value?Number($('targetFactor').value):1;
  if(!Number.isInteger(warmup)||warmup<0)throw new Error('不评分点数必须为非负整数。');
  if(!Number.isFinite(factor)||factor===0)throw new Error('真实值倍率必须为有限非零数值。');
  return {python:python(),model_id:m.id,weight_id:w.id,dataset_id:d.id,mapping,
    input_kind:$('inputKind').value,scaler_path:$('scalerSelect').value,
    target_column:$('targetColumn').value,time_column:$('timeColumn').value,target_factor:factor,
    warmup,max_points:$('maxPoints').value?Number($('maxPoints').value):null,
    sample_interval:Number($('sampleInterval').value),threads:Number($('threads').value),device:$('deviceSelect').value,
    speed:speed(),format:d.format||{},trusted_model:$('trustedModel')?.checked||false};
}
function setStatus(status) {
  const labels={ready:['准备就绪','READY TO OBSERVE'],loading:['载入环境与模型','INITIALIZING'],running:['正在逐点推理','STREAMING'],finalizing:['正在保存结果','FINALIZING'],paused:['已暂停','PAUSED'],stopping:['正在停止','STOPPING'],completed:['推理完成','COMPLETE'],stopped:['已停止 · 部分结果','STOPPED'],failed:['运行失败','FAILED'],interrupted:['运行中断','INTERRUPTED']};
  const [title,sub]=labels[status]||labels.ready;
  if($('runBadge')){$('runBadge').querySelector('b').textContent=title;$('runBadge').querySelector('small').textContent=sub;}
  $('transportTitle').textContent=title;
  document.body.classList.toggle('running',['running','loading','paused','stopping','finalizing'].includes(status));
  document.body.classList.toggle('paused',status==='paused');
}
function lockControls(locked) {
  document.querySelectorAll('.config-panel select,.config-panel input,.config-panel button,#advancedBody select,#advancedBody input,#advancedBody button').forEach(el=>el.disabled=locked);
  $('startBtn').disabled=locked;$('stopBtn').disabled=!locked;$('pauseBtn').disabled=!locked;
  if(!locked)$('scalerSelect').disabled=$('inputKind').value==='normalized';
}
async function start() {
  const body=requestBody();
  if((selectedWeight().imported||selectedModel().imported)&&!body.trusted_model)throw new Error('请在模型说明中确认你信任此导入模型。');
  S.cursorRow=null;S.cursorPinned=false;S.points=[];S.offset=0;S.summary=null;S.runtime={};S.total=body.max_points?Math.min(body.max_points,selectedData().rows):selectedData().rows;
  S.latencyTotal=0;S.min=Infinity;S.max=0;S.peak=null;S.runModel=structuredClone(selectedModel());S.requestWarmup=body.warmup;S.started=Date.now();
  $('resultActions').classList.add('hidden');$('chartEmpty').classList.remove('hidden');$('chartEmpty').querySelector('b').textContent='正在载入推理环境';
  buildFeatureCharts(S.runModel.features);resetReadout();lockControls(true);setStatus('loading');showTab('studio');
  try{
    const result=await api('/api/start',body);S.run=result.id;S.active=true;S.paused=false;
    $('pauseBtn').textContent='Ⅱ 暂停';log('运行 '+result.id+'；'+selectedWeight().name);
    if(!['GRU','LSTM','BiLSTM'].includes(S.runModel.architecture))log('此模型采用截至当前的完整前缀重算，长序列计算量会增长。');
    poll(result.id);
  }catch(e){lockControls(false);setStatus('failed');throw e;}
}
function resetReadout() {
  ['lcdValue','truthValue','errorValue','pointLatency','rmseValue','maeValue','meanLatency','memoryValue','totalCompute','wallTime','minMaxTime','p95Time','peakMemory'].forEach(id=>$(id).textContent='—');
  $('pointCounter').textContent='0';$('progressBar').value=0;$('progressPercent').textContent='0%';
  $('lcdBar').style.width='0';$('lcdUnit').textContent=S.runModel.output_unit||'';
  document.querySelectorAll('.metric-unit').forEach(el=>el.textContent=S.runModel.output_unit||'');
}
async function poll(runId) {
  if(S.run!==runId)return;
  try {
    const reply=await api('/api/events?id='+encodeURIComponent(runId)+'&offset='+S.offset);
    if(S.run!==runId)return;
    $('connection').classList.remove('offline');
    S.offset=reply.offset;S.runtime=reply.runtime||S.runtime;S.total=S.runtime.total||S.total;
    for(const p of reply.points){S.points.push(p);S.latencyTotal+=p.inference_ms;S.min=Math.min(S.min,p.inference_ms);S.max=Math.max(S.max,p.inference_ms);S.peak=p.memory_peak_MiB??S.peak;}
    if(reply.points.length){$('chartEmpty').classList.add('hidden');updateReadout();scheduleDraw();}
    setStatus(S.paused&&reply.status==='running'?'paused':reply.status);
    if(reply.summary)S.summary=reply.summary;
    if(reply.more){S.timer=setTimeout(()=>poll(runId),20);return;}
    if(['completed','stopped','failed','interrupted'].includes(reply.status)){
      S.active=false;lockControls(false);S.summary=reply.summary;renderSummary();
      if(reply.failure){log(reply.failure.error,true);toast(reply.failure.error,true);$('chartEmpty').querySelector('b').textContent='运行失败，请查看诊断日志';}
      else log('运行结束：'+S.points.length+'条观测；评分'+(S.summary?.scored||0)+'点。');
      $('resultActions').classList.remove('hidden');$('savedRun').textContent='runs/'+runId;
      $('transportSubtitle').textContent='结果、配置和代码快照已保留';
      return;
    }
    $('transportSubtitle').textContent=reply.status==='loading'?'正在加载所选环境、数据与权重':'状态持续传递 · 逐点计算';
    S.timer=setTimeout(()=>poll(runId),150);
  }catch(e){
    if(S.run!==runId)return;
    $('connection').classList.add('offline');
    $('transportSubtitle').textContent='连接中断，正在重连…';
    S.timer=setTimeout(()=>poll(runId),1500);
  }
}
function updateReadout(){
  const p=S.points[S.points.length-1];if(!p)return;
  const u=unit(),display=u==='%'?Math.max(0,Math.min(100,p.prediction)):p.prediction;$('lcdValue').textContent=num(display);$('lcdUnit').textContent=u;
  $('lcdIndex').textContent='#'+(p.row+1);$('lcdState').textContent=display!==p.prediction?'原始预测 '+num(p.prediction)+'%':(p.is_scored?'正在评分':p.truth==null?'仅预测 · 不评分':'初始化 · 不评分');
  $('lcdTime').textContent=num(p.time)+' s';$('lcdBar').style.width=Math.max(0,Math.min(100,p.prediction))+'%';
  $('truthValue').textContent=p.truth==null?'未提供':num(p.truth)+u;
  $('errorValue').textContent=p.error==null?'—':(p.error>0?'+':'')+num(p.error)+' '+metricUnit();
  $('pointLatency').textContent=num(p.inference_ms,3)+' ms';
  $('pointCounter').textContent=S.points.length.toLocaleString();$('chartTime').textContent='时间 (s)';
  $('flowOutput').textContent=num(p.prediction)+u+' · 第'+(p.row+1)+'点';
  $('rmseValue').textContent=num(p.rmse);$('maeValue').textContent=num(p.mae);
  $('rmseCaption').textContent='已评分 '+p.scored+' 点';$('maeCaption').textContent=p.truth==null?'未提供真实值，仅执行推理':'按当前评分区间实时累计';
  $('meanLatency').textContent=num(S.latencyTotal/S.points.length,3);
  $('memoryValue').textContent=num(p.memory_MiB);
  $('totalCompute').textContent=num(S.latencyTotal/1000,3)+' s';
  $('wallTime').textContent=num((Date.now()-S.started)/1000,1)+' s';
  $('minMaxTime').textContent=num(S.min,3)+' / '+num(S.max,3)+' ms';
  $('peakMemory').textContent=num(S.peak)+' MiB';
  const ratio=S.total?Math.min(100,S.points.length/S.total*100):0;
  $('progressText').textContent=S.points.length.toLocaleString()+' / '+(S.total?.toLocaleString()||'—');
  $('progressPercent').textContent=num(ratio,1)+'%';$('progressBar').value=ratio;
  S.runModel.features.forEach((_,i)=>{if($('featureValue'+i))$('featureValue'+i).textContent=num(p.features[i]);});
}
function renderSummary(){
  const s=S.summary;if(!s)return;
  $('rmseValue').textContent=num(s.RMSE);$('maeValue').textContent=num(s.MAE);
  $('meanLatency').textContent=num(s.inference_mean_ms,3);$('totalCompute').textContent=num(s.inference_total_seconds,3)+' s';
  $('wallTime').textContent=num(s.replay_wall_seconds,2)+' s';
  $('minMaxTime').textContent=num(s.inference_min_ms,3)+' / '+num(s.inference_max_ms,3)+' ms';
  $('p95Time').textContent=num(s.inference_p95_ms,3)+' ms';$('peakMemory').textContent=num(s.memory_peak_MiB)+' MiB';
  $('memoryValue').textContent=num(s.memory_final_MiB);
  const last=S.points[S.points.length-1];
  $('lcdState').textContent=last&&unit()==='%'&&(last.prediction<0||last.prediction>100)?'原始预测 '+num(last.prediction)+'%':(s.status==='completed'?'已完成':'已停止');
}
async function control(body){if(S.run&&S.active)return api('/api/control',{id:S.run,...body});}
function renderLibrary(){
  if(!$('importExistingModel')){
    const label=document.createElement('label');label.textContent='登记方式';
    const select=document.createElement('select');select.id='importExistingModel';
    label.append(select);$('importModelName').parentElement.before(label);
    select.onchange=()=>{
      const m=S.catalog.models.find(x=>x.id===select.value);if(!m)return;
      $('importFeatures').value=m.features.join(',');$('importAdapter').value=m.adapter;
      $('importArchitecture').value=m.architecture||'GRU';$('importOutputFactor').value=m.output_factor;
      $('importOutputUnit').value=m.output_unit||'';
    };
    const archiveButton=document.createElement('button');archiveButton.id='archiveImportedWeight';archiveButton.className='secondary full';archiveButton.textContent='归档左侧当前选中的用户权重配置';
    $('importModelBtn').after(archiveButton);
    archiveButton.onclick=guard(async()=>{
      const w=selectedWeight();if(!w?.imported)throw new Error('请先在左侧选择一条用户导入的权重配置。内置正式配置保持只读。');
      if(!confirm('归档此配置？文件和旧登记快照会保留，可从Archive恢复。'))return;
      await api('/api/archive-weight',{id:w.id});S.catalog=await api('/api/catalog');renderModels();renderLibrary();toast('配置已归档，原文件保留。');
    });
  }
  options($('importExistingModel'),S.catalog.models,$('importExistingModel').value,'新建模型定义');
  $('libraryStats').innerHTML='<div>'+S.catalog.models.length+'<small>模型定义</small></div><div>'+S.catalog.weights.length+'<small>权重配置</small></div><div>'+S.catalog.datasets.length+'<small>数据文件</small></div>';
  const groups={};for(const w of S.catalog.weights.filter(visibleWeight))groups[w.collection]=(groups[w.collection]||0)+1;
  $('libraryTable').innerHTML='<thead><tr><th>权重分组</th><th>配置数量</th><th>文件管理</th></tr></thead><tbody>'+Object.entries(groups).map(([name,n])=>'<tr><td>'+esc(displayName(name))+'</td><td>'+n+'</td><td>SHA256去重</td></tr>').join('')+'</tbody>';
}
async function loadHistory(){
  const rows=await api('/api/history');
  $('historyList').innerHTML=rows.length?rows.map(r=>'<article class="card history-row"><div><h3>'+esc(r.id)+'</h3><p>'+esc(displayName(r.model))+' · '+esc(r.dataset_id)+' · '+esc(r.status)+'</p></div><div><span class="history-summary">RMSE '+num(r.summary?.RMSE)+' / MAE '+num(r.summary?.MAE)+'</span><button class="secondary" data-load-run="'+esc(r.id)+'">查看曲线</button><button class="secondary" data-run-report="'+esc(r.id)+'">报告 ↗</button><button class="secondary danger-btn" data-delete-run="'+esc(r.id)+'">删除</button></div></article>').join(''):'<div class="card form-card"><p>还没有运行记录。开始第一次观测后，记录会保存在这里。</p></div>';
}
async function loadRun(id){
  if(S.active)throw new Error('请先结束当前运行，再查看历史曲线。');
  clearTimeout(S.timer);S.cursorRow=null;S.cursorPinned=false;$('chartTip').style.display='none';const info=await api('/api/run?id='+encodeURIComponent(id));
  const req=info.request,w=S.catalog.weights.find(w=>w.id===req.weight_id),d=S.catalog.datasets.find(d=>d.id===req.dataset_id);
  if(w&&d){
    $('datasetGroup').value=d.dataset;$('inputKind').value=req.input_kind||d.kind;
    renderDatasets(d.id);
    syncSelection('collection',w.collection);
    syncSelection('model',w.model_id);
    syncSelection('weight',w.id);
    $('warmup').value=req.warmup??0;$('targetFactor').value=req.target_factor??1;
    $('targetColumn').value=req.target_column||'';$('timeColumn').value=req.time_column||'';updateScoreNote();
    $('scalerSelect').value=req.scaler_path||'';
    for(const el of $('featureMapping').querySelectorAll('select'))el.value=req.mapping?.[el.dataset.feature]||el.dataset.feature;
    $('maxPoints').value=req.max_points||'';
  }
  S.run=id;S.offset=0;S.points=[];S.summary=info.summary;S.runtime=info.runtime;S.runModel=info.request.model;S.requestWarmup=info.request.warmup;
  S.latencyTotal=0;S.min=Infinity;S.max=0;S.peak=null;S.total=info.runtime.total;S.started=Date.now();
  buildFeatureCharts(S.runModel.features);$('chartWindow').value='all';showTab('studio');
  poll(id);log('查看历史运行 '+id);
}
async function download(path){
  try{
    const response=await fetch('/api/download?path='+encodeURIComponent(path));
    if(!response.ok){const error=await response.json();throw new Error(error.error||'下载失败');}
    const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=path.split('/').pop();document.body.append(a);a.click();a.remove();
    toast('已下载 '+a.download);
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }catch(e){toast(e.message,true);log(e.message,true);}
}
async function upload(file){
  if(!file)throw new Error('请先选择文件。');
  const response=await fetch('/api/upload?name='+encodeURIComponent(file.name),{method:'POST',headers:{'X-Flux-Token':S.token},body:file});
  const value=await response.json();if(!response.ok)throw new Error(value.error);return value;
}
async function importData(){
  const btn=$('importDataBtn');btn.disabled=true;$('importDataResult').textContent='正在上传并检查…';
  try{
    const f=await upload($('importDataFile').files[0]);
    const format={sheet:$('importSheet').value,array_key:$('arrayKey').value,array_columns:$('arrayColumns').value};
    const p=await api('/api/preview',{python:python(),data_path:f.path,format});
    const d=await api('/api/import-data',{path:f.path,name:$('importDataName').value||f.name,kind:$('importDataKind').value,columns:p.columns,rows:p.rows,format});
    S.catalog=await api('/api/catalog');$('datasetGroup').value='custom';$('inputKind').value=d.kind;renderDatasets(d.id,false);
    const flagged=Object.entries(p.numeric??{}).filter(([,v])=>v.missing_rows>0).map(([k,v])=>k+'（'+v.missing_rows+' 条）');
    const warning=flagged.length?' 检测到空白或非数值：'+flagged.join('、')+'。推理前会检查所选列。':'';
    $('importDataResult').textContent='已登记 '+p.rows+' 行；列：'+p.columns.join(' / ')+'。'+warning;
    toast(flagged.length?'数据已导入，部分列有空白或非数值，请查看导入提示。':'数据已导入，可在左侧设置列映射。');
  }finally{btn.disabled=false;}
}
async function importModel(){
  const btn=$('importModelBtn');btn.disabled=true;$('importModelResult').textContent='正在上传模型资源…';
  try{
    const w=await upload($('importWeightFile').files[0]);
    const plugin=$('importPluginFile').files[0]?await upload($('importPluginFile').files[0]):null;
    const scaler=$('importScalerFile').files[0]?await upload($('importScalerFile').files[0]):null;
    const existing=S.catalog.models.find(x=>x.id===$('importExistingModel').value);
    const result=await api('/api/import-model',{existing_model_id:$('importExistingModel').value,name:$('importModelName').value,adapter:$('importAdapter').value,architecture:$('importArchitecture').value,
      features:existing?existing.features.join(','):$('importFeatures').value,weight_path:w.path,plugin_path:plugin?.path||existing?.plugin_path,scaler_path:scaler?.path,
      output_factor:Number($('importOutputFactor').value),output_unit:$('importOutputUnit').value,warmup:Number($('importWarmup').value)});
    S.catalog=await api('/api/catalog');renderModels(result.model.id);renderCollections('用户导入');renderWeights(result.weight.id);renderLibrary();
    $('importModelResult').textContent='已登记 '+result.model.name+'。首次运行前需确认信任导入文件。';toast('模型和权重已加入资源库。');
  }finally{btn.disabled=false;}
}
function drawCanvas(canvas, points, series, small=false){
  if(!canvas||!canvas.clientWidth)return;
  const ratio=window.devicePixelRatio||1,w=canvas.clientWidth,h=canvas.clientHeight;
  if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);}
  const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);
  const css=getComputedStyle(document.documentElement),line=css.getPropertyValue('--line').trim(),muted=css.getPropertyValue('--muted').trim();
  const pad=small?{l:3,r:3,t:8,b:15}:{l:62,r:24,t:28,b:42},pw=w-pad.l-pad.r,ph=h-pad.t-pad.b;
  if(pw<=0||ph<=0)return;
  let low=Infinity,high=-Infinity;
  for(const p of points)for(const s of series){const v=s.value(p);if(v!=null&&Number.isFinite(v)){low=Math.min(low,v);high=Math.max(high,v);}}
  const empty=!Number.isFinite(low);
  if(empty){low=0;high=100;}
  let span=high-low;if(span<1e-8)span=Math.max(Math.abs(high)*.05,1);
  if(!empty){low-=span*.12;high+=span*.12;}
  const t0=points.length?points[0].time:0,t1=points.length>1?points[points.length-1].time:t0+60;
  const xx=t=>pad.l+(t-t0)/Math.max(t1-t0,1e-9)*pw;
  const yy=v=>pad.t+(high-v)/(high-low)*ph;
  ctx.lineWidth=1;ctx.strokeStyle=line;ctx.fillStyle=muted;ctx.font=(small?'10':'11')+'px Consolas';ctx.textAlign='right';
  for(let i=0;i<=(small?2:4);i++){const y=pad.t+ph*i/(small?2:4);ctx.beginPath();ctx.moveTo(pad.l,y);ctx.lineTo(w-pad.r,y);ctx.stroke();if(!small)ctx.fillText(num(high-(high-low)*i/4,1),pad.l-14,y+3);}
  if(!small){
    ctx.textAlign='left';ctx.fillStyle=getComputedStyle(document.documentElement).getPropertyValue('--text').trim();
    ctx.fillText(unit()==='%'?'SOC (%)':(unit()||'预测值'),pad.l,14);
    ctx.fillStyle=muted;
    const ticks=pw<420?3:4;
    for(let i=0;i<=ticks;i++){
      const t=t0+(t1-t0)*i/ticks;
      ctx.textAlign=i===0?'left':(i===ticks?'right':'center');
      ctx.fillText(num(t,Math.abs(t1-t0)<4?1:0),xx(t),h-20);
    }
    const warmup=S.requestWarmup ?? Number($('warmup').value);
    const init=points.filter(p=>p.row<warmup);
    if(init.length){ctx.fillStyle=css.getPropertyValue('--accent-soft').trim();const end=xx(init[init.length-1].time);ctx.fillRect(pad.l,pad.t,Math.max(end-pad.l,1),ph);ctx.fillStyle=muted;if(end-pad.l>50){ctx.textAlign='left';ctx.fillText('初始化',pad.l+6,pad.t+13);}}
  }
  // Min/max envelope per pixel keeps short spikes visible without changing saved values.
  const compress=(pts,s)=>{
    if(pts.length<=pw*3)return pts;
    const buckets=new Map();
    for(const p of pts){const v=s.value(p);if(v==null)continue;const pixel=Math.floor(xx(p.time));let b=buckets.get(pixel);if(!b){b={first:p,last:p,min:p,max:p};buckets.set(pixel,b);}b.last=p;if(v<s.value(b.min))b.min=p;if(v>s.value(b.max))b.max=p;}
    return [...buckets.values()].flatMap(b=>[...new Set([b.first,b.min,b.max,b.last])].sort((a,c)=>a.row-c.row));
  };
  for(const s of series){
    ctx.strokeStyle=s.color;ctx.lineWidth=small?1.4:1.7;ctx.lineJoin='round';ctx.beginPath();let begun=false;
    for(const p of compress(points,s)){const v=s.value(p);if(v==null||!Number.isFinite(v)){begun=false;continue;}const x=xx(p.time),y=yy(v);if(!begun){ctx.moveTo(x,y);begun=true;}else ctx.lineTo(x,y);}
    ctx.stroke();
    const last=points[points.length-1];if(last&&s.value(last)!=null){ctx.beginPath();ctx.fillStyle=s.color;ctx.arc(xx(last.time),yy(s.value(last)),small?2:3,0,Math.PI*2);ctx.fill();}
  }
  canvas._chart={points,xx,yy,pad,w,h,t0,t1};
  if(!small&&S.cursorRow!=null){
    const p=points.find(p=>p.row===S.cursorRow);
    if(p){
      const cx=xx(p.time);
      ctx.save();ctx.strokeStyle=muted;ctx.lineWidth=1;ctx.setLineDash([4,4]);
      ctx.beginPath();ctx.moveTo(cx,pad.t);ctx.lineTo(cx,pad.t+ph);ctx.stroke();ctx.setLineDash([]);
      for(const s of series){const v=s.value(p);if(v==null)continue;ctx.beginPath();ctx.fillStyle=s.color;ctx.arc(cx,yy(v),4,0,Math.PI*2);ctx.fill();}
      ctx.restore();
    }
  }
}
function visiblePoints(){const n=$('chartWindow').value;return n==='all'?S.points:S.points.slice(-Number(n));}
function draw(){
  const css=getComputedStyle(document.documentElement),accent=css.getPropertyValue('--accent').trim(),orange=css.getPropertyValue('--orange').trim(),pts=visiblePoints();
  drawCanvas($('mainChart'),pts,[{value:p=>p.truth,color:orange},{value:p=>p.prediction,color:accent}]);
  const features=S.runModel?.features||selectedModel()?.features||[];
  features.forEach((_,i)=>drawCanvas($('featureCanvas'+i),pts,[{value:p=>p.features?.[i],color:[accent,'#9a8b60','#6993a1','#9976a0'][i%4]}],true));
  drawCanvas($('errorChart'),pts,[{value:p=>p.error,color:orange}],true);
}
function scheduleDraw(){if(!S.frame){S.frame=true;requestAnimationFrame(()=>{S.frame=false;draw();});}}
function bind(){
  document.body.classList.add('compact-studio');
  const feedback=$('toast');document.querySelector('.breadcrumb').after(feedback);
  feedback.setAttribute('aria-live','polite');feedback.setAttribute('aria-atomic','true');
  $('chartTime').textContent='时间 (s)';
  $('modelSelect').parentElement.before($('collectionSelect').parentElement);
  document.querySelectorAll('.section-label>span:first-child').forEach(el=>{el.textContent=el.textContent.replace('01 /','01 ·').replace('02 /','02 ·');});
  const advanced=document.createElement('dialog');advanced.id='advancedDialog';
  advanced.innerHTML='<div class="modal-head"><h2>数据映射与运行环境</h2><button class="icon-btn" id="closeAdvanced">×</button></div><div id="advancedBody"></div>';
  document.body.append(advanced);
  const button=document.createElement('button');button.className='secondary full';button.id='openAdvanced';button.textContent='数据映射 / Python环境 ⚙';
  document.querySelector('.config-panel').append(button);
  for(const d of [...document.querySelectorAll('.config-panel>details')]){d.open=true;d.querySelector('summary').style.display='none';$('advancedBody').append(d);}
  const envLabel=$('envSelect').parentElement;$('advancedBody').prepend(envLabel);envLabel.after($('scanEnvs'));
  button.onclick=()=>$('advancedDialog').showModal();$('closeAdvanced').onclick=()=>$('advancedDialog').close();
  const results=document.createElement('dialog');results.id='resultsDialog';
  results.innerHTML='<div class="modal-head"><h2>结果导出与运行诊断</h2><button class="icon-btn" id="closeResults">×</button></div>';
  document.body.append(results);results.append($('resultActions'),document.querySelector('.event-card'));
  const resultButton=document.createElement('button');resultButton.className='secondary';resultButton.id='openResults';resultButton.textContent='结果 / 日志';
  $('themeToggle').before(resultButton);resultButton.onclick=()=>$('resultsDialog').showModal();$('closeResults').onclick=()=>results.close();
  document.querySelector('.readout-foot').textContent='仪表显示0–100% · 原值与误差完整保留';
  document.querySelectorAll('.metric-unit').forEach(el=>el.textContent='%');
  const cleanText=document.createTreeWalker($('guidePage'),NodeFilter.SHOW_TEXT);
  while(cleanText.nextNode())cleanText.currentNode.textContent=displayName(cleanText.currentNode.textContent);
  const residual=document.createElement('div');residual.className='residual-chart';residual.innerHTML='<span>逐点误差</span><canvas id="errorChart" aria-label="当前观测区间预测误差"></canvas>';
  document.querySelector('.readout-stats').before(residual);
  document.querySelector('.page-heading').remove();
  document.querySelectorAll('.section-label').forEach(el=>{if(el.textContent.includes('03 /'))el.remove();});
  document.querySelectorAll('.nav').forEach(b=>b.onclick=()=>showTab(b.dataset.tab));
  $('goImport').onclick=()=>showTab('assets');
  $('modelSelect').onchange=()=>{syncSelection('model',$('modelSelect').value);};
  $('collectionSelect').onchange=()=>syncSelection('collection',$('collectionSelect').value);
  $('weightSelect').onchange=()=>weightChanged();
  $('datasetGroup').onchange=()=>renderDatasets();
  $('inputKind').onchange=()=>renderDatasets();
  $('dataSelect').onchange=()=>dataChanged();
  $('warmup').oninput=updateScoreNote;
  $('targetColumn').onchange=updateScoreNote;
  $('envSelect').onchange=()=>{$('pythonPath').value=$('envSelect').value;$('probeResult').textContent='';};
  $('startBtn').onclick=guard(start);
  $('pauseBtn').onclick=guard(async()=>{S.paused=!S.paused;await control({paused:S.paused});$('pauseBtn').textContent=S.paused?'▶ 继续':'Ⅱ 暂停';setStatus(S.paused?'paused':'running');log(S.paused?'已暂停；隐藏状态保留。':'继续当前序列。');});
  $('stopBtn').onclick=guard(async()=>{await control({stop:true,paused:false});setStatus('stopping');log('已请求停止，保存已完成的部分结果。');});
  $('speedRange').oninput=guard(async()=>{$('speedLabel').textContent=speed()==='max'?'最大':speed()+'×';await control({speed:speed()});});
  $('themeToggle').onclick=()=>{document.documentElement.dataset.theme=document.documentElement.dataset.theme==='dark'?'light':'dark';scheduleDraw();};
  $('chartWindow').onchange=()=>{S.cursorRow=null;S.cursorPinned=false;$('chartTip').style.display='none';scheduleDraw();};
  window.addEventListener('resize',scheduleDraw);
  $('saveChart').onclick=()=>{const a=document.createElement('a');a.download='FluxScope_'+(S.run||'chart')+'.png';a.href=$('mainChart').toDataURL('image/png');a.click();toast('曲线已下载');};
  $('scanEnvs').onclick=guard(async()=>{const r=await api('/api/envs');options($('envSelect'),r.envs.map(x=>({id:x.path,name:x.name})),python());toast('已扫描 '+r.envs.length+' 个Python环境。');});
  $('probeBtn').onclick=guard(async()=>{const b=$('probeBtn');b.disabled=true;$('probeResult').textContent='正在检测依赖与硬件…';try{const p=await api('/api/probe',{python:python()});$('probeResult').textContent='Python '+p.version+' · CUDA '+(p.cuda?'可用':'不可用')+' · '+Object.entries(p.packages).map(([k,v])=>k+': '+v).join(' / ');}finally{b.disabled=false;}});
  $('previewBtn').onclick=guard(async()=>{const b=$('previewBtn');b.disabled=true;try{const d=selectedData();const p=await api('/api/preview',{python:python(),data_path:d.path,format:d.format||{}});$('statsContent').innerHTML='<p>'+p.rows+' 行 · '+p.columns.length+' 列</p><div class="table-scroll"><table><tr>'+p.columns.map(c=>'<th>'+esc(c)+'</th>').join('')+'</tr>'+p.sample.map(r=>'<tr>'+p.columns.map(c=>'<td>'+esc(r[c])+'</td>').join('')+'</tr>').join('')+'</table></div><pre>'+esc(JSON.stringify(p.numeric,null,2))+'</pre>';$('statsDialog').showModal();}finally{b.disabled=false;}});
  $('detailsToggle').onclick=()=>{$('statsContent').innerHTML='<table>'+Object.entries(S.summary||{status:'暂无完整统计，请先运行',received:S.points.length}).map(([k,v])=>'<tr><td>'+esc(k)+'</td><td>'+esc(displayName(typeof v==='object'?JSON.stringify(v):v))+'</td></tr>').join('')+'</table>';$('statsDialog').showModal();};
  $('closeStats').onclick=()=>$('statsDialog').close();
  $('importDataBtn').onclick=guard(importData);$('importModelBtn').onclick=guard(importModel);
  $('refreshHistory').onclick=guard(loadHistory);
  $('historyList').onclick=guard(async e=>{
    if(e.target.dataset.deleteRun){
      const id=e.target.dataset.deleteRun;
      if(!confirm('删除这次运行记录？可从Archive/deleted_runs恢复。'))return;
      await api('/api/delete-run',{id});
      if(S.run===id){
        clearTimeout(S.timer);S.run=null;S.points=[];S.summary=null;S.cursorRow=null;S.cursorPinned=false;
        $('chartTip').style.display='none';$('resultActions').classList.add('hidden');
        if(S.runModel)resetReadout();setStatus('ready');$('chartEmpty').classList.remove('hidden');
        $('chartEmpty').querySelector('b').textContent='等待数据流入';scheduleDraw();
      }
      await loadHistory();toast('已删除');
    }
    if(e.target.dataset.loadRun)await loadRun(e.target.dataset.loadRun);
    if(e.target.dataset.runReport)download('runs/'+e.target.dataset.runReport+'/report.html');
  });
  $('downloadCsv').onclick=()=>download('runs/'+S.run+'/predictions.csv');
  $('downloadSummary').onclick=()=>download('runs/'+S.run+'/summary.json');
  $('downloadReport').onclick=()=>download('runs/'+S.run+'/report.html');
  $('exportPackage').onclick=guard(async()=>{const b=$('exportPackage');b.disabled=true;b.textContent='正在打包…';try{const r=await api('/api/package',{});download(r.path);toast('压缩包已生成：'+num(r.bytes/1024/1024)+' MiB');}finally{b.disabled=false;b.textContent='打包分享 ↗';}});
  $('mainChart').onpointermove=e=>{
    if(S.cursorPinned)return;
    const c=$('mainChart')._chart;if(!c?.points.length)return;
    const rect=$('mainChart').getBoundingClientRect();const t=c.t0+(e.clientX-rect.left-c.pad.l)/(c.w-c.pad.l-c.pad.r)*(c.t1-c.t0);
    let lo=0,hi=c.points.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(c.points[mid].time<t)lo=mid+1;else hi=mid;}
    if(lo>0&&Math.abs(c.points[lo-1].time-t)<Math.abs(c.points[lo].time-t))lo--;
    const p=c.points[lo],tip=$('chartTip');S.cursorRow=p.row;scheduleDraw();
    tip.textContent=num(p.time)+' s\n预测 '+num(p.prediction)+unit()+'\n真实 '+(p.truth==null?'—':num(p.truth)+unit());
    tip.style.display='block';tip.style.left=Math.max(5,Math.min(e.clientX-rect.left+15,rect.width-160))+'px';tip.style.top=Math.max(5,e.clientY-rect.top-40)+'px';
  };
  $('mainChart').onclick=e=>{S.cursorPinned=!S.cursorPinned;if(!S.cursorPinned)$('mainChart').onpointermove(e);};
  $('mainChart').onpointerleave=()=>{if(!S.cursorPinned){$('chartTip').style.display='none';S.cursorRow=null;scheduleDraw();}};
  $('mainChart').addEventListener('keydown',e=>{if(e.key==='Escape'){S.cursorPinned=false;S.cursorRow=null;$('chartTip').style.display='none';scheduleDraw();}});
  $('mainChart').tabIndex=0;
}
async function boot(){
  bind();
  const r=await api('/api/bootstrap');S.token=r.token;S.catalog=r.catalog;
  $('version').textContent='v'+r.version;$('footerPath').textContent=r.root;
  options($('envSelect'),r.envs.map(x=>({id:x.path,name:x.name})),r.settings.python||r.envs.find(x=>x.current)?.path);
  $('pythonPath').value=$('envSelect').value;
  const preferred=S.catalog.models.find(x=>x.architecture==='GRU'&&x.features.length===3)?.id;
  renderModels(preferred);
  $('collectionSelect').value='Panasonic · final8';renderWeights();
  renderDatasets('first/-10/UDDS/raw',true);weightChanged(false);
  $('assetCount').textContent=S.catalog.weights.length+' 套配置';renderLibrary();scheduleDraw();
  log('本地观测台就绪。当前资源：'+S.catalog.models.length+'种模型 / '+S.catalog.weights.length+'项权重配置 / '+S.catalog.datasets.length+'份数据。');
}
guard(boot)();
