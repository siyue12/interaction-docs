#!/usr/bin/env node
/**
 * aiux-export.mjs
 * 从页面内 #aiux-spec 生成逐页 Markdown 文档（A 全局通用规范 + B 页面交互说明）。
 * md 是生成物，唯一事实源仍是页面 JSON。
 *
 * 用法：
 *   node scripts/aiux-export.mjs [任务目录或页面文件] [--profile vue-next|mobile-vue] [--out docs]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  GLOBAL_CATEGORIES,
  REASON_LABELS,
  globalRows,
  listPages,
  mdTable,
  readSpecFromHtml,
} from './lib/aiux-common.mjs';
import {
  DEFAULT_PROFILE,
  getProfile,
  isValidProfile,
  profileList,
  readTaskProfile,
} from './lib/aiux-profiles.mjs';

function usage() {
  console.log(`用法：node scripts/aiux-export.mjs [任务目录或页面文件] [--profile vue-next|mobile-vue] [--out docs]

可选 profile：${profileList()}
默认从任务根目录的 aiux-profile.json 或页面 mcp.framework 自动判断，缺省 vue-next。

示例：
  node scripts/aiux-export.mjs .aiux
  node scripts/aiux-export.mjs .aiux/pages/order-list.html
  node scripts/aiux-export.mjs .aiux --out docs
  node scripts/aiux-export.mjs .aiux --profile mobile-vue
`);
}

function parseArgs(argv) {
  const options = { target: '.aiux', out: 'docs', help: false, profile: null };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--profile') {
      options.profile = argv[++i];
      if (!options.profile) throw new Error('--profile 需要 vue-next 或 mobile-vue');
    } else if (arg === '--out') {
      options.out = argv[++i];
      if (!options.out) throw new Error('--out 需要一个目录');
    } else if (arg.startsWith('-')) throw new Error(`未知参数：${arg}`);
    else rest.push(arg);
  }
  if (rest.length > 1) throw new Error('只接受一个任务目录或页面文件');
  if (rest.length === 1) options.target = rest[0];
  return options;
}

const arr = (value) => (Array.isArray(value) ? value : []);

function numbered(rows) {
  return rows.map((row, index) => [index + 1, ...row]);
}

// ---------- 前端开发自检清单 ----------
// 按交互文档结构（A 全局通用规范 A1–A5 + B 页面交互说明 元信息/1–5）逐节生成 checkbox；
// 章节与表格列顺序和逐页 md 一致，无内容的 5/6 整节省略。

function devChecklistForPage(spec, profile) {
  const title = spec.page && spec.page.name ? spec.page.name : '';
  const file = spec.page && spec.page.file ? spec.page.file : '';
  const meta = spec.meta || {};
  const lines = [];
  const add = (text) => lines.push(`- [ ] ${text}`);
  const note = (text) => lines.push(`- ${text}`);
  const sub = (level, text) => {
    lines.push('');
    lines.push(`${'#'.repeat(level)} ${text}`);
    lines.push('');
  };

  // ---------- A. 全局通用规范 ----------
  sub(4, 'A. 全局通用规范');
  let globalCount = 0;
  for (const cat of GLOBAL_CATEGORIES) {
    const rows = globalRows(spec.global, cat);
    if (!rows.length) continue;
    globalCount += rows.length;
    sub(5, `${cat.code}. ${cat.title}`);
    for (const row of rows) {
      add(`${row.first} · ${row.item}：${row.rule}（适用范围：${row.scope}）`);
    }
  }
  if (!globalCount) {
    lines.push('');
    add('本页未填写全局通用规范（按 A1–A5 补充）');
  }

  // ---------- B. 页面交互说明 ----------
  sub(4, 'B. 页面交互说明');

  sub(5, '页面元信息');
  add(`页面编号 ${meta.pageId || '未填写'}；页面名称 ${title}；所属模块 ${meta.module || '未填写'}`);
  add(`版本/变更：${meta.version || '未填写'}；入口：${meta.entry || '未填写'}`);
  add(`前置条件：${meta.precondition || '未填写'}；页面目标：${meta.goal || '未填写'}；关联流程：${meta.relatedFlows || '未填写'}`);

  const modules = arr(spec.modules);
  const states = arr(spec.states);
  const events = arr(spec.events);
  const forms = arr(spec.forms);
  const exceptions = arr(spec.exceptions);

  sub(5, '1. 模块清单');
  for (const mod of modules) {
    add(`${mod.no || ''}「${mod.name || '未命名'}」（${mod.type || '未填类型'}）${mod.component ? `使用 ${mod.component}` : ''}${mod.anchor ? `，锚点 data-aiux="${mod.anchor}"` : ''}；${mod.desc || '未提供说明'}`);
  }

  sub(5, '2. 交互事件表');
  for (const ev of events) {
    add(`${ev.no || ''} ${ev.element || ''} · ${ev.trigger || ''}：${ev.rule || '未提供'}`);
    note(`条件：${ev.precondition || '未提供'}｜反馈/动效：${ev.feedback || '未提供'}｜去向：${ev.target || '未提供'}｜异常/边界：${ev.boundary || '未提供'}｜埋点：${ev.tracking || '未提供'}${ev.anchor ? `｜锚点 data-aiux="${ev.anchor}"` : ''}`);
  }

  sub(5, '3. 状态清单');
  for (const st of states) {
    add(`${st.name || '未命名状态'}${st.suffix ? `（${st.suffix}）` : ''}：${st.trigger || '未提供'} → 展示：${st.content || '未提供'}；可操作：${st.actions || '未提供'}`);
  }

  if (forms.length) {
    sub(5, '4. 表单与校验');
    for (const f of forms) {
      add(`字段「${f.field}」：${f.type}，${f.required === '是' ? '必填' : '选填'}；限制：${f.limit || '未提供'}；校验时机：${f.trigger || '未提供'}；错误提示：「${f.message || ''}」`);
    }
  }

  if (exceptions.length) {
    sub(5, '5. 异常与边界');
    for (const ex of exceptions) {
      add(`${ex.category || ''} · ${ex.scene || ''}：${ex.rule || '未提供'}`);
    }
  }

  const questions = arr(spec.openQuestions);
  if (questions.length) {
    sub(5, '待确认问题');
    for (const q of questions) {
      note(`【待确认】${q.item}（${REASON_LABELS[q.reason] || q.reason || ''}，转给 ${q.owner || '未指定'}）`);
    }
  }

  const overrides = arr(spec.tokenOverrides);
  if (overrides.length) {
    sub(5, 'Token 覆写');
    for (const t of overrides) {
      add(`按登记值实现：${t.token} = ${t.value}${t.reason ? `（${t.reason}）` : ''}`);
    }
  }

  const gaps = arr(spec.gaps);
  if (gaps.length) {
    sub(5, 'TDesign 缺口登记');
    for (const g of gaps) {
      note(`【缺口】${g.gap}：${g.why}（批准人：${g.approver || '未指定'}）`);
    }
  }

  return `### ${title}（\`${file}\`）\n${lines.join('\n')}`.replace(/\n{3,}/g, '\n\n');
}

function renderDevChecklist(pages, profile) {
  const out = [];
  out.push('<!-- 由页面内 aiux-spec 生成，直接编辑会被覆盖。改页面 JSON 后重跑 aiux-export.mjs。 -->');
  out.push('');
  out.push('# 前端开发自检清单');
  out.push('');
  out.push('> 用途：前端开发完成后，逐条对照自查页面的**交互行为、样式与交互说明/设计稿是否一致**。勾完再提测。');
  out.push(`> 组件库：${profile.tdesignPackage}@${profile.tdesignVersion} ｜ Profile：${profile.id}（${profile.label}） ｜ 生成：${new Date().toLocaleString('zh-CN')}`);
  out.push('> 来源：每页 `aiux-spec`，按交互文档结构逐节生成（A 全局通用规范 A1–A5 + B 页面交互说明 元信息/1–5）；「【待确认：…】」表示对话未覆盖，实现前先与产品确认。');
  out.push('');
  for (const p of pages) {
    out.push(devChecklistForPage(p.spec, profile));
    out.push('');
  }
  return out.join('\n');
}

function renderMarkdown(page, spec, profile) {
  const out = [];
  const pageName = spec.page && spec.page.name ? spec.page.name : path.basename(page.file, '.html');
  const file = spec.page && spec.page.file ? spec.page.file : page.file;
  const meta = spec.meta || {};
  const pageId = meta.pageId || '未填写';

  out.push('<!-- 由页面内 aiux-spec 生成，直接编辑会被覆盖。改 JSON 才是正路。 -->');
  out.push('');
  out.push(`> 页面：\`${file}\` ｜ 组件库：${profile.tdesignPackage}@${profile.tdesignVersion} ｜ 生成：${new Date().toLocaleString('zh-CN')}`);
  out.push('');

  // ---------- A. 全局通用规范 ----------
  out.push('# A. 全局通用规范');
  out.push('');
  for (const cat of GLOBAL_CATEGORIES) {
    const rows = globalRows(spec.global, cat);
    if (!rows.length) continue;
    out.push(`## ${cat.code}. ${cat.title}`);
    out.push('');
    out.push(
      mdTable(
        ['序号', cat.firstLabel, '规则项', '规则内容', '适用范围'],
        numbered(rows.map((r) => [r.first, r.item, r.rule, r.scope])),
        '本模块不适用'
      )
    );
  }

  // ---------- B. 页面交互说明 ----------
  out.push('# B. 页面交互说明');
  out.push('');
  out.push(`## ${pageId} ${pageName}`);
  out.push('');

  out.push('### 页面元信息');
  out.push('');
  out.push(
    mdTable(
      ['序号', '字段', '内容'],
      numbered([
        ['页面编号', meta.pageId || '未填写'],
        ['页面名称', pageName],
        ['所属模块', meta.module || '未填写'],
        ['版本/变更', meta.version || '未填写'],
        ['入口', meta.entry || '未填写'],
        ['前置条件', meta.precondition || '未填写'],
        ['页面目标', meta.goal || '未填写'],
        ['关联流程', meta.relatedFlows || '未填写'],
      ]),
      '未填写'
    )
  );

  const modules = arr(spec.modules);
  const states = arr(spec.states);

  // 1. 模块清单
  out.push('### 1. 模块清单');
  out.push('');
  out.push(
    mdTable(
      ['序号', '编号', '模块/元素', '类型', '说明'],
      numbered(
        modules.map((m) => [
          m.no,
          m.name,
          m.type,
          m.component ? `${m.desc}（TDesign：${m.component}）` : m.desc,
        ])
      ),
      '未填写'
    )
  );

  // 2. 交互事件表
  out.push('### 2. 交互事件表');
  out.push('');
  out.push(
    mdTable(
      ['序号', '编号', '元素', '事件/触发', '前置条件', '交互规则', '反馈/动效', '去向', '异常/边界', '埋点'],
      numbered(
        arr(spec.events).map((e) => [
          e.no,
          e.element,
          e.trigger,
          e.precondition,
          e.rule,
          e.feedback,
          e.target,
          e.boundary,
          e.tracking,
        ])
      ),
      '未填写'
    )
  );

  // 3. 状态清单
  out.push('### 3. 状态清单');
  out.push('');
  out.push(
    mdTable(
      ['序号', '状态', '触发条件', '展示内容', '可操作项'],
      numbered(
        states.map((s) => [
          s.suffix ? `${s.name}（${s.suffix}）` : s.name,
          s.trigger,
          s.content,
          s.actions,
        ])
      ),
      '未填写'
    )
  );

  // 4. 表单与校验：无表单时整节省略
  const forms = arr(spec.forms);
  if (forms.length) {
    out.push('### 4. 表单与校验');
    out.push('');
    out.push(
      mdTable(
        ['序号', '字段', '类型', '必填', '限制', '校验时机', '错误提示'],
        numbered(forms.map((f) => [f.field, f.type, f.required, f.limit, f.trigger, f.message])),
        '未填写'
      )
    );
  }

  // 5. 异常与边界：无内容时整节省略
  const exceptions = arr(spec.exceptions);
  if (exceptions.length) {
    out.push('### 5. 异常与边界');
    out.push('');
    out.push(
      mdTable(
        ['序号', '类别', '场景', '处理规则'],
        numbered(exceptions.map((e) => [e.category, e.scene, e.rule])),
        '未填写'
      )
    );
  }

  // 待确认问题（模板规则 10：列在末尾；不作为固定章节编号）
  const questions = arr(spec.openQuestions);
  if (questions.length) {
    out.push('### 待确认问题');
    out.push('');
    out.push(
      mdTable(
        ['序号', '待确认问题', '原因', '转给'],
        numbered(questions.map((q) => [q.item, REASON_LABELS[q.reason] || q.reason || '', q.owner || ''])),
        '无'
      )
    );
  }
  out.push('');
  return out.join('\n');
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }
  const { root, files } = listPages(options.target);
  if (!files.length) throw new Error(`没有找到页面 HTML：${root}`);

  const taskProfile = readTaskProfile(root);
  const firstParsed = readSpecFromHtml(fs.readFileSync(files[0], 'utf8'));
  const firstFramework = firstParsed.ok ? firstParsed.spec?.mcp?.framework : null;
  const profileName =
    options.profile ||
    (taskProfile && taskProfile.id) ||
    (isValidProfile(firstFramework) ? firstFramework : DEFAULT_PROFILE);
  const profile = getProfile(profileName);

  const outDir = path.isAbsolute(options.out) ? options.out : path.join(root, options.out);
  fs.mkdirSync(outDir, { recursive: true });

  const written = [];
  const failed = [];
  const okSpecs = [];
  for (const file of files) {
    const html = fs.readFileSync(file, 'utf8');
    const parsed = readSpecFromHtml(html);
    if (!parsed.ok) {
      failed.push({ file, error: parsed.error });
      continue;
    }
    const spec = parsed.spec;
    okSpecs.push({ spec });
    const rel = path.relative(root, file).split(path.sep).join('/');
    const page = { file: rel, absFile: file };
    const md = renderMarkdown(page, spec, profile);
    const base = path.basename(file, '.html');
    const dest = path.join(outDir, `${base}.md`);
    fs.writeFileSync(dest, md, 'utf8');
    written.push(dest);
  }

  // 第 8 张：前端开发自检清单（只要有一页解析成功就生成）
  if (okSpecs.length) {
    const checklistDest = path.join(outDir, '前端开发自检清单.md');
    fs.writeFileSync(checklistDest, renderDevChecklist(okSpecs, profile), 'utf8');
    written.push(checklistDest);
  }

  for (const f of written) console.log(`已生成 ${f}`);
  for (const f of failed) console.error(`跳过 ${f.file}：${f.error}`);
  if (failed.length) process.exitCode = 1;
}

try {
  main();
} catch (err) {
  console.error(`aiux-export 失败：${err.message}`);
  usage();
  process.exitCode = 2;
}
