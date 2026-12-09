/*
    name: "禁漫天堂"
    cron: 30 9 * * *
    脚本兼容: 金山文档（airscript 1.0 / 2.0）
    更新时间: 20251209
    环境变量名: 18comic
    备注：纯 HTTP 实现，无浏览器、无加密算法。
         网页端三接口：GET / 取 data-dailyid → POST /login → POST /ajax/user_daily_sign
         子表列：A=账号  B=是否执行(是/否)  C=账号名称(可选)  D=密码
*/

var logo = "艾默库 : https://github.com/imoki/sign_script";


/* ══════════════════════════════════════════════════════════
   18comic 核心：Cookie 罐 / 表单编码 / 响应取值
   目标环境：WPS AirScript（无 require、无 npm、HTTP 同步）
   本段不引用任何宿主 API，仅依赖全局 HTTP / console / Time
   ══════════════════════════════════════════════════════════ */

var JC_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/* 站点域名备份池（仅在官方发布页不可访问或其中域名全失效时使用）。
 * 正常运行每次先访问官方发布页 jmcomicvv.site 自动发现实时域名，
 * 所以这些值只是断网/发布页故障时的临时兜底，不需要日常手动维护。
 */
var JC_DOMAINS = [
  "comic18j-fufi.com",
  "comic18j-bubu.com",
  "comic18j-kiki.com",
  "18comic.ink",
  "18comic.vip",
  "jmcomic.me",
  "18comic.org"
];

var JC_JAR = {};

/* 最近一次请求（跟随重定向后）的最终 URL，用于锁定真实域名 */
var JC_LAST_URL = "";

function jcLog(msg) {
  console.log(msg);
}

function jcSleep(ms) {
  try {
    Time.sleep(ms);
  } catch (e) {
    var t = Date.now();
    while (Date.now() - t <= ms) { /* busy wait */ }
  }
}

/* ── UTF-8 编码（AirScript 无 TextEncoder） ── */
function jcUtf8(str) {
  var out = [];
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      var c2 = str.charCodeAt(i + 1);
      if (c2 >= 0xdc00 && c2 <= 0xdfff) {
        var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f),
                 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        i += 1;
        continue;
      }
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return out;
}

/* 严格百分号编码：只保留 A-Za-z0-9-_.~ ，对齐 PHP urlencode */
function jcQuote(str) {
  var s = String(str), out = "";
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    var code = s.charCodeAt(i);
    if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122) ||
        ch === "-" || ch === "_" || ch === "." || ch === "~") {
      out += ch;
    } else if (ch === " ") {
      out += "+";
    } else {
      var bytes = jcUtf8(ch);
      for (var b = 0; b < bytes.length; b++) {
        var hex = bytes[b].toString(16).toUpperCase();
        out += "%" + (hex.length < 2 ? "0" + hex : hex);
      }
    }
  }
  return out;
}

function jcForm(obj) {
  var parts = [];
  for (var k in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) {
      parts.push(jcQuote(k) + "=" + jcQuote(obj[k]));
    }
  }
  return parts.join("&");
}

/* ── Cookie 罐 ── */
function jcJarReset() {
  JC_JAR = {};
}

function jcCookieHeader() {
  var parts = [];
  for (var k in JC_JAR) {
    if (Object.prototype.hasOwnProperty.call(JC_JAR, k)) {
      parts.push(k + "=" + JC_JAR[k]);
    }
  }
  return parts.join("; ");
}

function jcAbsorbCookies(resp) {
  if (!resp) return;
  var vals = [];
  try {
    if (typeof resp.header === "function") {
      var one = resp.header("set-cookie");
      if (one) vals.push(one);
    }
  } catch (e) { /* ignore */ }

  var h = resp.headers;
  if (h) {
    var names = ["set-cookie", "Set-Cookie", "SET-COOKIE"];
    for (var i = 0; i < names.length; i++) {
      var v = null;
      try { v = h[names[i]]; } catch (e2) { v = null; }
      if (v === null || v === undefined) {
        try { v = h.get ? h.get(names[i]) : null; } catch (e3) { v = null; }
      }
      if (!v) continue;
      if (typeof v === "string") vals.push(v);
      else if (typeof v.length === "number") {
        for (var j = 0; j < v.length; j++) vals.push(String(v[j]));
      }
    }
  }

  for (var n = 0; n < vals.length; n++) {
    var raw = String(vals[n]);
    var chunks = raw.split(/,(?=[^;=]+=)/);
    for (var m = 0; m < chunks.length; m++) {
      var kv = chunks[m].split(";")[0];
      var eq = kv.indexOf("=");
      if (eq <= 0) continue;
      var name = kv.substring(0, eq).trim();
      var val = kv.substring(eq + 1).trim();
      if (!name) continue;
      JC_JAR[name] = val;
    }
  }
}

