'use strict';

// DSH Chrome Bridge - service worker.
// Long-polls the local Python bridge, executes commands, posts results back.

const BRIDGE = 'http://127.0.0.1:8787';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, body, method) {
  const res = await fetch(BRIDGE + path, {
    method: method || 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return null;
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch (e) {
    return { raw: text };
  }
}

function tabInfo(t) {
  return {
    id: t.id,
    windowId: t.windowId,
    active: t.active,
    url: t.url,
    title: t.title,
    status: t.status,
    pinned: t.pinned,
  };
}

async function resolveTab(args) {
  if (args.tabId !== undefined && args.tabId !== null) return args.tabId;
  if (args.urlIncludes) {
    const all = await chrome.tabs.query({});
    const hit = all.find((t) => (t.url || '').includes(args.urlIncludes));
    if (!hit) throw new Error('no tab whose url contains: ' + args.urlIncludes);
    return hit.id;
  }
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!t) throw new Error('no active tab');
  return t.id;
}

async function waitForLoad(tabId, timeout) {
  const start = Date.now();
  let t = await chrome.tabs.get(tabId);
  while (Date.now() - start < timeout) {
    if (t && t.status === 'complete') return t;
    await sleep(150);
    try {
      t = await chrome.tabs.get(tabId);
    } catch (e) {
      return null;
    }
  }
  return t;
}

// ---------- injected page function (must be fully self-contained) ----------

function pageAct(op, arg) {
  arg = arg || {};
  const CSSE = (window.CSS && window.CSS.escape) ? window.CSS.escape : function (s) {
    return String(s).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  };

  function pathOf(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) {
      try {
        if (document.querySelectorAll('#' + CSSE(el.id)).length === 1) return '#' + CSSE(el.id);
      } catch (e) {}
    }
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 6) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift(part + '#' + CSSE(cur.id));
        break;
      }
      const parent = cur.parentElement;
      if (parent) {
        const sibs = Array.prototype.filter.call(parent.children, function (c) {
          return c.tagName === cur.tagName;
        });
        if (sibs.length > 1) part += ':nth-of-type(' + (sibs.indexOf(cur) + 1) + ')';
      }
      parts.unshift(part);
      cur = cur.parentElement;
      depth++;
    }
    return parts.join(' > ');
  }

  function visible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const st = getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none' || parseFloat(st.opacity) === 0) return false;
    return true;
  }

  function txt(el) {
    let s = el.innerText || el.value || el.getAttribute('aria-label') ||
            el.getAttribute('title') || el.getAttribute('placeholder') || '';
    s = String(s).replace(/\s+/g, ' ').trim();
    return s.slice(0, 80);
  }

  if (op === 'snapshot') {
    const sel = 'a,button,input,select,textarea,summary,[role=button],[role=link],[role=tab],' +
                '[role=checkbox],[role=menuitem],[role=switch],[contenteditable=true],[onclick],' +
                '[tabindex]:not([tabindex="-1"])';
    const nodes = Array.prototype.slice.call(document.querySelectorAll(sel));
    const items = [];
    const limit = arg.limit || 150;
    for (let i = 0; i < nodes.length && items.length < limit; i++) {
      const el = nodes[i];
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      const it = {
        i: items.length,
        tag: el.tagName.toLowerCase(),
        sel: pathOf(el),
        text: txt(el),
        box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      };
      if (el.type) it.type = el.type;
      if (el.name) it.name = el.name;
      if (el.id) it.id = el.id;
      if (el.placeholder) it.placeholder = el.placeholder;
      if (el.href) it.href = String(el.href).slice(0, 200);
      if ('value' in el && el.tagName !== 'BUTTON') it.value = String(el.value).slice(0, 100);
      if (el.type === 'checkbox' || el.type === 'radio') it.checked = !!el.checked;
      if (el.disabled) it.disabled = true;
      const al = el.getAttribute('aria-label');
      if (al) it.aria = al;
      items.push(it);
    }
    const bodyText = (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim();
    return {
      ok: true,
      url: location.href,
      title: document.title,
      viewport: [window.innerWidth, window.innerHeight],
      scroll: [Math.round(window.scrollX), Math.round(window.scrollY), document.documentElement.scrollHeight],
      text: bodyText.slice(0, arg.textLimit || 4000),
      elements: items,
    };
  }

  if (op === 'click') {
    let el = null;
    if (arg.selector) {
      try {
        el = document.querySelector(arg.selector);
      } catch (e) {
        return { ok: false, error: 'bad selector: ' + e.message };
      }
    } else if (arg.text) {
      const pool = Array.prototype.slice.call(
        document.querySelectorAll('a,button,[role=button],input[type=submit],input[type=button],label,span,div,li')
      );
      const needle = String(arg.text).toLowerCase();
      el = pool.filter(function (n) {
        return visible(n) && txt(n).toLowerCase().indexOf(needle) >= 0;
      })[0] || null;
    } else if (arg.x !== undefined && arg.y !== undefined) {
      el = document.elementFromPoint(arg.x, arg.y);
    }
    if (!el) return { ok: false, error: 'target element not found' };
    try {
      el.scrollIntoView({ block: 'center', inline: 'center' });
    } catch (e) {}
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    function fire(type, Ctor, extra) {
      const init = {
        bubbles: true, cancelable: true, view: window,
        clientX: cx, clientY: cy, button: 0,
        buttons: type.indexOf('down') >= 0 ? 1 : 0,
        pointerId: 1, isPrimary: true, pointerType: 'mouse',
      };
      if (extra) Object.keys(extra).forEach(function (k) { init[k] = extra[k]; });
      el.dispatchEvent(new Ctor(type, init));
    }
    try {
      fire('pointerover', PointerEvent);
      fire('pointerdown', PointerEvent);
      fire('mousedown', MouseEvent);
      fire('pointerup', PointerEvent);
      fire('mouseup', MouseEvent);
    } catch (e) {}
    el.click();
    return { ok: true, clicked: { tag: el.tagName.toLowerCase(), sel: pathOf(el), text: txt(el) } };
  }

  if (op === 'type') {
    let el = null;
    if (arg.selector) el = document.querySelector(arg.selector);
    if (!el && document.activeElement && document.activeElement !== document.body) el = document.activeElement;
    if (!el) return { ok: false, error: 'no target element (pass selector or focus a field first)' };
    el.focus();
    const val = String(arg.text === undefined ? '' : arg.text);
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype
                : (el.tagName === 'INPUT' ? HTMLInputElement.prototype : null);
    const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
    if (desc && desc.set) desc.set.call(el, val);
    else if (el.isContentEditable) el.textContent = val;
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, value: String(el.value === undefined ? '' : el.value).slice(0, 200) };
  }

  if (op === 'press') {
    const el = document.activeElement || document.body;
    const key = arg.key || 'Enter';
    const code = arg.code || key;
    const init = { key: key, code: code, bubbles: true, cancelable: true, view: window };
    el.dispatchEvent(new KeyboardEvent('keydown', init));
    el.dispatchEvent(new KeyboardEvent('keyup', init));
    return { ok: true, key: key };
  }

  if (op === 'scroll') {
    if (arg.selector) {
      const el = document.querySelector(arg.selector);
      if (!el) return { ok: false, error: 'element not found' };
      el.scrollIntoView({ block: arg.block || 'center' });
    } else {
      window.scrollBy(arg.dx || 0, arg.dy === undefined ? 600 : arg.dy);
    }
    return { ok: true, scroll: [Math.round(window.scrollX), Math.round(window.scrollY)] };
  }

  if (op === 'html') {
    const el = arg.selector ? document.querySelector(arg.selector) : document.documentElement;
    if (!el) return { ok: false, error: 'element not found' };
    return { ok: true, html: el.outerHTML.slice(0, arg.limit || 12000) };
  }

  if (op === 'eval') {
    try {
      const fn = new Function('return (' + arg.code + ')');
      const v = fn();
      let out;
      try {
        out = JSON.parse(JSON.stringify(v === undefined ? null : v));
      } catch (e) {
        out = String(v);
      }
      return { ok: true, value: out, mode: 'scripting-main' };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  return { ok: false, error: 'unknown page op: ' + op };
}

async function inject(tabId, op, arg, world) {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId: tabId },
    func: pageAct,
    args: [op, arg || {}],
    world: world || 'ISOLATED',
  });
  if (!res) throw new Error('injection returned no result');
  if (res.error) throw new Error(String(res.error.message || res.error));
  return res.result;
}

