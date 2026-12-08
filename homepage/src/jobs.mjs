import {randomUUID} from 'node:crypto';
import {sourceKey} from './github-source.mjs';

export class SyncJobs {
  constructor(store,{now=Date.now}={}){this.store=store;this.db=store.db;this.now=now;}
  key(){const row=this.db.prepare("SELECT value FROM settings WHERE key='github_config'").get();return row?sourceKey(JSON.parse(row.value)):null;}
  latest(){return this.db.prepare('SELECT * FROM sync_jobs WHERE source_key=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(this.key())||null;}
  enqueue(){
    const key=this.key();if(!key)return null;
    const time=this.now();const id=randomUUID();
    this.db.prepare("INSERT OR IGNORE INTO sync_jobs(id,source_key,state,run_after,created_at,updated_at) VALUES (?,?,'queued',?,?,?)").run(id,key,time,time,time);
    return this.db.prepare("SELECT * FROM sync_jobs WHERE source_key=? AND state IN ('queued','running')").get(key);
  }
  recover(){this.db.prepare("UPDATE sync_jobs SET state=CASE WHEN attempts>=3 THEN 'failed' ELSE 'queued' END,error='服务中断，恢复未完成任务',run_after=?,updated_at=? WHERE state='running'").run(this.now(),this.now());}
  status(job){
    if(!job||job.source_key!==this.key())return;
    this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run('github_sync_status',JSON.stringify({...job,ok:job.state!=='failed',updatedAt:new Date(job.updated_at).toISOString()}));
  }
  claim(){
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.db.prepare("UPDATE sync_jobs SET state='cancelled',updated_at=? WHERE source_key<>? AND state IN ('queued','running')").run(this.now(),this.key());
      const job=this.db.prepare("SELECT * FROM sync_jobs WHERE state='queued' AND source_key=? AND run_after<=? ORDER BY created_at LIMIT 1").get(this.key(),this.now());
      if(job)this.db.prepare("UPDATE sync_jobs SET state='running',attempts=attempts+1,updated_at=? WHERE id=?").run(this.now(),job.id);
      this.db.exec('COMMIT');
      return job?this.db.prepare('SELECT * FROM sync_jobs WHERE id=?').get(job.id):null;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  async runNext(github,{onProgress=()=>{}}={}){
    const job=this.claim();if(!job)return null;this.status(job);
    const progress=({completed,total})=>{
      onProgress();
      this.db.prepare('UPDATE sync_jobs SET completed=?,total=?,updated_at=? WHERE id=?').run(completed,total,this.now(),job.id);
      this.status(this.db.prepare('SELECT * FROM sync_jobs WHERE id=?').get(job.id));
    };
    try{
      await github.syncContents({onProgress:progress});
      if(job.source_key!==this.key())this.db.prepare("UPDATE sync_jobs SET state='cancelled',updated_at=? WHERE id=?").run(this.now(),job.id);
      else{
        this.db.prepare("UPDATE sync_jobs SET state='succeeded',error=NULL,updated_at=? WHERE id=?").run(this.now(),job.id);
        this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run('github_last_synced',String(this.now()));
      }
    }catch(error){
      const cancelled=job.source_key!==this.key();
      const state=cancelled?'cancelled':job.attempts<3?'queued':'failed';
      const backoff=Math.min(300000,30000*2**(job.attempts-1));
      this.db.prepare('UPDATE sync_jobs SET state=?,error=?,run_after=?,updated_at=? WHERE id=?').run(state,error.status?error.message:'同步处理失败，请检查来源后重试',this.now()+backoff,this.now(),job.id);
    }
    const result=this.db.prepare('SELECT * FROM sync_jobs WHERE id=?').get(job.id);this.status(result);
    // Keep task history bounded while retaining active tasks and recent diagnostics.
    this.db.exec("DELETE FROM sync_jobs WHERE state NOT IN ('queued','running') AND id NOT IN (SELECT id FROM sync_jobs ORDER BY created_at DESC LIMIT 100)");
    return result;
  }
}