function jcHeaders(extra, domain) {
  var d = domain || JC_DOMAINS[0];
  var base = {
    "user-agent": JC_UA,
    "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
    "referer": "https://" + d + "/"
  };
  var ck = jcCookieHeader();
  if (ck) base["cookie"] = ck;
  if (extra) {
    for (var k in extra) {
      if (Object.prototype.hasOwnProperty.call(extra, k)) base[k] = extra[k];
    }
  }
  return base;
}

function jcRespText(resp) {
  if (!resp) return "";
  try {
    if (typeof resp.text === "function") return String(resp.text());
  } catch (e) { /* fall through */ }
  try { return String(resp.body); } catch (e2) { return ""; }
}

function jcRespStatus(resp) {
  if (!resp) return 0;
  var s = resp.status;
  if (s === undefined || s === null) s = resp.statusCode;
  return Number(s) || 0;
}

function jcHdr(resp, name) {
  try {
    var h = resp.headers;
    if (!h) return null;
    if (h[name]) return h[name];
    if (h.get) {
      var v = h.get(name);
      if (v) return v;
    }
    var lower = String(name).toLowerCase();
    for (var k in h) {
      if (String(k).toLowerCase() === lower) return h[k];
    }
  } catch (e) { /* ignore */ }
  return null;
}

function jcRawGet(url, extra, domain) {
  var resp = HTTP.get(url, { headers: jcHeaders(extra, domain) });
  jcAbsorbCookies(resp);
  if (resp) { try { resp.__url = url; } catch (e) { /* ignore */ } }
  JC_LAST_URL = url;
  return resp;
}

function jcRawPost(url, body, extra, domain) {
  var resp = HTTP.post(url, body, { headers: jcHeaders(extra, domain) });
  jcAbsorbCookies(resp);
  if (resp) { try { resp.__url = url; } catch (e) { /* ignore */ } }
  JC_LAST_URL = url;
  return resp;
}

/* 从 URL 取 host（不含端口） */
function jcHostOf(url) {
  var m = String(url).match(/^https?:\/\/([^\/]+)/i);
  return m ? m[1] : "";
}

function jcResolve(base, loc) {
  if (/^https?:\/\//i.test(loc)) return loc;
  var m = String(base).match(/^(https?:\/\/[^\/]+)/i);
  var origin = m ? m[1] : "";
  if (loc.charAt(0) === "/") return origin + loc;
  return origin + "/" + loc;
}

/* 手动跟随 3xx，确保每一跳的 Set-Cookie 都收下 */
function jcGet(url, extra, domain) {
  var resp = jcRawGet(url, extra, domain);
  var hops = 0;
  var cur = url;
  while (hops < 6) {
    var st = jcRespStatus(resp);
    if (st < 300 || st >= 400) break;
    var loc = jcHdr(resp, "location");
    if (!loc) break;
    var next = jcResolve(cur, String(loc));
    jcLog("    ↪ " + st + " → " + next);
    cur = next;
    resp = jcRawGet(next, extra, domain);
    hops += 1;
  }
  JC_LAST_URL = cur;
  return resp;
}

/* 手动跟随 3xx 的 POST（有的入口域名会 301 到真实域名） */
function jcPost(url, body, extra, domain) {
  var resp = jcRawPost(url, body, extra, domain);
  var hops = 0;
  var cur = url;
  while (hops < 4) {
    var st = jcRespStatus(resp);
    if (st < 300 || st >= 400) break;
    var loc = jcHdr(resp, "location");
    if (!loc) break;
    var next = jcResolve(cur, String(loc));
    jcLog("    ↪ " + st + " → " + next + "（改发 GET 探路）");
    cur = next;
    resp = jcRawGet(next, extra, domain);
    hops += 1;
  }
  JC_LAST_URL = cur;
  return resp;
}

/* 正则取第 n 个捕获组 */
function jcExtract(text, pattern, idx) {
  var i = (idx === undefined || idx === null) ? 1 : idx;
  var m = String(text).match(pattern);
  if (!m) return null;
  return m[i] === undefined ? null : m[i];
}

/* 宽松 JSON 解析：去掉 BOM、截取首个 {...} */
function jcJson(text) {
  var s = String(text).replace(/^\uFEFF/, "").trim();
  if (s === "") return null;
  try { return JSON.parse(s); } catch (e) { /* fall through */ }
  var start = s.indexOf("{");
  var end = s.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try { return JSON.parse(s.substring(start, end + 1)); } catch (e2) { /* fall through */ }
  }
  return null;
}

