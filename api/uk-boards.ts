import chromium from '@sparticuz/chromium';
import {chromium as playwright, type BrowserContext} from 'playwright-core';

const roles=['Software Engineer','Data Analyst','DevOps Engineer','Data Engineer'];
const bt='https://jobs.bt.com/BTGroup/',ng='https://jobs.dayforcehcm.com/en-GB/ngbailey/EngCareersSite';
const valid=(url:string,isBT:boolean)=>isBT?/^https:\/\/jobs\.bt\.com\/BTGroup\/job\/[^/?#]+\/(\d+)-en_GB\/?$/.exec(url):/^https:\/\/jobs\.dayforcehcm\.com\/en-GB\/ngbailey\/EngCareersSite\/jobs\/(\d+)$/.exec(url);
async function collect(browser:BrowserContext,isBT:boolean){
 const report:{lists:any[]}={lists:[]};
 const t=await browser.newPage();
 t.setDefaultTimeout(10000);
 const seen=new Map();
 const employer=isBT?'BT Group':'NG Bailey';
 const selector=isBT?'a[href*="/BTGroup/job/"]':'a[href*="/EngCareersSite/jobs/"]';
 for(const query of isBT?roles:['']){
  const row:any={employer,query,pages:0,links:0};
  report.lists.push(row);
  try{
   const pageResponse=await t.goto(isBT?bt+'search/?q='+encodeURIComponent(query):ng,{waitUntil:'domcontentloaded',timeout:22000});
   if(!pageResponse?.ok())throw Error('HTTP '+pageResponse?.status());
   await t.locator(selector).first().waitFor({state:'attached'});
   const reject=t.getByRole('button',{name:'Reject',exact:true});
   if(await reject.isVisible())await reject.click();
   for(let n=1;n<=12;n++){
    const links=await t.locator(selector).evaluateAll((as:HTMLAnchorElement[])=>as.map(a=>[a.href,a.innerText.trim(),a.getAttribute("aria-label")||""]));
    const found=new Set();
    for(const [url,title] of links){
     const id=valid(url,isBT)?.[1];if(!id)continue;
     found.add(id);
     const req=(label+' '+title).match(/Req\s*#\s*(\d+)/i)?.[1];
     if(!seen.has(id))seen.set(id,{url,title,reqId:isBT?id:req});
     else if(req)seen.get(id).reqId=req;
    }
    row.pages++;row.links+=found.size;
    if(!found.size)throw Error('No valid links');
    const next=isBT?t.getByRole('button',{name:'Go to next page'}):t.getByRole('link',{name:'Page '+(n+1),exact:true});
    if(!await next.isVisible()||!await next.isEnabled())break;
    if(n===12){row.pending=true;break}
    await next.click();
    await t.waitForFunction(([s,old])=>{const a=document.querySelector<HTMLAnchorElement>(s);return a&&a.href!==old},[selector,links[0][0]]);
   }
  }catch(e){row.error=process.env.VERCEL_ENV==='preview'?String(e).split('\n').filter((l,i)=>i===0||l.includes('[err]')).slice(-5).map(l=>l.slice(0,190)):'Board incomplete';if(t.isClosed())break}
 }
 await t.close();

 return {pages:report.lists,links:[...seen.values()]};
}

// Only these two fixed boards may be rendered. No caller-provided URL or search term.
async function scan(){
 const browser=await playwright.launch({
  executablePath:await chromium.executablePath(),headless:true,
  args:[...chromium.args,'--disable-gpu','--disable-dev-shm-usage'],
  env:{PATH:process.env.PATH||'',LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH||'',FONTCONFIG_PATH:process.env.FONTCONFIG_PATH||'/tmp/fonts',HOME:'/tmp',TMPDIR:'/tmp',LANG:'en_US.UTF-8'}
 });
 const timer=setTimeout(()=>void browser.close().catch(()=>{}),67000);
 try{
  const context=await browser.newContext({locale:'en-GB',serviceWorkers:'block'});
  await context.route('**/*', route=>['font','image','media'].includes(route.request().resourceType())?route.abort():route.continue());
  const results=await Promise.allSettled([collect(context,true),collect(context,false)]);
  if(process.env.VERCEL_ENV==='preview'&&results.every(x=>x.status==='rejected'))throw results[0].reason;
  const [bt,ng]=results.map(x=>x.status==='fulfilled'?x.value:{pages:[],links:[]});
  return {checkedAt:new Date().toISOString(),bt,ng};
 }finally{clearTimeout(timer);await browser.close().catch(()=>{})}
}
let pending:ReturnType<typeof scan>|undefined;
let until=0;
export default async function handler(req:any,res:any){
 if(req.method!=='GET'||Object.keys(req.query||{}).length)return res.status(400).end();
 if(!pending||Date.now()>until){
  until=Date.now()+300000;
  pending=scan().then(result=>{
   if(result.bt.links.length&&result.ng.links.length)until=Date.now()+3*3600000;
   return result;
  });
 }
 try{
  const data=await pending;
  if(process.env.VERCEL_ENV==='preview'&&!data.bt.links.length&&!data.ng.links.length)return res.status(503).json({error:[data.bt.pages,data.ng.pages]});
  if(data.bt.links.length||data.ng.links.length){
   const ttl=data.bt.links.length&&data.ng.links.length?10800:300;
   res.setHeader('Cache-Control','public, max-age=60, s-maxage='+ttl);
   return res.json(data);
  }
 }catch(e){const message=String(e instanceof Error?e.message:e);console.error('UK board scan failed',message.split('\n')[0]);if(process.env.VERCEL_ENV==='preview')return res.status(503).json({error:message.split('\n').filter((l,i)=>i===0||l.includes('[err]')).slice(0,4).map(l=>l.slice(0,210))})}
 return res.status(503).json({error:'Boards unavailable'});
}
