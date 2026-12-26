import {test} from 'node:test';
import assert from 'node:assert/strict';
import {additive,rankJob,identity} from './matching.mjs';
import {page,board,valid,select} from './engine.mjs';
const url='https://example.wd3.myworkdayjobs.com/en-US/External/job/London/Analyst_R5000';
const item={applyUrl:url,title:'Data Analyst',company:'Example',location:'London',id:'old'};
test('keep base and distinct requisitions, enrich duplicates',()=>{
 const r=additive([item],[{...item,applyUrl:url.replace('en-US','de-DE')+'/apply?utm_source=x',snippet:'Longer',id:'new'},{...item,applyUrl:url+'1'}]);
 assert.equal(r.jobs.length,2);assert.equal(r.jobs[0].id,'old');assert.equal(r.jobs[0].snippet,'Longer');
 assert.ok(rankJob({title:'Java engineer'},'Java')>rankJob({title:'JavaScript engineer'},'Java'));
 assert.equal(select([item],'Data Analyst','United Kingdom').length,1);
 assert.equal(valid(new URL('https://myworkdayjobs.com.invalid/job')),false);
});
test('UK pages, repeat detection, cancellation and failure',async()=>{
 const b=board(url,'Example'),sig=AbortSignal.timeout(5000);
 global.fetch=async()=>Response.json({total:50,jobPostings:Array.from({length:20},(_,i)=>({title:'Analyst',externalPath:'/job/London/Analyst_R'+i,locationsText:'London'}))});
 const r=await page(b,'Data Analyst',{},sig);assert.equal(r.next.offset,20);assert.equal((await page(b,'Data Analyst',r.next,sig)).rows.length,0);
 await assert.rejects(page(b,'other',{},AbortSignal.abort()));
 global.fetch=async()=>new Response('',{status:404});await assert.rejects(page(b,'missing',{},sig));
});
import registry from './registry.mjs';
test('additional employer feeds have unique board identities',()=>{
 const extra=registry.filter(b=>b.additional);
 assert.equal(new Set(extra.map(b=>b.host+'|'+b.site)).size,118);
 assert.equal(extra.length,118);
});
test('UK detail boards recover vacancy links and preserve expiry checks',async t=>{
 const ab=registry.find(b=>b.company==='AB Agri (ABF)');
 const bae=registry.find(b=>b.company==='BAE Systems');
 const sig=AbortSignal.timeout(9000);
 const xml=(...urls)=>urls.map(u=>'<url><loc>'+u+'</loc></url>').join('');
 const path='/vacancies/123/data-analyst.html';
 const legacy='https://abagriweb.itssystems.co.uk'+path;
 const link='https://'+bae.host+'/job/senior-lifecycle-data-analyst-001';
 const posting=end=>'<script type="application/ld+json">[{"@graph":[{"@type":"JobPosting","description":"Data\nanalysis","title":"Senior Lifecycle Data Analyst","validThrough":"'+end+'","jobLocation":{"address":{"addressCountry":"GB","addressLocality":"Portsmouth"}}}]}]</script>';
 const pages=new Map([
  ['https://'+ab.host+ab.site,xml(legacy,legacy,'https://invalid.example'+path)],
  ['https://'+ab.host+path,'<meta property="og:title" content="Data Analyst in Peterborough | AB Agri">'],
  ['https://'+bae.host+bae.site,xml(link,link+'2')],
  [link,posting('2099-12-31')],[link+'2',posting('2020-01-01')]
 ]);
 t.mock.method(global,'fetch',async u=>new Response(pages.get(u.href),{status:pages.has(u.href)?200:404}));
 const search=async b=>select((await page(b,'data analyst',{},sig)).rows,'data analyst','United Kingdom');
 assert.deepEqual((await search(ab)).map(j=>j.applyUrl),['https://'+ab.host+path]);
 assert.deepEqual((await search(bae)).map(j=>j.applyUrl),[link]);
});

test('missing structured locations fall back to employer headings without reviving expired listings',async t=>{
 const b=registry.find(b=>b.company==='AB Agri (ABF)');
 const path='https://'+b.host+'/vacancies/555/';
 const body='<h1>Business Analyst</h1> Closing Date: Not Specified All Locations Peterborough All Locations is a required field';
 t.mock.method(global,'fetch',async u=>new Response('<script type="application/ld+json">'+JSON.stringify({'@type':'JobPosting',validThrough:u.href.endsWith('expired')?'2000-01-01':undefined})+'</script>'+body));
 const {detail}=await import('./engine.mjs');
 const signal=AbortSignal.timeout(3000);
 assert.equal((await detail(b,path+'open',signal)).title,'Business Analyst');
 assert.equal(await detail(b,path+'expired',signal),undefined);
});
