/**
 * AIUX 预览面板
 * 读取页面内 #aiux-spec，渲染右下角悬浮按钮与右侧抽屉。
 * 纯 DOM，无构建步骤，可在 file:// 下直接运行。
 */
(function () {
  'use strict';

  var META_FIELDS = [
    ['pageId', '页面编号'],
    ['module', '所属模块'],
    ['version', '版本/变更'],
    ['entry', '入口'],
    ['precondition', '前置条件'],
    ['goal', '页面目标'],
    ['relatedFlows', '关联流程']
  ];
  var GLOBAL_CATEGORIES = [
    { key: 'a1_timeNumberAmount', code: 'A1', title: '时间、数字与金额', firstKey: 'category', firstLabel: '类别' },
    { key: 'a2_feedback', code: 'A2', title: '反馈与提示', firstKey: 'category', firstLabel: '类别' },
    { key: 'a3_loadingDefault', code: 'A3', title: '加载与缺省状态', firstKey: 'category', firstLabel: '类别' },
    { key: 'a4_components', code: 'A4', title: '组件交互规范', firstKey: 'component', firstLabel: '组件' },
    { key: 'a5_hotspotAdaptation', code: 'A5', title: '热区与适配', firstKey: 'category', firstLabel: '类别' }
  ];
  var REASON_LABELS = {
    'conversation-missing': '对话未提供',
    'business-rule': '业务规则',
    'api-dependent': '依赖接口',
    'visual-decision': '视觉取舍',
    other: '其他'
  };
  var REDUCE_MOTION = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function isFilled(value) {
    return typeof value === 'string' && value.trim() !== '';
  }

  function display(value) {
    return isFilled(value) ? value : '未填写';
  }

  function addMissing(node) {
    node.classList.add('aiux-is-missing');
    return node;
  }

  function readSpec() {
    var node = document.getElementById('aiux-spec');
    if (!node) throw new Error('页面缺少 #aiux-spec');
    var raw = (node.textContent || '').trim();
    if (!raw) throw new Error('#aiux-spec 为空');
    return JSON.parse(raw);
  }

  function safeSpec() {
    try {
      return { ok: true, spec: readSpec() };
    } catch (err) {
      return {
        ok: false,
        spec: {
          page: { name: '交互说明加载失败' },
          summary: [String(err && err.message ? err.message : err)],
          openQuestions: [
            { item: '修复页面内 #aiux-spec 的 JSON 后重新打开', reason: 'other', owner: '前端' }
          ]
        }
      };
    }
  }

  var loaded = safeSpec();
  var spec = loaded.spec || {};

  // ---------- 基础布局 ----------
  var fab = el('button', 'aiux-fab', '交互');
  fab.type = 'button';
  fab.setAttribute('aria-label', '打开交互说明');
  fab.setAttribute('aria-expanded', 'false');
  fab.setAttribute('aria-controls', 'aiux-drawer');

  var overlay = el('div', 'aiux-overlay');
  overlay.hidden = true;
  overlay.setAttribute('aria-hidden', 'true');

  var drawer = el('aside', 'aiux-drawer');
  drawer.id = 'aiux-drawer';
  drawer.setAttribute('role', 'dialog');
  drawer.setAttribute('aria-modal', 'true');
  drawer.setAttribute('aria-labelledby', 'aiux-drawer-title');
  drawer.hidden = true;

  var head = el('header', 'aiux-drawer-head');
  var titleWrap = el('div', 'aiux-drawer-title-wrap');
  titleWrap.appendChild(el('div', 'aiux-drawer-kicker', '交互说明'));
  var pageName = spec.page && spec.page.name ? spec.page.name : '未命名页面';
  var title = el('h2', 'aiux-drawer-title', pageName);
  title.id = 'aiux-drawer-title';
  titleWrap.appendChild(title);
  head.appendChild(titleWrap);

  var closeBtn = el('button', 'aiux-close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', '关闭交互说明');
  head.appendChild(closeBtn);
  drawer.appendChild(head);

  var body = el('div', 'aiux-drawer-body');
  drawer.appendChild(body);

  var root = el('div', 'aiux-root');
  root.appendChild(overlay);
  root.appendChild(drawer);
  root.appendChild(fab);
  document.body.appendChild(root);

  // ---------- 小工具 ----------
  function section(titleText, extraClass) {
    var sec = el('section', 'aiux-section' + (extraClass ? ' ' + extraClass : ''));
    if (titleText) sec.appendChild(el('h3', 'aiux-section-title', titleText));
    return sec;
  }

  function paragraph(value, mutedFallback) {
    var p = el('p', 'aiux-p', display(value));
    if (!isFilled(value) && mutedFallback !== false) p.classList.add('aiux-muted');
    return p;
  }

  function bulletList(items, emptyText) {
    var wrap = el('div', 'aiux-list');
    if (!items || !items.length) {
      wrap.appendChild(el('p', 'aiux-p aiux-muted', emptyText || '未提供'));
      return wrap;
    }
    items.forEach(function (item) {
      wrap.appendChild(el('div', 'aiux-list-item', item));
    });
    return wrap;
  }

  function table(headers, rows, emptyText) {
    if (!rows || !rows.length) {
      return el('p', 'aiux-p aiux-muted', emptyText || '未提供');
    }
    var wrap = el('div', 'aiux-table-wrap');
    var t = el('table', 'aiux-table');
    var thead = el('thead');
    var tr = el('tr');
    headers.forEach(function (h) { tr.appendChild(el('th', null, h)); });
    thead.appendChild(tr);
    t.appendChild(thead);
    var tbody = el('tbody');
    rows.forEach(function (cells) {
      var row = el('tr');
      cells.forEach(function (cell) {
        var td = el('td');
        if (cell && cell.nodeType) td.appendChild(cell);
        else if (isFilled(cell)) td.textContent = cell;
        else { td.textContent = '未填写'; td.className = 'aiux-muted'; }
        row.appendChild(td);
      });
      tbody.appendChild(row);
    });
    t.appendChild(tbody);
    wrap.appendChild(t);
    return wrap;
  }

  function definitionList(pairs) {
    var dl = el('dl', 'aiux-dl');
    pairs.forEach(function (pair) {
      var row = el('div', 'aiux-dl-row');
      row.appendChild(el('dt', null, pair[0]));
      var dd = el('dd');
      if (isFilled(pair[1])) dd.textContent = pair[1];
      else { dd.textContent = '未填写'; dd.className = 'aiux-muted'; }
      row.appendChild(dd);
      dl.appendChild(row);
    });
    return dl;
  }

  function note(text) {
    var p = el('p', 'aiux-note', text);
    return p;
  }

  // ---------- 交互条目 ----------
  var anchorItems = [];

  function flowButton(item, groupLabel) {
    var missing = !isFilled(item.anchor);
    var btn = el('button', 'aiux-flow');
    btn.type = 'button';
    btn.setAttribute('data-aiux-flow-id', item.no || '');
    if (missing) btn.classList.add('aiux-is-missing');

    var top = el('span', 'aiux-flow-top');
    top.appendChild(el('span', 'aiux-flow-id', isFilled(item.no) ? item.no : '缺编号'));
    top.appendChild(el('span', 'aiux-flow-anchor', missing ? '缺锚点' : '#' + item.anchor));
    if (groupLabel) top.appendChild(el('span', 'aiux-flow-group', groupLabel));
    btn.appendChild(top);
    var text = [item.element, item.rule].filter(isFilled).join('：');
    btn.appendChild(el('span', 'aiux-flow-text', display(text)));

    btn.addEventListener('click', function () {
      locate(item.anchor, btn);
    });
    anchorItems.push({ item: item, node: btn });
    return btn;
  }

  function eventsSection(events) {
    var sec = section('交互事件', 'aiux-interactions');
    var list = events || [];
    if (!list.length) {
      sec.appendChild(el('p', 'aiux-p aiux-muted', '未填写'));
      return sec;
    }
    list.forEach(function (item) { sec.appendChild(flowButton(item)); });
    return sec;
  }

  function locate(anchor, itemNode) {
    if (!isFilled(anchor)) {
      showMissing(itemNode, '缺锚点');
      return;
    }
    var all = document.querySelectorAll('[data-aiux]');
    var target = null;
    for (var i = 0; i < all.length; i += 1) {
      if (all[i].getAttribute('data-aiux') === anchor) { target = all[i]; break; }
    }
    if (!target) {
      showMissing(itemNode, '未绑定元素（anchor: ' + anchor + '）');
      return;
    }
    var previous = target.__aiuxMissingNote;
    if (previous && previous.parentNode) previous.parentNode.removeChild(previous);
    target.classList.remove('aiux-anchor-flash');
    // 强制重排，保证连续点击同一元素也能重新触发动画
    void target.offsetWidth;
    target.classList.add('aiux-anchor-flash');
    target.scrollIntoView({
      behavior: REDUCE_MOTION ? 'auto' : 'smooth',
      block: 'center',
      inline: 'nearest'
    });
    if (target.__aiuxFlashTimer) clearTimeout(target.__aiuxFlashTimer);
    target.__aiuxFlashTimer = setTimeout(function () {
      target.classList.remove('aiux-anchor-flash');
    }, 1500);
  }

  function showMissing(itemNode, message) {
    if (!itemNode) return;
    itemNode.classList.add('aiux-is-missing');
    var old = itemNode.querySelector('.aiux-flow-missing');
    if (old) old.textContent = message;
    else itemNode.appendChild(el('span', 'aiux-flow-missing', message));
  }

  // ---------- A 全局通用规范 / B 页面交互说明 ----------
  function chapter(titleText, contentNode) {
    var details = el('details', 'aiux-chapter');
    details.open = true;
    var summary = el('summary', 'aiux-chapter-title', titleText);
    details.appendChild(summary);
    var content = el('div', 'aiux-chapter-body');
    if (contentNode) content.appendChild(contentNode);
    details.appendChild(content);
    return details;
  }

  function globalChapter(data) {
    var g = data || {};
    var wrap = el('div');
    GLOBAL_CATEGORIES.forEach(function (cat) {
      var rows = g[cat.key] || [];
      if (!rows.length) return;
      wrap.appendChild(el('h4', 'aiux-sub-title', cat.code + '. ' + cat.title));
      wrap.appendChild(table(
        ['序号', cat.firstLabel, '规则项', '规则内容', '适用范围'],
        rows.map(function (r, i) {
          return [String(i + 1), r[cat.firstKey], r.item, r.rule, r.scope];
        }),
        '本模块不适用'
      ));
    });
    return wrap;
  }

  function pageSpecChapter(specData) {
    var wrap = el('div');
    var s = specData || {};
    var meta = s.meta || {};
    var page = s.page || {};

    wrap.appendChild(el('h4', 'aiux-sub-title', '页面元信息'));
    var metaRows = [
      ['页面编号', display(meta.pageId)],
      ['页面名称', display(page.name)]
    ];
    META_FIELDS.forEach(function (f) {
      if (f[0] === 'pageId') return;
      metaRows.push([f[1], display(meta[f[0]])]);
    });
    wrap.appendChild(table(
      ['序号', '字段', '内容'],
      metaRows.map(function (r, i) { return [String(i + 1)].concat(r); }),
      '未填写'
    ));

    var modules = s.modules || [];
    var states = s.states || [];

    wrap.appendChild(el('h4', 'aiux-sub-title', '1. 模块清单'));
    wrap.appendChild(table(
      ['序号', '编号', '模块/元素', '类型', '说明'],
      modules.map(function (m, i) {
        return [String(i + 1), m.no, m.name, m.type, m.component ? (m.desc + '（TDesign：' + m.component + '）') : m.desc];
      }),
      '未填写'
    ));

    wrap.appendChild(el('h4', 'aiux-sub-title', '2. 交互事件表'));
    wrap.appendChild(table(
      ['序号', '编号', '元素', '事件/触发', '前置条件', '交互规则', '反馈/动效', '去向', '异常/边界', '埋点'],
      (s.events || []).map(function (e, i) {
        return [String(i + 1), e.no, e.element, e.trigger, e.precondition, e.rule, e.feedback, e.target, e.boundary, e.tracking];
      }),
      '未填写'
    ));

    wrap.appendChild(el('h4', 'aiux-sub-title', '3. 状态清单'));
    wrap.appendChild(table(
      ['序号', '状态', '触发条件', '展示内容', '可操作项'],
      states.map(function (st, i) {
        return [String(i + 1), st.suffix ? (st.name + '（' + st.suffix + '）') : st.name, st.trigger, st.content, st.actions];
      }),
      '未填写'
    ));

    var forms = s.forms || [];
    if (forms.length) {
      wrap.appendChild(el('h4', 'aiux-sub-title', '4. 表单与校验'));
      wrap.appendChild(table(
        ['序号', '字段', '类型', '必填', '限制', '校验时机', '错误提示'],
        forms.map(function (f, i) { return [String(i + 1), f.field, f.type, f.required, f.limit, f.trigger, f.message]; }),
        '未填写'
      ));
    }

    var exceptions = s.exceptions || [];
    if (exceptions.length) {
      wrap.appendChild(el('h4', 'aiux-sub-title', '5. 异常与边界'));
      wrap.appendChild(table(
        ['序号', '类别', '场景', '处理规则'],
        exceptions.map(function (ex, i) { return [String(i + 1), ex.category, ex.scene, ex.rule]; }),
        '未填写'
      ));
    }

    var gaps = s.gaps || [];
    if (gaps.length) {
      wrap.appendChild(el('h4', 'aiux-sub-title', 'TDesign 缺口登记'));
      wrap.appendChild(table(
        ['缺口', '为何无法用现有组件组合', '批准人'],
        gaps.map(function (g) { return [g.gap, g.why, g.approver]; }),
        '未提供'
      ));
    }

    var overrides = s.tokenOverrides || [];
    if (overrides.length) {
      wrap.appendChild(el('h4', 'aiux-sub-title', 'Token 覆写'));
      wrap.appendChild(table(
        ['Token', '值', '原因'],
        overrides.map(function (x) { return [x.token, x.value, x.reason]; }),
        '无覆写'
      ));
    }
    return wrap;
  }

  // ---------- 渲染抽屉内容 ----------
  function render() {
    // 1. 页面名 + 一句话摘要
    var summary = section('页面摘要');
    var lines = spec.summary || [];
    if (!lines.length) {
      summary.appendChild(el('p', 'aiux-p aiux-muted', '未填写页面摘要（校验会失败）'));
    } else {
      lines.forEach(function (line) { summary.appendChild(el('p', 'aiux-p', line)); });
    }
    if (loaded.ok === false) {
      summary.appendChild(note('当前页面不是有效的 aiux-spec，先修 JSON。'));
    }
    body.appendChild(summary);

    // 2. 可点击的交互事件
    body.appendChild(eventsSection(spec.events));

    // 3. A 全局通用规范 + B 页面交互说明
    var chapters = el('div', 'aiux-chapters');
    chapters.appendChild(el('h2', 'aiux-body-title', '交互说明正文'));
    chapters.appendChild(chapter('A. 全局通用规范', globalChapter(spec.global)));
    chapters.appendChild(chapter('B. 页面交互说明', pageSpecChapter(spec)));
    body.appendChild(chapters);

    // 4. 待确认项
    var questions = section('待确认项', 'aiux-questions');
    var items = spec.openQuestions || [];
    if (!items.length) {
      questions.appendChild(el('p', 'aiux-p aiux-muted', '无待确认项'));
    } else {
      var qTable = table(
        ['待确认', '原因', '转给'],
        items.map(function (q) {
          return [q.item, REASON_LABELS[q.reason] || q.reason, q.owner];
        }),
        '无待确认项'
      );
      questions.appendChild(qTable);
    }
    body.appendChild(questions);
  }

  render();

  // ---------- 开关与键盘 ----------
  var isOpen = false;
  var lastFocused = null;
  var closeTimer = null;

  function openDrawer() {
    if (isOpen) return;
    isOpen = true;
    lastFocused = document.activeElement;
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    overlay.hidden = false;
    drawer.hidden = false;
    root.classList.add('aiux-is-open');
    fab.setAttribute('aria-expanded', 'true');
    closeBtn.focus();
  }

  function closeDrawer() {
    if (!isOpen) return;
    isOpen = false;
    root.classList.remove('aiux-is-open');
    fab.setAttribute('aria-expanded', 'false');
    closeTimer = setTimeout(function () {
      if (!isOpen) { overlay.hidden = true; drawer.hidden = true; }
      closeTimer = null;
    }, REDUCE_MOTION ? 0 : 220);
    if (lastFocused && lastFocused.focus) lastFocused.focus();
    else fab.focus();
  }

  fab.addEventListener('click', openDrawer);
  closeBtn.addEventListener('click', closeDrawer);
  overlay.addEventListener('click', closeDrawer);

  document.addEventListener('keydown', function (event) {
    if (!isOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeDrawer();
      return;
    }
    if (event.key !== 'Tab') return;
    var focusables = drawer.querySelectorAll(
      'a[href], button:not([disabled]), summary, input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    if (!focusables.length) return;
    var first = focusables[0];
    var last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  // 供冒烟测试与外部调试使用
  window.__AIUX_PANEL__ = {
    open: openDrawer,
    close: closeDrawer,
    locate: locate,
    missingAnchors: function () {
      return anchorItems.filter(function (x) {
        var anchor = x.item && x.item.anchor;
        if (!isFilled(anchor)) return true;
        var all = document.querySelectorAll('[data-aiux]');
        for (var i = 0; i < all.length; i += 1) {
          if (all[i].getAttribute('data-aiux') === anchor) return false;
        }
        return true;
      }).map(function (x) { return x.item; });
    }
  };
})();
