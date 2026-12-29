import {board,page,read} from '../discovery/engine.mjs';
import {relevant} from '../discovery/matching.mjs';

const roles=['Data Analyst','Software Engineer','DevOps Engineer','Data Engineer'];
const root='https://jobs.bt.com';
const id=(url:string)=>url.match(/\/(\d+)-en_GB\/?$/)?.[1];
export default async function check(req:any,res:any){
  if(process.env.VERCEL_ENV!=='preview'||req.method!=='GET')return res.status(404).end();
  const role=req.query.role||roles[1];
  if(!roles.includes(role))return res.status(400).json({roles});
  res.setHeader('Cache-Control','s-maxage=900');
  const signal=AbortSignal.timeout(35000);
  const source=board(root,'BT Group UK');
  const issues:string[]=[],seen=new Set<string>(),leads:any[]=[];
  const baseline=page(source,role,{},signal).catch(()=>{issues.push('Sitemap unavailable');return null});
  const candidates=new Map<string,string>();
  try{
    const html=await read(root+'/BTGroup/search/?q='+encodeURIComponent(role),null,signal);
    for(const m of html.matchAll(/href=["'](?:https:\/\/jobs\.bt\.com)?(\/BTGroup\/job\/[\w%-]+\/(\d+)-en_GB\/?)["']/gi)){
      candidates.set(m[2],root+m[1]);
    }
    if(!candidates.size)issues.push('No readable board links');
  }catch{issues.push('Board unavailable')}
  // Independently sourced control to test detail parsing even if the board fails.
  if(role===roles[1])candidates.set('64553',root+'/BTGroup/job/Software-Engineer/64553-en_GB/');
  for(const [key,url] of [...candidates].reverse().slice(0,6)){
    try{
      const html=await read(url,null,signal);
      const text=html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>|&nbsp;|&#160;/gi,' ').replace(/\s+/g,' ');
      const title=text.match(/Job Title:\s*(.*?)\s*Req ID:/i)?.[1];
      const date=text.match(/Posting Start Date:\s*(\d{2}\/\d{2}\/\d{4})/i)?.[1];
      if(!title||!relevant({title},role)||!date||text.match(/Req ID:\s*(\d+)/i)?.[1]!==key||
         !/Job Location:\s*GBR\b/i.test(text)||!/\bApply now\b/i.test(text)||seen.has(key)){
        issues.push('Unverified or off target: '+key);continue;
      }
      seen.add(key);
      leads.push({key,title,url,rawPostingStart:date,control:key==='64553'});
    }catch{issues.push('Detail unavailable: '+key)}
  }
  const base=await baseline;
  const ids=new Set(base?.rows.map((j:any)=>id(j.applyUrl)||String(j.reqId)));
  res.json({role,manualGoogleSearch:'https://www.google.com/search?q='+encodeURIComponent('site:jobs.bt.com/BTGroup/job/ "'+role+'" GBR'),
    boardAndControlCount:candidates.size,baselinePageCount:base?.rows.length??null,baselinePending:!!base?.next,
    leads:leads.map(j=>({...j,inBaselinePage:base?ids.has(j.key):null})),issues,
    scope:'Diagnostic only. First sitemap batch, up to six detail checks. No archive comparison or daily counts.'});
}