/* 判断响应是否是 Cloudflare 挑战 / 拦截页 */
function jcIsChallenge(resp, text) {
  var mit = jcHdr(resp, "cf-mitigated");
  if (mit && String(mit).toLowerCase().indexOf("challenge") >= 0) return true;
  if (jcRespStatus(resp) === 403) return true;
  var t = String(text);
  if (t.indexOf("challenge-platform") >= 0 && t.length < 20000) return true;
  if (t.indexOf("cf-browser-verification") >= 0) return true;
  return false;
}

/* 判断是否是 kdocs 代理报的「禁止重定向」——说明该域名是跳转入口，不是真实站点 */
function jcIsProxyRedirectErr(resp, text) {
  var t = String(text);
  if (t.indexOf("kdocs_proxy_err_msg") >= 0) return true;
  var ct = jcHdr(resp, "content-type");
  if (jcRespStatus(resp) === 500 && ct && String(ct).indexOf("text/plain") >= 0 && t.length < 200) return true;
  return false;
}

/* ══════════════════════════════════════════════════════════
   18comic 业务层：选域名 / 登录 / 取活动ID / 签到
   ══════════════════════════════════════════════════════════ */

/* 每次运行优先从官方发布页发现当前域名；常规运行不依赖 JC_DOMAINS。 */
var JC_PUB_URLS = [
  "https://jmcomicvv.site/"
];

/* 从发布页 HTML 里按分组顺序提取域名（国内 → 一线 → 二线 → 东南亚 → 国际） */
function jcParsePubDomains(html) {
  var s = String(html);
  var groups = ["china", "first_line", "second_line", "southeast_asia", "international"];
  var out = [];
  var seen = {};

  function push(host) {
    var d = String(host).toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "")
      .replace(/:\d+$/, "")
      .trim();
    if (!d) return;
    if (d.indexOf(".") < 0) return;
    if (seen[d]) return;
    seen[d] = 1;
    out.push(d);
  }

  for (var g = 0; g < groups.length; g++) {
    var cls = groups[g];
    var blockRe = new RegExp('class="[^"]*' + cls + '[^"]*"([\\s\\S]{0,1200}?)(?:<div|$)', "i");
    var m = s.match(blockRe);
    if (!m) continue;
    var spanRe = /<span[^>]*>\s*([^<]+?)\s*<\/span>/gi;
    var sm;
    while ((sm = spanRe.exec(m[1])) !== null) {
      var v = sm[1].trim();
      if (!v || v.indexOf(".") < 0) continue;
      if (/^\+?\d/.test(v)) continue;
      push(v);
    }
  }

  /* 分组没匹配到就退回全局扫描（保持顺序去重） */
  if (!out.length) {
    var anyRe = /(?:https?:\/\/)?((?:comic18j|jmcomic|18comic)[a-z0-9\-]*\.[a-z]{2,6})/gi;
    var am;
    var guard = 0;
    while ((am = anyRe.exec(s)) !== null && guard < 200) {
      guard += 1;
      push(am[1]);
    }
  }

  return out;
}

/* 访问官方发布页，拿到当前所有可用网页域名 */
function jcFetchPubDomains() {
  for (var i = 0; i < JC_PUB_URLS.length; i++) {
    var url = JC_PUB_URLS[i];
    try {
      var resp = jcRawGet(url, null, jcHostOf(url));
      var text = jcRespText(resp);
      var st = jcRespStatus(resp);
      if (st === 200 && !jcIsChallenge(resp, text) && text.length > 200) {
        var list = jcParsePubDomains(text);
        if (list.length) {
          jcLog("  📮 发布页 " + jcHostOf(url) + " 给出 " + list.length + " 个域名：" + list.join(", "));
          return list;
        }
        jcLog("  ⚠ 发布页可访问，但没解析出域名");
      } else {
        var why = jcIsProxyRedirectErr(resp, text) ? "，跳转被代理拦截" : (jcIsChallenge(resp, text) ? "，Cloudflare 挑战" : "");
        jcLog("  ✗ 发布页 " + jcHostOf(url) + " 不可用（HTTP " + st + why + "）");
      }
    } catch (e) {
      jcLog("  ✗ 发布页 " + jcHostOf(url) + " 异常：" + (e && e.message ? e.message : e));
    }
  }
  return [];
}

