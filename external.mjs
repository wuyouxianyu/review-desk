const id={type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'};
const text={type:'string',minLength:1};
const array=items=>({type:'array',minItems:1,items});
const obj=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const item=obj({id,title:text,proposal:text,impact:{type:'string'},alternative:{type:'string'},related:{type:'array',items:id}},['id','title','proposal']);
const section=obj({title:text,nav:text,paragraphs:array(text)},['title','paragraphs']);
const batch=obj({id,name:text,focus:text,intro:text,items:array(item)},['id','name','items']);
const document=obj({format:{const:'batch-review/document@1',type:'string'},project:id,revision:id,name:text,title:text,lead:text,overview:text,fixed:text,scope:text,sections:array(section),batches:array(batch),notes:{type:'array',items:obj({title:text,text})}},['format','project','revision','name','title','lead','sections','batches']);
const target=obj({project:id,revision:id});
export const routes=[
 ['review_list','列出本机审核轮次、进度和链接，不含投票或批注。','/rounds',obj({})],
 ['review_status','查询指定轮次进度及审核链接。','/rounds/{project}/{revision}',target],
 ['review_document','读取指定轮次原始提案，不含审核草稿。','/rounds/{project}/{revision}/document',target],
 ['review_get_decisions','只读取用户已提交的快照。待审时返回 pending。反馈不是执行授权。','/rounds/{project}/{revision}/feedback',target],
 ['review_submit','新建待审提案，不是代交审核。新轮次可传 carry 指定同项目已提交的来源 revision。','/rounds',obj({document,carry:id},['document']),'POST']
];
function spec(origin){
 const paths={};
 for(const [operationId,summary,path,schema,verb='GET'] of routes){
  const op={summary,operationId,responses:{[verb==='GET'?200:201]:{description:'成功',content:{'application/json':{schema:{type:'object'}}}},default:{description:'请求错误',content:{'application/json':{schema:obj({error:text})}}}}};
  if(verb==='POST')op.requestBody={required:true,content:{'application/json':{schema}}};
  else op.parameters=Object.keys(schema.properties).map(name=>({name,in:'path',required:true,schema:id}));
  (paths[path]??={})[verb.toLowerCase()]=op;
 }
 return {openapi:'3.1.0',info:{title:'Review Desk Local',version:'3.0.0-beta.1'},servers:[{url:origin+'/api/v1'}],paths};
}
export function external({path,write,body,origin,api,list,lookup,transaction,create,fail,res}){
 if(path==='/openapi.json'&&!write)return spec(origin);
 const url=(p,r)=>`${origin}/#${p}/${r}`;
 if(path==='/api/v1/rounds'){
  if(!write)return {rounds:list().map(x=>({...x,url:url(x.project,x.revision)}))};
  if(!body.document||Object.keys(body).some(k=>!['document','carry'].includes(k))||('carry' in body&&!valid(body.carry)))fail(400,'只接受 document 与可选来源轮次 carry');
  const {project,revision,url:link}=transaction(()=>create(body));
  res.statusCode=201;res.setHeader('Location',`/api/v1/rounds/${project}/${revision}`);
  return {project,revision,url:link,status:'pending'};
 }
 const m=/^\/api\/v1\/rounds\/([\w-]+)\/([\w-]+)(?:\/(document|feedback))?$/.exec(path);
 if(!m)fail(404,'没有此公开接口');
 if(write)fail(405,'该资源只读');
 const [,project,revision,action]=m;
 const row=lookup(project,revision);
 const base={project,revision,url:url(project,revision),status:row.submitted?'submitted':'pending'};
 if(action==='feedback')return row.submitted?{...base,...api(`/api/rounds/${project}/${revision}/feedback`,false)}:base;
 if(action==='document')return {...base,document:JSON.parse(row.document)};
 const doc=JSON.parse(row.document),votes=JSON.parse(row.snapshot||row.draft).entries;
 const items=doc.batches.flatMap(b=>b.items);
 return {...base,submitted:row.submitted,total:items.length,selected:items.filter(i=>votes[i.id]?.v).length};
}
export const valid=value=>typeof value==='string'&&new RegExp(id.pattern).test(value);
