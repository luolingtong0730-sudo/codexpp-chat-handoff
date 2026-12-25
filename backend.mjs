import {spawn,execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync,readdirSync,readFileSync,writeFileSync,mkdirSync,renameSync} from 'node:fs';
import {join,resolve,sep} from 'node:path';
import {homedir} from 'node:os';

const project=join(homedir(),'.codex','workspace','project-111-Codex一键交接');
const worker=join(project,'plugins','handoff','export.cjs');
const output=join(project,'交接记录');
const node=join(process.env.ProgramFiles,'nodejs','node.exe');
const windows=process.env.SystemRoot;
const taskTimeoutMs=30*60*1000;

function resolveCli() {
  const shell=join(windows,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const location=execFileSync(shell,['-NoProfile','-NonInteractive','-Command','(Get-AppxPackage OpenAI.Codex | Select-Object -First 1).InstallLocation'],{
    encoding:'utf8',windowsHide:true,timeout:10000
  }).trim();
  const cli=join(location,'app','resources','codex.exe');
  if(!location||!existsSync(cli))throw Error('未找到桌面端 Codex 命令行');
  return cli;
}
function stateFile(root,id) { return join(root,`${id}.json`); }
function readState(root,id) {
  const file=stateFile(root,id);
  try { return JSON.parse(readFileSync(file,'utf8')); }
  catch { return null; }
}
function writeState(root,id,value) {
  mkdirSync(root,{recursive:true});
  const file=stateFile(root,id);
  const temp=`${file}.${randomUUID()}.tmp`;
  writeFileSync(temp,JSON.stringify(value,null,2),{flag:'wx'});
  renameSync(temp,file);
}
function recentHistory(id='') {
  const entries=[];
  for(const folder of readdirSync(output,{withFileTypes:true}).filter(item=>item.isDirectory())) {
    const match=folder.name.match(/^\d{4}-\d\d-\d\d_\d{6}_([a-f0-9]{8})_[a-f0-9]{5}$/i);
    if(!match||(id&&match[1].toLowerCase()!==id.slice(-8).toLowerCase()))continue;
    const location=join(output,folder.name);
    const history=join(location,'历史对话记录.md');
    const summary=join(location,'AI交接.md');
    if(!existsSync(history))continue;
    const body=readFileSync(history,'utf8').slice(0,400);
    if(id&&!body.includes(`线程 ${id}`))continue;
    entries.push({
      folder:location,
      history,
      summary:existsSync(summary)?summary:'',
      title:(body.match(/^# (.+)$/m)?.[1]||'未命名对话').slice(0,100),
      time:(body.match(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/m)?.[0]||folder.name)
    });
  }
  return entries.sort((a,b)=>b.time.localeCompare(a.time)).slice(0,60);
}
function verifyPath(file) {
  if(typeof file!=='string'||!file)throw Error('记录路径无效');
  const resolved=resolve(file);
  if(!resolved.toLowerCase().startsWith(resolve(output).toLowerCase()+sep))throw Error('记录路径超出交接文件夹');
  if(!existsSync(resolved))throw Error('文件不存在');
  return resolved;
}

export default function createBackend(ctx) {
  const stateRoot=join(ctx.dataDir,'tasks');
  return {
    ready() { return existsSync(worker)&&existsSync(node)&&existsSync(resolveCli()); },
    history({id}) {
      if(id&&(typeof id!=='string'||!/^[\da-f-]{36}$/i.test(id)))throw Error('对话编号无效');
      return {entries:recentHistory(id||'').map(({history,summary,title,time})=>({history,summary,title,time}))};
    },
    open({file}) {
      const safe=verifyPath(file);
      spawn(join(windows,'explorer.exe'),[safe],{windowsHide:true,stdio:'ignore'});
      return {opened:true};
    },
    start({id}) {
      if(typeof id!=='string'||!/^[\da-f-]{36}$/i.test(id))throw Error('无法确认本机对话编号');
      const current=readState(stateRoot,id);
      if(current?.state==='running'&&Date.now()-current.updatedAt<taskTimeoutMs)return {job:current.job};
      const cli=resolveCli();
      const job=randomUUID();
      const task={id,job,state:'running',stage:'saving',progress:0,updatedAt:Date.now(),history:'',summary:'',error:''};
      writeState(stateRoot,id,task);
      const child=spawn(node,['--disable-warning=ExperimentalWarning',worker,'--ai',id,'--job',job],{
        windowsHide:true,cwd:project,env:{...process.env,HANDOFF_CLI:cli,HANDOFF_STATE_ROOT:stateRoot},stdio:'ignore'
      });
      child.once('error',error=>{
        const latest=readState(stateRoot,id);
        if(latest?.job!==job)return;
        Object.assign(latest,{state:'error',stage:'error',error:error.message,updatedAt:Date.now()});
        writeState(stateRoot,id,latest);
      });
      child.once('close',code=>{
        const latest=readState(stateRoot,id);
        if(latest?.job!==job||latest.state==='done'||latest.state==='error')return;
        Object.assign(latest,{state:'error',stage:'error',error:code===0?'任务结果未找到':'本机生成任务异常退出',updatedAt:Date.now()});
        writeState(stateRoot,id,latest);
      });
      const explorer=spawn(join(windows,'explorer.exe'),[output],{windowsHide:true,stdio:'ignore'});
      explorer.unref();
      return {job};
    },
    status({id,job,includeHistory=false}) {
      if(typeof id!=='string'||!/^[\da-f-]{36}$/i.test(id))throw Error('无法确认本机对话编号');
      let task=readState(stateRoot,id);
      if(!task)return {state:'idle'};
      if(job&&task.job!==job)throw Error('进度任务已过期，请重新打开历史记录');
      if(task.state==='running'&&Date.now()-task.updatedAt>taskTimeoutMs) {
        task={...task,state:'error',stage:'error',error:'任务进度超过 30 分钟没有更新，请重新生成',updatedAt:Date.now()};
        writeState(stateRoot,id,task);
      }
      const history=includeHistory?recentHistory():[];
      return {...task,history:history.map(({history,summary,title,time})=>({history,summary,title,time}))};
    }
  };
}