/* 依次验证候选域名，返回第一个首页可用的 */
function jcProbeDomains(candidates, tried) {
  var hasProxyErr = false;
  for (var i = 0; i < candidates.length; i++) {
    var d = candidates[i];
    if (!d) continue;
    try {
      var resp = jcGet("https://" + d + "/", null, d);
      var text = jcRespText(resp);
      var st = jcRespStatus(resp);
      var real = jcHostOf(JC_LAST_URL) || d;
      if (st === 200 && !jcIsChallenge(resp, text) && text.length > 2000) {
        jcLog("  ✅ 可用域名 " + d + (real !== d ? " → 真实域名 " + real : "") +
              "（HTTP " + st + "，" + text.length + " 字节）");
        return { domain: real, entry: d, html: text };
      }
      tried.push(d + ":" + st);
      var why = "";
      if (jcIsProxyRedirectErr(resp, text)) { why = "，跳转入口（WPS 代理禁止重定向）"; hasProxyErr = true; }
      else if (jcIsChallenge(resp, text)) { why = "，Cloudflare 挑战"; }
      else if (st === 200) { why = "，页面过短或非首页"; }
      jcLog("  ✗ 域名 " + d + " 不可用（HTTP " + st + why + "）");
    } catch (e) {
      tried.push(d + ":ERR");
      jcLog("  ✗ 域名 " + d + " 异常：" + (e && e.message ? e.message : e));
    }
  }
  return null;
}

/* 选域名：官方发布页实时发现 → 备份池兜底 */
function jcPickDomain() {
  var tried = [];

  var pub = jcFetchPubDomains();
  if (pub.length) {
    var hit = jcProbeDomains(pub, tried);
    if (hit) return hit;
    jcLog("  ↪ 发布页域名均不可用，回退备份域名池");
  }

  var hit2 = jcProbeDomains(JC_DOMAINS, tried);
  if (hit2) return hit2;

  throw new Error("所有域名都不可用 [" + tried.join(", ") +
    "]。本次已尝试官方发布页 jmcomicvv.site 与备份域名池，请稍后重试或检查网络出口");
}

/* 从首页 HTML 取签到活动 ID */
function jcParseDailyId(html) {
  var id = jcExtract(html, /data-dailyid="(\d+)"/);
  return id;
}

/* 从首页 HTML 里捡出同类域名，补充到池子末尾（提高下次自愈概率） */
function jcHarvestDomains(html) {
  var found = [];
  var re = /(?:https?:\/\/)?((?:comic18j|jmcomic|18comic)[a-z0-9\-]*\.[a-z]{2,6})/gi;
  var m;
  var guard = 0;
  while ((m = re.exec(String(html))) !== null && guard < 500) {
    guard += 1;
    var d = m[1].toLowerCase();
    if (d.indexOf(".") < 0) continue;
    var known = false;
    for (var i = 0; i < JC_DOMAINS.length; i++) {
      if (JC_DOMAINS[i].toLowerCase() === d) { known = true; break; }
    }
    if (known) continue;
    var dup = false;
    for (var j = 0; j < found.length; j++) { if (found[j] === d) { dup = true; break; } }
    if (dup) continue;
    found.push(d);
  }
  for (var k = 0; k < found.length && k < 6; k++) {
    JC_DOMAINS.push(found[k]);
  }
  if (found.length) jcLog("  🔎 首页发现同类域名：" + found.slice(0, 6).join(", "));
  return found;
}

