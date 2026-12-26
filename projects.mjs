import {controls} from './delivery-ui.mjs';
import {context} from './shell.mjs';
import {dashboard} from './dashboard.mjs';
const $=id=>document.getElementById(id),put=(id,t)=>$(id).textContent=t;
const [wanted,revision]=location.hash.slice(1).split('/');let project=wanted||'work',plan,serial=0;
const el=(tag,text,parent)=>{const e=document.createElement(tag);e.textContent=text;parent.append(e);return e};
const link=(t,href,parent)=>{const a=el('a',t,parent);a.href=href;return a};
async function call(action,data={}){const r=await fetch('/internal/tasks',{method:'POST',headers:{'X-Review-Desk':'1','Content-Type':'application/json'},body:JSON.stringify({action,project,...data})});const v=await r.json();if(!r.ok)throw Error(v.error);return v}
const fail=e=>put('status',e.message);
const states={running:'运行中',stopping:'停止中',finished:'待核验',stopped:'已停止',timeout:'超时',failed:'失败',interrupted:'中断',limit:'超出限制'};
async function preview(source){
 const n=++serial;$('plan').hidden=true;plan=null;put('status','');
 const data=await call('scope',{source});if(n!==serial)return;plan=data;
 const redo=plan.kind==='rework';put('label',(redo?'增量返工':'方案派工')+' · '+source);put('summary',plan.lines.length?'本次仅处理 '+plan.lines.length+' 项':plan.excluded.length?'暂无可派发项，仍有待定事项':'无需派发');
 put('contract',plan.prompt+'\n\n'+plan.criteria);put('skip','已通过、不重做：'+(plan.passed.join('、')||'无')+'　｜　未纳入：'+(plan.excluded.join('、')||'无'));
 $('start').textContent=redo?'确认返工范围 →':'确认派工范围 →';$('launch').hidden=!plan.lines.length;$('plan').hidden=false;$('plan').scrollIntoView({block:'nearest'});
}
async function init(){
 let b=await call('board');if(!wanted&&b.projects.length){project=b.projects[0];b=await call('board')}
 controls(project,call);context(project);await dashboard(project,b);
 for(const k of new Set([project,...b.projects]))$('projects').add(new Option(k,k));$('projects').onchange=()=>location.href='/projects#'+$('projects').value;
 $('ai').href='/#!ai/'+project;put('counts',`${b.turns} 组问答 · ${b.rounds.length} 轮审核 · ${b.jobs.length} 次任务`);
 link('进入知识库 · 版本与摘要 →','/knowledge?project='+project,$('files'));
 for(const f of b.files)el('p',f.name+' · '+new Date(f.updated).toLocaleDateString(),$('files'));if(!b.files.length)el('p','暂无资料',$('files'));
 for(const r of b.rounds){const card=el('div','',$('rounds'));const check=b.jobs.some(j=>j.review&&'job-'+j.id===r.revision);link((check?'验收':'方案')+' · '+r.title,'/#'+project+'/'+r.revision,card);el('p',`${r.revision} · ${r.selected}/${r.total} · ${r.submitted?'已提交':'待审核'}`,card);if(r.submitted)el('button',check?'查看返工范围':'生成派工单',card).onclick=()=>{location.hash=project+'/'+r.revision;if(revision===r.revision)preview(revision).catch(fail)};el('hr','',card)}
 if(!b.rounds.length)put('rounds','还没有方案，先去审核档案打开示例或从 AI 工作区生成。');
 for(const j of b.jobs){const card=el('div','',$('jobs'));link(`${new Date(j.start).toLocaleString()} · ${j.review?'已转验收':states[j.state]} · ${j.id.slice(0,8)}`,'/tasks#'+j.id,card);el('p','来源：'+(j.source||'独立任务')+(j.parent?' · 上游 '+j.parent.slice(0,8):''),card);if(j.issues.length){const d=el('details','',card);el('summary','问题清单 · '+j.issues.length,d);for(const x of j.issues)el('p',x,d)}if(j.review)link('查看验收 →','/#'+project+'/job-'+j.id,card);el('hr','',card)}
 if(!b.jobs.length)put('jobs','暂无任务。审核提交后可在上方生成派工单。');
 const settings=await call('list');for(const e of settings.engines)$('engine').add(new Option(({demo:'本机模拟',codex:'Codex 只读',claude:'Claude 文本'})[e],e));
 $('engine').onchange=()=>$('root').replaceChildren(...($('engine').value==='demo'?[new Option('模拟环境','demo')]:settings.roots.map(p=>new Option(p,p))));$('engine').onchange();
 if(revision)await preview(revision);
}
$('refresh').onclick=()=>location.reload();window.onhashchange=()=>location.reload();
$('start').onclick=async()=>{
 const engine=$('engine').value,root=$('root').value,timeout=Number($('timeout').value);
 if(!plan||!confirm(`${project} / ${plan.source} · ${engine} · ${root} · ${timeout}s\n${plan.prompt}\n${plan.criteria}\n${engine==='demo'?'仅模拟，不实际修改工程。':'外部分析可能上传资料并产生费用。'}\n只授权本次任务？`))return;
 $('start').disabled=true;try{const {id}=await call('start',{source:plan.source,prompt:plan.prompt,criteria:plan.criteria,engine,root,timeout,confirmed:true});location.href='/tasks#'+id}catch(e){fail(e);$('start').disabled=false}
};init().catch(fail);
