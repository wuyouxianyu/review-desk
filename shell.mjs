const $=s=>document.querySelector(s);
const valid=x=>/^[a-z0-9][\w-]{0,63}$/i.test(x||'');
const link=(box,name,url)=>{const a=document.createElement('a');a.href=url;a.textContent=name;box.append(a);return a};
const path=location.pathname,hash=location.hash.slice(1),ai=hash.startsWith('!ai'),group=path==='/projects'?0:ai?1:path==='/tasks'?3:path==='/integrations'?4:path==='/insights'?5:path==='/knowledge'?6:path==='/graph'?7:2;
const head=$('header'),status=head.querySelector('#status');head.replaceChildren();head.className='shell';
link(head,'阅 / Review Desk', '/projects').className='wordmark';
const menu=document.createElement('div');menu.className='menu';head.append(menu);
const tag=document.createElement('span');tag.id='context';head.append(tag);if(status)head.append(status);
export function context(p){
 p=valid(p)?p:'';if(p)sessionStorage.setItem('desk-project',p);
 tag.textContent=p?'项目 · '+p:'本机 · 3.3.0-beta.1';menu.replaceChildren();
 const urls=['/projects'+(p?'#'+p:''),'/#!ai'+(p?'/'+p:''),'/' +(p?'?project='+p:''),'/tasks'+(p?'?project='+p:''),'/integrations','/insights'+(p?'?project='+p:''),'/knowledge?project='+(p||'work'),'/graph?project='+(p||'work')];
 ['项目总览','AI 工作区','审核档案','任务与交付','外部接入','成本与效率','项目知识库','任务编排'].forEach((s,i)=>{const a=link(menu,s,urls[i]);if(i===group)a.setAttribute('aria-current','page')});
}
const q=new URLSearchParams(location.search).get('project');
context(group>=6?q||'work':group===5?q:ai?hash.split('/')[1]||'work':group===3||group===4?q||sessionStorage.getItem('desk-project'):hash.split('/')[0]||q);