/* 登录：POST /login，成功 status==1，cookie 里的 AVS 即登录态 */
function jcLogin(domain, user, pass) {
  var body = jcForm({
    "username": user,
    "password": pass,
    "id_remember": "on",
    "login_remember": "on",
    "submit_login": ""
  });

  function send(d) {
    return jcRawPost("https://" + d + "/login", body, {
      "accept": "application/json, text/javascript, */*; q=0.01",
      "x-requested-with": "XMLHttpRequest",
      "origin": "https://" + d,
      "referer": "https://" + d + "/",
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8"
    }, d);
  }

  var resp = send(domain);
  var st = jcRespStatus(resp);

  /* 入口域名可能 301 到真实域名，跟随一次后重试 */
  if (st >= 300 && st < 400) {
    var loc = jcHdr(resp, "location");
    if (loc) {
      var real = jcHostOf(jcResolve("https://" + domain + "/login", String(loc)));
      if (real && real !== domain) {
        jcLog("  ↪ 登录被重定向到 " + real + "，改在真实域名重试");
        domain = real;
        resp = send(domain);
        st = jcRespStatus(resp);
      }
    }
  }

  var text = jcRespText(resp);
  if (st !== 200) throw new Error("登录 HTTP " + st + (jcIsChallenge(resp, text) ? "（Cloudflare 挑战）" : ""));

  var j = jcJson(text);
  if (!j) throw new Error("登录返回非 JSON：" + text.substring(0, 120));

  if (Number(j.status) === 1) {
    var avs = JC_JAR["AVS"];
    return { ok: true, msg: "登录成功", avs: avs || "", domain: domain };
  }

  var errs = j.errors;
  var msg = "";
  if (errs && errs.length) msg = String(errs[0]);
  else if (j.msg) msg = String(j.msg);

  /* 服务端会在错误信后追加 _N 失败计数，这里去掉尾巴便于阅读 */
  msg = msg.replace(/_\d+$/, "");
  return { ok: false, msg: msg || ("登录失败 status=" + j.status), domain: domain };
}

/* 签到：POST /ajax/user_daily_sign */
function jcSign(domain, dailyId, oldStep) {
  var body = jcForm({
    "daily_id": String(dailyId),
    "oldStep": String(oldStep === undefined || oldStep === null ? 1 : oldStep)
  });

  function send(d) {
    return jcRawPost("https://" + d + "/ajax/user_daily_sign", body, {
      "accept": "application/json, text/javascript, */*; q=0.01",
      "x-requested-with": "XMLHttpRequest",
      "origin": "https://" + d,
      "referer": "https://" + d + "/",
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8"
    }, d);
  }

  var resp = send(domain);
  var st = jcRespStatus(resp);

  if (st >= 300 && st < 400) {
    var loc = jcHdr(resp, "location");
    if (loc) {
      var real = jcHostOf(jcResolve("https://" + domain + "/ajax/user_daily_sign", String(loc)));
      if (real && real !== domain) {
        jcLog("  ↪ 签到被重定向到 " + real + "，改在真实域名重试");
        domain = real;
        resp = send(domain);
        st = jcRespStatus(resp);
      }
    }
  }

  var text = jcRespText(resp);
  if (st !== 200) throw new Error("签到 HTTP " + st + (jcIsChallenge(resp, text) ? "（Cloudflare 挑战）" : ""));

  var j = jcJson(text);
  if (!j) throw new Error("签到返回非 JSON：" + text.substring(0, 120));

  var status = j.status;
  var error = j.error;
  var msg = j.msg === undefined || j.msg === null ? "" : String(j.msg);

  if (Number(status) === 1) {
    return { state: "ok", msg: msg || "签到成功", raw: j, domain: domain };
  }
  if (String(error) === "finished") {
    return { state: "finished", msg: msg || "今日已签到", raw: j, domain: domain };
  }
  /* 当前站点会直接返回繁体完成消息与奖励内容：
   * 「您已經完成每日簽到，獲得 [ JCoin:20 ] [ EXP:20 ]」
   * 这代表今天已成功签过，归类为 finished，并保留奖励文本。
   */
  if (/已經完成每日簽到|已经完成每日签到|今天已經簽到過|今天已经签到过|今日已签到/.test(msg)) {
    return { state: "finished", msg: msg, raw: j, domain: domain };
  }
  if (Number(status) === 0 && /已[经簽签]|签[到過过]|已經簽到|今日|重复/.test(msg)) {
    return { state: "finished", msg: msg, raw: j, domain: domain };
  }
  if (msg === "" && error === undefined && status === undefined) {
    return { state: "nologin", msg: "未登录（服务端未识别登录态）", raw: j, domain: domain };
  }
  return { state: "fail", msg: msg || ("签到失败 status=" + status + " error=" + error), raw: j, domain: domain };
}

