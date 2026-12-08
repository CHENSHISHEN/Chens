import {parentPort,workerData} from 'node:worker_threads';
import {Store} from './store.mjs';
import {GitHubSource} from './github-source.mjs';
import {SyncJobs} from './jobs.mjs';
import {GitHubProjects} from './github-projects.mjs';

const store=new Store(workerData.database);
const github=new GitHubSource(store,{token:workerData.token||''});
const jobs=new SyncJobs(store);
const projects=workerData.projectsOwner?new GitHubProjects(store,{owner:workerData.projectsOwner}):null;
jobs.recover();
let stopping=false,busy=false,projectsBusy=false,lastScheduled=0,finished=false;
const interval=workerData.interval||300000;
async function tick(){
  if(stopping||busy)return;busy=true;
  try{
    if(github.enabled()){
      const synced=Number(store.db.prepare("SELECT value FROM settings WHERE key='github_last_synced'").get()?.value||0);
      if(Date.now()-Math.max(synced,lastScheduled)>=interval){jobs.enqueue();lastScheduled=Date.now();}
      await jobs.runNext(github,{onProgress:()=>{if(stopping)throw Object.assign(new Error('服务关闭，任务等待恢复'),{status:503});}});
    }
  }catch{parentPort.postMessage({type:'error',message:'同步 worker 处理失败，将自动重试'});}
  finally{busy=false;if(stopping)finish();}
}
async function projectTick(){
  if(stopping||projectsBusy||!projects)return;projectsBusy=true;
  try{await projects.syncIfDue();}catch{/* Persisted project status controls retry; knowledge synchronization remains independent. */}
  finally{projectsBusy=false;if(stopping)finish();}
}
function finish(){if(busy||projectsBusy||finished)return;finished=true;clearInterval(timer);store.close();parentPort.close();}
const timer=setInterval(()=>{void tick();void projectTick();},1000);
parentPort.on('message',message=>{if(message.type==='stop'){stopping=true;if(!busy)finish();}else if(message.type==='wake')void tick();});
parentPort.postMessage({type:'ready'});
void tick();
void projectTick();
