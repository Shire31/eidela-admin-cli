#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {isDeepStrictEqual} from 'node:util';

const root=path.dirname(new URL(import.meta.url).pathname);
const manifest=JSON.parse(fs.readFileSync(path.join(root,'release-manifest.json'),'utf8'));

const fail=(code,detail)=>{const error=new Error(code);error.detail=detail;throw error;};
const digest=value=>createHash('sha256').update(value).digest('hex');

function validateCommand(value,field){
 if(!Array.isArray(value)||!value.length||value.some(part=>typeof part!=='string'||!part))
  fail('RELEASE_MANIFEST_COMMAND_INVALID',field);
}
function validateAuth(value,field){
 if(value==null)return;
 if(typeof value!=='object'||Object.values(value).some(flag=>typeof flag!=='boolean'))
  fail('RELEASE_MANIFEST_AUTH_INVALID',field);
}
function validateVerifyContract(value,field){
 if(value==null)return;
 if(value.format!=='json'||typeof value.proofPath!=='string'||!value.source||!value.deployment)
  fail('RELEASE_MANIFEST_VERIFY_CONTRACT_INVALID',field);
 for(const key of ['revisionField','treeField'])if(typeof value.source[key]!=='string'||!value.source[key])fail('RELEASE_MANIFEST_VERIFY_CONTRACT_INVALID',field+'.source');
 for(const key of ['deploymentField','versionField'])if(typeof value.deployment[key]!=='string'||!value.deployment[key])fail('RELEASE_MANIFEST_VERIFY_CONTRACT_INVALID',field+'.deployment');
 if(value.health!=null&&(!value.health.field||value.health.value==null))fail('RELEASE_MANIFEST_VERIFY_CONTRACT_INVALID',field+'.health');
}
function validateRecovery(value,field){
 if(value==null)return;
 if(!value||typeof value!=='object')fail('RELEASE_MANIFEST_RECOVERY_INVALID',field);
 validateCommand(value.command,field+'.command');
 if(!value.contract||value.contract.format!=='json'||!Array.isArray(value.contract.required)||value.contract.required.some(name=>typeof name!=='string'||!name))
  fail('RELEASE_MANIFEST_RECOVERY_CONTRACT_INVALID',field);
}
function validateManifest(){
 if(manifest.schema!=='eidela-release.v1'||!manifest.targets||typeof manifest.targets!=='object'
  ||manifest.rollout?.policy!=='explicit-enabled-targets-only'||!Array.isArray(manifest.rollout.enabledTargets)
  ||!manifest.rollout.disabledReasons||typeof manifest.rollout.disabledReasons!=='object')
  fail('RELEASE_MANIFEST_INVALID');
 const declared=[...manifest.rollout.enabledTargets].sort();
 const actual=Object.entries(manifest.targets).filter(([,value])=>value?.enabled===true).map(([name])=>name).sort();
 if(!isDeepStrictEqual(declared,actual))fail('RELEASE_MANIFEST_ROLLOUT_MISMATCH',{declared,actual});
 for(const [name,value] of Object.entries(manifest.targets)){
  if(value&&!value.enabled&&typeof manifest.rollout.disabledReasons[name]!=='string')
   fail('RELEASE_MANIFEST_DISABLED_REASON_MISSING',name);
  if(!value||typeof value.enabled!=='boolean'||typeof value.repository!=='string'||typeof value.worker!=='string')
   fail('RELEASE_MANIFEST_TARGET_INVALID',name);
  if(value.enabled){
   for(const field of ['build','deploy','verify']){
    if(value[field]==null)fail('RELEASE_MANIFEST_FIELD_REQUIRED',name+'.'+field);
    validateCommand(value[field],name+'.'+field);
   }
   if(!value.auth||value.auth.build!==false||value.auth.deploy!==true||value.auth.verify!==true)
    fail('RELEASE_MANIFEST_AUTH_REQUIRED',name);
   if(!value.verifyContract)fail('RELEASE_MANIFEST_VERIFY_CONTRACT_REQUIRED',name);
  }
  for(const field of ['preflight','build','deploy','verify']){
   if(value[field]!=null)validateCommand(value[field],name+'.'+field);
  }
  validateAuth(value.auth,name+'.auth');
  validateVerifyContract(value.verifyContract,name+'.verifyContract');
  validateRecovery(value.recovery,name+'.recovery');
  if(value.health!=null&&typeof value.health!=='string'&&
    (!value.health.url||!Array.isArray(value.health.allowedStatuses)||
     value.health.allowedStatuses.some(status=>!Number.isInteger(status))))
   fail('RELEASE_MANIFEST_HEALTH_INVALID',name);
}
}
validateManifest();

