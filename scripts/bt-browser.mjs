// Optional local diagnostic: node scripts/bt-browser.mjs [baseline.json]
// Requires Playwright and Chromium in the local test environment. No writes.
// Baseline is an array of BT Group vacancies with reqId and/or applyUrl.
import {readFileSync} from 'node:fs';
import {relevant} from '../discovery/matching.mjs';
const root='https://jobs.bt.com';
const roles=['Software Engineer','Data Analyst','Data Engineer','DevOps Engineer'];
function key(url){
  const u=new URL(url,root);
  return u.origin===root && /^\/BTGroup\/job\/[^/]+\/(\d+)-en_GB\/?$/i.exec(u.pathname)?.[1];
}
export async function audit(browser,baseline){
  const known=new Set((baseline||[]).flatMap(j=>[String(j.reqId||''),key(j.applyUrl||'')]));
  const leads=[],issues=[],seen=new Set();
  const page=await browser.newPage();
  try{
    for(const role of roles){
      try{
        await page.goto(root+'/BTGroup/search/?q='+encodeURIComponent(role),{waitUntil:'domcontentloaded'});
        const links=page.locator('a[href*="/BTGroup/job/"]');
        await links.first().waitFor({state:'attached',timeout:12000});
        const urls=await links.evaluateAll(nodes=>nodes.map(a=>a.href));
        for(const url of new Set(urls)){
          const id=key(url);
          if(!id||seen.has(id))continue;
          seen.add(id);
          try{
            await page.goto(url,{waitUntil:'domcontentloaded'});
            const body=(await page.locator('body').innerText()).replace(/\s+/g,' ');
            const title=body.match(/Job Title:\s*(.*?)\s*Req ID:/i)?.[1];
            const date=body.match(/Posting Start Date:\s*(\d{2}\/\d{2}\/\d{4})/i)?.[1];
            if(key(page.url())!==id||!title||!date||body.match(/Req ID:\s*(\d+)/i)?.[1]!==id||
               !/Job Location:\s*GBR\b/i.test(body)||!await page.getByRole('button',{name:/apply now/i}).first().isVisible()){
              issues.push({id,status:'Unverified'});continue;
            }
            const matched=roles.filter(q=>relevant({title},q));
            if(matched.length)leads.push({id,title,matched,url:root+new URL(url).pathname,rawPostingStart:date,inBaseline:baseline?known.has(id):null});
          }catch{issues.push({id,status:'Detail failed'})}
        }
      }catch{issues.push({role,status:'Board failed or no links confirmed'})}
    }
  }finally{await page.close()}
  return {scope:'BT first page only. Leads for review, never daily counts.',leads,issues};
}
if(import.meta.main){
  const baseline=process.argv[2]?JSON.parse(readFileSync(process.argv[2],'utf8')):null;
  const {chromium}=await import('playwright');
  const browser=await chromium.launch();
  try{console.log(JSON.stringify(await audit(browser,baseline),null,2))}
  finally{await browser.close()}
}