/* 取签到信息与打卡日历（可选，用于展示连续天数） */
function jcDailyEvent(domain, dailyId) {
  var url = "https://" + domain + "/ajax/user_daily_event?daily_id=" + jcQuote(String(dailyId));
  var resp = jcRawGet(url, {
    "accept": "application/json, text/javascript, */*; q=0.01",
    "x-requested-with": "XMLHttpRequest"
  }, domain);
  return jcJson(jcRespText(resp));
}

/* 单账号全流程：选域名 → 取 daily_id → 登录 → 签到 */
function jcRun(user, pass) {
  var picked = jcPickDomain();
  var domain = picked.domain;
  jcHarvestDomains(picked.html);

  var dailyId = jcParseDailyId(picked.html);
  if (!dailyId) throw new Error("首页未找到 data-dailyid，站点结构可能已变");
  jcLog("  📅 签到活动 ID = " + dailyId);

  var login = jcLogin(domain, user, pass);
  if (!login.ok) throw new Error(login.msg);
  domain = login.domain || domain;
  jcLog("  🔑 " + login.msg + "（AVS=" + (login.avs ? login.avs.substring(0, 8) + "…" : "未获取") + "）");

  var sign = jcSign(domain, dailyId, 1);
  jcLog("  📝 " + sign.msg);

  return {
    domain: sign.domain || domain,
    entry: picked.entry,
    dailyId: dailyId,
    state: sign.state,
    msg: sign.msg
  };
}

/* ══════════════════════════════════════════════════════════
   框架对接：表格读取 / 消息汇总 / 结果回写
   列约定：A=账号  B=是否执行  C=账号名称(可选)  D=密码
   ══════════════════════════════════════════════════════════ */

var sheetNameSubConfig = "18comic";
var pushHeader = "【禁漫天堂】";
var sheetNameConfig = "CONFIG";
var sheetNamePush = "PUSH";
var sheetNameEmail = "EMAIL";
var flagSubConfig = 0;
var flagConfig = 0;
var flagPush = 0;
var line = 21;
var message = "";
var messageArray = [];
var messageOnlyError = 0;
var messageNickname = 0;
var messageHeader = [];
var messagePushHeader = pushHeader;
var version = 1;

function checkVesion() {
  try {
    var temp = Application.Range("A1").Text;
    Application.Range("A1").Value = temp;
    console.log("😶‍🌫️ airscript 1.0");
    version = 1;
  } catch (e) {
    console.log("😶‍🌫️ airscript 2.0");
    version = 2;
  }
}

function jcActivateSheet(name) {
  try {
    var sheet = Application.Sheets.Item(name);
    sheet.Activate();
    console.log("🥚 激活工作表：" + sheet.Name);
    return 1;
  } catch (e) {
    console.log("🍳 工作表不存在：" + name);
    return 0;
  }
}

function jcCell(col, row) {
  return Application.Range(col + row).Text;
}

function jcWriteCell(col, row, val) {
  if (version === 1) Application.Range(col + row).Value = val;
  else Application.Range(col + row).Value2 = val;
}

function jcToday() {
  var d = new Date();
  return d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate();
}

/* 结果写入 CONFIG 表对应行（F=时间 G=消息），不动其它脚本行 */
function jcWriteQueue(msg) {
  if (!jcActivateSheet(sheetNameConfig)) return;
  for (var i = 2; i <= 120; i++) {
    var name = version === 1 ? Application.Range("A" + i).Value
                             : Application.Range("A" + i).Value2;
    if (name === sheetNameSubConfig) {
      jcWriteCell("F", i, jcToday());
      jcWriteCell("G", i, msg);
      console.log("✨ 结果已写入 CONFIG 第 " + i + " 行");
      return;
    }
  }
  console.log("⚠️ CONFIG 里没有 " + sheetNameSubConfig + " 行，结果未回写");
}

function jcPush(msg) {
  if (!msg) { console.log("🍳 消息为空，不推送"); return; }
  console.log("✨✨✨✨✨✨✨✨✨✨✨✨✨✨");
  console.log(msg);
  console.log("✨✨✨✨✨✨✨✨✨✨✨✨✨✨");
  jcWriteQueue(msg);
}

function jcMergeMessage() {
  var out = "";
  for (var i = 0; i < messageArray.length; i++) {
    if (messageArray[i] !== "" && messageArray[i] !== null &&
        messageArray[i] !== undefined) {
      out += "\n" + (messageHeader[i] || "") + messageArray[i];
    }
  }
  return out;
}

