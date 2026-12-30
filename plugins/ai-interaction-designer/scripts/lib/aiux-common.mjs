import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PLUGIN_ROOT = path.resolve(__dirname, '../..');
export const REFS_DIR = path.join(PLUGIN_ROOT, 'refs');

export const META_FIELDS = [
  { key: 'pageId', label: '页面编号' },
  { key: 'module', label: '所属模块' },
  { key: 'version', label: '版本/变更' },
  { key: 'entry', label: '入口' },
  { key: 'precondition', label: '前置条件' },
  { key: 'goal', label: '页面目标' },
  { key: 'relatedFlows', label: '关联流程' },
];

// A 全局通用规范：只含 A1–A5，固定分类不可改名。
export const GLOBAL_CATEGORIES = [
  { key: 'a1_timeNumberAmount', code: 'A1', title: '时间、数字与金额', firstKey: 'category', firstLabel: '类别' },
  { key: 'a2_feedback', code: 'A2', title: '反馈与提示', firstKey: 'category', firstLabel: '类别' },
  { key: 'a3_loadingDefault', code: 'A3', title: '加载与缺省状态', firstKey: 'category', firstLabel: '类别' },
  { key: 'a4_components', code: 'A4', title: '组件交互规范', firstKey: 'component', firstLabel: '组件' },
  { key: 'a5_hotspotAdaptation', code: 'A5', title: '热区与适配', firstKey: 'category', firstLabel: '类别' },
];

export const MODULE_TYPES = ['导航', '筛选', '列表项', '按钮', '输入', '选择', '弹窗', '浮层', '反馈', '加载', '只读信息'];

export const EVENT_TRIGGERS = [
  '点击', '双击', '长按', '滑动', '输入', '失焦', '滚动', '下拉刷新', '上拉加载', '进入页面', '返回', '定时', '系统事件',
];

export const STATE_NAMES = ['默认', '加载中', '空态', '失败', '无权限', '禁用'];
export const REQUIRED_STATES = ['默认', '加载中', '空态', '失败'];
export const STATE_SUFFIX = { 默认: '-D', 加载中: '-L', 空态: '-E', 失败: '-F', 无权限: '-N' };

export const FORM_TYPES = ['输入框', '文本域', '选择器', '上传'];
export const EXCEPTION_CATEGORIES = ['网络', '数据', '流程', '操作', '权限'];

export function globalRows(global, category) {
  const rows = global && Array.isArray(global[category.key]) ? global[category.key] : [];
  return rows
    .filter((row) => row && typeof row === 'object')
    .map((row, index) => ({
      no: index + 1,
      first: row[category.firstKey] || '',
      item: row.item || '',
      rule: row.rule || '',
      scope: row.scope || '',
    }));
}

export const REASON_LABELS = {
  'conversation-missing': '对话未提供',
  'business-rule': '业务规则',
  'api-dependent': '依赖接口',
  'visual-decision': '视觉取舍',
  other: '其他',
};

export function lineAt(text, index) {
  return text.slice(0, Math.max(0, index)).split('\n').length;
}

export function loadRefs(refsDir = 'refs') {
  const dir = path.isAbsolute(refsDir) ? refsDir : path.join(PLUGIN_ROOT, refsDir);
  const files = {
    whitelist: path.join(dir, 'td-whitelist.json'),
    tokens: path.join(dir, 'td-tokens.json'),
    icons: path.join(dir, 'td-icons.json'),
    schema: path.join(REFS_DIR, 'spec-schema.json'),
  };
  for (const [name, file] of Object.entries(files)) {
    if (!fs.existsSync(file)) throw new Error(`缺少 ${path.relative(PLUGIN_ROOT, file)}，插件安装不完整`);
  }
  return {
    whitelist: JSON.parse(fs.readFileSync(files.whitelist, 'utf8')),
    tokens: JSON.parse(fs.readFileSync(files.tokens, 'utf8')),
    icons: JSON.parse(fs.readFileSync(files.icons, 'utf8')),
    schema: JSON.parse(fs.readFileSync(files.schema, 'utf8')),
    refsDir: path.relative(PLUGIN_ROOT, dir).split(path.sep).join('/'),
  };
}

export function findSpecScript(html) {
  let m = html.match(/<script\b[^>]*\bid\s*=\s*(["'])aiux-spec\1[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) m = html.match(/<script\b[^>]*\bid\s*=\s*aiux-spec\b[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  const full = m[0];
  const text = m[2] !== undefined ? m[2] : m[1];
  const startOffset = html.indexOf(full) + full.indexOf('>') + 1;
  return {
    text,
    startOffset,
    line: lineAt(html, startOffset),
  };
}

export function readSpecFromHtml(html) {
  const script = findSpecScript(html);
  if (!script) {
    return { ok: false, error: '缺少 <script type="application/json" id="aiux-spec">', line: 1 };
  }
  const raw = script.text.trim();
  if (!raw) return { ok: false, error: '#aiux-spec 内容为空', line: script.line };
  try {
    return {
      ok: true,
      spec: JSON.parse(raw),
      raw,
      startOffset: script.startOffset,
      startLine: script.line,
    };
  } catch (err) {
    return { ok: false, error: `#aiux-spec JSON 解析失败：${err.message}`, line: script.line };
  }
}

export function inferRoot(file) {
  const dir = path.dirname(file);
  return path.basename(dir) === 'pages' ? path.dirname(dir) : dir;
}

export function listPages(target) {
  const resolved = path.resolve(process.cwd(), target);
  if (!fs.existsSync(resolved)) throw new Error(`路径不存在：${resolved}`);
  const stat = fs.statSync(resolved);
  if (stat.isFile()) {
    if (!resolved.toLowerCase().endsWith('.html')) throw new Error(`不是 HTML 文件：${resolved}`);
    return { root: inferRoot(resolved), files: [resolved] };
  }
  const pagesDir = path.join(resolved, 'pages');
  if (fs.existsSync(pagesDir) && fs.statSync(pagesDir).isDirectory()) {
    const files = fs
      .readdirSync(pagesDir)
      .filter((name) => name.toLowerCase().endsWith('.html'))
      .map((name) => path.join(pagesDir, name))
      .sort();
    return { root: resolved, files };
  }
  const files = fs
    .readdirSync(resolved)
    .filter((name) => name.toLowerCase().endsWith('.html'))
    .map((name) => path.join(resolved, name))
    .sort();
  return { root: resolved, files };
}

export function mdCell(value) {
  if (value === undefined || value === null) return '未填写';
  const text = typeof value === 'string' ? value : String(value);
  if (!text.trim()) return '未填写';
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

export function mdTable(headers, rows, emptyText = '未提供') {
  if (!Array.isArray(rows) || !rows.length) return `${emptyText}\n`;
  const head = `| ${headers.map(mdCell).join(' | ')} |`;
  const sep = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = rows.map((row) => `| ${row.map(mdCell).join(' | ')} |`).join('\n');
  return `${head}\n${sep}\n${body}\n`;
}

export function flattenStrings(value, prefix = '', out = []) {
  if (typeof value === 'string') {
    out.push({ path: prefix, value });
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => flattenStrings(item, `${prefix}[${index}]`, out));
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      flattenStrings(item, prefix ? `${prefix}.${key}` : key, out);
    }
  }
  return out;
}

export function readPage(targetFile) {
  const html = fs.readFileSync(targetFile, 'utf8');
  const parsed = readSpecFromHtml(html);
  return { file: targetFile, html, ...parsed };
}