// ---------- CDP escape hatch ----------

const attached = new Set();

chrome.debugger.onDetach.addListener(function (source) {
  if (source && source.tabId !== undefined) attached.delete(source.tabId);
});

async function withSession(tabId, fn) {
  const target = { tabId: tabId };
  const already = attached.has(tabId);
  if (!already) {
    await chrome.debugger.attach(target, '1.3');
    attached.add(tabId);
  }
  const send = (method, params) => chrome.debugger.sendCommand(target, method, params || {});
  try {
    return await fn(send);
  } finally {
    if (!already) {
      try { await chrome.debugger.detach(target); } catch (e) {}
      attached.delete(tabId);
    }
  }
}

function cdp(tabId, method, params) {
  return withSession(tabId, (send) => send(method, params));
}

async function evalJs(tabId, code) {
  try {
    const viaScripting = await inject(tabId, 'eval', { code: code }, 'MAIN');
    if (viaScripting && viaScripting.ok) return viaScripting;
  } catch (e) {}
  const r = await cdp(tabId, 'Runtime.evaluate', {
    expression: code,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
    allowUnsafeEvalBlockedByCSP: true,
  });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails.exception && r.exceptionDetails.exception.description;
    throw new Error(d || r.exceptionDetails.text || 'evaluate failed');
  }
  let value = r.result.value;
  if (value === undefined && r.result.description !== undefined) value = r.result.description;
  return { ok: true, value: value, type: r.result.type, mode: 'cdp' };
}

