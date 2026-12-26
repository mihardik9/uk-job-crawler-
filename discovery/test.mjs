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