import fs from 'node:fs';
import registry from './registry.mjs';
import {boolean,boardKey,pool,page,read,hash} from './engine.mjs';
import {identity} from './matching.mjs';
const path='state/index.json',progress='state/progress.json';
const load=p=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):{};
const old=load(path),resume=load(progress);
const key=j=>identity(j).id||identity(j).url;
const jobs=new Map((old.jobs||[]).map(j=>[key(j),j])),validated=new Map((old.boards||[]).map(b=>[boardKey(b),b]));
const stamp=new Date().toISOString(),signal=AbortSignal.timeout(510000);
const roles=['Data Analyst','Software Engineer','Business Analyst','DevOps Engineer','Data Engineer','Cyber Security Analyst','Mechanical Engineer','ServiceNow','SAP Consultant','Risk Analyst','Java Developer','Python Developer','Data Scientist','Cloud Engineer','SOC Analyst','Robotics Engineer','Financial Analyst','Machine Learning Engineer','QA Engineer','Graduate','Junior'];
const history=old.history||[],q=roles[history.length%roles.length];
function save(j){jobs.set(key(j),{...jobs.get(key(j)),...j,checked:stamp})}
let candidates=old.candidates||[],offset=0;
if(process.env.BRAVE_SEARCH_API_KEY)try{
 do{const result=await boolean(q,signal,offset);result.rows.forEach(save);candidates.push(...result.boards);offset=result.next}while(offset&&!signal.aborted);
}catch{console.warn('Provider check incomplete')}
const boards=[...new Map([...registry,...validated.values(),...candidates].map(b=>[boardKey(b),b])).values()];
const failures=[];
await pool(boards,5,async b=>{
 const id=boardKey(b);let state=resume[id]||{},count=0;
 while(!signal.aborted&&count++<12){
  try{
   const {rows,next}=await page(b,'',state,signal);
   if(rows.length)validated.set(id,b);
   rows.forEach(save);
   if(!next){delete resume[id];break}
   state=resume[id]=next;
  }catch{failures.push(id);break}
 }
});
const stale=[...jobs.values()].filter(j=>Date.parse(j.checked)<Date.now()-2*86400000).sort((a,b)=>(a.review||'').localeCompare(b.review||''));
await pool(stale.slice(0,120),4,async j=>{
 if(signal.aborted)return;
 j.review=stamp;
 try{await read(j.applyUrl,null,signal);j.gone=0}catch(e){if(/^HTTP (404|410)$/.test(e.message))j.gone=(j.gone||0)+1}
});
const closed=old.closed||[];
for(const [k,j] of jobs)if(j.gone>=2||j.closingDate<stamp.slice(0,10)){closed.push({...j,closed:stamp});jobs.delete(k)}
history.push({stamp,q,count:jobs.size,failed:failures.length,incomplete:Object.keys(resume).length});
fs.mkdirSync('state',{recursive:true});
fs.writeFileSync(path,JSON.stringify({updated:stamp,boards:[...validated.values()],candidates:[...new Map(candidates.filter(b=>!validated.has(boardKey(b))).map(b=>[boardKey(b),b])).values()],jobs:[...jobs.values()],history,failures}));
fs.writeFileSync(progress,JSON.stringify(resume));
fs.appendFileSync('state/closed.jsonl',closed.map(j=>JSON.stringify(j)+'\n').join(''));
console.log(history.at(-1));