function target(name){
 const value=manifest.targets[name];
 if(!value)fail('RELEASE_TARGET_UNKNOWN',name);
 const repository=value.repository.startsWith('~/')?path.join(os.homedir(),value.repository.slice(2)):value.repository;
 if(!fs.existsSync(repository))fail('RELEASE_REPOSITORY_MISSING',repository);
 return {...value,repository};
}
function commandText(command){return command.map(value=>JSON.stringify(value)).join(' ');}
function commandEnv(targetValue,phase,auth,base){
 const needsAuth=targetValue.auth?.[phase]===true;
 if(needsAuth&&!auth)fail('RELEASE_AUTH_REQUIRED',phase);
 return needsAuth?{...base,CLOUDFLARE_ACCOUNT_ID:auth.account,CLOUDFLARE_API_TOKEN:auth.token}:{...base};
}
function expandCommand(command,values){
 return command.map(part=>part.replace(/\$\{([A-Z_]+)\}/g,(_,name)=>{
  if(values[name]==null)fail('RELEASE_COMMAND_VARIABLE_MISSING',name);
  return values[name];
 }));
}
function parseJsonOutput(output,code='RELEASE_VERIFY_OUTPUT_INVALID'){
 for(const line of String(output).split(/\r?\n/).reverse()){
  const value=line.trim();
  if(!value)continue;
  try{const parsed=JSON.parse(value);if(parsed&&typeof parsed==='object')return parsed;}catch{}
 }
 fail(code);
}
function valueAt(value,field){
 return field.split('.').reduce((current,key)=>current==null?undefined:current[key],value);
}
function redact(value){return String(value).replace(/(CLOUDFLARE_API_TOKEN|Authorization: Bearer|Bearer)\s*[:=]?\s*[^\s,;]+/gi,'$1=[REDACTED]').replace(/cfat_[A-Za-z0-9_-]+/g,'[REDACTED]');}
function run(command,cwd,env,{timeout=300000}={}){
 validateCommand(command,'runtime');
 return new Promise((resolve,reject)=>{
  const child=spawn(command[0],command.slice(1),{cwd,env,stdio:['ignore','pipe','pipe'],detached:true});
  let stdout='',stderr='',timedOut=false;
  const timer=setTimeout(()=>{
   timedOut=true;
   try{process.kill(-child.pid,'SIGTERM');}catch{}
   setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}},2000).unref();
  },timeout);
  child.stdout.on('data',chunk=>{stdout+=chunk;});
  child.stderr.on('data',chunk=>{stderr+=chunk;});
  child.on('error',error=>{clearTimeout(timer);reject(error);});
  child.on('close',(status,signal)=>{
   clearTimeout(timer);
   const output=redact((stdout+'\n'+stderr).trim());
   if(timedOut){reject(Object.assign(new Error('RELEASE_COMMAND_TIMEOUT'),{detail:{command:commandText(command),cwd,timeout,outputSha256:digest(output)}}));return;}
   if(status!==0){reject(Object.assign(new Error('RELEASE_COMMAND_FAILED'),{detail:{command:commandText(command),cwd,status,signal,output:output.slice(-4000),outputSha256:digest(output)}}));return;}
   resolve({command:commandText(command),cwd,status,output:output.slice(-4000),outputSha256:digest(output)});
  });
 });
}
function resolveAuth({required=true}={}){
 if(!required)return null;
 const account=process.env.CLOUDFLARE_ACCOUNT_ID;
 const explicit=process.env.CLOUDFLARE_API_TOKEN;
 if(explicit&&account)return {account,token:explicit,source:'api-token'};
 const tokenResult=spawnSync('npx',['wrangler','auth','token','--json'],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000});
 if(tokenResult.status!==0)fail('RELEASE_AUTH_UNAVAILABLE',(tokenResult.stderr??'').trim().slice(-1000));
 let token;
 try{token=JSON.parse(tokenResult.stdout).token;}catch{fail('RELEASE_AUTH_RESPONSE_INVALID');}
 if(!token)fail('RELEASE_AUTH_RESPONSE_INVALID');
 let resolvedAccount=account;
 if(!resolvedAccount){
  const who=spawnSync('npx',['wrangler','whoami','--json'],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000});
  if(who.status!==0)fail('RELEASE_ACCOUNT_UNAVAILABLE',(who.stderr??'').trim().slice(-1000));
  try{const value=JSON.parse(who.stdout);resolvedAccount=value.accounts?.[0]?.id??value.account?.id;}
  catch{fail('RELEASE_ACCOUNT_RESPONSE_INVALID');}
 }
 if(!resolvedAccount)fail('RELEASE_ACCOUNT_UNAVAILABLE');
 return {account:resolvedAccount,token,source:'wrangler-oauth'};
}
function git(repository,args){
 const result=spawnSync('git',['-C',repository,...args],{encoding:'utf8',timeout:60000});
 if(result.error||result.status!==0)fail('RELEASE_GIT_CHECK_FAILED',(result.stderr??'').trim().slice(-1000));
 return (result.stdout??'').trim();
}
function cleanSource(repository){
 const fetched=spawnSync('git',['-C',repository,'fetch','origin','main','--quiet'],{encoding:'utf8',timeout:120000});
 if(fetched.error||fetched.status!==0)fail('RELEASE_ORIGIN_REFRESH_FAILED',(fetched.stderr??'').trim().slice(-1000));
 const branch=git(repository,['symbolic-ref','--short','HEAD']);
 if(branch!=='main')fail('RELEASE_BRANCH_INVALID',{repository,branch});
 const status=git(repository,['status','--porcelain','--untracked-files=all']);
 if(status)fail('RELEASE_SOURCE_DIRTY',{repository,status});
 const head=git(repository,['rev-parse','HEAD']);
 const originMain=git(repository,['rev-parse','origin/main']);
 if(head!==originMain)fail('RELEASE_NOT_ORIGIN_MAIN',{repository,head,originMain});
 const ancestor=spawnSync('git',['-C',repository,'merge-base','--is-ancestor','origin/main','HEAD'],{timeout:60000});
 if(ancestor.status!==0)fail('RELEASE_ORIGIN_ANCESTOR_INVALID',{repository,head,originMain});
 const tree=git(repository,['rev-parse','HEAD^{tree}']);
 return {head,tree,originMain};
}
function writeState(value){
 const directory=path.join(os.homedir(),'.config/eidela/deploy','release-state',value.target);
 fs.mkdirSync(directory,{recursive:true,mode:0o700});
 const stateFile=path.join(directory,value.attemptId+'.json');
 const temporary=stateFile+'.'+randomUUID()+'.tmp';
 fs.writeFileSync(temporary,JSON.stringify(value,null,2),{mode:0o600});fs.renameSync(temporary,stateFile);
}
function readAttemptState(target,attemptId){
 const stateFile=path.join(os.homedir(),'.config/eidela/deploy','release-state',target,attemptId+'.json');
 if(!fs.existsSync(stateFile))fail('RELEASE_RECOVERY_STATE_MISSING',{target,attemptId});
 let value;
 try{value=JSON.parse(fs.readFileSync(stateFile,'utf8'));}catch{fail('RELEASE_RECOVERY_STATE_INVALID',{target,attemptId});}
 return value;
}
function acquireLock(target,attemptId){
 const directory=path.join(os.homedir(),'.config/eidela/deploy','release-state',target);
 fs.mkdirSync(directory,{recursive:true,mode:0o700});
 const lock=path.join(directory,'.lock');
 let descriptor;
 try{descriptor=fs.openSync(lock,'wx',0o600);fs.writeSync(descriptor,JSON.stringify({target,attemptId,pid:process.pid}));}
 catch(error){fail('RELEASE_TARGET_LOCKED',{target,lock,error:error.code});}
 return ()=>{try{fs.closeSync(descriptor);}catch{};try{fs.unlinkSync(lock);}catch{};};
}
async function cloudflareJson(auth,pathName){
 const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+auth.account+pathName,{
  headers:{Authorization:'Bearer '+auth.token},signal:AbortSignal.timeout(30000),
 });
 if(!response.ok)fail('RELEASE_CLOUDFLARE_READ_FAILED',{status:response.status,path:pathName});
 const body=await response.json();if(!body.success)fail('RELEASE_CLOUDFLARE_READ_FAILED',{path:pathName,errors:body.errors});
 return body.result;
}
function latestDeployment(value){
 const deployments=Array.isArray(value)?value:[value];
 if(!deployments.length||deployments.some(item=>!item||typeof item.id!=='string'||!item.id))
  fail('RELEASE_DEPLOYMENT_RESPONSE_INVALID');
 const dated=deployments.filter(item=>item.created_on!=null);
 if(dated.length&&dated.some(item=>!Number.isFinite(Date.parse(item.created_on))))fail('RELEASE_DEPLOYMENT_RESPONSE_INVALID');
 return dated.length===deployments.length?[...deployments].sort((a,b)=>Date.parse(b.created_on)-Date.parse(a.created_on))[0]:deployments[0];
}
function assert100(traffic){
 const versions=traffic?.versions;
 if(!Array.isArray(versions)||versions.length!==1||Number(versions[0]?.percentage)!==100)
  fail('RELEASE_TRAFFIC_NOT_100',traffic);
 const versionId=versions[0].id??versions[0].version_id??versions[0].versionId;
 if(typeof versionId!=='string'||!versionId)fail('RELEASE_VERSION_ID_MISSING',traffic);
 return {versionId,version:versions[0]};
}
async function verifyLive(t,auth,source,verifyResult,{minCreatedAt=null}={}){
 const deployments=await cloudflareJson(auth,'/workers/scripts/'+encodeURIComponent(t.worker)+'/deployments');
 const latest=latestDeployment(deployments);
 if(typeof latest.created_on!=='string'||!Number.isFinite(Date.parse(latest.created_on)))fail('RELEASE_DEPLOYMENT_TIME_MISSING',latest);
 if(minCreatedAt&&Date.parse(latest.created_on)<Date.parse(minCreatedAt))
  fail('RELEASE_DEPLOYMENT_NOT_FROM_ATTEMPT',{createdOn:latest.created_on,minCreatedAt});
 const active=assert100(latest);
 const contract=t.verifyContract;
 if(!contract)fail('RELEASE_VERIFY_CONTRACT_MISSING',t.worker);
 const envelope=parseJsonOutput(verifyResult?.output??'');
 const proof=valueAt(envelope,contract.proofPath);
 if(!proof||typeof proof!=='object')fail('RELEASE_VERIFY_PROOF_MISSING',{worker:t.worker,path:contract.proofPath});
 const revision=valueAt(proof,contract.source.revisionField);
 const tree=valueAt(proof,contract.source.treeField);
 if(revision!==source.head||tree!==source.tree)
  fail('RELEASE_SOURCE_REVISION_UNVERIFIED',{worker:t.worker,expected:{head:source.head,tree:source.tree},received:{revision,tree}});
 const deploymentId=valueAt(proof,contract.deployment.deploymentField);
 const versionId=valueAt(proof,contract.deployment.versionField);
 if(deploymentId!==latest.id||versionId!==active.versionId)
  fail('RELEASE_DEPLOYMENT_MAPPING_UNVERIFIED',{worker:t.worker,expected:{deploymentId:latest.id,versionId:active.versionId},received:{deploymentId,versionId}});
 if(contract.health){
  const value=valueAt(proof,contract.health.field);
  if(value!==contract.health.value)fail('RELEASE_HEALTH_PROOF_UNVERIFIED',{worker:t.worker,field:contract.health.field,value});
 }
 const result={worker:t.worker,source,deployment:{id:latest.id,versionId:active.versionId,createdOn:latest.created_on??null},traffic:latest.versions,sourceVerification:{revision,tree,proofPath:contract.proofPath}};
 if(t.health){
  const health=typeof t.health==='string'?{url:t.health,allowedStatuses:[200]}:t.health;
  const response=await fetch(health.url,{redirect:'manual',signal:AbortSignal.timeout(30000)});
  result.health={url:health.url,status:response.status,ok:health.allowedStatuses.includes(response.status)};
  if(!result.health.ok)fail('RELEASE_HEALTH_FAILED',result);
 }
 return result;
}
async function main(){
 const args=process.argv.slice(2);
 const [mode,name,recoveryId,recoveryFile]=args;
 if(!['plan','preflight','deploy','verify','recover'].includes(mode)||!name
  ||(mode==='recover'?(args.length!==4):args.length!==2))fail('RELEASE_ARGUMENT_INVALID');
 const t=target(name);
 if(mode==='plan'){
  console.log(JSON.stringify({schema:manifest.schema,target:name,enabled:t.enabled,repository:t.repository,worker:t.worker,
   rollout:manifest.rollout,disabledReason:t.enabled?null:manifest.rollout.disabledReasons[name],auth:t.auth??{},preflight:t.preflight?commandText(t.preflight):null,build:t.build?commandText(t.build):null,
   deploy:t.deploy?commandText(t.deploy):null,verify:t.verify?commandText(t.verify):null,
   recovery:t.recovery?.command?commandText(t.recovery.command):null},null,2));return;
 }
 if(!t.enabled)fail('RELEASE_TARGET_DISABLED',name);
 const attemptId=randomUUID();
 const releaseLock=acquireLock(name,attemptId);
 let source;
 let auth;
 try{
  source=cleanSource(t.repository);
  auth=resolveAuth({required:t.auth?.[mode]===true});
 }catch(error){releaseLock();throw error;}
 const {CLOUDFLARE_API_TOKEN:_token,CLOUDFLARE_ACCOUNT_ID:_account,...safeEnv}=process.env;
 const baseEnv={...safeEnv,EIDELA_RELEASE_SOURCE_REVISION:source.head,EIDELA_RELEASE_SOURCE_TREE:source.tree};
 const attempt={schema:manifest.schema,target:name,attemptId,source,phase:mode,timeoutMs:300000,rollout:manifest.rollout,disabledReason:null,startedAt:new Date().toISOString(),auth_source:auth?.source??'none'};
 const state={...attempt,status:'running',steps:[]};
 const persist=()=>writeState({...state,steps:[...state.steps]});
 persist();
 try{
  const result={...attempt,steps:[]};
  const execute=async(phase,command,phaseAuth=phase)=>{
   state.phase=phase;state.timeoutMs=300000;persist();
   const value=await run(command,t.repository,commandEnv(t,phaseAuth,auth,baseEnv));
   if(phase==='preflight'){
    try{
     const facts=parseJsonOutput(value.output);
     const current=facts.current??facts.result?.current;
     const serving=current?.serving_source??current?.proof?.serving_source;
     if(serving)state.previousServing={...serving,version_id:current?.version_id??current?.proof?.version_id??null,deployment_id:current?.deployment_id??current?.proof?.deployment_id??null};
    }catch{}
   }
   const step={phase,...value};state.steps.push(step);result.steps.push(step);persist();return value;
  };
  if(mode==='preflight'){
   if(t.preflight)await execute('preflight',t.preflight);
   if(t.build)await execute('build',t.build);
  }else if(mode==='deploy'){
   if(t.preflight)await execute('preflight',t.preflight);
   if(t.build)await execute('build',t.build);
   if(!t.deploy)fail('RELEASE_DEPLOY_UNSUPPORTED',name);
   await execute('deploy',t.deploy);
   result.verifyCommand=await execute('verify',t.verify);
   result.verify=await verifyLive(t,auth,source,result.verifyCommand,{minCreatedAt:attempt.startedAt});
  }else if(mode==='verify'){
   result.verifyCommand=await execute('verify',t.verify);
   result.verify=await verifyLive(t,auth,source,result.verifyCommand);
  }else if(mode==='recover'){
   if(!t.recovery)fail('RELEASE_RECOVERY_UNSUPPORTED',name);
   const pending=readAttemptState(name,recoveryId);
   if(pending.status!=='failed'||pending.target!==name||pending.source?.head!==source.head||pending.source?.tree!==source.tree)
    fail('RELEASE_RECOVERY_ATTEMPT_MISMATCH',{target:name,attemptId:recoveryId});
   if(!pending.previousServing?.version_id||!pending.previousServing?.deployment_id||!/^[0-9a-f]{64}$/i.test(String(pending.failureLogSha256??'')))
    fail('RELEASE_RECOVERY_FACTS_MISSING',{attemptId:recoveryId});
   const command=expandCommand(t.recovery.command,{ATTEMPT_ID:recoveryId,RECOVERY_FILE:path.resolve(recoveryFile)});
   const recoveryResult=await execute('recover',command);
   const evidence=parseJsonOutput(recoveryResult.output,'RELEASE_RECOVERY_OUTPUT_INVALID');
   for(const field of t.recovery.contract.required){if(valueAt(evidence,field)==null)fail('RELEASE_RECOVERY_FACT_MISSING',field);}
   if(valueAt(evidence,'attempt_id')!==recoveryId||valueAt(evidence,'source.head')!==source.head||valueAt(evidence,'source.tree')!==source.tree
    ||!['candidate','previous'].includes(valueAt(evidence,'outcome'))
    ||!isDeepStrictEqual(valueAt(evidence,'previous_serving'),pending.previousServing)
    ||valueAt(evidence,'failed_log_sha256')!==pending.failureLogSha256)
    fail('RELEASE_RECOVERY_FACT_INVALID');
   const facts={attempt_id:recoveryId,target:name,source:pending.source,previous_serving:pending.previousServing,
    failed_log_sha256:pending.failureLogSha256,outcome:valueAt(evidence,'outcome')};
   const evidenceHash=digest(JSON.stringify(facts));
   if(valueAt(evidence,'evidence_sha256')!==evidenceHash)fail('RELEASE_RECOVERY_EVIDENCE_HASH_MISMATCH');
   result.recovery={...evidence,orchestrator_evidence_sha256:evidenceHash};
  }
  state.status='succeeded';state.finishedAt=new Date().toISOString();persist();
  console.log(JSON.stringify(result,null,2));
 }catch(error){
  state.status='failed';state.finishedAt=new Date().toISOString();state.error=error.message;state.detail=error.detail??null;
  state.failureLogSha256=error.detail?.outputSha256??digest(JSON.stringify(error.detail??{error:error.message}));
  persist();
  throw error;
 }finally{releaseLock();}
}
main().catch(error=>{console.error(JSON.stringify({error:error.message,detail:error.detail??null}));process.exitCode=1;});
