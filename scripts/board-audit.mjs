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
 await pool(names,5,async name=>{
  const b=registry.find(x=>x.company===name);
  const row={name,kind:b.kind,host:b.host};report.boards.push(row);
  try{
   const {rows,next}=await page(b,'',{},AbortSignal.timeout(14000));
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
 const items=[...seen].filter(([,v])=>!isBT||roles.some(q=>relevant(v,q)));
 report[employer]={distinct:seen.size,eligibleForCheck:items.length,skipped:0};
 await pool(items,2,async ([id,{url}])=>{
  const d=await browser.newPage({locale:'en-GB'});
  try{
   await d.goto(url,{waitUntil:'domcontentloaded',timeout:16000});
   if(valid(d.url(),isBT)?.[1]!==id)throw Error('Redirected');
   const text=(await d.locator('body').innerText()).replace(/\s+/g,' ');
   let title,location,date,end,description;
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
    title=data.jobTitle;location=data.postingLocations?.find(x=>/^GBR?$/i.test(x.isoCountryCode))?.formattedAddress;
    date=data.postingStartTimestampUTC;end=data.postingExpiryTimestampUTC;
    description=data.jobPostingContent?.jobDescription?.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').slice(0,360);
   }
   if(!title||!location||!date||/register your interest|expression of interest|talent pool/i.test(title))return;
   report.jobs.push({employer,id,url,title,location,date,end,description});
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
save();
