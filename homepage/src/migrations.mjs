import {summary} from './content.mjs';
import {references} from './markdown.mjs';

export function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY,applied_at TEXT NOT NULL)');
  if(!db.prepare('SELECT 1 FROM schema_migrations WHERE version=1').get()){
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`ALTER TABLE articles ADD COLUMN summary TEXT NOT NULL DEFAULT '';
      ALTER TABLE articles ADD COLUMN ready INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE articles ADD COLUMN content_sha TEXT NOT NULL DEFAULT '';
      ALTER TABLE assets ADD COLUMN width INTEGER;
      ALTER TABLE assets ADD COLUMN height INTEGER;
      ALTER TABLE github_assets ADD COLUMN width INTEGER;
      ALTER TABLE github_assets ADD COLUMN height INTEGER;
      CREATE INDEX articles_listing ON articles(active,ready,position,updated DESC,id);
      CREATE INDEX articles_topic ON articles(active,topic,kind);
      CREATE INDEX articles_source ON articles(provider,source_key,active,source_path);
      CREATE INDEX aliases_source ON github_aliases(source_key,alias);
      CREATE VIRTUAL TABLE article_search USING fts5(title,body,tags,content='articles',content_rowid='rowid',tokenize='trigram');
      CREATE TRIGGER articles_search_insert AFTER INSERT ON articles BEGIN
        INSERT INTO article_search(rowid,title,body,tags) VALUES(new.rowid,new.title,new.body,new.tags);
      END;
      CREATE TRIGGER articles_search_delete AFTER DELETE ON articles BEGIN
        INSERT INTO article_search(article_search,rowid,title,body,tags) VALUES('delete',old.rowid,old.title,old.body,old.tags);
      END;
      CREATE TRIGGER articles_search_update AFTER UPDATE OF title,body,tags ON articles BEGIN
        INSERT INTO article_search(article_search,rowid,title,body,tags) VALUES('delete',old.rowid,old.title,old.body,old.tags);
        INSERT INTO article_search(rowid,title,body,tags) VALUES(new.rowid,new.title,new.body,new.tags);
      END;
      CREATE TABLE sync_jobs(id TEXT PRIMARY KEY,source_key TEXT NOT NULL,state TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,completed INTEGER NOT NULL DEFAULT 0,total INTEGER NOT NULL DEFAULT 0,error TEXT,run_after INTEGER NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
      CREATE UNIQUE INDEX sync_jobs_active ON sync_jobs(source_key) WHERE state IN ('queued','running');`);
    const update=db.prepare('UPDATE articles SET summary=?,ready=?,content_sha=? WHERE id=?');
    for(const a of db.prepare('SELECT id,body,provider,source_sha FROM articles').iterate())update.run(summary(a.body),a.provider==='github'&&!a.body?0:1,a.body?a.source_sha:'',a.id);
    db.exec("INSERT INTO article_search(article_search) VALUES('rebuild')");
    db.prepare('INSERT INTO schema_migrations VALUES (1,?)').run(new Date().toISOString());
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  }
  if(!db.prepare('SELECT 1 FROM schema_migrations WHERE version=2').get()){
    db.exec('BEGIN IMMEDIATE');
    try{
      db.exec("ALTER TABLE github_assets ADD COLUMN source_sha TEXT NOT NULL DEFAULT ''");
      db.prepare('INSERT INTO schema_migrations VALUES (2,?)').run(new Date().toISOString());
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  if(!db.prepare('SELECT 1 FROM schema_migrations WHERE version=3').get()){
    db.exec('BEGIN IMMEDIATE');
    try{
      db.exec("ALTER TABLE articles ADD COLUMN ref_targets TEXT NOT NULL DEFAULT '[]'; CREATE INDEX github_files_checked ON github_files(checked)");
      const update=db.prepare('UPDATE articles SET ref_targets=? WHERE id=?');
      for(const a of db.prepare('SELECT id,body FROM articles').iterate())update.run(JSON.stringify(references(a.body)),a.id);
      db.prepare('INSERT INTO schema_migrations VALUES (3,?)').run(new Date().toISOString());
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  if(!db.prepare('SELECT 1 FROM schema_migrations WHERE version=4').get()){
    db.exec('BEGIN IMMEDIATE');
    try{
      db.exec(`CREATE TABLE github_projects(owner TEXT NOT NULL,id INTEGER NOT NULL,name TEXT NOT NULL,description TEXT NOT NULL,language TEXT NOT NULL,stars INTEGER NOT NULL,forks INTEGER NOT NULL,fork INTEGER NOT NULL,archived INTEGER NOT NULL,pushed_at TEXT NOT NULL,PRIMARY KEY(owner,id));
        CREATE INDEX github_projects_recent ON github_projects(owner,pushed_at DESC,name);`);
      db.prepare('INSERT INTO schema_migrations VALUES (4,?)').run(new Date().toISOString());
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  if(!db.prepare('SELECT 1 FROM schema_migrations WHERE version=5').get()){
    db.exec('BEGIN IMMEDIATE');
    try{
      // origin 记录附件在知识库中的原始位置。NULL 表示尚未按禁发名单核验，下载时一律拒绝，直到下一次同步写入。
      db.exec('ALTER TABLE github_assets ADD COLUMN origin TEXT');
      db.prepare('INSERT INTO schema_migrations VALUES (5,?)').run(new Date().toISOString());
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  if(!db.prepare('SELECT 1 FROM schema_migrations WHERE version=6').get()){
    db.exec('BEGIN IMMEDIATE');
    try{
      // 本次任务写入过正文的文章 id（JSON 数组）。NULL 表示迁移前的旧任务，没有记录。
      db.exec('ALTER TABLE sync_jobs ADD COLUMN updated_notes TEXT');
      db.prepare('INSERT INTO schema_migrations VALUES (6,?)').run(new Date().toISOString());
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
}
