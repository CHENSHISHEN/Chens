import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assetDenial} from '../src/asset-policy.mjs';

const denied=(path,origin='')=>assetDenial({path,origin});

test('Office 文件一律禁发，扩展名不区分大小写',()=>{
  for(const name of ['a.docx','b.DOC','c.xlsx','d.XLS','e.xlsm','f.pptx','g.ppt','h.wps','i.odt','j.rtf'])
    assert.equal(denied(`Mybase/assets/documents/${name}`),'office',name);
  // 原始文件名是 Office 时，即使资产被重命名也要拒绝。
  assert.equal(denied('Mybase/assets/images/x.png','公司文档/报价.xlsx'),'office');
});

test('公司产品、售前、项目经历、交付文档目录下的附件禁发，目录名须整段匹配',()=>{
  for(const dir of ['公司产品','售前','项目经历','交付文档'])
    assert.equal(denied('Mybase/assets/images/x.png',`${dir}/子目录/x.png`),'directory',dir);
  // 目录出现在更深层同样拒绝；仓库路径本身包含这些目录也拒绝。
  assert.equal(denied('Mybase/assets/images/x.png','数据仓库/售前/x.png'),'directory');
  assert.equal(denied('Mybase/assets/项目经历/x.png'),'directory');
  // 一个资产对应多个原始位置（换行分隔）时，任一命中即拒绝。
  assert.equal(denied('Mybase/assets/images/x.png','数据库/Hive/x.png\n项目经历/a/x.png'),'directory');
  // 只是名称里含有这些字，不是同名目录，不应误伤。
  assert.equal(denied('Mybase/assets/images/x.png','数据库/项目经历笔记/x.png'),null);
});

test('简历按目录、文件名关键词和候选人编号禁发',()=>{
  assert.equal(denied('Mybase/assets/pdf/x.pdf','面试/简历/张翔 .pdf'),'resume');
  assert.equal(denied('Mybase/assets/pdf/20230629_C00197005-邓俊-ETL工程师.pdf'),'resume');
  assert.equal(denied('Mybase/assets/images/个人简历-头像.png'),'resume');
  assert.equal(denied('Mybase/assets/pdf/Resume_2026.pdf'),'resume');
  // 面试资料本身不是禁发目录。
  assert.equal(denied('Mybase/assets/images/20240419_sql调优.png','面试/sql优化/sql调优.png'),null);
});

test('来源未核验（origin 为 null）时一律拒绝，已核验但来源未知（空字符串）则按路径与文件名判断',()=>{
  assert.equal(denied('Mybase/assets/images/ok.png',null),'unverified');
  assert.equal(denied('Mybase/assets/images/ok.png',''),null);
});

test('普通图片和 PDF 放行，反斜杠与 Unicode 不同写法不能绕过',()=>{
  assert.equal(denied('Mybase/assets/images/20190424_MR.png','数据库/Hive/MR.png'),null);
  assert.equal(denied('Mybase/assets/pdf/手册.pdf','数据仓库/手册.pdf'),null);
  assert.equal(denied('Mybase/assets/images/x.png','项目经历\\wfwg\\x.png'),'directory');
  assert.equal(denied('Mybase/assets/images/x.png','项目经历/x.png'.normalize('NFD')),'directory');
  assert.equal(denied(undefined,undefined),null);
});
