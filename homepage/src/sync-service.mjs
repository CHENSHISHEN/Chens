import {Worker} from 'node:worker_threads';

export function startSyncService({database,githubToken='',interval=300000,projectsOwner}){
  let worker,timer,closing=false;
  function start(){
    worker=new Worker(new URL('./sync-worker.mjs',import.meta.url),{workerData:{database,token:githubToken,interval,projectsOwner}});
    worker.on('message',message=>{if(message.type==='error')console.error(message.message);});
    worker.on('error',()=>console.error('同步 worker 异常，等待恢复'));
    worker.on('exit',()=>{if(!closing){timer=setTimeout(start,1000);timer.unref();}});
  }
  start();
  return {
    notify(){if(!closing)worker.postMessage({type:'wake'});},
    async close(){
      closing=true;clearTimeout(timer);
      if(worker.threadId===-1)return;
      await new Promise(resolve=>{
        const deadline=setTimeout(()=>{void worker.terminate();},20000);
        worker.once('exit',()=>{clearTimeout(deadline);resolve();});
        worker.postMessage({type:'stop'});
      });
    },
  };
}
