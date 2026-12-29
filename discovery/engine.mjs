import {readFileSync} from 'node:fs';
import {join} from 'node:path';

// Isolated branch preview only. Unavailable or outdated snapshots contribute nothing.
export function appendBoardPreview(base,feed,q,loc,now=Date.now()){
 const age=now-Date.parse(feed?.time);
 if(!Number.isFinite(age)||age<0||age>86400000||!Array.isArray(feed.jobs))return base;
 const today=new Date(now).toISOString().slice(0,10);
 const incoming=select(feed.jobs,q,loc).filter(j=>j.postedDateIso<=today&&(!j.closingDate||j.closingDate>=today));
 const ids=new Set(),urls=new Set(),extra=[];
 function remember(j){
  const url=new URL(j.applyUrl);
  const bt=url.hostname==='jobs.bt.com';
  const ng=url.hostname==='jobs.dayforcehcm.com'&&url.pathname.toLowerCase().includes('/ngbailey/');
  if(!bt&&!ng)return false;
  const key=bt?'bt:':'ng:';
  const post=url.pathname.match(bt?/\/(\d+)-en_GB\/?$/i:/\/jobs\/(\d+)\/?$/i)?.[1];
  const link=post?key+post:url.origin+url.pathname;
  const duplicate=urls.has(link)||(j.reqId&&ids.has(key+j.reqId));
  urls.add(link);if(j.reqId)ids.add(key+j.reqId);
  return !duplicate;
 }
 for(const j of base)try{remember(j)}catch{}
 for(const j of incoming)if(remember(j))extra.push(j);
 return base.concat(extra);
}
function previewRows(base,q,loc){
 if(process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_GIT_COMMIT_REF!=='preview/uk-board-audit')return base;
 try{
  const feed=JSON.parse(readFileSync(join(process.cwd(),'discovery','preview-boards.json'),'utf8'));
  return appendBoardPreview(base,feed,q,loc);
 }catch{return base}
}
import registry from './registry.mjs';
import {additive,relevant,identity} from './matching.mjs';
import {createHash} from 'node:crypto';
export const hash=s=>createHash('sha256').update(s).digest('hex').slice(0,24);
export const domains=['myworkdayjobs.com','myworkdaysite.com','oraclecloud.com','successfactors.com','successfactors.eu','taleo.net','icims.com','eightfold.ai','avature.net','dayforcehcm.com','dayforce.com','csod.com','phenompeople.com','phenom.com','pageuppeople.com','jobtrain.co.uk'];
const hosts=new Set(registry.map(b=>b.host));
export function valid(u){return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&(hosts.has(u.hostname)||domains.some(d=>u.hostname.endsWith('.'+d)))}
const clean=x=>String(x||'').replace(/<[^>]+>/g,' ').replace(/&amp;/gi,'&').replace(/&nbsp;/gi,' ').replace(/&#39;/g,"'").replace(/\s+/g,' ').trim();
const uk=x=>!/\b(ontario|kentucky|massachusetts|new hampshire|united states|canada|australia|london on|india|singapore)\b/i.test(x)&&/\b(united kingdom|great britain|UK|GBR?|england|wales|scotland|northern ireland|london|bristol|manchester|edinburgh|leeds|belfast|glasgow|birmingham|cardiff|cambridge|nottingham|coventry|liverpool|aberdeen|reading|portsmouth|newcastle|leicester|milton keynes|oxford|sheffield|bournemouth|exeter|southampton|bracknell|glasgow|swindon|ipswich|guildford|basingstoke|cheltenham|derby|norwich|brighton|warrington|slough|surrey|plymouth|yorkshire|hertfordshire|hampshire)\b/i.test(x.replace(/[-_,]+/g,' '));
const delay=n=>new Promise(r=>setTimeout(r,n));
const cache=new Map(),locks=new Map();
export async function read(raw,body,signal){
 const u=new URL(raw);
 if(!valid(u))throw Error('Unsupported portal');
 const key=hash(raw+JSON.stringify(body)),old=cache.get(key);
 if(old?.until>Date.now())return old.value;
 const host=u.host;
 const work=(locks.get(host)||Promise.resolve()).catch(()=>{}).then(async()=>{
  signal.throwIfAborted();
  if(cache.get(key)?.until>Date.now())return cache.get(key).value;
  for(let i=0;i<2;i++){
   await delay(160+i*900);signal.throwIfAborted();
   const res=await fetch(u,{signal:AbortSignal.any([signal,AbortSignal.timeout(5200)]),redirect:'manual',method:body?'POST':'GET',headers:{'accept':'application/json,text/html,application/xml','content-type':'application/json','accept-language':'en-GB'},body:body?JSON.stringify(body):undefined});
   if([429,502,503,504].includes(res.status)&&!i){await res.body?.cancel();const n=Number(res.headers.get('retry-after'));if(n>5)throw Error('Rate limit');if(n>0)await delay(n*1000);continue}
   if(!res.ok)throw Error('HTTP '+res.status);
   const reader=res.body.getReader(),parts=[];let size=0;
   while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>8000000){await reader.cancel();throw Error('Large page')}parts.push(value)}
   const value=Buffer.concat(parts).toString();
   if(size<400000){if(cache.size>=280)cache.delete(cache.keys().next().value);cache.set(key,{value,until:Date.now()+600000})}
   return value;
  }
 });
 locks.set(host,work);try{return await work}finally{if(locks.get(host)===work)locks.delete(host)}
}
const iso=x=>x&&Number.isFinite(Date.parse(x))?new Date(x).toISOString().slice(0,10):undefined;
function job(b,title,location,applyUrl,info={}){
 if(!title||!applyUrl||!location||!uk(location))return;
 const u=new URL(applyUrl,'https://'+b.host);
 if(!valid(u)||u.pathname==='/'||(!u.pathname.includes('/')&&!u.search))return;
 const closingDate=iso(info.end),postedDateIso=iso(info.date);
 if(closingDate&&closingDate<new Date().toISOString().slice(0,10))return;
 return {title:clean(title),company:b.company,location:clean(location),applyUrl:u.href,reqId:info.id?String(info.id):undefined,id:'expanded-'+hash(u.href),tier:b.tier||'top_uk',ats:['workday','oracle','icims'].includes(b.kind)?b.kind:b.kind==='sitemap'?'successfactors':'playwright',platformName:b.kind,postedDateIso,postedDate:postedDateIso||'Date unlisted',closingDate,salary:clean(info.salary),snippet:clean(info.text).slice(0,900),fetchMethod:'direct_json',discovery:true};
}
export async function detail(b,url,signal){
 const html=await read(url,null,signal);
 let blockFallback=false;
 for(const match of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/ig)){
  let root;try{root=JSON.parse(match[1].replace(/[\r\n\t]/g,' '))}catch{continue}
  for(const j of [].concat(root).flatMap(node=>node?.['@graph']||[node])){
   if(![].concat(j?.['@type']).includes('JobPosting'))continue;
   const countries=[].concat(j.jobLocation||[]).flatMap(l=>l?.address||l).map(a=>a?.addressCountry?.name||a?.addressCountry).filter(Boolean);
   if(iso(j.validThrough)<new Date().toISOString().slice(0,10)||
      (countries.length&&!countries.some(c=>/^(GBR?|UK|United Kingdom|Great Britain)$/i.test(c))))blockFallback=true;
   const locations=[].concat(j.jobLocation||[],j.applicantLocationRequirements||[]).filter(Boolean).flatMap(l=>l.address||l).filter(Boolean).map(a=>[a.addressLocality,a.addressRegion,a.addressCountry?.name||a.addressCountry,a.name].filter(Boolean).join(', '));
   const place=locations.find(uk);if(!place)continue;
   const sal=j.baseSalary?.value;
   const row=job({...b,company:clean(j.hiringOrganization?.name)||b.company},j.title,place+(j.jobLocationType==='TELECOMMUTE'?' · Remote':''),url,{id:j.identifier?.value,text:j.description,date:j.datePosted,end:j.validThrough,salary:sal?[j.baseSalary.currency,sal.minValue||sal.value||Number(sal)||'',sal.maxValue,sal.unitText].filter(Boolean).join(' '):''});
   if(row)return row;
  }
 }
 // A structured posting may omit the town. Never override expiry or a foreign country.
 if(blockFallback||new URL(url).hostname!==b.host)return;
 if(['careers.abagri.com','jobs.barrattcareers.co.uk'].includes(b.host)&&/^\/vacancies\/\d+\//i.test(new URL(url).pathname)){
  const meta=html.match(/<meta\b[^>]*\bproperty=["']og:title["'][^>]*>/i)?.[0];
  const title=clean(meta?.match(/\bcontent=(["'])(.*?)\1/i)?.[2]||html.match(/<title[^>]*>([^<]+)/i)?.[1]);
  const m=title.match(/^(.+) in (.+?)\s+(?:\||-)\s*/i);
  const heading=clean(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]);
  const body=clean(html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' '));
  if(/vacancy (?:is |has )?(?:closed|expired)|no longer accepting applications/i.test(body))return;
  const role=heading||m?.[1];
  const place=m?.[2]||body.match(/All Locations\s*:?\s*(.+?)\s+(?:All Locations|Position|Advertising Salary|Type\b)/i)?.[1];
  if(!role||!place)return;
  const end=body.slice(body.indexOf(heading||role),body.indexOf(heading||role)+230).match(/Closing Date\s*:?\s*(\d{1,2} [a-z]{3,9} \d{4})/i)?.[1];
  if(!uk(place)&&!/^(?:Peterborough|Cambridgeshire|Stamford|Newport|Chester|Warrington|Leicestershire|Warwick|Preston|York|Northampton|Bury St Edmunds|Lincoln|Nottinghamshire|Chelmsford|Watford|Maidstone|Newcastle upon Tyne)$/i.test(place))return;
  return job(b,role,uk(place)?place:place+', United Kingdom',url,{end});
 }
}
export async function page(b,q,state,signal){
 const {host,site,kind}=b,root='https://'+host,offset=state.offset||0,rows=[];
 let data,total,limit=20;
 const json=async (url,payload)=>JSON.parse(await read(url,payload,signal));
 if(kind==='workday'){
  const tenant=host.split('.')[0];
  const d=await json(root+'/wday/cxs/'+tenant+'/'+site+'/jobs',{appliedFacets:state.gb?{locationCountry:[state.gb]}:{},limit,offset,searchText:q});
  data=d.jobPostings;total=d.total;
  const gb=d.facets?.find(f=>f.facetParameter==='locationCountry')?.values?.find(v=>v.descriptor==='United Kingdom');
  if(!state.gb&&gb?.id&&d.total>limit)return {rows,next:{gb:gb.id,offset:0}};
  for(const x of data){
   if(!x.externalPath?.startsWith('/job/')||x.canApply===false)continue;
   const city=x.externalPath.split('/')[2].replace(/-/g,' ');
   const loc=uk(x.locationsText||'')?x.locationsText:uk(city)?city:state.gb?'United Kingdom':'';
   const base=/^(southernwater|riotinto)$/.test(tenant)?'https://wd3.myworkdaysite.com/en-US/recruiting/'+tenant:root+'/en-US';
   rows.push(job(b,x.title,loc,base+'/'+site+x.externalPath,{date:x.postedOn?.match(/^\d{4}-/)?x.postedOn:undefined,end:x.endDate}));
  }
 }else if(kind==='oracle'){
  limit=25;
  const d=(await json(root+'/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;siteNumber='+site+',limit=25,offset='+offset+',keyword='+encodeURIComponent((q||'United Kingdom').replace(/[;,]/g,' ')))).items[0];
  data=d.requisitionList;total=d.TotalJobsCount;
  for(const x of data){
   if(!x.Id||x.IsExpired===true)continue;
   const loc=[[x.PrimaryLocation,x.PrimaryLocationCountry],...(x.secondaryLocations||[]).map(l=>[l.Name||l.LocationName,l.CountryCode])].find(([name,c])=>c?/^(GBR?|United Kingdom|UK)$/i.test(c):uk(name||''));
   if(loc)rows.push(job(b,x.Title,[...loc].filter(Boolean).join(', '),root+'/hcmUI/CandidateExperience/en/sites/'+site+'/job/'+encodeURIComponent(x.Id),{date:x.PostedDate||x.ExternalPostedStartDate,end:x.ExternalPostedEndDate||x.PostingEndDate,text:x.ShortDescriptionStr,id:x.Id}));
  }
 }else if(kind==='eightfold'){
  const v2=host==='portal.careers.hsbc.com';
  const d=await json(root+(v2?'/api/apply/v2/jobs?':'/api/pcsx/search?')+new URLSearchParams({domain:site,query:q,location:'United Kingdom',num:String(limit),start:String(offset)}));
  data=(v2?d:d.data).positions;
  for(const x of data)rows.push(job(b,x.name,[x.location,...(x.locations||[])].find(x=>x&&uk(String(x))),x.positionUrl||x.canonicalPositionUrl||(x.id?root+'/careers/job/'+x.id:''),{id:x.id,text:x.department,date:x.postedTs?new Date(x.postedTs*1000):null}));
 }else if(kind==='phenom'){
  const d=await json(root+'/widgets',{lang:'en_global',country:'global',deviceType:'desktop',pageName:'search-results',ddoKey:'refineSearch',from:offset,size:limit,jobs:true,counts:false,all_fields:['category','country','state','city','type'],siteType:'external',global:true,keywords:q,selected_fields:{country:['United Kingdom']},locationData:{}});
  data=d.refineSearch.data.jobs;
  for(const x of data)rows.push(job(b,x.title,x.cityStateCountry||x.location||x.country,x.applyUrl||(x.jobSeqNo?root+'/global/en/job/'+x.jobSeqNo:''),{date:x.postedDate,id:x.jobSeqNo,text:x.descriptionTeaser}));
 }else return walk(b,q,state,signal);
 const stamp=hash(JSON.stringify(data.map(x=>x.Id||x.externalPath||x.id||x.jobSeqNo||x.title)));
 if(state.stamps?.includes(stamp))return {rows:[]};
 const more=data.length&&(total!=null?offset+data.length<Number(total):data.length>=limit);
 return {rows:rows.filter(Boolean),next:more?{offset:offset+data.length,gb:state.gb,stamps:[...(state.stamps||[]),stamp]}:undefined};
}

async function walk(b,q,state,signal){
 const root='https://'+b.host,start=root+b.site;
 const queue=state.queue||[start],seen=new Set(state.seen||[]),rows=[];
 let links=state.links||[],budget=5;
 while((queue.length||links.length)&&budget-->0){
  if(links.length){
   const url=links.shift();try{const j=await detail(b,url,signal);if(j)rows.push(j)}catch(e){if(signal.aborted)throw e}
   continue;
  }
  const url=queue.shift();if(seen.has(url))continue;
  const html=await read(url,null,signal),stamp=hash(html);
  if(seen.has(stamp))continue;
  seen.add(url);seen.add(stamp);
  const nested=/<sitemapindex/i.test(html);
  for(const m of html.matchAll(/<loc[^>]*>([^<]+)<\/loc>|<a\b([^>]*?)href=["']([^"']+)["']([^>]*)>([\s\S]{0,500}?)<\/a>/gi)){
   let u;try{u=new URL(clean(m[1]||m[3]),url)}catch{continue}
   // AB Agri publishes legacy ATS links in the public employer sitemap.
   if(b.host==='careers.abagri.com'&&u.hostname==='abagriweb.itssystems.co.uk'&&u.pathname.startsWith('/vacancies/')&&/^https?:$/.test(u.protocol)){
    u.hostname=b.host;u.protocol='https:';
   }
   if(!valid(u)||u.host!==b.host||seen.has(u.href))continue;
   if(nested||/rel=["']next|aria-label=["']next|^\s*next\b/i.test((m[5]||'')+(m[2]||'')+(m[4]||''))){queue.push(u.href);continue}
   if(!/job|vacanc|offer\/|position|opportunit|career|requisition|apply|opening/i.test(u.pathname+u.search))continue;
   let hint;try{hint=decodeURI(u.pathname).replace(/[-_/]/g,' ')+' '+clean(m[5])}catch{continue}
   if(q&&!relevant({title:hint},q)&&!/\d{4,}/.test(hint.split(' ').at(-1)))continue;
   if(q&&!relevant({title:hint},q)&&/[a-z]{4,} [a-z]{4,} [a-z]{4,}/i.test(hint))continue;
   links.push(u.href);seen.add(u.href);
  }
  if(/icims/.test(b.kind)&&/class=["']iCIMS_Paging/i.test(html)&&links.length){const next=new URL(url);next.searchParams.set('pr',String(Number(next.searchParams.get('pr')||0)+1));queue.push(next.href)}
 }
 return {rows,next:queue.length||links.length?{queue,links,seen:[...seen]}:undefined};
}
export function board(raw,company){
 const u=new URL(raw);if(!valid(u))return;
 const host=u.hostname,path=u.pathname;let m;
 const known=registry.find(b=>b.host===host&&!['workday','oracle'].includes(b.kind));
 if(known)return known;
 if(host.endsWith('.myworkdayjobs.com')&&(m=path.match(/\/([\w.-]+)\/job\//)))return {kind:'workday',company,host,site:m[1]};
 if(host.endsWith('.myworkdaysite.com')&&(m=path.match(/\/recruiting\/([\w-]+)\/([\w-]+)\/job\//)))return {kind:'workday',company,host:m[1]+'.'+host.split('.')[0]+'.myworkdayjobs.com',site:m[2]};
 if(host.endsWith('.oraclecloud.com')&&(m=path.match(/\/sites\/([\w-]+)\/job\//)))return {kind:'oracle',company,host,site:m[1]};
 if(host.endsWith('.icims.com'))return {kind:'icims',company,host,site:'/jobs/search?ss=1&in_iframe=1'};
 const kind=host.includes('taleo.')?'taleo':host.includes('dayforce')?'dayforce':host.includes('csod.')?'cornerstone':host.includes('avature.')?'avature':host.includes('eightfold.')?'eightfold-html':host.includes('phenom')?'phenom-html':host.includes('successfactors')?'successfactors':'enterprise';
 const site=kind==='taleo'?path.replace(/jobdetail\.ftl.*/i,'jobsearch.ftl'):kind==='dayforce'?path.split(/\/jobs?\//i)[0]:kind==='avature'?path.replace(/jobdetail\/.*/i,'SearchJobs'):'/sitemap.xml';
 return {kind,company,host,site,tenant:host.split('.')[0],portal:path.split('/').slice(1,3).join('/')};
}
export async function boolean(q,signal,offset=0){
 const token=process.env.BRAVE_SEARCH_API_KEY;
 if(!token||!q)return {rows:[],boards:[],enabled:false};
 const rows=[],boards=[];
 const query='('+domains.map(d=>'site:'+d).join(' OR ')+') "'+q.replace(/["()]/g,' ')+'" ("United Kingdom" OR "UK" OR "London")';
 const response=await fetch('https://api.search.brave.com/res/v1/web/search?'+new URLSearchParams({q:query,country:'GB',count:'20',offset:String(offset)}),{headers:{'X-Subscription-Token':token},signal:AbortSignal.any([signal,AbortSignal.timeout(6500)])});
 if(!response.ok)throw Error('Search provider unavailable');
 const data=await response.json();
 for(const item of data.web?.results||[]){
  try{
   const b=board(item.url,'');if(!b)continue;
   const j=await detail(b,item.url,signal);if(!j?.company)continue;
   rows.push(j);boards.push({...b,company:j.company});
  }catch{if(signal.aborted)throw Error('Provider budget')}
 }
 return {enabled:true,rows,boards,next:data.query?.more_results_available&&offset<9?offset+1:undefined};
}
export async function pool(items,n,fn){
 let i=0;
 await Promise.all(Array.from({length:n},async()=>{while(i<items.length){const index=i++;await fn(items[index],index)}}));
}
export const boardKey=b=>[b.kind,b.host,b.site].join('|');
export function select(rows,q,location){
 return rows.filter(j=>relevant(j,q)&&(!j.closingDate||j.closingDate>=new Date().toISOString().slice(0,10))&&(!location||/^(UK|United Kingdom|GBR)$/i.test(location)||j.location.toLowerCase().includes(location.toLowerCase())||/\bremote\b/i.test(j.location)));
}
const memory=new Map();
let snapshot,expires=0;
export async function archive(){
 if(expires>Date.now())return snapshot||{};
 expires=Date.now()+60000;
 try{
  const r=await fetch('https://raw.githubusercontent.com/mihardik9/uk-job-crawler-/vacancy-index/index.json',{signal:AbortSignal.timeout(5500)});
  if(r.ok)snapshot=await r.json();
 }catch{}
 return snapshot||{};
}
export async function discover(query,location,part){
 const key=hash(JSON.stringify([query,location,part]));
 if(memory.get(key)?.until>Date.now())return memory.get(key).promise;
 const promise=batch(query,location,part);
 if(memory.size>120)memory.delete(memory.keys().next().value);
 memory.set(key,{until:Date.now()+900000,promise});
 try{return await promise}catch(e){memory.delete(key);throw e}
}
async function batch(q,loc,part){
 const signal=AbortSignal.timeout(23500),failed=[],rows=[],sources=[],pending=[];
 const index=await archive();
 const all=[...new Map([...registry,...(index.boards||[])].map(b=>[boardKey(b),b])).values()];
 const width=32,chunk=all.slice(part*width,(part+1)*width);
 if(part===0){
  rows.push(...select(index.jobs||[],q,loc));
  if(process.env.BRAVE_SEARCH_API_KEY)try{const result=await boolean(q,signal);rows.push(...result.rows)}catch{failed.push('Boolean provider')}
 }
 // Give detail-only boards a chance to finish alongside the faster JSON feeds.
 const priority=b=>['careers.abagri.com','jobsearch.baesystems.com','jobs.barrattcareers.co.uk','careers.jdplc.com'].includes(b.host)?0:1;
 chunk.sort((a,b)=>priority(a)-priority(b));
 await pool(chunk,6,async b=>{
  let state={},n=0;
  try{
   do{
    if(signal.aborted)break;
    const result=await page(b,q,state,signal);
    rows.push(...result.rows);state=result.next;n++;
   }while(state&&n<3);
   if(n)sources.push(b.company);
  }catch{failed.push(b.company)}
  if(state)pending.push(b.company);
 });
 const selected=select(rows,q,loc);
 const {jobs:base,duplicates}=additive([],selected);
 const jobs=part===0?previewRows(base,q,loc):base;
 return {jobs,raw:selected.length+jobs.length-base.length,duplicates,failed,sources,pending,booleanEnabled:!!process.env.BRAVE_SEARCH_API_KEY,indexed:index.updated||null,next:(part+1)*width<all.length?part+1:null};
}
