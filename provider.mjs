// Never surface upstream bodies, transport exceptions or arbitrary event metadata.
export function problem(message,status=400){throw Object.assign(Error(message),{safe:true,status})}
export function failure(e){
  return e.safe?e.message:e.name==='TimeoutError'?'网络请求超时':e instanceof SyntaxError?'响应格式异常，请核对协议':'网络连接失败，请检查地址和证书';
}
async function readLimited(response,limit){
  let raw='';
  for await(const part of response.body.pipeThrough(new TextDecoderStream())){
    raw+=part;if(raw.length>limit)problem('响应过大');
  }
  return raw;
}
function classify(status,body){
  const error=body?.error??body;
  const code=String(error?.code||error?.type||'').toLowerCase();
  const msg=String(error?.message??(typeof error==='string'?error:'' )).slice(0,2048);
  const fixed={401:'认证失败，请检查密钥',403:'权限不足，请检查模型授权',429:'限流或额度不足'};
  if(fixed[status])return fixed[status];
  if(status>=500)return '上游服务异常';
  if(/^(invalid_api_key|authentication_error)$/.test(code))return fixed[401];
  if(/^(permission_denied|insufficient_permissions)$/.test(code))return fixed[403];
  if(/^(rate_limit_exceeded|insufficient_quota)$/.test(code))return fixed[429];
  if(/^(model_not_found|unknown_model|model_not_exist)$/.test(code)||/\bmodel\b.{0,150}(not found|does not exist)|unknown model|模型.{0,80}不存在/i.test(msg))return '模型不存在或不可见，请核对模型 ID 和授权';
  if(/^(route_not_found|endpoint_not_found|path_not_found)$/.test(code)||/^(cannot (post|get) \/|no route matched|(?:route|endpoint) not found)/i.test(msg))return '路由不存在，请核对基础地址与接口路径';
  if(status===404)return '原因不确定：可能是模型、权限或路由，请核对 ID 和地址';
  return '请求未成功，请检查参数或服务状态';
}
async function check(response){
  if(response.ok)return;
  const status=response.status;
  let body;
  try{const raw=await readLimited(response,32768);try{body=JSON.parse(raw)}catch{body=raw}}catch{}
  problem(`HTTP ${status} · `+(status<400?'已阻止重定向':classify(status,body)));
}
export async function listModels(base,key){
  const response=await fetch(base+'/models',{redirect:'manual',signal:AbortSignal.timeout(15000),headers:key?{Authorization:'Bearer '+key}:{}});
  await check(response);
  const body=JSON.parse(await readLimited(response,2000000));
  if(body?.error)problem(classify(200,body));
  const rows=body?.data??body?.models??body;
  if(!Array.isArray(rows))problem('无法解析列表，请手填模型 ID');
  const ids=rows.map(x=>typeof x==='string'?x:x?.id).filter(validModel);
  if(key&&ids.some(x=>x.includes(key)))problem('列表含敏感信息，已阻断');
  return [...new Set(ids)];
}
export const validModel=s=>typeof s==='string'&&/^[^\s\p{Cc}\p{Cf}]{1,256}$/u.test(s);
export const endpoint=(base,protocol)=>base+(protocol==='chat'?'/chat/completions':'/responses');
export async function complete(profile,key,messages,signal,emit,meter){
  const chat=profile.protocol==='chat';
  const body={model:profile.model,stream:true,...(chat?{messages,stream_options:{include_usage:true}}:{input:messages,store:false})};
  if(meter?.outputCap!=null)body[chat?'max_completion_tokens':'max_output_tokens']=meter.outputCap;
  const response=await fetch(profile.endpoint,{method:'POST',signal,redirect:'manual',
    headers:{'Content-Type':'application/json',...(key?{Authorization:'Bearer '+key}:{})},body:JSON.stringify(body)});
  await check(response);
  let text='',sent=0,done=false,usage=null,size=0,truncated=false;
  function append(delta){
    if(typeof delta!=='string')problem('响应文本类型异常');
    text+=delta;
    // Hold back a possible key prefix even when split across SSE events.
    if(key&&text.includes(key,Math.max(0,text.length-delta.length-key.length)))problem('响应含敏感信息，已阻断');
    let end=text.length;
    if(key)for(let i=Math.min(key.length-1,end);i>0;i--)if(text.endsWith(key.slice(0,i))){end-=i;break}
    if(end>sent){emit(text.slice(sent,end));sent=end}
  }
  function consume(data,stream){
    if(data==='[DONE]'&&chat){done=true;return}
    const event=JSON.parse(data);
    const r=event.response||event;
    if(r.usage){
      const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
      usage={input:count(r.usage.input_tokens??r.usage.prompt_tokens),output:count(r.usage.output_tokens??r.usage.completion_tokens),total:count(r.usage.total_tokens)};
      meter?.onUsage(usage);
    }
    if(event.error||event.response?.error||['error','response.failed'].includes(event.type))problem(classify(200,event.response||event));
    if(event.type==='response.incomplete')problem('模型响应截断');
    if(chat){
      const c=event.choices?.[0];
      // Chat SSE sends the usage chunk *after* a length stop. Drain it before reporting failure.
      if(c?.finish_reason&&c.finish_reason!=='stop')truncated=true;
      if(truncated)return;
      append((stream?c?.delta:c?.message)?.content??'');
      if(!stream)done=true;
    }else if(event.type==='response.output_text.delta')append(event.delta);
    else if(!stream||event.type==='response.completed'){
      if(r.status&&r.status!=='completed')problem('Responses 输出未完成');
      if(!text)append(r.output_text??r.output?.flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text).join('')??'');
      done=true;
    }
  }
  const stream=response.headers.get('content-type')?.includes('text/event-stream');
  let buffer='';
  for await(const chunk of response.body.pipeThrough(new TextDecoderStream('utf-8',{fatal:true}))){
    if((size+=chunk.length)>4000000)problem('输出过大，请缩短任务');
    buffer+=chunk;
    if(!stream)continue;
    const frames=buffer.split(/\r?\n\r?\n/);buffer=frames.pop();
    for(const frame of frames){
      const data=frame.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trimStart()).join('\n');
      if(data)consume(data,true);
      if(done)break;
    }
    if(done)break;
  }
  if(!stream)consume(buffer,false);
  if(truncated)problem('生成未正常结束，请缩短材料或检查模型限制');
  if(!done||!text.trim())problem('没有收到完整文本或结束事件，请核对协议及流式支持');
  if(sent<text.length)emit(text.slice(sent));
  return {text,usage};
}
