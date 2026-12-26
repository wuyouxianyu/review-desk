function elapsed(start,end){
 const ms=end-Date.parse(start);
 return Number.isFinite(ms)&&ms>=0?ms:null;
}

function allKept(document,snapshot){
 const items=JSON.parse(document).batches.flatMap(batch=>batch.items);
 const votes=JSON.parse(snapshot)?.entries;
 return items.length>0&&items.every(item=>votes?.[item.id]?.v==='keep');
}

export function efficiency(db,project=null,now=Date.now()){
 const summary={total:0,running:0,finished:0,failed:0,avgMs:null,totalMs:0,firstReviewed:0,firstPassed:0,reworks:0,retries:0,accepted:0,waiting:0};
 const rows=[];
 let samples=0;
 const query=db.prepare(`
  SELECT j.id, json_extract(j.record,'$.project') AS project,
         json_extract(j.record,'$.engine') AS engine, json_extract(j.record,'$.state') AS state,
         json_extract(j.record,'$.start') AS start, json_extract(j.record,'$.end') AS end,
         json_extract(j.record,'$.kind') AS kind, json_extract(j.record,'$.parent') AS parent,
         r.created, r.submitted, r.document, r.snapshot
  FROM jobs j LEFT JOIN rounds r ON r.project=json_extract(j.record,'$.project')
    AND r.revision='job-'||j.id AND json_extract(j.record,'$.review') IS NOT NULL
  WHERE ? IS NULL OR json_extract(j.record,'$.project')=?
  ORDER BY start DESC,j.id`);
 for(const job of query.iterate(project,project)){
  const {id,project,engine,state,start,end,created,submitted}=job;
  const running=state==='running'||state==='stopping';
  // recover() 写入的是重启时间，并非进程结束时间。
  const ms=state==='interrupted'?null:elapsed(start,running?now:Date.parse(end));
  const review=created!==null,rework=job.kind==='rework',retry=Boolean(job.parent);
  const accepted=submitted===null?null:allKept(job.document,job.snapshot);
  const waitMs=review?elapsed(created,submitted===null?now:Date.parse(submitted)):null;
  rows.push({id,project,engine,state,start,end,ms,review,rework,retry,accepted,waitMs});
  if(running)summary.running++;
  else{
   if(state==='finished')summary.finished++;
   else summary.failed++;
   if(ms!==null){summary.totalMs+=ms;samples++}
  }
  if(rework)summary.reworks++;
  if(retry)summary.retries++;
  if(review&&submitted===null)summary.waiting++;
  if(accepted)summary.accepted++;
  if(!rework&&!retry&&submitted!==null){
   summary.firstReviewed++;
   if(accepted)summary.firstPassed++;
  }
 }
 summary.total=rows.length;
 if(samples)summary.avgMs=Math.round(summary.totalMs/samples);
 return {summary,rows};
}