// ---------- command handlers ----------

const handlers = {
  async ping() {
    return { pong: true, at: new Date().toISOString(), version: chrome.runtime.getManifest().version };
  },

  async tabs() {
    const all = await chrome.tabs.query({});
    return all.map(tabInfo);
  },

  async open(args) {
    const t = await chrome.tabs.create({ url: args.url || 'about:blank', active: args.active !== false });
    if (args.url && args.wait !== false) await waitForLoad(t.id, args.timeout || 20000);
    return tabInfo(await chrome.tabs.get(t.id));
  },

  async close(args) {
    const id = await resolveTab(args);
    await chrome.tabs.remove(id);
    return { closed: id };
  },

  async activate(args) {
    const id = await resolveTab(args);
    const t = await chrome.tabs.update(id, { active: true });
    try {
      await chrome.windows.update(t.windowId, { focused: true });
    } catch (e) {}
    return tabInfo(t);
  },

  async navigate(args) {
    const id = await resolveTab(args);
    await chrome.tabs.update(id, { url: args.url });
    if (args.wait !== false) await waitForLoad(id, args.timeout || 20000);
    return tabInfo(await chrome.tabs.get(id));
  },

  async reload(args) {
    const id = await resolveTab(args);
    await chrome.tabs.reload(id, { bypassCache: !!args.bypassCache });
    if (args.wait !== false) await waitForLoad(id, args.timeout || 20000);
    return tabInfo(await chrome.tabs.get(id));
  },

  async back(args) {
    const id = await resolveTab(args);
    await chrome.tabs.goBack(id);
    if (args.wait !== false) await waitForLoad(id, args.timeout || 15000);
    return tabInfo(await chrome.tabs.get(id));
  },

  async snapshot(args) {
    const id = await resolveTab(args);
    return inject(id, 'snapshot', args);
  },

  async click(args) {
    const id = await resolveTab(args);
    return inject(id, 'click', args);
  },

  async type(args) {
    const id = await resolveTab(args);
    return inject(id, 'type', args);
  },

  async press(args) {
    const id = await resolveTab(args);
    return inject(id, 'press', args);
  },

  async scroll(args) {
    const id = await resolveTab(args);
    return inject(id, 'scroll', args);
  },

  async html(args) {
    const id = await resolveTab(args);
    return inject(id, 'html', args);
  },

  async eval(args) {
    const id = await resolveTab(args);
    return evalJs(id, String(args.code || 'null'));
  },

  async screenshot(args) {
    const id = await resolveTab(args);
    const fmt = args.format === 'png' ? 'png' : 'jpeg';
    return withSession(id, async (send) => {
      const params = { format: fmt };
      if (fmt === 'jpeg') params.quality = args.quality || 75;
      if (args.full) {
        const m = await send('Page.getLayoutMetrics', {});
        const cs = m.cssContentSize || m.contentSize;
        params.clip = { x: 0, y: 0, width: cs.width, height: cs.height, scale: 1 };
        params.captureBeyondViewport = true;
      }
      const r = await send('Page.captureScreenshot', params);
      return { base64: r.data, format: fmt, approxBytes: Math.round(r.data.length * 0.75) };
    });
  },

  async cdp(args) {
    const id = await resolveTab(args);
    const r = await cdp(id, args.method, args.params || {});
    return r;
  },
};

async function handle(cmd, args) {
  const fn = handlers[cmd];
  if (!fn) throw new Error('unknown command: ' + cmd);
  return await fn(args || {});
}

// ---------- poll loop ----------

let running = false;

function startLoop() {
  if (running) return;
  running = true;
  (async () => {
    while (true) {
      try {
        const job = await api('/poll?wait=25', undefined, 'GET');
        if (!job) {
          await sleep(150);
          continue;
        }
        let reply;
        try {
          const data = await handle(job.cmd, job.args || {});
          reply = { id: job.id, ok: true, data: data === undefined ? null : data };
        } catch (e) {
          reply = { id: job.id, ok: false, error: String((e && e.message) || e) };
        }
        await api('/result', reply);
      } catch (e) {
        await sleep(1200);
      }
    }
  })();
}

chrome.runtime.onStartup.addListener(startLoop);
chrome.runtime.onInstalled.addListener(startLoop);
chrome.alarms.onAlarm.addListener(startLoop);
chrome.alarms.create('dsh-keepalive', { periodInMinutes: 0.5 });
chrome.action.onClicked.addListener(startLoop);

startLoop();
