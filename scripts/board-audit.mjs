import registry from '../discovery/registry.mjs';
import {page,pool} from '../discovery/engine.mjs';
import {relevant} from '../discovery/matching.mjs';
import {writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const names=["Lloyds Banking Group","Aviva","GSK","Shell","Unilever","RELX","Rolls-Royce","Centrica","Haleon","M&G","Hiscox","Next","Marks & Spencer","Sainsbury's","Pearson","DXC Technology","Visa","Worldpay","NTT DATA","AtkinsRéalis","Thomson Reuters","JPMorgan Chase","Nationwide","Co-op","BNY Mellon UK","Oracle Corp UK","Salesforce UK","Capital One UK","LSEG","AstraZeneca UK","BP UK","PwC UK","Accenture UK","National Grid","Tesco","NatWest Group","British Airways (IAG)","BAE Systems","Citi UK","Morgan Stanley UK","Microsoft UK","Vodafone UK","Standard Chartered UK","BT Group UK","Capgemini UK","Barclays UK","HSBC","Deloitte UK","EY UK","Mastercard UK"];

if(process.env.VERCEL_ENV!=='preview')process.exit(0);
const roles=['Software Engineer','DevOps Engineer','Data Analyst','Data Engineer'];
const report={time:new Date().toISOString(),boards:[],lists:[],errors:[],jobs:[]};
const save=()=>writeFileSync('dist/board-audit.json',JSON.stringify(report,null,2));
const clean=e=>String(e.message).split('\n')[0].slice(0,110);
async function checkSources(){
 const pending=["Salesforce UK","Capital One UK","PwC UK","National Grid","Tesco","British Airways (IAG)","Standard Chartered UK","BT Group UK","Capgemini UK","Barclays UK","Deloitte UK","EY UK"];
 await pool(process.argv.includes("--all")?names:pending,3,async name=>{
  const b=registry.find(x=>x.company===name);
  const row={name,kind:b.kind,host:b.host};report.boards.push(row);
  try{
   const signal=AbortSignal.timeout(21000);
   let {rows,next}=await page(b,'',{},signal);
   row.requests=1;
   if(!rows.length&&next){
     row.requests++;
     ({rows,next}=await page(b,'',next,signal));
   }
   Object.assign(row,{rows:rows.length,pending:!!next,roles:roles.map(q=>rows.filter(j=>relevant(j,q)).length)});
  }catch(e){row.error=clean(e)}
 });
}
const bt='https://jobs.bt.com/BTGroup/',ng='https://jobs.dayforcehcm.com/en-GB/ngbailey/EngCareersSite';
const valid=(url,isBT)=>isBT?/^https:\/\/jobs\.bt\.com\/BTGroup\/job\/[^/?#]+\/(\d+)-en_GB\/?$/.exec(url):/^https:\/\/jobs\.dayforcehcm\.com\/en-GB\/ngbailey\/EngCareersSite\/jobs\/(\d+)$/.exec(url);
async function collect(browser,isBT){
 const t=await browser.newPage({locale:'en-GB'});
 t.setDefaultTimeout(10000);
 const seen=new Map();
 const employer=isBT?'BT Group':'NG Bailey';
 const selector=isBT?'a[href*="/BTGroup/job/"]':'a[href*="/EngCareersSite/jobs/"]';
 for(const query of isBT?roles:['']){
  const row={employer,query,pages:0,links:0};
  report.lists.push(row);
  try{
   await t.goto(isBT?bt+'search/?q='+encodeURIComponent(query):ng,{waitUntil:'domcontentloaded',timeout:22000});
   await t.locator(selector).first().waitFor({state:'attached'});
   const reject=t.getByRole('button',{name:'Reject',exact:true});
   if(await reject.isVisible())await reject.click();
   for(let n=1;n<=12;n++){
    const links=await t.locator(selector).evaluateAll(as=>as.map(a=>[a.href,a.innerText.trim()]));
    const found=new Set();
    for(const [url,title] of links){
     const id=valid(url,isBT)?.[1];if(!id)continue;
     found.add(id);
     if(!seen.has(id))seen.set(id,{url,title});
    }
    row.pages++;row.links+=found.size;
    if(!found.size)throw Error('No valid links');
    const next=isBT?t.getByRole('button',{name:'Go to next page'}):t.getByRole('link',{name:'Page '+(n+1),exact:true});
    if(!await next.isVisible()||!await next.isEnabled())break;
    if(n===12){row.pending=true;break}
    await next.click();
    await t.waitForFunction(([s,old])=>{const a=document.querySelector(s);return a&&a.href!==old},[selector,links[0][0]]);
   }
  }catch(e){row.error=clean(e)}
 }
 await t.close();
 const items=[...seen].filter(([,v])=>!isBT||roles.some(q=>relevant(v,q))||/platform engineer|devops|site reliability/i.test(v.title));
 report[employer]={distinct:seen.size,eligibleForCheck:items.length,skipped:0};
 await pool(items,2,async ([id,{url}])=>{
  const d=await browser.newPage({locale:'en-GB'});
  try{
   await d.goto(url,{waitUntil:'domcontentloaded',timeout:16000});
   if(valid(d.url(),isBT)?.[1]!==id)throw Error('Redirected');
   if(!isBT)await d.getByRole('heading',{level:1}).first().waitFor({timeout:6500});
   if(!isBT)await d.getByRole('button',{name:/^Apply for/i}).first().waitFor({timeout:5000});
   const text=(await d.locator('body').innerText()).replace(/\s+/g,' ');
   let title,location,date,end,description,reqId=id;
   if(isBT){
    title=text.match(/Job Title:\s*(.*?)\s*Req ID:/i)?.[1];
    location=text.match(/Job Location:\s*(.*?)\s*Advertised Salary:/i)?.[1];
    date=text.match(/Posting Start Date:\s*(\d{2}\/\d{2}\/\d{4})/i)?.[1];
    end=text.match(/Posting End Date:\s*(\d{2}\/\d{2}\/\d{4})/i)?.[1];
    if(!/^GBR\b/.test(location)||text.match(/Req ID:\s*(\d+)/i)?.[1]!==id||!await d.getByRole('button',{name:/apply now/i}).first().isVisible())return;
    description=text.split(/About the role/i)[1]?.slice(0,360);
   }else{
    const data=JSON.parse(await d.locator('#__NEXT_DATA__').textContent({timeout:4000})).props.pageProps.jobData;
    if(!data||String(data.jobPostingId)!==id||data.isInternal||data.isEvergreen)return;
    reqId=text.match(/Req\s*#\s*(\d+)/i)?.[1];
    if(!reqId||!await d.getByRole('button',{name:/^Apply for/i}).first().isVisible())return;
    title=data.jobTitle;location=data.postingLocations?.find(x=>/^GBR?$/i.test(x.isoCountryCode))?.formattedAddress;
    date=data.postingStartTimestampUTC;end=data.postingExpiryTimestampUTC;
    description=data.jobPostingContent?.jobDescription?.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').slice(0,360);
   }
   if(!title||!location||!date||/register your interest|expression of interest|talent pool/i.test(title))return;
   report.jobs.push({employer,id,reqId,url,title,location,date,end,description});
  }catch(e){report.errors.push({employer,id,error:clean(e)})}
  finally{await d.close()}
 });
 report[employer].skipped=items.length-report.jobs.filter(j=>j.employer===employer).length;
}
async function run(){
 const require=createRequire('/tmp/board-run/package.json');
 const chromium=require('@sparticuz/chromium');
 const pw=require('playwright-core');
 const browser=await pw.chromium.launch({args:chromium.args.filter(x=>!['--single-process','--no-zygote'].includes(x)),executablePath:await chromium.executablePath(),headless:true,env:{PATH:process.env.PATH,LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH||'',HOME:'/tmp'}});
 report.browser=browser.version();
 try{for(const flag of [true,false])await collect(browser,flag)}
 finally{await browser.close()}
}
await Promise.all([checkSources(),run().catch(e=>{report.errors.push({error:clean(e)});console.log(clean(e))})]);

function iso(raw){
 const day=raw?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
 const value=day?day[3]+'-'+day[2]+'-'+day[1]:raw?.slice(0,10);
 if(/^\d{4}-\d\d-\d\d$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value)return value;
}
function feedOf(rows,time){
 const today=time.slice(0,10),limit=new Date(today);
 const day=limit.getUTCDate();
 limit.setUTCDate(1);limit.setUTCMonth(limit.getUTCMonth()-2);
 limit.setUTCDate(Math.min(day,new Date(Date.UTC(limit.getUTCFullYear(),limit.getUTCMonth()+1,0)).getUTCDate()));
 const jobs=[],seen=new Set(),cutoff=iso(limit.toISOString());
 for(const j of rows.slice().sort((a,b)=>String(iso(a.date)).localeCompare(String(iso(b.date))))){
  const postedDateIso=iso(j.date),closingDate=iso(j.end),key=j.employer+':'+j.reqId;
  if(!postedDateIso||postedDateIso>today||postedDateIso<cutoff||!j.description||
    (j.end&&(!closingDate||closingDate<today))||seen.has(key)||seen.has(j.url))continue;
  seen.add(key);seen.add(j.url);
  const bt=j.employer==='BT Group';
  jobs.push({id:(bt?'bt-':'ngbailey-')+j.id,reqId:j.reqId,title:j.title,company:j.employer,
   location:j.location,applyUrl:j.url,postedDateIso,postedDate:postedDateIso,closingDate,
   tier:'top_uk',ats:bt?'successfactors':'playwright',platformName:bt?'BT Group':'Dayforce',
   snippet:j.description,fetchMethod:'browser',discovery:true});
 }
 return {time,cutoff,jobs};
}
const feed=feedOf(report.jobs,report.time);
report.retained=feed.jobs.length;
report.cutoff=feed.cutoff;
writeFileSync('discovery/preview-boards.json',JSON.stringify(feed));
writeFileSync('dist/board-feed.json',JSON.stringify(feed,null,2));
save();
