#!/usr/bin/env node
/**
 * aiux-check.mjs
 * 校验页面内嵌的 aiux-spec 与页面实现，0 违规后生成前端自检清单。
 *
 * 用法：
 *   node scripts/aiux-check.mjs [任务目录或页面文件] [--profile vue-next|mobile-vue] [--json] [--selfcheck] [--no-selfcheck]
 *
 * 默认目标为当前目录下的 .aiux。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  EVENT_TRIGGERS,
  EXCEPTION_CATEGORIES,
  FORM_TYPES,
  GLOBAL_CATEGORIES,
  META_FIELDS,
  MODULE_TYPES,
  PLUGIN_ROOT,
  REASON_LABELS,
  REQUIRED_STATES,
  STATE_NAMES,
  STATE_SUFFIX,
  flattenStrings,
  globalRows,
  lineAt,
  listPages,
  loadRefs,
  mdCell,
  readSpecFromHtml,
} from './lib/aiux-common.mjs';
import {
  DEFAULT_PROFILE,
  getProfile,
  isValidProfile,
  profileList,
  readTaskProfile,
} from './lib/aiux-profiles.mjs';

const CSS_COLOR_NAMES = new Set(
  `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood
  cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray
  darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen
  darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue
  firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew
  hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan
  lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray
  lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue
  mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred
  midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid
  palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple
  rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue
  slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white
  whitesmoke yellow yellowgreen`
    .split(/\s+/)
    .filter(Boolean)
);

const NATIVE_CONTROLS = new Set(['button', 'input', 'select', 'textarea', 'table']);
// \x54ODO 是英文待办占位词的转义写法，避免插件校验器把源码里的规则词当成未完成占位。
const BANNED_PLACEHOLDERS = /待填写|待生成|空壳页|\b\x54ODO\b|\bTBD\b/i;
const COLOR_PROPS = /^(color|background|background-color|background-image|fill|stroke|caret-color|accent-color|text-decoration-color)$/i;
const BORDER_PROPS = /^(border|border-(top|right|bottom|left)|border-(top|right|bottom|left)-color|outline|outline-color)$/i;
const REQUIRED_SECTIONS = [
  'schema',
  'page',
  'mcp',
  'summary',
  'meta',
  'global',
  'modules',
  'events',
  'states',
  'forms',
  'exceptions',
  'openQuestions',
];
const PAGE_ID_RE = /^[A-Z][A-Z0-9]*-P\d{2}$/;
const EVENT_NO_RE = /^[A-Z][A-Z0-9]*-P\d{2}-\d{2}$/;

function usage() {
  console.log(`用法：node scripts/aiux-check.mjs [任务目录或页面文件] [--profile vue-next|mobile-vue] [--json] [--selfcheck] [--no-selfcheck]

可选 profile：${profileList()}
默认从任务根目录的 aiux-profile.json 或页面 mcp.framework 自动判断，缺省 vue-next。

默认：传入目录（任务根）且 0 违规时写 自检清单.md；传入单个页面文件时不写，除非加 --selfcheck。

示例：
  node scripts/aiux-check.mjs .aiux
  node scripts/aiux-check.mjs .aiux --json
  node scripts/aiux-check.mjs .aiux/pages/order-list.html
  node scripts/aiux-check.mjs .aiux/pages/order-list.html --selfcheck
  node scripts/aiux-check.mjs .aiux --profile mobile-vue
`);
}

function parseArgs(argv) {
  const options = { target: '.aiux', json: false, selfcheck: null, help: false, profile: null };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') options.json = true;
    else if (arg === '--selfcheck') options.selfcheck = true;
    else if (arg === '--no-selfcheck') options.selfcheck = false;
    else if (arg === '--profile') {
      options.profile = argv[++i];
      if (!options.profile) throw new Error('--profile 需要 vue-next 或 mobile-vue');
    } else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg.startsWith('-')) throw new Error(`未知参数：${arg}`);
    else rest.push(arg);
  }
  if (rest.length > 1) throw new Error('只接受一个任务目录或页面文件');
  if (rest.length === 1) options.target = rest[0];
  return options;
}

function isNonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function blankKeepLines(text) {
  return text.replace(/[^\n]/g, ' ');
}

function maskNonMarkup(html) {
  let out = html.replace(/<!--[\s\S]*?-->/g, (m) => blankKeepLines(m));
  out = out.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => blankKeepLines(m));
  return out;
}

function parseAttrs(text) {
  const attrs = {};
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  while ((m = re.exec(text))) {
    const name = m[1].toLowerCase();
    let value = '';
    if (m[2] !== undefined) value = m[2];
    else if (m[3] !== undefined) value = m[3];
    else if (m[4] !== undefined) value = m[4];
    attrs[name] = value;
  }
  return attrs;
}

function scanTags(markup) {
  const tags = [];
  let i = 0;
  while (i < markup.length) {
    const lt = markup.indexOf('<', i);
    if (lt < 0) break;
    const next = markup[lt + 1];
    if (next === '!' || next === '/' || next === '?') {
      const end = markup.indexOf('>', lt);
      i = end < 0 ? markup.length : end + 1;
      continue;
    }
    let j = lt + 1;
    let quote = null;
    while (j < markup.length) {
      const ch = markup[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j += 1;
    }
    if (j >= markup.length) break;
    const inner = markup.slice(lt + 1, j);
    const nameMatch = inner.match(/^([a-zA-Z][a-zA-Z0-9:_-]*)/);
    if (nameMatch) {
      tags.push({
        name: nameMatch[1].toLowerCase(),
        attrs: parseAttrs(inner.slice(nameMatch[0].length)),
        offset: lt,
        line: lineAt(markup, lt),
      });
    }
    i = j + 1;
  }
  return tags;
}

function extractStyleBlocks(html) {
  const blocks = [];
  const re = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let m;
  while ((m = re.exec(html))) {
    const start = m.index + m[0].indexOf('>') + 1;
    blocks.push({ text: m[1], startOffset: start });
  }
  return blocks;
}

function stripCssComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => blankKeepLines(m));
}

function parseDeclsOnly(text, baseOffset, out) {
  let start = 0;
  for (let i = 0; i <= text.length; i += 1) {
    if (i === text.length || text[i] === ';') {
      const seg = text.slice(start, i);
      if (seg.indexOf('{') < 0 && seg.indexOf('}') < 0) {
        const colon = seg.indexOf(':');
        if (colon > 0) {
          const prop = seg.slice(0, colon).trim();
          const value = seg.slice(colon + 1).trim();
          if (/^-{0,2}[A-Za-z][A-Za-z0-9-]*$/.test(prop) && value) {
            out.push({ prop, value, offset: baseOffset + start + colon + 1 });
          }
        }
      }
      start = i + 1;
    }
  }
}

function parseCssBlocks(css, baseOffset, out) {
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth += 1;
      else if (css[j] === '}') depth -= 1;
      j += 1;
    }
    const end = depth === 0 ? j - 1 : css.length;
    const content = css.slice(open + 1, end);
    parseDeclsOnly(content, baseOffset + open + 1, out);
    parseCssBlocks(content, baseOffset + open + 1, out);
    i = j;
  }
}

function hasColorLiteral(value) {
  if (/#[0-9a-fA-F]{3,8}\b/.test(value)) return true;
  if (/\b(rgba?|hsla?)\s*\(/i.test(value)) return true;
  const withoutVars = value.replace(/var\([^)]*\)/g, ' ');
  const words = withoutVars.toLowerCase().match(/[a-z]+/g) || [];
  return words.some((word) => CSS_COLOR_NAMES.has(word));
}

function findLineInRaw(html, startOffset, raw, keys) {
  if (!keys || !keys.length) return lineAt(html, startOffset);
  let from = 0;
  let last = -1;
  for (const key of keys) {
    const needle = `"${key}"`;
    const idx = raw.indexOf(needle, from);
    if (idx < 0) continue;
    last = idx;
    from = idx + needle.length;
  }
  if (last < 0) return lineAt(html, startOffset);
  return lineAt(html, startOffset + last);
}

function makeReporter(html, parsed) {
  const errors = [];
  const warnings = [];
  const lineFor = (keys) => findLineInRaw(html, parsed.startOffset, parsed.raw, keys);
  return {
    errors,
    warnings,
    error(check, line, message) {
      errors.push({ check, line, message });
    },
    warn(check, line, message) {
      warnings.push({ check, line, message });
    },
    lineFor,
  };
}

function checkCompleteness(spec, rep) {
  const missing = REQUIRED_SECTIONS.filter((key) => !(key in spec));
  if (missing.length) rep.error(1, rep.lineFor(['schema']), `缺章节：${missing.join('、')}`);
  if (spec.schema !== 'aiux/spec@2') rep.error(1, rep.lineFor(['schema']), 'schema 必须是 aiux/spec@2');
  if (!isObject(spec.page)) {
    rep.error(1, rep.lineFor(['page']), '缺 page 对象');
  } else {
    if (!isNonEmpty(spec.page.name)) rep.error(1, rep.lineFor(['page', 'name']), 'page.name 为空');
    if (!isNonEmpty(spec.page.file)) rep.error(1, rep.lineFor(['page', 'file']), 'page.file 为空');
  }
  if (!isObject(spec.mcp)) {
    rep.error(1, rep.lineFor(['mcp']), '缺 mcp 对象');
  } else {
    if (!isNonEmpty(spec.mcp.package)) rep.error(1, rep.lineFor(['mcp', 'package']), 'mcp.package 为空');
    if (!isNonEmpty(spec.mcp.version)) rep.error(1, rep.lineFor(['mcp', 'version']), 'mcp.version 为空');
    if (!Array.isArray(spec.mcp.checkedComponents) || !spec.mcp.checkedComponents.length) {
      rep.error(1, rep.lineFor(['mcp', 'checkedComponents']), 'mcp.checkedComponents 至少要有一个组件');
    }
  }
  if (!Array.isArray(spec.summary) || !spec.summary.length) {
    rep.error(1, rep.lineFor(['summary']), 'summary 不能为空');
  } else {
    spec.summary.forEach((line, index) => {
      if (!isNonEmpty(line)) rep.error(1, rep.lineFor(['summary']), `summary[${index}] 为空`);
    });
  }

  // 页面元信息（B 部分）
  const meta = spec.meta;
  if (!isObject(meta)) {
    rep.error(1, rep.lineFor(['meta']), '缺 meta 对象（页面元信息）');
  } else {
    for (const field of META_FIELDS) {
      if (!isNonEmpty(meta[field.key])) {
        rep.error(1, rep.lineFor(['meta', field.key]), `页面元信息「${field.label}」为空`);
      }
    }
    if (isNonEmpty(meta.pageId) && !PAGE_ID_RE.test(meta.pageId)) {
      rep.error(1, rep.lineFor(['meta', 'pageId']), `页面编号要写成 模块代码-P两位序号（如 ORD-P01），当前是 ${meta.pageId}`);
    }
  }

  // A 全局通用规范：只含 A1–A5
  const global = spec.global;
  if (!isObject(global)) {
    rep.error(1, rep.lineFor(['global']), '缺 global 对象（A 全局通用规范）');
  } else {
    let totalRows = 0;
    for (const cat of GLOBAL_CATEGORIES) {
      const rows = global[cat.key];
      if (!Array.isArray(rows)) {
        rep.error(1, rep.lineFor(['global', cat.key]), `global.${cat.key}（${cat.code} ${cat.title}）必须是数组`);
        continue;
      }
      rows.forEach((row, index) => {
        totalRows += 1;
        const line = rep.lineFor(['global', cat.key]);
        if (!isObject(row)) {
          rep.error(1, line, `${cat.code} 第 ${index + 1} 行必须是对象`);
          return;
        }
        for (const key of [cat.firstKey, 'item', 'rule', 'scope']) {
          if (!isNonEmpty(row[key])) {
            rep.error(1, line, `${cat.code} 第 ${index + 1} 行缺 ${key}`);
          }
        }
      });
    }
    if (!totalRows) rep.warn(1, rep.lineFor(['global']), 'A 全局通用规范为空；按 A1–A5 补适用于本页的规则');
  }

  // 1. 模块清单
  if (!Array.isArray(spec.modules) || !spec.modules.length) {
    rep.error(1, rep.lineFor(['modules']), 'modules（1. 模块清单）至少要有一个模块/元素');
  } else {
    const seen = new Map();
    spec.modules.forEach((mod, index) => {
      const line = rep.lineFor(['modules']);
      if (!isObject(mod)) {
        rep.error(1, line, `modules[${index}] 必须是对象`);
        return;
      }
      if (!isNonEmpty(mod.no)) rep.error(1, line, `modules[${index}] 缺编号 no`);
      else {
        if (!/^\d{2}$/.test(mod.no)) rep.error(1, line, `模块编号要写成两位数字（如 01），当前是 ${mod.no}`);
        if (seen.has(mod.no)) rep.error(1, line, `模块编号重复：${mod.no}`);
        else seen.set(mod.no, true);
      }
      if (!isNonEmpty(mod.name)) rep.error(1, line, `模块 ${mod.no || index + 1} 缺名称 name`);
      if (!isNonEmpty(mod.type)) rep.error(1, line, `模块 ${mod.no || index + 1} 缺类型 type`);
      else if (!MODULE_TYPES.includes(mod.type)) {
        rep.error(1, line, `模块 ${mod.no || index + 1} 类型不在枚举内：${mod.type}`);
      }
      if (!isNonEmpty(mod.desc)) rep.error(1, line, `模块 ${mod.no || index + 1} 缺说明 desc`);
    });
  }

  // 2. 交互事件表
  if (!Array.isArray(spec.events) || !spec.events.length) {
    rep.error(1, rep.lineFor(['events']), 'events（2. 交互事件表）至少要有一条事件');
  } else {
    spec.events.forEach((ev, index) => {
      const line = rep.lineFor(['events']);
      if (!isObject(ev)) {
        rep.error(1, line, `events[${index}] 必须是对象`);
        return;
      }
      const label = ev.no || `events[${index}]`;
      for (const key of ['no', 'element', 'trigger', 'precondition', 'rule', 'feedback', 'target', 'boundary', 'tracking', 'anchor']) {
        if (!isNonEmpty(ev[key])) rep.error(1, line, `事件 ${label} 缺 ${key}`);
      }
      if (isNonEmpty(ev.trigger) && !EVENT_TRIGGERS.includes(ev.trigger)) {
        rep.error(1, line, `事件 ${label} 的事件/触发不在枚举内：${ev.trigger}`);
      }
    });
  }

  // 3. 状态清单
  if (!Array.isArray(spec.states)) {
    rep.error(1, rep.lineFor(['states']), 'states（3. 状态清单）必须是数组');
  } else {
    const names = new Set();
    spec.states.forEach((st, index) => {
      const line = rep.lineFor(['states']);
      if (!isObject(st)) {
        rep.error(1, line, `states[${index}] 必须是对象`);
        return;
      }
      if (!isNonEmpty(st.name)) rep.error(1, line, `states[${index}] 缺状态名 name`);
      else if (!STATE_NAMES.includes(st.name)) {
        rep.error(1, line, `状态名不在枚举内：${st.name}`);
      } else {
        names.add(st.name);
        const expected = STATE_SUFFIX[st.name];
        if (expected && isNonEmpty(st.suffix) && st.suffix !== expected) {
          rep.error(1, line, `状态「${st.name}」后缀应为 ${expected}，当前是 ${st.suffix}`);
        }
      }
      for (const key of ['trigger', 'content', 'actions']) {
        if (!isNonEmpty(st[key])) rep.error(1, line, `状态 ${st.name || index + 1} 缺 ${key}`);
      }
    });
    for (const required of REQUIRED_STATES) {
      if (!names.has(required)) {
        rep.error(4, rep.lineFor(['states']), `状态清单缺「${required}」；模板要求至少覆盖默认、加载中、空态、失败`);
      }
    }
  }

  // 4. 表单与校验（空数组表示整节省略）
  if (!Array.isArray(spec.forms)) {
    rep.error(1, rep.lineFor(['forms']), 'forms（4. 表单与校验）必须是数组；无表单写 []');
  } else {
    spec.forms.forEach((form, index) => {
      const line = rep.lineFor(['forms']);
      if (!isObject(form)) {
        rep.error(1, line, `forms[${index}] 必须是对象`);
        return;
      }
      for (const key of ['field', 'type', 'required', 'limit', 'trigger', 'message']) {
        if (!isNonEmpty(form[key])) rep.error(1, line, `表单第 ${index + 1} 行缺 ${key}`);
      }
      if (isNonEmpty(form.type) && !FORM_TYPES.includes(form.type)) {
        rep.error(1, line, `表单字段 ${form.field || index + 1} 类型不在枚举内：${form.type}`);
      }
      if (isNonEmpty(form.required) && !['是', '否'].includes(form.required)) {
        rep.error(1, line, `表单字段 ${form.field || index + 1} 必填只能写「是」或「否」`);
      }
    });
  }

  // 5. 异常与边界（空数组表示整节省略）
  if (!Array.isArray(spec.exceptions)) {
    rep.error(1, rep.lineFor(['exceptions']), 'exceptions（5. 异常与边界）必须是数组；无内容写 []');
  } else {
    spec.exceptions.forEach((ex, index) => {
      const line = rep.lineFor(['exceptions']);
      if (!isObject(ex)) {
        rep.error(1, line, `exceptions[${index}] 必须是对象`);
        return;
      }
      for (const key of ['category', 'scene', 'rule']) {
        if (!isNonEmpty(ex[key])) rep.error(1, line, `异常第 ${index + 1} 行缺 ${key}`);
      }
      if (isNonEmpty(ex.category) && !EXCEPTION_CATEGORIES.includes(ex.category)) {
        rep.error(1, line, `异常类别不在枚举内：${ex.category}`);
      }
    });
  }

  if (spec.tokenOverrides !== undefined && !Array.isArray(spec.tokenOverrides)) {
    rep.error(1, rep.lineFor(['tokenOverrides']), 'tokenOverrides 必须是数组');
  }
  if (!Array.isArray(spec.openQuestions)) rep.error(1, rep.lineFor(['openQuestions']), 'openQuestions 必须是数组');
}

function checkModuleAnchors(spec, anchors, rep) {
  if (!Array.isArray(spec.modules)) return;
  for (const mod of spec.modules) {
    if (!isObject(mod) || !isNonEmpty(mod.anchor)) continue;
    const line = rep.lineFor(['modules']);
    if (/^[#.[]/.test(mod.anchor)) {
      rep.error(3, line, `模块 ${mod.no || ''} 的 anchor 只写 data-aiux 的值，不要带 # 或选择器：${mod.anchor}`);
    } else if (!anchors.has(mod.anchor)) {
      rep.error(3, line, `锚点不可达：找不到 data-aiux="${mod.anchor}"`);
    }
  }
}

function checkEvents(spec, anchors, rep) {
  const events = Array.isArray(spec.events) ? spec.events : [];
  if (!events.length) {
    rep.error(2, rep.lineFor(['events']), '交互事件表为空；确认这一页真的没有交互');
    return [];
  }
  const ids = new Map();
  const pageId = isNonEmpty(spec.meta?.pageId) ? spec.meta.pageId : '';
  for (const item of events) {
    if (!isObject(item)) {
      rep.error(2, rep.lineFor(['events']), '交互事件必须是对象');
      continue;
    }
    const noLine = isNonEmpty(item.no) ? rep.lineFor([item.no]) : rep.lineFor(['events']);
    if (!isNonEmpty(item.no)) rep.error(2, noLine, '交互事件缺编号 no');
    else {
      if (ids.has(item.no)) rep.error(2, noLine, `事件编号重复：${item.no}`);
      else ids.set(item.no, true);
      if (!EVENT_NO_RE.test(item.no)) {
        rep.error(2, noLine, `事件编号要写成 页面编号-两位序号（如 ORD-P03-01），当前是 ${item.no}`);
      } else if (pageId && !item.no.startsWith(`${pageId}-`)) {
        rep.error(2, noLine, `事件编号 ${item.no} 与页面编号 ${pageId} 不一致`);
      }
    }
    if (isNonEmpty(item.anchor)) {
      if (/^[#.[]/.test(item.anchor)) {
        rep.error(3, noLine, `anchor 只写 data-aiux 的值，不要带 # 或选择器：${item.anchor}`);
      } else if (!anchors.has(item.anchor)) {
        rep.error(3, noLine, `锚点不可达：找不到 data-aiux="${item.anchor}"`);
      }
    }
    if (isNonEmpty(item.rule) && /^示例[:：]/.test(item.rule)) {
      rep.warn(11, noLine, '这条还是骨架示例文案，替换成真实交互');
    }
  }
  return events;
}


function checkTagsAndCss(html, spec, refs, anchors, rep, profile) {
  const markup = maskNonMarkup(html);
  const tags = scanTags(markup);
  const whitelist = refs.whitelist;
  const iconSet = new Set(refs.icons.icons);
  const tokenSet = new Set(refs.tokens.names);
  const checkedItems = Array.isArray(spec.mcp?.checkedComponents) ? spec.mcp.checkedComponents : [];
  const checked = new Set(checkedItems.map((x) => String(x).toLowerCase()));
  const allComponents = new Set();
  for (const info of Object.values(whitelist.tags)) {
    allComponents.add(String(info.component).toLowerCase());
    allComponents.add(String(info.family).toLowerCase());
  }

  const usedTags = new Map();
  const usedIcons = [];
  const definedTokens = new Map();

  for (const tag of tags) {
    if (tag.name === 'svg') {
      rep.error(8, tag.line, '页面不要内联 SVG；图标只用 <t-icon name="..."></t-icon>');
    }
    if (NATIVE_CONTROLS.has(tag.name)) {
      rep.error(5, tag.line, `出现原生 <${tag.name}>；改用 TDesign 组件`);
    }
    if (tag.name.startsWith('t-')) {
      if (!usedTags.has(tag.name)) usedTags.set(tag.name, tag);
      if (!whitelist.tags[tag.name]) {
        rep.error(6, tag.line, `<${tag.name}> 不在 TDesign 白名单`);
        continue;
      }
      const info = whitelist.tags[tag.name];
      if (info.public === false) {
        rep.warn(6, tag.line, `<${tag.name}> 是内部标签，页面不要直接使用`);
      }
    }
    if (tag.name === 't-icon') {
      const dynamic = tag.attrs[':name'] !== undefined || tag.attrs['v-bind:name'] !== undefined;
      const name = tag.attrs.name;
      if (dynamic) {
        rep.error(8, tag.line, 't-icon 的 name 不能动态绑定；静态写死才能校验');
      } else if (!isNonEmpty(name)) {
        rep.error(8, tag.line, 't-icon 缺 name');
      } else if (name.indexOf('{{') >= 0) {
        rep.error(8, tag.line, `t-icon 的 name 不能是模板表达式：${name}`);
      } else if (!iconSet.has(name)) {
        rep.error(8, tag.line, `图标名不存在：${name}；先用 MCP search-icon 核实`);
      } else {
        usedIcons.push(name);
      }
    }
    if (tag.attrs['data-aiux'] !== undefined) {
      const value = tag.attrs['data-aiux'];
      if (!isNonEmpty(value)) rep.warn(3, tag.line, 'data-aiux 是空值');
      else anchors.set(value, tag);
    }
  }

  // 运行依赖（文件名由 profile 决定，两个 profile 目前都叫 tdesign.min.js/css）
  const runtime = profile.runtime;
  if (!html.includes('aiux-panel.js')) rep.error(12, 1, '缺少 aiux-panel.js，交互说明面板不会出现');
  if (!html.includes('aiux-panel.css')) rep.error(12, 1, '缺少 aiux-panel.css');
  if (usedTags.size && !html.includes(runtime.script)) rep.error(12, 1, `用了 TDesign 组件但没有引入 ${runtime.script}`);
  if (usedTags.size && !html.includes(runtime.css)) rep.error(12, 1, `用了 TDesign 组件但没有引入 ${runtime.css}`);
  if (!html.includes('vue.global.prod.js')) rep.warn(12, 1, '没有引入 vue.global.prod.js；确认这是有意的静态页');
  // 遮罩 hidden 兜底：老版 aiux-panel.js 初始化漏设，全屏透明遮罩会拦截点击
  if (html.includes('aiux-panel.js') && !/\.aiux-overlay[\s\S]{0,200}?\.hidden/.test(html) && !/querySelector\(['"]\.aiux-overlay['"]\)/.test(html)) {
    rep.warn(12, 1, '引导脚本没有 .aiux-overlay hidden 兜底；若 vendor 是旧版，遮罩会盖住页面拦截点击');
  }
  if (usedIcons.length && !html.includes(runtime.sprite)) {
    rep.error(8, 1, `用了 t-icon 但没有引入 ${runtime.sprite}，图标不会显示`);
  }

  // 脚本加载方式
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let sm;
  while ((sm = scriptRe.exec(html))) {
    const attrs = sm[1];
    const body = sm[2];
    const line = lineAt(html, sm.index);
    if (/\btype\s*=\s*["']module["']/i.test(attrs)) {
      rep.error(12, line, '禁用 type="module"；file:// 下直接打不开');
    }
    if (/\bsrc\s*=/i.test(attrs)) continue;
    if (/\btype\s*=\s*["']application\/json["']/i.test(attrs)) continue;
    if (/\bimport\s+[\s\S]*?\bfrom\s*["']|\bimport\s*\(/.test(body)) {
      rep.error(12, line, '禁用裸模块导入；页面是最终产物，不做构建');
    }
    if (/\bfetch\s*\(|XMLHttpRequest/.test(body)) {
      rep.warn(12, line, '原型不要依赖 fetch / XHR；交互说明必须内嵌');
    }
  }

  // CSS
  const decls = [];
  for (const block of extractStyleBlocks(html)) {
    const text = stripCssComments(block.text);
    parseCssBlocks(text, block.startOffset, decls);
  }
  for (const tag of tags) {
    if (tag.attrs.style) parseDeclsOnly(stripCssComments(tag.attrs.style), tag.offset, decls);
  }

  for (const decl of decls) {
    const line = lineAt(html, decl.offset);
    const prop = decl.prop;
    const value = decl.value;
    if (/!\s*important/i.test(value)) {
      rep.error(9, line, `${prop} 用了 !important；禁止强制覆写`);
    }

    for (const m of value.matchAll(/var\(\s*(--td-[A-Za-z0-9-]+)/g)) {
      if (!tokenSet.has(m[1])) rep.error(7, line, `引用了不存在的变量 ${m[1]}`);
    }

    if (prop.startsWith('--td-')) {
      if (!tokenSet.has(prop)) rep.error(7, line, `覆写的 token ${prop} 不在官方清单`);
      else definedTokens.set(prop, line);
      continue;
    }
    if (prop.startsWith('--')) {
      rep.warn(7, line, `新增了自定义属性 ${prop}；规范只允许覆写 --td-*`);
      continue;
    }

    if (COLOR_PROPS.test(prop) || BORDER_PROPS.test(prop)) {
      if (hasColorLiteral(value)) {
        rep.error(7, line, `${prop} 写了硬编码颜色（${value}）；改用 var(--td-*)`);
      }
    }
    if (prop === 'box-shadow' || prop === 'text-shadow') {
      if (!/var\(\s*--td-shadow-/.test(value) && !/^(none|inherit|unset|initial)$/i.test(value.trim())) {
        rep.error(7, line, `${prop} 必须使用 var(--td-shadow-*)，不要写裸阴影`);
      }
    }
    if (prop === 'font-size') {
      if (!/var\(\s*--td-font-size-/.test(value) && !/^(inherit|unset|initial)$/i.test(value.trim())) {
        rep.error(7, line, `font-size 必须使用 var(--td-font-size-*)，不要写裸字号`);
      }
    }
    if (/^border(-(top|bottom)-(left|right))?-radius$/i.test(prop)) {
      if (!/var\(\s*--td-radius-/.test(value) && !/^(0|50%|inherit|unset|initial|none)$/i.test(value.trim())) {
        rep.error(7, line, 'border-radius 必须使用 var(--td-radius-*)，不要写裸圆角');
      }
    }
    if (prop === 'font' && /\b\d+(\.\d+)?(px|rem|em|pt|%)\b/i.test(value)) {
      rep.error(7, line, 'font 简写里不能写裸字号；改用 font-size: var(--td-font-size-*)');
    }
  }

  // token 覆写登记
  const overrideItems = Array.isArray(spec.tokenOverrides) ? spec.tokenOverrides : [];
  const registered = new Set(overrideItems.map((x) => x && x.token).filter(Boolean));
  for (const [token, line] of definedTokens) {
    if (!registered.has(token)) rep.warn(7, line, `token 覆写 ${token} 没有登记到 tokenOverrides`);
  }
  for (const token of registered) {
    if (!definedTokens.has(token)) rep.warn(7, rep.lineFor(['tokenOverrides']), `登记了 ${token}，但页面样式里没有覆写`);
  }

  // MCP 追溯
  if (checked.size) {
    for (const [tagName, tag] of usedTags) {
      const info = whitelist.tags[tagName];
      if (!info) continue;
      const family = String(info.family || info.component).toLowerCase();
      const component = String(info.component || info.family).toLowerCase();
      if (!checked.has(family) && !checked.has(component)) {
        rep.error(10, tag.line, `MCP 追溯缺失：用了 ${info.family || info.component}，但 checkedComponents 没记录；写页面前先查 get-component-docs`);
      }
    }
    for (const name of checkedItems) {
      if (!allComponents.has(String(name).toLowerCase())) {
        rep.warn(10, rep.lineFor(['mcp', 'checkedComponents']), `checkedComponents 里的 ${name} 不在 TDesign 白名单；确认名字没写错`);
      }
    }
  }

  if (spec.mcp?.package && spec.mcp.package !== refs.whitelist.mcp.package) {
    rep.error(10, rep.lineFor(['mcp', 'package']), `MCP 包名应为 ${refs.whitelist.mcp.package}`);
  }
  if (spec.mcp?.version && spec.mcp.version !== refs.whitelist.mcp.version) {
    rep.error(10, rep.lineFor(['mcp', 'version']), `MCP 版本应锁定为 ${refs.whitelist.mcp.version}`);
  }

  return { usedTags, usedIcons, definedTokens };
}

function checkPage(file, root, refs, options) {
  const html = fs.readFileSync(file, 'utf8');
  const parsed = readSpecFromHtml(html);
  const rel = path.relative(root, file).split(path.sep).join('/');
  const base = {
    absFile: file,
    file: rel,
    page: path.basename(file, '.html'),
    spec: null,
    usedTags: new Map(),
    usedIcons: [],
    errors: [],
    warnings: [],
  };
  if (!parsed.ok) {
    base.errors.push({ check: 1, line: parsed.line, message: parsed.error });
    return base;
  }
  const spec = parsed.spec;
  base.spec = spec;
  base.page = spec.page?.name || base.page;
  const rep = makeReporter(html, parsed);

  // 页面必须与任务 profile 一致；一个任务只能选桌面端或移动端。
  const specFramework = spec.mcp?.framework;
  if (!isNonEmpty(specFramework)) {
    rep.warn(10, rep.lineFor(['mcp', 'framework']), `mcp.framework 未填写；按任务 profile ${options.profile.id} 处理`);
  } else if (!isValidProfile(specFramework)) {
    rep.error(10, rep.lineFor(['mcp', 'framework']), `mcp.framework 只能是 vue-next 或 mobile-vue，当前是 ${specFramework}`);
  } else if (specFramework !== options.profile.framework) {
    rep.error(10, rep.lineFor(['mcp', 'framework']), `本任务 profile 是 ${options.profile.id}，页面写的是 ${specFramework}；一个任务只能选一个端`);
  }

  // 占位内容：合并成一条，避免空壳页刷屏
  const placeholders = flattenStrings(spec).filter(({ value }) => BANNED_PLACEHOLDERS.test(value));
  if (placeholders.length) {
    const first = placeholders[0];
    const shown = placeholders.slice(0, 8).map((x) => x.path).join('、');
    const more = placeholders.length > 8 ? ` 等 ${placeholders.length} 处` : '';
    rep.error(11, rep.lineFor(first.path.split('.').filter((x) => !x.includes('['))), `仍是占位内容：${shown}${more}`);
  }

  // 模板口径：不写「同上」「同前」；不写模糊词
  const vague = flattenStrings(spec).filter(({ value }) => /(^|[。；;，,\s])(同上|同前)([。；;，,\s]|$)/.test(value));
  if (vague.length) {
    const shown = vague.slice(0, 5).map((x) => x.path).join('、');
    rep.warn(11, rep.lineFor(vague[0].path.split('.').filter((x) => !x.includes('['))), `出现「同上/同前」；每页独立成文，请写全：${shown}`);
  }
  const fuzzy = flattenStrings(spec).filter(({ value }) => /适当|合理设计|较快|一段时间/.test(value));
  if (fuzzy.length) {
    const shown = fuzzy.slice(0, 5).map((x) => x.path).join('、');
    rep.warn(11, rep.lineFor(fuzzy[0].path.split('.').filter((x) => !x.includes('['))), `出现模糊写法（适当/合理/较快/一段时间）；改成具体条件与数值：${shown}`);
  }

  checkCompleteness(spec, rep);

  const anchors = new Map();
  const tagInfo = checkTagsAndCss(html, spec, refs, anchors, rep, options.profile);
  base.usedTags = tagInfo.usedTags;
  base.usedIcons = tagInfo.usedIcons;

  checkModuleAnchors(spec, anchors, rep);
  checkEvents(spec, anchors, rep);

  if (options.isTaskRoot && spec.page?.file && spec.page.file !== rel) {
    rep.warn(1, rep.lineFor(['page', 'file']), `page.file 写的是 ${spec.page.file}，实际是 ${rel}`);
  }

  base.errors = rep.errors;
  base.warnings = rep.warnings;
  return base;
}

function usedComponentNames(usedTags, refs) {
  const names = new Set();
  for (const tagName of usedTags.keys()) {
    const info = refs.whitelist.tags[tagName];
    if (info) names.add(info.family || info.component);
  }
  return [...names].sort();
}

function buildSelfCheck(pages, refs, root, profile) {
  const okPages = pages.filter((p) => p.errors.length === 0);
  const lines = [];
  lines.push('# 前端自检清单');
  lines.push('');
  lines.push('> 由 `aiux-check.mjs` 根据页面内 `aiux-spec` 生成。只有 0 违规才会生成；改页面 JSON 后重跑校验。');
  lines.push(`> 组件库：${profile.tdesignPackage}@${profile.tdesignVersion} ｜ MCP：tdesign-mcp-server@${refs.whitelist.mcp.version} ｜ 图标 sprite：${refs.icons.spriteVersion}`);
  lines.push(`> Profile：${profile.id}（${profile.label}）`);
  lines.push('');
  lines.push('## 校验摘要');
  lines.push('');
  lines.push('| 页面 | 文件 | 违规 | 警告 |');
  lines.push('| --- | --- | --- | --- |');
  for (const p of pages) {
    lines.push(`| ${mdCell(p.page)} | ${mdCell(p.file)} | ${p.errors.length} | ${p.warnings.length} |`);
  }
  lines.push('');

  const group = (title, items) => {
    lines.push(`## ${title}`);
    lines.push('');
    if (!items.length) lines.push('- [ ] 无');
    else items.forEach((item) => lines.push(`- [ ] ${item}`));
    lines.push('');
  };

  const a = [];
  const b = [];
  const c = [];
  const d = [];
  const e = [];
  const f = [];
  const g = new Map();

  for (const p of okPages) {
    const spec = p.spec;
    const events = Array.isArray(spec.events) ? spec.events : [];
    for (const item of events) {
      a.push(`${p.page} · ${item.no} ${item.element}：${item.rule}（${p.file}#${item.anchor}）`);
    }
    if (!events.length) a.push(`${p.page} · 无交互事件（确认）`);

    const states = Array.isArray(spec.states) ? spec.states : [];
    for (const st of states) {
      b.push(`${p.page} · ${st.name}：${st.trigger} → ${st.content}（可操作：${st.actions}）`);
    }
    const exceptions = Array.isArray(spec.exceptions) ? spec.exceptions : [];
    for (const ex of exceptions) {
      b.push(`${p.page} · 异常·${ex.category}·${ex.scene}：${ex.rule}`);
    }

    const names = usedComponentNames(p.usedTags, refs);
    c.push(`${p.page} · 组件：${names.length ? names.join(' / ') : '未使用 TDesign 组件'}（均经 MCP 查询）`);
    c.push(`${p.page} · 无裸控件、无第二套组件库、无硬编码颜色/字号/圆角/阴影/边框`);
    const overrides = Array.isArray(spec.tokenOverrides) ? spec.tokenOverrides : [];
    if (overrides.length) {
      c.push(`${p.page} · token 覆写：${overrides.map((x) => `${x.token}=${x.value}`).join('；')}`);
    }
    const gaps = Array.isArray(spec.gaps) ? spec.gaps : [];
    if (gaps.length) {
      c.push(`${p.page} · TDesign 缺口已登记：${gaps.map((x) => x.gap).join('；')}`);
    }

    // D 热区与可访问性 / E 适配与动效：来自 A5
    const a5 = globalRows(spec.global, GLOBAL_CATEGORIES[4]);
    const hotspotRows = a5.filter((r) => /热区|无障碍|可访问|焦点|读屏/.test(`${r.first}${r.item}${r.rule}`));
    if (hotspotRows.length) hotspotRows.forEach((r) => d.push(`${p.page} · ${r.first}·${r.item}：${r.rule}`));
    else d.push(`${p.page} · 热区规则：未提供（按 A5 补充）`);
    d.push(`${p.page} · 图标有替代文本；t-icon 已确认存在`);
    if (profile.id === 'mobile-vue') {
      d.push(`${p.page} · 点击目标 ≥ 44px；不依赖 hover；安全区适配`);
    }

    const adaptRows = a5.filter((r) => /适配|动效|断点|多端|横竖屏/.test(`${r.first}${r.item}${r.rule}`));
    if (adaptRows.length) adaptRows.forEach((r) => e.push(`${p.page} · ${r.first}·${r.item}：${r.rule}`));
    e.push(`${p.page} · 基础适配：${profile.adaptation}`);

    const forms = Array.isArray(spec.forms) ? spec.forms : [];
    const messages = forms.map((x) => x.message).filter(Boolean);
    f.push(`${p.page} · 错误文案：${messages.length ? messages.join('；') : (forms.length ? '未提供（有校验就要补文案）' : '无表单')}`);
    const trackings = [...new Set(events.map((x) => x.tracking).filter((x) => isNonEmpty(x) && !/^【待确认/.test(x)))];
    f.push(`${p.page} · 埋点：${trackings.length ? trackings.join('；') : '【待确认：埋点方案】'}`);

    const questions = Array.isArray(spec.openQuestions) ? spec.openQuestions : [];
    for (const q of questions) {
      const owner = q.owner || '未指定';
      if (!g.has(owner)) g.set(owner, []);
      const mark = q.reason === 'api-dependent' ? '〔联调项〕' : '';
      g.get(owner).push(`${mark}${p.page} · ${q.item}（${REASON_LABELS[q.reason] || q.reason}）`);
    }
  }

  group('A 交互事件与锚点', a);
  group('B 状态与异常', b);
  group('C 组件与 token', c);
  group('D 热区与可访问性', d);
  group('E 适配与动效', e);
  group('F 表单、文案与埋点', f);

  lines.push('## G 待确认项');
  lines.push('');
  if (!g.size) lines.push('- [ ] 无');
  else {
    for (const [owner, items] of [...g.entries()].sort((x, y) => x[0].localeCompare(y[0], 'zh'))) {
      lines.push(`### ${owner}`);
      lines.push('');
      items.forEach((item) => lines.push(`- [ ] ${item}`));
      lines.push('');
    }
  }
  lines.push('> 〔联调项〕表示需要真实数据或接口才能验证，不要当设计缺陷打回。');
  lines.push('');
  lines.push('## H 交付预览');
  lines.push('');
  lines.push('- [ ] 已运行 aiux-serve，HTTP 返回 200 / 304');
  lines.push('- [ ] 最终回复同时给出 Local 与 Network 可点击链接，Network 是私有 IPv4');
  lines.push('- [ ] 端口不是 5173 时写了实际端口');
  lines.push('- [ ] 启动失败时贴了真实日志，没有编造地址');
  lines.push('- [ ] 评审结束已停止服务，或写明重启命令');
  lines.push('');
  lines.push(`生成时间：${new Date().toLocaleString('zh-CN')}`);
  lines.push('');
  const out = path.join(root, '自检清单.md');
  fs.writeFileSync(out, lines.join('\n'), 'utf8');
  return out;
}

function printHuman(report) {
  const refs = report.refs;
  console.log(`AIUX CHECK · ${report.profile.tdesignPackage}@${report.profile.tdesignVersion} · tdesign-mcp-server@${refs.whitelist.mcp.version}`);
  console.log(`Profile：${report.profile.id}（${report.profile.label}）`);
  console.log(`扫描：${report.root}`);
  console.log('');
  for (const page of report.pages) {
    const errorCount = page.errors.length;
    const warnCount = page.warnings.length;
    const mark = errorCount ? '✗' : '✓';
    console.log(`${mark} ${page.page}  ${page.file}  ${errorCount} 违规 / ${warnCount} 警告`);
    const rows = [
      ...page.errors.map((e) => ({ ...e, level: 'error' })),
      ...page.warnings.map((w) => ({ ...w, level: 'warn' })),
    ].sort((x, y) => x.line - y.line || x.check - y.check);
    for (const row of rows) {
      const prefix = row.level === 'error' ? '  ✗' : '  !';
      console.log(`${prefix} [${row.check}] 第 ${row.line} 行  ${row.message}`);
    }
    if (rows.length) console.log('');
  }
  const errors = report.pages.reduce((n, p) => n + p.errors.length, 0);
  const warnings = report.pages.reduce((n, p) => n + p.warnings.length, 0);
  console.log(`结果：${report.pages.length} 页，${errors} 违规，${warnings} 警告`);
  if (report.selfCheck) console.log(`自检清单：${report.selfCheck}`);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }
  const resolvedTarget = path.resolve(process.cwd(), options.target);
  const targetIsDir = fs.statSync(resolvedTarget).isDirectory();
  const { root, files } = listPages(options.target);
  if (!files.length) throw new Error(`没有找到页面 HTML：${root}`);
  const isTaskRoot = fs.existsSync(path.join(root, 'pages')) && fs.statSync(path.join(root, 'pages')).isDirectory();

  // profile 优先级：显式 --profile > 任务 aiux-profile.json > 第一页 mcp.framework > vue-next
  const taskProfile = readTaskProfile(root);
  const firstParsed = readSpecFromHtml(fs.readFileSync(files[0], 'utf8'));
  const firstFramework = firstParsed.ok ? firstParsed.spec?.mcp?.framework : null;
  const profileName =
    options.profile ||
    (taskProfile && taskProfile.id) ||
    (isValidProfile(firstFramework) ? firstFramework : DEFAULT_PROFILE);
  const profile = getProfile(profileName);
  const refs = loadRefs(profile.refsDir);

  const pages = files.map((file) => checkPage(file, root, refs, { isTaskRoot, profile }));
  const errors = pages.reduce((n, p) => n + p.errors.length, 0);
  const warnings = pages.reduce((n, p) => n + p.warnings.length, 0);
  let selfCheck = null;
  const shouldSelfCheck = options.selfcheck === true || (options.selfcheck === null && targetIsDir);
  if (!errors && shouldSelfCheck && isTaskRoot) {
    selfCheck = buildSelfCheck(pages, refs, root, profile);
  }
  const report = {
    ok: errors === 0,
    root,
    profile: {
      id: profile.id,
      label: profile.label,
      framework: profile.framework,
      tdesignPackage: profile.tdesignPackage,
      tdesignVersion: profile.tdesignVersion,
      mcpFramework: profile.mcpFramework,
      adaptation: profile.adaptation,
    },
    refs: {
      profile: profile.id,
      tdesignPackage: profile.tdesignPackage,
      tdesignVersion: profile.tdesignVersion,
      whitelist: { tdesignVersion: refs.whitelist.tdesignVersion, mcp: refs.whitelist.mcp, tags: Object.keys(refs.whitelist.tags).length },
      tokens: { count: refs.tokens.count },
      icons: { count: refs.icons.count, spriteVersion: refs.icons.spriteVersion },
      schema: refs.schema.$id,
    },
    pages: pages.map((p) => ({
      file: p.file,
      page: p.page,
      errors: p.errors,
      warnings: p.warnings,
    })),
    summary: { pages: pages.length, errors, warnings },
    selfCheck,
  };

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    printHuman({ ...report, refs });
  }
  if (errors) process.exitCode = 1;
}

try {
  main();
} catch (err) {
  console.error(`aiux-check 失败：${err.message}`);
  usage();
  process.exitCode = 2;
}
