// Quoted FTS phrases keep user input literal (no query operators or wildcard injection).
export function articleFilter(user,{query='',topic='',kind='',adminFilter=false,readyOnly=false}={}) {
  const clauses=['a.active=1'];const params=[];
  if(user?.role!=='admin'){
    clauses.push("a.ready=1 AND a.published=1 AND (a.access='public' OR (a.access='members' AND ?=1))");params.push(user?1:0);
    // 知识库栏是私人数据底座，只有管理员可见；列表、搜索、首页与计数共用此条件。
    clauses.push("a.kind<>'knowledge'");
  }else if(readyOnly)clauses.push('a.ready=1');
  if(topic){clauses.push('a.topic=?');params.push(topic);}
  if(kind){clauses.push('a.kind=?');params.push(kind);}
  if(query){
    if(adminFilter){clauses.push('(instr(lower(a.title),lower(?))>0 OR instr(lower(a.source_path),lower(?))>0)');params.push(query,query);}
    else if([...query].length>=3){clauses.push('a.rowid IN (SELECT rowid FROM article_search WHERE article_search MATCH ?)');params.push('"'+query.replaceAll('"','""')+'"');}
    else{clauses.push("instr(lower(a.title||char(10)||a.body||char(10)||a.tags),lower(?))>0");params.push(query);}
  }
  return {where:clauses.join(' AND '),params};
}
