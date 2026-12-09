// SakuraFrp 每日签到 —— GitHub Actions 执行器
// 直接复用 polymerization/sakurafrp.js 里的实现（与金山文档 AirScript 同源），
// 只把宿主的 HTTP / Crypto / Time 换成 Node 版本。
// 之所以搬到这里：kdocs 的 kdocs_proxy 禁止任何 3xx，OAuth 登录链拿不到 code。
import fs from "node:fs";
import vm from "node:vm";
import crypto from "node:crypto";
import path from "node:path";
import { execFileSync } from "node:child_process";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const CORE = path.join(HERE, "..", "polymerization", "sakurafrp.js");
const STATE_DIR = path.join(HERE, "..", "state");
const STATE = path.join(STATE_DIR, "sakurafrp.json");

const USER = (process.env.SFRP_USER || "").trim();
const PASS = (process.env.SFRP_PASS || "").trim();
const PROBE = !USER || !PASS;

/* ── 同步 HTTP（AirScript 的 HTTP 是同步的，这里用 curl 保持同一语义） ── */
function curlSync(url, { method = "GET", headers = {}, body = null } = {}) {
    const args = ["-s", "-i", "--max-time", "40", "-X", method];
    for (const [k, v] of Object.entries(headers)) args.push("-H", `${k}: ${v}`);
    if (body !== null) args.push("--data-binary", body);
    args.push(url);
    let raw = "";
    try {
        raw = execFileSync("curl", args, { maxBuffer: 16 * 1024 * 1024 }).toString("utf8");
    } catch (e) {
        raw = "";
    }
    const allHeaders = {};
    let status = 0;
    let rest = raw;
    while (rest.startsWith("HTTP/")) {
        const sep = rest.indexOf("\r\n\r\n");
        const head = sep >= 0 ? rest.slice(0, sep) : rest;
        rest = sep >= 0 ? rest.slice(sep + 4) : "";
        const lines = head.split("\r\n");
        status = parseInt((lines[0] || "").split(" ")[1] || "0", 10);
        for (const ln of lines.slice(1)) {
            const i = ln.indexOf(":");
            if (i <= 0) continue;
            const k = ln.slice(0, i).trim().toLowerCase();
            const v = ln.slice(i + 1).trim();
            if (k === "set-cookie") {
                if (!allHeaders[k]) allHeaders[k] = [];
                allHeaders[k].push(v);
            } else allHeaders[k] = v;
        }
    }
    return { status, headers: allHeaders, text: () => rest, __url: url };
}

const HTTP = {
    get: (u, o = {}) => curlSync(u, { method: "GET", headers: o.headers || {} }),
    post: (u, b, o = {}) => curlSync(u, { method: "POST", headers: o.headers || {}, body: b }),
};

/* ── 日志脱敏：不把 code / token / 会话串写进公开日志 ── */
const logs = [];
function redact(s) {
    return String(s)
        .replace(/\b(code|state|access_key|token|session|validate|seccode|AVS|PHPSESSID)=([^&\s"]+)/gi, "$1=***")
        .replace(/geetest_[0-9]{10,}/g, "geetest_***");
}

const sleepCell = new Int32Array(new SharedArrayBuffer(4));
const sandbox = {
    Crypto: {
        createHash(alg) {
            const h = crypto.createHash(alg);
            return {
                update(d, e) { h.update(d, e || "utf8"); return this; },
                digest(e) { return h.digest(e); },
            };
        },
        createHmac(alg, key) {
            const h = crypto.createHmac(alg, key);
            return {
                update(d, e) { h.update(d, e || "utf8"); return this; },
                digest(e) { return h.digest(e); },
            };
        },
    },
    HTTP,
    Time: { sleep(ms) { Atomics.wait(sleepCell, 0, 0, ms); } },
    Buffer,
    console: {
        log: (...a) => { const l = redact(a.join(" ")); logs.push(l); console.log(l); },
        error: (...a) => { const l = redact(a.join(" ")); logs.push(l); console.error(l); },
    },
    JSON, Math, Date, String, Object, Array, Number, Boolean, isNaN, parseInt, parseFloat,
    RegExp, Error, encodeURIComponent, decodeURIComponent,
};
sandbox.globalThis = sandbox;
sandbox.__USER = PROBE ? "probe_user" : USER;
sandbox.__PASS = PROBE ? "probe_pass_0000" : PASS;
vm.createContext(sandbox);

let state;
try {
    let src = fs.readFileSync(CORE, "utf8");
    src = src.replace(/sfrpMain\(\);\s*$/, ""); // 去掉表格入口，自己调业务函数
    vm.runInContext(src, sandbox, { filename: "sakurafrp-core.js" });
    const raw = vm.runInContext(`
        (function () {
            var out = { ok: false, message: "", days: null, id: null, name: null };
            try {
                var info = sfrpLogin(globalThis.__USER, globalThis.__PASS);
                out.id = info && info.id !== undefined ? String(info.id) : null;
                out.name = info && info.name ? String(info.name) : null;
                var r = sfrpDoSign();
                out.days = r && r.days !== undefined ? r.days : null;
                out.ok = !!(r && r.signed);
                out.message = sfrpFormatResult(r);
            } catch (e) {
                out.ok = false;
                out.message = "❌ 签到失败 " + (e && e.message ? e.message : e);
            }
            return JSON.stringify(out);
        })()
    `, sandbox, { timeout: 180000 });
    state = JSON.parse(raw);
} catch (e) {
    state = { ok: false, message: "❌ 执行器异常 " + (e && e.message ? e.message : e), days: null, id: null, name: null };
}

/* 名字只留首字，公开日志/公开仓库里不暴露账号全名 */
if (state.name) state.name = String(state.name).slice(0, 1) + "***";
const message = PROBE ? "⚠️ 未配置 Secrets，仅探测网络与验证码链路：" + state.message : state.message;

const payload = {
    site: "sakurafrp",
    updatedAt: new Date().toISOString(),
    ok: !!state.ok,
    probe: PROBE,
    message,
    days: state.days,
    account: state.id ? state.id.slice(0, 2) + "***" : null,
    runId: process.env.GITHUB_RUN_ID || null,
    runUrl: process.env.GITHUB_RUN_ID && process.env.GITHUB_REPOSITORY
        ? `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
        : null,
};

fs.mkdirSync(STATE_DIR, { recursive: true });
fs.writeFileSync(STATE, JSON.stringify(payload, null, 2) + "\n", "utf8");

console.log("──────── 结果 ────────");
console.log(payload.message);
console.log("state → " + STATE);
process.exit(0);
