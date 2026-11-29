/* Static Pages adapter: real computation runs in a Web Worker on this device. */
(()=>{
 'use strict';
 const nativeFetch=window.fetch.bind(window),base=new URL('.',location.href);
 const uploads=new Map(),jobs=new Map();let catalog,active=null;
 const token='browser-session',id=()=>new Date().toISOString().replace(/[-:.TZ]/g,'')+'_'+Math.random().toString(36).slice(2,8);
 const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8'}});
 const db=new Promise((resolve,reject)=>{
   const req=indexedDB.open('FluxScope-browser',1);
   req.onupgradeneeded=()=>req.result.createObjectStore('runs',{keyPath:'id'});
   req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
 });
 async function persisted(action,key,value){
   const database=await db;return new Promise((resolve,reject)=>{
     const tx=database.transaction('runs',action==='get'||action==='all'?'readonly':'readwrite'),store=tx.objectStore('runs');
     const req=action==='get'?store.get(key):action==='all'?store.getAll():action==='put'?store.put(value):store.delete(key);
     req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
   });
 }
 async function initialize(){
   if(catalog)return catalog;
   const response=await nativeFetch(new URL('catalog.json',base));if(!response.ok)throw Error('无法加载网页资源目录');
   catalog=await response.json();return catalog;
 }
 async function asset(path){
   if(uploads.has(path))return uploads.get(path).text;
   const response=await nativeFetch(new URL(path,base));if(!response.ok)throw Error('资源不存在：'+path);
   return response.text();
 }
 function numericCell(value){
   if(typeof value==='number')return Number.isFinite(value)?value:NaN;
   if(typeof value!=='string'||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(value.trim()))return NaN;
   const n=Number(value);
   return Number.isFinite(n)?n:NaN;
 }
 function parse(text,name='data.csv'){
   if(/\.jsonl$|\.ndjson$/i.test(name))return text.trim().split(/\r?\n/).filter(Boolean).map(l=>JSON.parse(l));
   if(/\.json$/i.test(name)){
     let v=JSON.parse(text);if(Array.isArray(v?.data))v=v.data;
     if(Array.isArray(v))return v;
     const keys=Object.keys(v??{}), n=v?.[keys[0]]?.length;
     if(!keys.length||keys.some(k=>!Array.isArray(v[k])||v[k].length!==n))throw Error('JSON列必须是等长数组');
     return Array.from({length:n},(_,i)=>Object.fromEntries(keys.map(k=>[k,v[k][i]])));
   }
   const delimiter=name.endsWith('.tsv')?'\t':(text.split(/\r?\n/,1)[0].includes(';')?';':',');
   const records=[];let row=[],cell='',quoted=false;
   for(let i=0;i<text.length;i++){
     const c=text[i];
     if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
     else if(c===delimiter&&!quoted){row.push(cell);cell='';}
     else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.length>1||row.some(v=>v.trim()))records.push(row);row=[];cell='';}
     else cell+=c;
   }
   if(quoted)throw Error('CSV引号未闭合');
   if(cell.trim()||row.length){row.push(cell);records.push(row);}
   const headers=(records.shift()||[]).map(s=>s.replace(/^\uFEFF/,'').trim());
   if(!headers.length||new Set(headers).size!==headers.length)throw Error('表头为空或重复');
   return records.map((r,i)=>{if(r.length!==headers.length)throw Error('第'+(i+2)+'行列数与表头不一致');return Object.fromEntries(headers.map((h,j)=>[h,r[j].trim()]));});
 }
 async function table(path){
   if(!/\.(csv|tsv|txt|json|jsonl|ndjson)$/i.test(path))throw Error('在线版支持CSV、TSV、JSON/JSONL；Excel/Parquet等请使用本地版');
   const rows=parse(await asset(path),path);if(!rows.length)throw Error('数据为空');
   const invalid=rows.findIndex(row=>!row||typeof row!=='object'||Array.isArray(row));
   if(invalid>=0)throw Error('第'+(invalid+1)+'条数据不是有效的数据记录');
   return rows;
 }
 async function getJob(runId){
   const j=jobs.get(runId)||await persisted('get',runId);
   if(!j)throw Error('运行记录不存在');return j;
 }
 function csv(job){
   const headers=['row','time','prediction','truth','error','is_scored','inference_ms'];
   return '\uFEFF'+headers.join(',')+'\n'+job.points.map(p=>headers.map(k=>p[k]??'').join(',')).join('\n');
 }
 async function route(path,options){
   await initialize();const u=new URL(path,location.href),body=options?.body?JSON.parse(options.body):{};
   if(u.pathname.endsWith('/api/upload')){
     const name=u.searchParams.get('name')||'upload.csv',file=options.body;
     const key='library/imported/'+id()+'/'+name;
     uploads.set(key,{text:await file.text(),name});return json({path:key,name});
   }
   const action=u.pathname.slice(u.pathname.indexOf('/api/'));
   if(action==='/api/bootstrap')return json({token,version:catalog.version,catalog,
     envs:[{path:'browser',name:'浏览器 CPU · 无需Python',current:true}],settings:{python:'browser'},root:'GitHub Pages · 浏览器本地计算'});
   if(action==='/api/catalog')return json(catalog);
   if(action==='/api/envs')return json({envs:[{path:'browser',name:'浏览器 CPU',current:true}]});
   if(action==='/api/probe')return json({python:'browser',version:'浏览器模式',cuda:false,packages:{GRU:'内置JavaScript / Web Worker'}});
   if(action==='/api/preview'){
     const rows=await table(body.data_path),keys=new Set(),numeric=Object.create(null);
     for(const row of rows)for(const key of Object.keys(row))keys.add(key);
     const columns=[...keys];
     for(const c of columns){const a=rows.map(r=>r[c]).map(numericCell).filter(Number.isFinite);
       numeric[c]={numeric_rows:a.length,missing_rows:rows.length-a.length,min:a.length?a.reduce((x,y)=>Math.min(x,y),Infinity):null,max:a.length?a.reduce((x,y)=>Math.max(x,y),-Infinity):null};}
     return json({rows:rows.length,columns,sample:rows.slice(0,6),numeric});
   }
   if(action==='/api/import-data'){
     const d={id:'custom/'+id(),name:body.name,dataset:'custom',temperature:'',condition:'',kind:body.kind,path:body.path,
       columns:body.columns,rows:body.rows,target:body.columns.includes('SOC')?'SOC':'',target_factor:body.columns.includes('SOC')?100:1,
       time:body.columns.includes('Step_Runtime_sec')?'Step_Runtime_sec':'',imported:true,warmup:0};
     catalog.datasets.push(d);return json(d);
   }
   if(action==='/api/import-model'){
     if(body.adapter!=='builtin'||body.architecture!=='GRU')throw Error('在线版接收FluxScope格式GRU；PyTorch/ONNX/Python适配器使用本地版');
     const value=JSON.parse(await asset(body.weight_path));
     if(value.format!=='fluxscope.gru.fp32.v1')throw Error('请选择export_browser_model.py导出的.flux.json文件，不能直接运行.pt文件');
     const m={id:'custom_'+id(),name:body.name||'导入GRU',architecture:'GRU',adapter:'builtin',
       features:value.features,output_factor:value.output_factor,output_unit:value.output_unit,imported:true};
     const scalerPath='library/imported/'+id()+'/scaler.json';
     if(value.scaler)uploads.set(scalerPath,{text:JSON.stringify(value.scaler)});
     const w={id:'weight_'+id(),model_id:m.id,name:'导入权重',collection:'用户导入',path:body.weight_path,dataset:'custom',
       temperature:'',condition:'',warmup:value.warmup||0,scaler:body.scaler_path||(value.scaler?scalerPath:null),imported:true};
     catalog.models.push(m);catalog.weights.push(w);return json({model:m,weight:w});
   }
   if(action==='/api/archive-weight'){catalog.weights=catalog.weights.filter(w=>w.id!==body.id);return json({files_preserved:true});}
   if(action==='/api/start'){
     if(active)throw Error('请先结束当前运行');
     const m=catalog.models.find(m=>m.id===body.model_id),w=catalog.weights.find(w=>w.id===body.weight_id),d=catalog.datasets.find(d=>d.id===body.dataset_id);
     if(!m||!w||!d||m.id!==w.model_id)throw Error('模型、权重和数据不兼容');
     if((m.imported||w.imported)&&!body.trusted_model)throw Error('请确认信任导入模型');
     const model=JSON.parse(await asset(w.path)),data=await table(d.path);
     const scaler=body.input_kind==='raw'&&body.scaler_path?JSON.parse(await asset(body.scaler_path)):null;
     const runId='RUN_'+id(),job={id:runId,status:'loading',points:[],runtime:{},summary:null,request:{...body,model:m},control:{speed:body.speed,paused:false,stop:false}};
     jobs.set(runId,job);active=runId;
     const worker=new Worker(new URL('gru-worker.js',base));job.worker=worker;
     worker.onmessage=e=>{
       const msg=e.data;
       if(msg.type==='runtime'){job.runtime=msg.runtime;job.status='running';}
       if(msg.type==='points')job.points.push(...msg.points);
       if(msg.type==='summary'){job.summary=msg.summary;job.status=msg.summary.status;finish();}
       if(msg.type==='error'){job.failure={error:msg.error};job.status='failed';finish();}
     };
     worker.onerror=e=>{job.failure={error:e.message||'浏览器推理线程失败'};job.status='failed';finish();};
     function finish(){active=null;worker.terminate();delete job.worker;persisted('put',null,job).catch(()=>{});}
     worker.postMessage({type:'start',request:{...body,data,model,scaler}});
     return json({id:runId,status:'loading'});
   }
   if(action==='/api/events'){
     const j=await getJob(u.searchParams.get('id')),offset=Number(u.searchParams.get('offset')||0),points=j.points.slice(offset,offset+2048);
     return json({points,offset:offset+points.length,more:offset+points.length<j.points.length,status:j.status,
       runtime:j.runtime,summary:j.summary,failure:j.failure});
   }
   if(action==='/api/control'){
     const j=await getJob(body.id);Object.assign(j.control,body);
     if(j.worker)j.worker.postMessage({type:'control',control:body});
     j.status=body.paused?'paused':'running';return json(j.control);
   }
   if(action==='/api/run')return json(await getJob(u.searchParams.get('id')));
   if(action==='/api/history'){
     const saved=await persisted('all');const combined=new Map(saved.map(j=>[j.id,j]));for(const [k,j] of jobs)combined.set(k,j);
     return json([...combined.values()].filter(j=>j.id.startsWith('RUN_')).sort((a,b)=>b.id.localeCompare(a.id)).map(j=>({id:j.id,status:j.status,summary:j.summary,model:j.request.model.name,dataset_id:j.request.dataset_id})));
   }
   if(action==='/api/delete-run'){
     if(active===body.id)throw Error('请先停止推理');
     const job=await getJob(body.id);
     const trash=await persisted('get','trash')||{id:'trash',records:[]};
     trash.records.push(job);await persisted('put',null,trash);jobs.delete(body.id);await persisted('delete',body.id);
     return json({deleted:body.id,recoverable:true,archive:'浏览器IndexedDB回收记录'});
   }
   if(action==='/api/download'){
     const p=u.searchParams.get('path'),runId=p.split('/')[1],j=await getJob(runId),name=p.split('/').pop();
     if(name==='predictions.csv')return new Response(csv(j),{headers:{'Content-Type':'text/csv'}});
     if(name==='summary.json')return json(j.summary);
     return new Response('<!doctype html><meta charset="utf-8"><title>FluxScope browser report</title><h1>FluxScope · 浏览器推理</h1><pre>'+JSON.stringify(j.summary,null,2).replace(/&/g,'&amp;').replace(/</g,'&lt;')+'</pre>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
   }
   if(action==='/api/package')throw Error('在线版无需打包；请从GitHub Releases下载本地版');
   return json({error:'在线版不支持此本地接口'},400);
 }
 window.fetch=async(input,options={})=>{
   const url=typeof input==='string'?input:input.url;
   if(url.startsWith('/api/')){
     try{
       if(url.startsWith('/api/upload')){await initialize();const name=new URL(url,location.href).searchParams.get('name');const key='library/imported/'+id()+'/'+name;
         uploads.set(key,{text:await options.body.text(),name});return json({path:key,name});}
       return await route(url,options);
     }catch(error){return json({error:error.message},400);}
   }
   return nativeFetch(input,options);
 };
 document.addEventListener('DOMContentLoaded',()=>{
   const badge=document.querySelector('.connection');badge.innerHTML='<i></i> 浏览器推理';badge.title='GRU在当前浏览器计算，无Python后台';
   const download=document.getElementById('exportPackage');download.textContent='下载本地版';
   download.onclick=()=>window.open('https://github.com/jimjury/FluxScope/releases/latest','_blank','noopener');
   const card=document.createElement('p');card.className='hint';card.textContent='在线版：CSV/JSON数据与FluxScope GRU。Conda、Python适配器和完整模型库请下载本地版。';
   document.getElementById('assetsPage').prepend(card);
   const adapter=document.getElementById('importAdapter');for(const o of adapter.options)o.disabled=o.value!=='builtin';
   const architecture=document.getElementById('importArchitecture');for(const o of architecture.options)o.disabled=o.value!=='GRU';
   document.getElementById('importWeightFile').accept='.json';
   document.getElementById('importDataFile').accept='.csv,.tsv,.txt,.json,.jsonl,.ndjson';
   for(const id of ['importPluginFile','pythonPath','deviceSelect','threads']){document.getElementById(id).disabled=true;document.getElementById(id).parentElement.hidden=true;}
   document.getElementById('scanEnvs').hidden=true;
   document.getElementById('probeBtn').hidden=true;
   document.getElementById('envSelect').parentElement.firstChild.textContent='运行位置';
   document.getElementById('inputKind').title='随附序列为原始数据；已归一化模式用于用户导入数据';
   initialize().then(c=>{
     if(!c.weights.length){
       document.getElementById('chartEmpty').querySelector('b').textContent='导入数据和GRU模型后开始';
       card.textContent='此公开版不预装实验资产。请导入自己的CSV/JSON和.flux.json模型；文件只在当前浏览器处理。';
     }
   });
 });
})();