/* 单账号 */
function jcExecHandle(user, pass, pos) {
  var idx = pos - 2;
  messageHeader[idx] = "";
  if (messageNickname === 1) {
    var nick = jcCell("C", pos);
    messageHeader[idx] = "👨‍🚀 " + (nick === "" ? "单元格A" + pos : nick) + " ";
  }

  var success = "", fail = "";

  if (!user || !pass) {
    fail = "⚠️ 未填写账号或密码（A 列账号、D 列密码）";
    console.log(fail);
    messageArray[idx] = fail;
    return;
  }

  try {
    jcLog("  → 签到 " + user);
    var res = jcRun(user, pass);
    if (res.state === "ok") {
      success = "✅ 签到成功：" + res.msg + "（活动 " + res.dailyId + "，" + res.domain + "）";
    } else if (res.state === "finished") {
      success = "🟡 今日已签到：" + res.msg;
    } else {
      fail = "❌ " + res.msg;
    }
  } catch (e) {
    fail = "❌ 签到失败：" + (e && e.message ? e.message : e);
    console.log("    异常: " + fail);
  }

  jcSleep(1500);
  messageArray[idx] = messageOnlyError === 1
    ? (success ? "" : fail)
    : (fail + (fail && success ? " " : "") + success);
  if (!messageArray[idx]) messageArray[idx] = "";
  if (messageArray[idx]) console.log(messageArray[idx]);
}

/* 无配置时跑自检：验证域名可达、daily_id 可解析、签到接口在线 */
function jcSelfTest() {
  console.log("═══ 禁漫天堂签到 自检 ═══");

  var domain = "", dailyId = "";
  try {
    console.log("── 探测域名 ──");
    var picked = jcPickDomain();
    domain = picked.domain;
    dailyId = jcParseDailyId(picked.html);
    console.log("  📅 data-dailyid = " + (dailyId === null ? "未找到（站点结构可能已变）" : dailyId));
  } catch (e) {
    console.log("❌ 域名全部不可用：" + (e && e.message ? e.message : e));
    console.log("结论：当前网络无法访问禁漫，签到不可用");
    return;
  }

  if (!dailyId) {
    console.log("⚠️ 拿不到活动 ID，签到流程无法继续");
    return;
  }

  try {
    console.log("── 探测签到接口（未登录，预期返回空 msg）──");
    var probe = jcSign(domain, dailyId, 1);
    console.log("  状态=" + probe.state + "  msg=" + probe.msg);
    if (probe.state === "nologin") {
      console.log("✅ 接口在线且结构符合预期（未登录）");
      console.log("结论：AirScript 环境可用，填上账号密码（A/D 列）并把 B 列改「是」即可签到");
    } else if (probe.state === "finished" || probe.state === "ok") {
      console.log("✅ 接口在线，且当前 cookie 已是登录态");
    } else {
      console.log("⚠️ 接口返回了预期外的结构，请把上面这行贴给作者");
    }
  } catch (e2) {
    console.log("❌ 签到接口异常：" + (e2 && e2.message ? e2.message : e2));
  }
}

/* ── 入口 ── */
function jcMain() {
  checkVesion();

  /* CONFIG：只读本脚本那行的两个开关 */
  if (jcActivateSheet(sheetNameConfig)) {
    for (var i = 2; i <= 120; i++) {
      var name = jcCell("A", i);
      if (name === "") break;
      if (name === sheetNameSubConfig) {
        if (jcCell("C", i) === "是") { messageOnlyError = 1; console.log("🍳 只推送失败消息"); }
        if (jcCell("D", i) === "是") { messageNickname = 1; console.log("🍳 推送昵称"); }
        break;
      }
    }
  }

  flagSubConfig = jcActivateSheet(sheetNameSubConfig);
  if (!flagSubConfig) {
    console.log("⚠️ 没有 " + sheetNameSubConfig + " 工作表，进入自检模式");
    jcSelfTest();
    return;
  }

  var rows = 0;
  for (var r = 2; r <= line; r++) {
    var user = jcCell("A", r);
    var exec = jcCell("B", r);
    if (user === "") break;
    if (exec !== "是") continue;
    rows += 1;
    console.log("🧑 执行第 " + r + " 行: " + user);
    jcExecHandle(user, jcCell("D", r), r);
  }

  if (rows === 0) {
    console.log("⚠️ 没有勾选任何账号（B 列填「是」），进入自检模式");
    jcSelfTest();
    return;
  }

  jcPush(jcMergeMessage());
}

jcMain();

