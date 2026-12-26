const norm=v=>String(v||'').toLowerCase().replace(/[^a-z0-9+#]+/g,' ').trim();
const groups=[
 ['software engineer','software developer','software development engineer','backend engineer','full stack engineer','frontend engineer','application developer','programmer'],
 ['data analyst','analytics analyst','insight analyst','insights analyst','reporting analyst','bi analyst','business intelligence analyst'],
 ['data engineer','etl developer','analytics engineer','data platform engineer','big data engineer'],
 ['business analyst','business systems analyst','business analysis','business process analyst'],
 ['devops','dev ops','site reliability engineer','sre','platform engineer','cloud infrastructure engineer'],
 ['cyber security analyst','cybersecurity analyst','information security analyst','security operations analyst','soc analyst','cyber analyst'],
 ['data scientist','data science','machine learning engineer','ml engineer','applied scientist'],
 ['mechanical engineer','mechanical design engineer','mechanical engineering'],
 ['robotics engineer','robotics software engineer','robotics developer'],
 ['risk analyst','credit risk','risk analytics','operational risk','financial risk'],
 ['financial analyst','finance analyst','fp a analyst'],['cloud engineer','cloud platform engineer','aws engineer','azure engineer'],
 ['qa engineer','test engineer','sdet','quality assurance engineer'],['servicenow','service now'],
 ['sap consultant','sap functional consultant','sap technical consultant','sap specialist'],
 ['graduate','junior','entry level','apprentice','trainee','internship']
];
const skills=['java python javascript sql api apis git cloud','sql excel powerbi tableau python reporting','sql python spark kafka airflow etl databricks','','aws azure docker kubernetes terraform linux cicd'];
function includesTerm(s,w){return (' '+s+' ').includes(' '+w+' ')}
function relevant(j,q){
 const t=norm(j.title), role=norm(q),words=role.split(' ');
 if(!role||words.every(w=>includesTerm(t,w)||includesTerm(t,w+'s'))||norm(j.company)===role)return true;
 if(/^(java|python) developer$/.test(role))return includesTerm(t,words[0])&&/engineer|developer|programmer/.test(t);
 return groups.some(g=>g.includes(role)&&g.some(w=>includesTerm(t,w)));
}
function rankJob(j,q){
 const t=norm(j.title),s=norm(t+' '+(j.description||j.snippet||'')).replace(/power bi/g,'powerbi').replace(/ci cd/g,'cicd'),role=norm(q).replace(/power bi/g,'powerbi').replace(/ci cd/g,'cicd');
 const explicit=role.split(' ').filter(w=>includesTerm(skills.join(' ')+' react node angular servicenow sap',w));
 const group=groups.findIndex(g=>g.some(w=>includesTerm(role,w)));
 return explicit.reduce((n,w)=>n+(includesTerm(t,w)?2000:includesTerm(s,w)?1000:0),0)+(t===role?500:includesTerm(t,role)?250:relevant(j,q)?120:0)+(skills[group]||'').split(' ').filter(w=>w&&includesTerm(s,w)).length*5;
}
function identity(j){
 const u=new URL(j.applyUrl);u.hash='';
 for(const k of [...u.searchParams.keys()])if(/^(utm_|source$|ref$|referrer$|tracking|lang(uage)?$|locale$|src$|gh_src$|trid$|iis|campaign|cid$|gclid$|fbclid$)/i.test(k))u.searchParams.delete(k);
 u.searchParams.sort();
 const path=decodeURI(u.pathname).replace(/\/(?:[a-z]{2}[-_][a-z]{2})(?=\/)/ig,'').replace(/\/(?:apply\/?)?$/i,'');
 const company=norm(j.company||j.employer).replace(/ uk$/,'');
 let employer=company,id=j.reqId;
 if(/\.myworkday(jobs|site)\.com$/.test(u.hostname)){
  employer='wd:'+(path.match(/\/recruiting\/([^/]+)/)?.[1]||u.hostname.split('.')[0]);
  id=path.match(/_([^/_]*\d[^/_]*)$/)?.[1]||id;
 }else if(u.hostname.endsWith('.oraclecloud.com')){
  employer='ora:'+u.hostname;id=path.match(/\/job\/([^/]+)/i)?.[1]||id;
 }else id=id||u.searchParams.get('job')||u.searchParams.get('jobId')||path.match(/\/(\d{4,})(?:\/[^/]+)?$/)?.[1];
 return {url:u.host+path+u.search,id:id?employer+':'+String(id).toLowerCase():'',fallback:[company,norm(j.title),norm(j.location)].join('|')};
}
function additive(base,extra){
 const jobs=base.slice(),links=new Map(),ids=new Map(),names=new Map();let duplicates=0;
 function key(j){try{return identity(j)}catch{return {url:j.applyUrl}}}
 function remember(k,i){links.set(k.url,i);if(k.id)ids.set(k.id,i);else if(k.fallback)names.set(k.fallback,i)}
 jobs.forEach((j,i)=>remember(key(j),i));
 for(const j of extra){
  const k=key(j),i=(k.id?ids.get(k.id):names.get(k.fallback))??links.get(k.url);
  if(i===undefined||(k.id&&key(jobs[i]).id&&k.id!==key(jobs[i]).id)){remember(k,jobs.length);jobs.push(j);continue}
  duplicates++;const prev=jobs[i],out={...prev};
  for(const field of ['publishedAt','postedDateIso','closingDate','closing','annual','mode','minimum','salary','detailKey','advertKey','sponsorEntity','sponsorRating','sponsorRoute','evidenceQuote','reqId'])if((!out[field]||out[field]==='See original advert')&&j[field])out[field]=j[field];
  for(const f of ['snippet','description'])if((j[f]?.length||0)>(out[f]?.length||0))out[f]=j[f];
  if(!prev.sponsorEntity&&j.sponsorEntity)out.licence=j.licence;
  if(prev.evidence==='silent'&&j.evidence)out.evidence=j.evidence;
  jobs[i]=out;remember(k,i);
 }
 return {jobs,duplicates};
}
export {rankJob,relevant,identity,additive};