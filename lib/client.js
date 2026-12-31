window.__ModuleLoader__.load({
  id: "@Kinsman4249/dsh-cf-ztna-helper",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;

    let react = require("react");
    const h = react.createElement;

    //#region styles
    const css = [
      ".dshlph-section{max-width:720px;color:var(--dsw-alias-label-primary);flex-direction:column;gap:14px;display:flex}",
      ".dshlph-title{color:var(--dsw-alias-label-primary);margin:0;font-size:16px;font-weight:600;line-height:24px}",
      ".dshlph-intro{color:var(--dsw-alias-label-tertiary);margin:0;font-size:14px;line-height:22px}",
      ".dshlph-card{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:12px;min-width:0;margin-bottom:8px;padding:14px 16px;overflow:hidden}",
      ".dshlph-card-title{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:600;line-height:22px;margin:0 0 4px}",
      ".dshlph-card-hint{color:var(--dsw-alias-label-tertiary);margin:0 0 10px;font-size:12px;line-height:18px}",
      ".dshlph-field{flex-direction:column;gap:5px;min-width:0;display:flex}",
      ".dshlph-label{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500}",
      ".dshlph-subtitle{color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500;line-height:18px;margin:12px 0 6px}",
      ".dshlph-select{border:1px solid var(--dsw-alias-border-l2);font:inherit;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary);background:var(--dsw-specific-input-major);border-radius:8px;padding:6px 10px;font-size:13px;transition:border-color .13s,box-shadow .13s;width:100%;max-width:240px;box-sizing:border-box}",
      ".dshlph-input{border:1px solid var(--dsw-alias-border-l2);font:inherit;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary);background:var(--dsw-specific-input-major);border-radius:8px;padding:6px 10px;font-size:13px;transition:border-color .13s,box-shadow .13s;width:100%;box-sizing:border-box}",
      ".dshlph-input:focus,.dshlph-select:focus{border-color:var(--dsw-alias-brand-primary);outline:none}",
      ".dshlph-row{display:grid;grid-template-columns:1fr 1.6fr auto;gap:6px;align-items:center}",
      ".dshlph-keyrow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;align-items:center}",
      ".dshlph-keyrow .dshlph-input{min-width:0;width:auto}",
      ".dshlph-keyrow .dshlph-del{white-space:nowrap;flex:none}",
      ".dshlph-codes{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px}",
      ".dshlph-code-label{cursor:pointer;display:inline-flex;align-items:center;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:6px 10px;font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);transition:border-color .13s,background-color .13s;user-select:none}",
      ".dshlph-code-label:hover{border-color:var(--dsw-alias-label-dimmed)}",
      ".dshlph-code-label:has(.dshlph-code-check:checked){border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-interactive-bg-hover)}",
      ".dshlph-code-check{accent-color:var(--dsw-alias-brand-primary)}",
      ".dshlph-backoff{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:10px}",
      ".dshlph-code-bad{border-color:var(--dsw-alias-state-error-primary)!important;background:var(--dsw-alias-interactive-bg-hover-danger,rgba(255,0,0,.06))}",
      ".dshlph-add{font:inherit;cursor:pointer;border-radius:8px;padding:5px 12px;font-size:13px;background:0 0;border:1px dashed var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);align-self:flex-start}",
      ".dshlph-add:hover{border-color:var(--dsw-alias-label-dimmed);color:var(--dsw-alias-label-primary)}",
      ".dshlph-del{font:inherit;cursor:pointer;border-radius:8px;padding:5px 10px;font-size:13px;background:0 0;border:1px solid transparent;color:var(--dsw-alias-state-error-primary)}",
      ".dshlph-del:hover{background:var(--dsw-alias-interactive-bg-hover-danger)}",
      ".dshlph-footer{justify-content:flex-end;align-items:center;gap:8px;display:flex;margin-top:14px}",
      ".dshlph-failed{color:var(--dsw-alias-state-error-primary);margin:0 auto 0 0;font-size:12px}",
      ".dshlph-btn{font:inherit;cursor:pointer;border-radius:8px;padding:6px 14px;font-size:13px;font-weight:500;transition:background-color .13s,border-color .13s,color .13s,opacity .13s}",
      ".dshlph-save{border:1px solid var(--dsw-alias-button-info-fill);background:var(--dsw-alias-button-info-fill);color:var(--dsw-alias-label-primary-foreground)}",
      ".dshlph-save:hover:not(:disabled){border-color:var(--dsw-alias-button-info-hover);background:var(--dsw-alias-button-info-hover)}",
      ".dshlph-danger{border:1px solid var(--dsw-alias-state-error-primary);background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary-foreground)}",
      ".dshlph-danger:hover:not(:disabled){border-color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-state-error-primary);filter:brightness(1.08)}",
      ".dshlph-confirm{border:1px solid var(--dsw-alias-state-error-primary);background:var(--dsw-alias-interactive-bg-hover-danger,rgba(255,0,0,.06));border-radius:8px;padding:10px 12px;margin-top:10px}",
      ".dshlph-btn:disabled{opacity:.5;cursor:default}",
      ".dshlph-empty{color:var(--dsw-alias-label-tertiary);font-size:13px;margin:0}",
      ".dshlph-divider{border:0;border-top:1px solid var(--dsw-alias-border-l2);margin:14px 0}",
      ".dshlph-code-badge{display:inline-block;font-family:var(--ds-font-family-code);font-size:11px;color:var(--dsw-alias-label-tertiary);border:1px solid var(--dsw-alias-border-l3);border-radius:4px;padding:0 4px;margin-left:6px}",
      ".dshlph-steps{color:var(--dsw-alias-label-secondary);margin:8px 0 12px;padding-left:20px;font-size:12px;line-height:18px;display:flex;flex-direction:column;gap:4px}",
    ].join("");
    const tagId = "@Kinsman4249/dsh-cf-ztna-helper/section.css";
    if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null) {
      const tag = document.createElement("style");
      tag.dataset.plugin = "@Kinsman4249/dsh-cf-ztna-helper";
      tag.dataset.pluginCss = tagId;
      tag.textContent = css;
      document.head.appendChild(tag);
    }
    //#endregion

    const BRIDGE_PREFIX = "/api/dsh-cf-ztna-helper";
    const NS = "llm-pi-ai";
    const isZh = typeof navigator !== "undefined" && (/^zh\b/i.test(navigator.language || "") || /^zh-/i.test(navigator.language || ""));

    const title = isZh ? "模型扩展" : "Model Extensions";
    const description = isZh
      ? "按提供商配置请求头与失败重试策略。User-Agent 会被官方适配器过滤，由本插件在请求层补回；其他请求头与 retryPolicy 官方原样生效。"
      : "Configure per-provider request headers and retry policy. User-Agent is filtered by the official adapter and re-injected by this plugin; other headers and retryPolicy are honored by the official stack as-is.";
    const emptyProviders = isZh
      ? "还没有已配置的提供商。请先在「模型」页添加提供商，再回来编辑请求头与重试策略。"
      : "No providers configured yet. Add one in the Models page first, then edit headers and retry policy here.";

    const DEFAULT_RETRY = Object.freeze({
      mode: "normal",
      maxRetries: 2,
      retryableCodes: ["RATE_LIMIT", "SERVER", "TIMEOUT", "TRANSPORT", "EMPTY_RESPONSE"],
      backoff: Object.freeze({ initialDelayMs: 500, maxDelayMs: 10000, jitterRatio: 0.1 }),
    });
    const RETRY_CODE_OPTIONS = [
      { code: "RATE_LIMIT", zh: "限流", en: "Rate limit" },
      { code: "SERVER", zh: "服务端错误", en: "Server error" },
      { code: "TIMEOUT", zh: "超时", en: "Timeout" },
      { code: "TRANSPORT", zh: "传输错误", en: "Transport error" },
      { code: "EMPTY_RESPONSE", zh: "空响应", en: "Empty response" },
      { code: "QUOTA", zh: "配额超限", en: "Quota exceeded" },
    ];
    const RETRY_CODE_OPTION_KEYS = new Set(RETRY_CODE_OPTIONS.map((option) => option.code));

    let rowSeed = 0;
    function newRow(key, value) {
      return { id: ++rowSeed + "-" + Math.random().toString(36).slice(2), key: key || "", value: value || "" };
    }

    function dictToRows(obj) {
      const source = obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
      return Object.keys(source).map((key) => newRow(key, String(source[key] ?? "")));
    }

    function rowsToDict(rows) {
      const out = {};
      for (const row of rows || []) {
        const key = String(row.key || "").trim();
        if (key) out[key] = String(row.value ?? "");
      }
      return out;
    }

    // ---- key pool helpers ----
    let keyPoolSeed = 0;
    function newKeyRow(value) {
      return { id: ++keyPoolSeed + "-" + Math.random().toString(36).slice(2), value: value || "" };
    }
    function keyRowsToList(rows) {
      return rows.map((r) => String(r.value ?? "")).filter((v) => v.trim().length > 0);
    }
    function listToKeyRows(list) {
      return (Array.isArray(list) ? list : []).map((v) => newKeyRow(String(v)));
    }

    // ---- retry policy helpers ----
    function retryFromProfile(profile) {
      const p = profile && typeof profile === "object" ? profile.retryPolicy : undefined;
      if (p === undefined) return { mode: DEFAULT_RETRY.mode, maxRetries: DEFAULT_RETRY.maxRetries, retryableCodes: [...DEFAULT_RETRY.retryableCodes], backoff: { ...DEFAULT_RETRY.backoff } };
      const backoff = { ...DEFAULT_RETRY.backoff, ...(p.backoff && typeof p.backoff === "object" ? p.backoff : {}) };
      if (p.mode === "always") return { mode: "always", maxRetries: DEFAULT_RETRY.maxRetries, retryableCodes: [...DEFAULT_RETRY.retryableCodes], backoff };
      return {
        mode: "normal",
        maxRetries: Number.isSafeInteger(p.maxRetries) && p.maxRetries >= 0 ? p.maxRetries : DEFAULT_RETRY.maxRetries,
        retryableCodes: Array.isArray(p.retryableCodes) && p.retryableCodes.length > 0 ? p.retryableCodes.map(String) : [...DEFAULT_RETRY.retryableCodes],
        backoff,
      };
    }

    function retryToValue(state) {
      if (state.mode === "always") {
        return { mode: "always", backoff: { ...state.backoff } };
      }
      return {
        mode: "normal",
        maxRetries: state.maxRetries,
        retryableCodes: state.retryableCodes.filter((code) => code.length > 0),
        backoff: { ...state.backoff },
      };
    }

    function retryIsDefault(state) {
      if (state.mode !== DEFAULT_RETRY.mode) return false;
      if (state.maxRetries !== DEFAULT_RETRY.maxRetries) return false;
      if (state.retryableCodes.length !== DEFAULT_RETRY.retryableCodes.length) return false;
      for (let i = 0; i < state.retryableCodes.length; i += 1) {
        if (state.retryableCodes[i] !== DEFAULT_RETRY.retryableCodes[i]) return false;
      }
      return state.backoff.initialDelayMs === DEFAULT_RETRY.backoff.initialDelayMs
        && state.backoff.maxDelayMs === DEFAULT_RETRY.backoff.maxDelayMs
        && state.backoff.jitterRatio === DEFAULT_RETRY.backoff.jitterRatio;
    }

    async function bridgeDescribe(provider) {
      const response = await fetch(`${BRIDGE_PREFIX}/describe`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(provider ? { provider } : {}),
      });
      return response.json();
    }

    async function bridgeMutate(payload) {
      const response = await fetch(`${BRIDGE_PREFIX}/mutate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      return response.json();
    }

    function CloudflareTunnelCard(props) {
      const { isZh, accessConfig, tunnelProfile, provider } = props;
      const [checking, setChecking] = react.useState(false);
      const [result, setResult] = react.useState(null);
      const [error, setError] = react.useState("");

      const runCheck = async () => {
        setChecking(true);
        setError("");
        try {
          const response = await fetch(`${BRIDGE_PREFIX}/cloudflare-check`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(provider ? { provider } : {}),
          });
          const data = await response.json();
          if (data.ok) setResult(data.value);
          else setError(data.message || "Cloudflare tunnel check failed");
        } catch (err) {
          setError(String(err && err.message ? err.message : err));
        }
        setChecking(false);
      };

      const tunnelBaseURL = tunnelProfile?.baseURL || accessConfig?.baseURL || "";
      const rows = [
        [isZh ? "启用" : "Enabled", accessConfig ? (accessConfig.enabled ? "true" : "false") : "unknown"],
        [isZh ? "提供商路由" : "Provider route", accessConfig?.provider || (isZh ? "未检测到" : "not detected")],
        [isZh ? "隧道入口" : "Tunnel origin", tunnelBaseURL || (isZh ? "未配置" : "not configured")],
        [isZh ? "隧道端点" : "Tunnel endpoint", accessConfig?.tunnelEndpoint || (isZh ? "未配置" : "not configured")],
        [isZh ? "令牌文件" : "Token file", accessConfig?.tokenGlob || (isZh ? "未检测到" : "not detected")],
        [isZh ? "Cookie 头" : "Cookie header", accessConfig?.cookieName || ""],
        [isZh ? "编码" : "Accept-Encoding", accessConfig?.acceptEncoding || ""],
        [isZh ? "登录 URL" : "Login URL", accessConfig?.loginUrl || (isZh ? "未检测到" : "not detected")],
        [isZh ? "本地探针" : "Local origin probe", accessConfig?.originUrl || (isZh ? "未配置" : "not configured")],
      ];

      return h("div", { className: "dshlph-card", style: { marginBottom: "10px" } },
        h("h3", { className: "dshlph-card-title", children: isZh ? "Cloudflare 隧道检查" : "Cloudflare tunnel check" }),
        h("p", {
          className: "dshlph-card-hint",
          children: isZh
            ? "检查自动检测的隧道提供商、cloudflared、Access 令牌、隧道端点和可选本地源；缺失时给出安装/登录/重启指引。"
            : "Checks the detected tunnel provider, cloudflared binary, Access token, tunnel endpoint, and optional local origin; missing pieces get install/login/restart guidance.",
        }),
        h("div", { style: { display: "grid", gridTemplateColumns: "minmax(110px, 1fr) 2fr", gap: "3px 8px", fontSize: "12px", marginTop: "6px" } },
          rows.flatMap(([label, value]) => [
            h("span", { key: "label-" + label, style: { opacity: 0.75 }, children: label }),
            h("span", { key: "value-" + label, style: { wordBreak: "break-all" }, children: value || "-" }),
          ])
        ),
        h("div", { className: "dshlph-footer", style: { marginTop: "10px" } },
          h("button", {
            className: "dshlph-btn dshlph-save",
            type: "button",
            onClick: runCheck,
            disabled: checking,
            children: checking ? (isZh ? "检查中..." : "Checking...") : (isZh ? "检查 Cloudflare 隧道" : "Check Cloudflare tunnel"),
          })
        ),
        error ? h("p", { className: "dshlph-failed", style: { marginTop: "6px" }, children: error }) : null,
        result ? h("div", { style: { marginTop: "8px" } },
          h("p", {
            className: "dshlph-label",
            children: (isZh ? "结果: " : "Result: ") + (result.summary === "ready" ? (isZh ? "就绪" : "ready") : (isZh ? "需要处理" : "needs attention")),
          }),
          ...(result.checks || []).map((c) => h("p", {
            key: c.name,
            className: "dshlph-card-hint",
            style: { marginTop: "4px" },
            children: c.name + ": " + c.status + " - " + c.detail,
          })),
          (result.guidance || []).length > 0
            ? h("div", { style: { marginTop: "8px" } },
                h("span", { className: "dshlph-label", children: isZh ? "下一步" : "Next steps" }),
                ...result.guidance.map((g, i) => h("p", { key: "g-" + i, className: "dshlph-card-hint", style: { marginTop: "4px" }, children: g }))
              )
            : h("p", { className: "dshlph-card-hint", style: { marginTop: "8px" }, children: isZh ? "全部检查通过。" : "All checks passed." })
        ) : null
      );
    }

    function AuthPromptCard(props) {
      const { isZh, prompt, busy, error, onStart, onDismiss } = props;
      return h("div", { className: "dshlph-card", style: { marginBottom: "10px", borderColor: "var(--dsw-alias-state-warning-primary, var(--dsw-alias-border-l2))" } },
        h("h3", { className: "dshlph-card-title", children: isZh ? "需要 Cloudflare Access 登录" : "Cloudflare Access sign-in needed" }),
        h("p", { className: "dshlph-card-hint", children: prompt.message }),
        prompt.manualCommand ? h("p", {
          className: "dshlph-card-hint",
          style: { wordBreak: "break-all" },
          children: (isZh
            ? "手动排查命令（会打开普通浏览器，不在此处的本地退出登录清理范围内）："
            : "Manual troubleshooting command (opens your normal browser; not covered by local sign-out): ") + prompt.manualCommand,
        }) : null,
        error ? h("p", { className: "dshlph-failed", style: { marginBottom: "6px" }, children: error }) : null,
        h("div", { className: "dshlph-footer" },
          h("button", {
            className: "dshlph-btn",
            type: "button",
            onClick: onDismiss,
            disabled: busy,
            children: isZh ? "稍后" : "Not now",
          }),
          h("button", {
            className: "dshlph-btn dshlph-save",
            type: "button",
            onClick: onStart,
            disabled: busy,
            children: busy
              ? (isZh ? "正在启动…" : "Starting…")
              : (isZh ? "启动 Cloudflare Access 登录" : "Start Cloudflare Access sign-in"),
          })
        )
      );
    }

    function LocalSignOutCard(props) {
      const { isZh, snapshot, onRefresh, baseURL } = props;
      const [confirming, setConfirming] = react.useState(false);
      const [busy, setBusy] = react.useState(false);
      const [signinBusy, setSigninBusy] = react.useState(false);
      const [signinMessage, setSigninMessage] = react.useState("");
      const [signinError, setSigninError] = react.useState("");
      const [result, setResult] = react.useState(null);
      const [error, setError] = react.useState("");

      const appTokens = snapshot?.appTokens ?? 0;
      const orgTokens = snapshot?.orgTokens ?? 0;
      const profilePresent = snapshot?.profilePresent === true;
      const activeWindows = snapshot?.activeBrowserWindows ?? 0;
      const activeLogins = snapshot?.activeLogins ?? 0;
      const blocked = snapshot?.blocked === true;
      const signInRequired = snapshot?.signInRequired === true;
      const clearable = appTokens > 0 || orgTokens > 0 || profilePresent || activeWindows > 0 || activeLogins > 0;
      const canSignOut = clearable || blocked;

      const rows = [
        [isZh ? "磁盘上的 Access 应用令牌" : "Access app tokens on disk", appTokens],
        [isZh ? "磁盘上的 Access 组织令牌" : "Access org tokens on disk", orgTokens],
        [isZh ? "隔离登录配置文件存在" : "Isolated sign-in profile present", profilePresent ? (isZh ? "是" : "yes") : (isZh ? "否" : "no")],
        [isZh ? "活动登录窗口" : "Active sign-in windows", activeWindows],
        [isZh ? "活动登录进程" : "Active sign-in processes", activeLogins],
        [isZh ? "隔离登录浏览器" : "Isolated sign-in browser", snapshot?.signInBrowser?.name || (isZh ? "未找到" : "not found")],
      ];

      const runSignOut = async () => {
        setBusy(true);
        setError("");
        try {
          const response = await fetch(`${BRIDGE_PREFIX}/cloudflare-signout`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({}),
          });
          const data = await response.json();
          if (data.ok) {
            setResult(data.value);
            setConfirming(false);
            if (onRefresh) await onRefresh();
          } else {
            setError(data.message || data.code || "Local sign-out failed");
          }
        } catch (err) {
          setError(String(err && err.message ? err.message : err));
        }
        setBusy(false);
      };

      const startSignIn = async () => {
        if (!baseURL) {
          setSigninError(isZh ? "请在上方引导卡片或「模型」页启动登录。" : "Start sign-in from the onboarding card above or the Models page.");
          return;
        }
        setSigninBusy(true);
        setSigninError("");
        setSigninMessage("");
        try {
          const response = await fetch(`${BRIDGE_PREFIX}/cloudflare-login`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ baseURL }),
          });
          const data = await response.json();
          if (data.ok) {
            setSigninMessage(data.value.message || (isZh ? "已在隔离窗口中启动登录。" : "Sign-in started in the isolated window."));
            if (onRefresh) await onRefresh();
          } else {
            setSigninError(data.message || data.code || "Cloudflare Access sign-in failed");
          }
        } catch (err) {
          setSigninError(String(err && err.message ? err.message : err));
        }
        setSigninBusy(false);
      };

      return h("div", { className: "dshlph-card", style: { marginBottom: "10px" } },
        h("h3", { className: "dshlph-card-title", children: isZh ? "在此电脑上退出登录" : "Sign out on this computer" }),
        h("p", {
          className: "dshlph-card-hint",
          children: isZh
            ? "移除本机 Cloudflare Access 应用/组织令牌，关闭插件启动的隔离登录窗口，并删除插件隔离登录配置文件中的 Cookie 和缓存。普通浏览器、DSH 提供商 API Key 和远程 Cloudflare/IdP 会话不会改变。"
            : "Removes local Cloudflare Access app/org tokens, closes the plugin's isolated sign-in window, and deletes that profile's cookies and cache. The normal browser, DSH provider API keys, and remote Cloudflare/IdP sessions are not changed.",
        }),
        h("div", { style: { display: "grid", gridTemplateColumns: "minmax(150px, 1fr) 2fr", gap: "3px 8px", fontSize: "12px", marginTop: "6px" } },
          rows.flatMap(([label, value]) => [
            h("span", { key: "label-" + label, style: { opacity: 0.75 }, children: label }),
            h("span", { key: "value-" + label, style: { wordBreak: "break-all" }, children: String(value) }),
          ])
        ),
        blocked && !signInRequired ? h("p", {
          className: "dshlph-failed",
          style: { marginTop: "8px" },
          children: isZh
            ? "本地退出登录正在进行或尚未完成。请先完成清理再使用 Cloudflare Access。"
            : "Local sign-out is running or incomplete. Finish cleanup before using Cloudflare Access.",
        }) : null,
        signInRequired ? h("div", { className: "dshlph-confirm" },
          h("p", {
            className: "dshlph-card-hint",
            children: isZh
              ? "本地退出登录已完成。在从「模型扩展」明确启动登录之前，Cloudflare Access 请求和自动登录会保持关闭。"
              : "Local sign-out completed. Cloudflare Access requests and automatic sign-in stay blocked until you explicitly start sign-in from Model Extensions.",
          }),
          signinError ? h("p", { className: "dshlph-failed", children: signinError }) : null,
          signinMessage ? h("p", { className: "dshlph-card-hint", style: { marginTop: "6px" }, children: signinMessage }) : null,
          h("div", { className: "dshlph-footer" },
            h("button", {
              className: "dshlph-btn dshlph-save",
              type: "button",
              onClick: startSignIn,
              disabled: signinBusy || !baseURL,
              children: signinBusy
                ? (isZh ? "正在启动..." : "Starting...")
                : (isZh ? "启动 Cloudflare Access 登录" : "Start Cloudflare Access sign-in"),
            })
          )
        ) : null,
        h("p", {
          className: "dshlph-card-hint",
          style: { marginTop: "8px" },
          children: isZh
            ? "旧版本插件或手动运行 cloudflared access login 在普通浏览器中留下的 Access Cookie 不在此处清理。"
            : "Access cookies left in the normal browser by older plugin versions or manual cloudflared access login are not cleared here.",
        }),
        confirming
          ? h("div", { className: "dshlph-confirm" },
              h("p", {
                className: "dshlph-card-hint",
                children: isZh
                  ? "确认退出？这会关闭插件启动的隔离登录窗口，删除该配置文件中的 Cookie 和缓存，并移除本机所有 Cloudflare Access 应用令牌和组织令牌。普通浏览器、DSH 提供商 API Key 和远程 Cloudflare/IdP 会话不会改变。"
                  : "Confirm sign-out? This closes the plugin's isolated sign-in window, deletes that profile's cookies and cache, and removes all local Cloudflare Access app and org tokens. The normal browser, DSH provider API keys, and remote Cloudflare/IdP sessions are not changed.",
              }),
              h("div", { className: "dshlph-footer" },
                h("button", {
                  className: "dshlph-btn",
                  type: "button",
                  onClick: () => setConfirming(false),
                  disabled: busy,
                  children: isZh ? "取消" : "Cancel",
                }),
                h("button", {
                  className: "dshlph-btn dshlph-danger",
                  type: "button",
                  onClick: runSignOut,
                  disabled: busy,
                  children: busy
                    ? (isZh ? "正在退出..." : "Signing out...")
                    : (isZh ? "确认退出登录" : "Confirm sign-out"),
                })
              )
            )
          : h("div", { className: "dshlph-footer" },
              h("button", {
                className: "dshlph-btn dshlph-danger",
                type: "button",
                onClick: () => {
                  setConfirming(true);
                  setResult(null);
                  setError("");
                },
                disabled: busy || !canSignOut,
                children: busy
                  ? (isZh ? "正在退出..." : "Signing out...")
                  : (isZh ? "在此电脑上退出登录" : "Sign out on this computer"),
              })
            ),
        error ? h("p", { className: "dshlph-failed", style: { marginTop: "8px" }, children: error }) : null,
        result ? h("div", { style: { marginTop: "8px" } },
          h("p", {
            className: result.complete ? "dshlph-label" : "dshlph-failed",
            children: result.complete
              ? (isZh ? "已在此电脑上退出登录。" : "Signed out on this computer.")
              : (isZh ? "未完全退出登录。" : "Not fully signed out."),
          }),
          h("p", {
            className: "dshlph-card-hint",
            style: { marginTop: "4px" },
            children: (isZh ? "已移除应用令牌 " : "Removed app tokens: ") + result.tokensRemoved.app
              + (isZh ? "，组织令牌 " : ", org tokens: ") + result.tokensRemoved.org
              + (isZh ? "，伴随文件 " : ", companions: ") + result.companionsRemoved
              + (isZh ? "，取消登录 " : ", logins canceled: ") + result.loginsCanceled
              + (isZh ? "，关闭窗口 " : ", windows closed: ") + result.browsersClosed
              + (isZh ? "，配置文件已删除：" : ", profile removed: ") + (result.profileRemoved ? (isZh ? "是" : "yes") : (isZh ? "否" : "no")),
          }),
          (result.warnings || []).map((warning, index) => h("p", {
            key: "signout-warning-" + index,
            className: "dshlph-failed",
            style: { marginTop: "4px" },
            children: warning,
          })),
          !result.complete ? h("p", {
            className: "dshlph-card-hint",
            style: { marginTop: "4px" },
            children: isZh
              ? "请关闭隔离登录窗口后重试；在清理完成前，Cloudflare Access 登录和请求会被阻止。"
              : "Close the isolated sign-in window and retry. Until cleanup completes, Cloudflare Access sign-in and requests are blocked.",
          }) : null
        ) : null
      );
    }

    function FirstZtnaOnboarding(props) {
      const { isZh } = props;
      const [baseURL, setBaseURL] = react.useState("");
      const [busy, setBusy] = react.useState("");
      const [result, setResult] = react.useState(null);
      const [login, setLogin] = react.useState(null);
      const [error, setError] = react.useState("");

      const checkEndpoint = async () => {
        setBusy("check");
        setError("");
        setLogin(null);
        try {
          const response = await fetch(`${BRIDGE_PREFIX}/cloudflare-onboarding`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ baseURL }),
          });
          const data = await response.json();
          if (data.ok) setResult(data.value);
          else {
            setResult(null);
            setError(data.message || "Endpoint check failed");
          }
        } catch (err) {
          setResult(null);
          setError(String(err && err.message ? err.message : err));
        }
        setBusy("");
      };

      const startLogin = async () => {
        setBusy("login");
        setError("");
        try {
          const response = await fetch(`${BRIDGE_PREFIX}/cloudflare-login`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ baseURL }),
          });
          const data = await response.json();
          if (data.ok) setLogin(data.value);
          else setError(data.message || data.code || "Cloudflare Access sign-in failed");
        } catch (err) {
          setError(String(err && err.message ? err.message : err));
        }
        setBusy("");
      };

      const tokenOk = result?.token?.status === "ok";
      const ready = result?.ready === true;

      return h("div", { className: "dshlph-card" },
        h("h3", { className: "dshlph-card-title", children: isZh ? "连接第一个 Cloudflare Access 保护端点" : "Connect your first Cloudflare Access protected endpoint" }),
        h("p", { className: "dshlph-card-hint", children: isZh ? "还没有配置任何提供商。输入受 Cloudflare Access 保护的 /v1/ 基础 URL，先检查 Access 令牌，再启动插件隔离登录窗口。普通浏览器中由旧版本插件或手动 cloudflared 登录留下的 Access Cookie 不在此处的退出登录清理范围内。" : "No providers are configured yet. Enter the base URL of a Cloudflare Access protected /v1/ endpoint to check its Access token and start sign-in in the plugin's isolated sign-in window. Access cookies left in the normal browser by older plugin versions or manual cloudflared sign-in are outside local sign-out." }),
        h("ol", { className: "dshlph-steps" },
          h("li", { children: isZh ? "输入基础 URL 并检查端点。" : "Enter the base URL and check the endpoint." }),
          h("li", { children: isZh ? "如果令牌缺失或过期，启动 Cloudflare Access 登录并在插件隔离登录窗口中完成。" : "If the token is missing or expired, start Cloudflare Access sign-in and finish it in the plugin's isolated sign-in window." }),
          h("li", { children: isZh ? "完成登录后再次检查；就绪后在「模型」页添加使用同一 URL 和 API Key 的自定义提供商，再回到这里。" : "Check again after sign-in; once ready, add a custom provider on the Models page with the same URL and API key, then return here." })
        ),
        h("div", { className: "dshlph-field" },
          h("label", { className: "dshlph-label", htmlFor: "dshlph-onboarding-baseurl", children: isZh ? "受保护的 /v1/ 基础 URL" : "Protected /v1/ base URL" }),
          h("input", {
            id: "dshlph-onboarding-baseurl",
            className: "dshlph-input",
            type: "url",
            placeholder: "https://your-tunnel.example/v1/",
            value: baseURL,
            disabled: busy !== "",
            onChange: (e) => {
              setBaseURL(e.target.value);
              setError("");
              setResult(null);
              setLogin(null);
            },
          })
        ),
        h("div", { className: "dshlph-footer", style: { justifyContent: "flex-start", flexWrap: "wrap" } },
          h("button", {
            className: "dshlph-btn dshlph-save",
            type: "button",
            disabled: busy !== "" || baseURL.trim().length === 0,
            onClick: checkEndpoint,
            children: busy === "check" ? (isZh ? "检查中..." : "Checking...") : (isZh ? "检查端点" : "Check endpoint"),
          }),
          h("button", {
            className: "dshlph-btn",
            type: "button",
            disabled: busy !== "" || baseURL.trim().length === 0 || tokenOk,
            onClick: startLogin,
            children: busy === "login" ? (isZh ? "启动中..." : "Starting...") : (isZh ? "启动 Cloudflare Access 登录" : "Start Cloudflare Access sign-in"),
          })
        ),
        error ? h("p", { className: "dshlph-failed", style: { marginTop: "8px" }, children: error }) : null,
        login ? h("p", { className: "dshlph-card-hint", style: { marginTop: "8px" }, children: login.message || (isZh ? "已启动登录。" : "Sign-in started.") }) : null,
        result ? h("div", { className: "dshlph-card", style: { marginTop: "10px", marginBottom: 0 } },
          h("p", { className: "dshlph-card-hint", children: (isZh ? "主机: " : "Host: ") + result.hostname }),
          h("p", { className: "dshlph-card-hint", children: (isZh ? "登录 URL: " : "Login URL: ") + result.loginUrl }),
          h("p", { className: "dshlph-card-hint", children: (isZh ? "令牌文件: " : "Token file: ") + result.tokenGlob }),
          h("p", { className: "dshlph-card-hint", children: (isZh ? "Access 令牌: " : "Access token: ") + result.token.status + " - " + result.token.detail }),
          h("p", { className: "dshlph-card-hint", children: (isZh ? "隧道端点: " : "Tunnel endpoint: ") + result.endpoint.status + " - " + result.endpoint.detail }),
          h("p", { className: "dshlph-label", style: { marginTop: "8px" }, children: ready ? (isZh ? "已就绪：现在到「模型」页添加自定义提供商。" : "Ready: add a custom provider on the Models page now.") : (isZh ? "尚未就绪：按上面步骤完成登录。" : "Not ready yet: complete the sign-in steps above.") })
        ) : null
      );
    }

    function HeadersSection(props) {
      const [status, setStatus] = react.useState("loading");
      const [providers, setProviders] = react.useState({});
      const [route, setRoute] = react.useState("");
      const [accessConfig, setAccessConfig] = react.useState(null);
      const [authPrompt, setAuthPrompt] = react.useState(null);
      const [localSignOut, setLocalSignOut] = react.useState(null);
      const [authBusy, setAuthBusy] = react.useState(false);
      const [authError, setAuthError] = react.useState("");
      const [headers, setHeaders] = react.useState([]);
      const [retryState, setRetryState] = react.useState(() => ({ ...DEFAULT_RETRY, backoff: { ...DEFAULT_RETRY.backoff }, retryableCodes: [...DEFAULT_RETRY.retryableCodes] }));
      const [useKeyPool, setUseKeyPool] = react.useState(false);
      const [hasPrimaryKey, setHasPrimaryKey] = react.useState(false);
      const [keyPoolRows, setKeyPoolRows] = react.useState([]);
      const [keyPoolHeaderName, setKeyPoolHeaderName] = react.useState("Authorization");
      const [showKeys, setShowKeys] = react.useState(false);
      const [keyHealth, setKeyHealth] = react.useState(null);
      const lastHealthRef = react.useRef({});
      const [dirty, setDirty] = react.useState(false);
      const [saving, setSaving] = react.useState(false);
      const [failed, setFailed] = react.useState(false);

      const applyProfile = (profile) => {
        setHeaders(dictToRows(profile?.headers));
        const next = retryFromProfile(profile);
        setRetryState({ ...next, backoff: { ...next.backoff }, retryableCodes: [...next.retryableCodes] });
        // key pool —— 服务端会把模型页的 apiKeyEnv 主 Key 隐式作为池子 1 号位，
        // 所以只要提供商配了 apiKeyEnv（或已显式配了 keyPool），轮询即视为已启用。
        const pool = profile?.keyPool;
        const explicitKeys = pool && Array.isArray(pool.keys) ? pool.keys : [];
        const primaryKey = typeof profile?.apiKeyEnv === "string" && profile.apiKeyEnv.length > 0;
        const enabled = !(pool && pool.enabled === false) && (primaryKey || explicitKeys.length > 0);
        setHasPrimaryKey(primaryKey);
        setUseKeyPool(enabled);
        setKeyPoolRows(listToKeyRows(explicitKeys));
        setKeyPoolHeaderName(pool && typeof pool.headerName === "string" && pool.headerName.length > 0 ? pool.headerName : "Authorization");
        setDirty(false);
        setFailed(false);
      };

      const load = react.useCallback(async () => {
        try {
          const result = await bridgeDescribe(route);
          if (result.ok) {
            const view = (result.value.namespaces || []).find((n) => n.ns === NS);
            if (view) {
              const v = view.value ?? {};
              const nextProviders = v.providers ?? {};
              const keys = Object.keys(nextProviders);
              setProviders(nextProviders);
              const current = keys.includes(route) ? route : (keys[0] ?? "");
              setRoute(current);
              applyProfile(nextProviders[current]);
              lastHealthRef.current = result.value.keyHealth ?? {};
              setKeyHealth(lastHealthRef.current[current] ?? null);
              let access = result.value.cloudflareAccess ?? null;
              let prompt = result.value.authPrompt ?? null;
              if (current) {
                try {
                  const selected = await bridgeDescribe(current);
                  if (selected.ok) {
                    access = selected.value.cloudflareAccess ?? access;
                    prompt = selected.value.authPrompt ?? prompt;
                    if (selected.value.localSignOut !== undefined) setLocalSignOut(selected.value.localSignOut);
                  }
                } catch {
                  // Keep the dynamic access config when the selected-provider refresh fails.
                }
              }
              setAccessConfig(access);
              setAuthPrompt(prompt);
              setLocalSignOut(result.value.localSignOut ?? null);
              setAuthError("");
              setStatus("ready");
            } else {
              setStatus("unavailable");
            }
          } else {
            setStatus("unavailable");
          }
        } catch {
          setStatus("unavailable");
        }
      }, [route]);

      react.useEffect(() => {
        load();
      }, [load]);

      const refreshLocalSignOut = react.useCallback(async () => {
        try {
          const result = await bridgeDescribe(route);
          if (result.ok) setLocalSignOut(result.value.localSignOut ?? null);
        } catch {
          // Keep the last known sign-out status when the refresh fails.
        }
      }, [route]);

      const selectRoute = async (value) => {
        setRoute(value);
        applyProfile(providers[value]);
        // 健康数据随路由切换一并刷新（bridgeDescribe 一次性带回全部路由）。
        setKeyHealth((lastHealthRef.current ?? {})[value] ?? null);
        setAccessConfig(null);
        setAuthPrompt(null);
        setAuthError("");
        try {
          const result = await bridgeDescribe(value);
          if (result.ok) {
            setAccessConfig(result.value.cloudflareAccess ?? null);
            setAuthPrompt(result.value.authPrompt ?? null);
            setLocalSignOut(result.value.localSignOut ?? null);
          }
        } catch {
          // Keep the previous access config when the selected-provider refresh fails.
        }
      };

      const startPromptSignIn = async () => {
        if (!authPrompt) return;
        setAuthBusy(true);
        setAuthError("");
        try {
          const profile = providers[accessConfig?.provider] ?? providers[route] ?? providers[authPrompt.provider];
          const baseURL = typeof profile?.baseURL === "string" && profile.baseURL.trim().length > 0
            ? profile.baseURL.trim()
            : authPrompt.loginUrl;
          const response = await fetch(`${BRIDGE_PREFIX}/cloudflare-login`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ baseURL }),
          });
          const data = await response.json();
          if (data.ok) setAuthPrompt(null);
          else setAuthError(data.message || data.code || "Cloudflare Access sign-in failed");
        } catch (err) {
          setAuthError(String(err && err.message ? err.message : err));
        }
        setAuthBusy(false);
      };

      const dismissPrompt = async () => {
        if (!authPrompt) return;
        setAuthBusy(true);
        setAuthError("");
        try {
          await fetch(`${BRIDGE_PREFIX}/cloudflare-prompt-dismiss`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ hostname: authPrompt.hostname }),
          });
          setAuthPrompt(null);
        } catch (err) {
          setAuthError(String(err && err.message ? err.message : err));
        }
        setAuthBusy(false);
      };

      const updateRow = (id, field, value) => {
        setHeaders((rows) => rows.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
        setDirty(true);
        setFailed(false);
      };

      const removeRow = (id) => {
        setHeaders((rows) => rows.filter((row) => row.id !== id));
        setDirty(true);
        setFailed(false);
      };

      const addRow = () => {
        setHeaders((rows) => [...rows, newRow("", "")]);
        setDirty(true);
        setFailed(false);
      };

      // ---- key pool row operations ----
      const toggleKeyPool = (on) => {
        setUseKeyPool(on);
        setDirty(true);
        setFailed(false);
      };
      const updateKeyRow = (id, value) => {
        setKeyPoolRows((rows) => rows.map((r) => (r.id === id ? { ...r, value } : r)));
        setDirty(true);
        setFailed(false);
      };
      const removeKeyRow = (id) => {
        setKeyPoolRows((rows) => rows.filter((r) => r.id !== id));
        setDirty(true);
        setFailed(false);
      };
      const addKeyRow = () => {
        setKeyPoolRows((rows) => [...rows, newKeyRow("")]);
        setDirty(true);
        setFailed(false);
      };

      const patchRetry = (patch) => {
        setRetryState((prev) => ({ ...prev, ...patch }));
        setDirty(true);
        setFailed(false);
      };

      const resetRetry = () => {
        setRetryState({ ...DEFAULT_RETRY, backoff: { ...DEFAULT_RETRY.backoff }, retryableCodes: [...DEFAULT_RETRY.retryableCodes] });
        setDirty(true);
        setFailed(false);
      };

      const save = async () => {
        if (!route) return;
        setSaving(true);
        setFailed(false);
        try {
          const currentProfile = providers[route] ?? {};
          const ops = [];
          const headersValue = rowsToDict(headers);
          if (Object.keys(headersValue).length > 0 || currentProfile.headers !== undefined) {
            ops.push({ op: "set", path: ["providers", route, "headers"], value: headersValue });
          } else {
            ops.push({ op: "unset", path: ["providers", route, "headers"] });
          }
          if (retryIsDefault(retryState)) {
            ops.push({ op: "unset", path: ["providers", route, "retryPolicy"] });
          } else {
            ops.push({ op: "set", path: ["providers", route, "retryPolicy"], value: retryToValue(retryState) });
          }
          // key pool —— 注意 enabled 语义：模型页有 apiKeyEnv 时服务端默认启用
          // 轮询（主 Key 是隐式 1 号位），所以取消勾选必须写 enabled:false 来
          // 显式关闭，而不是 unset（unset = 回到默认 = 启用）。
          const keyPoolProfileHasKey = typeof providers[route]?.apiKeyEnv === "string" && providers[route].apiKeyEnv.length > 0;
          const keys = [...new Set(keyRowsToList(keyPoolRows))];
          const headerName = keyPoolHeaderName.trim() || "Authorization";
          if (useKeyPool) {
            if (keyPoolProfileHasKey || keys.length > 0) {
              ops.push({ op: "set", path: ["providers", route, "keyPool"], value: { enabled: true, headerName, keys } });
            } else {
              ops.push({ op: "unset", path: ["providers", route, "keyPool"] });
            }
          } else {
            // 保留 keys，重新勾选时不用重填
            ops.push({ op: "set", path: ["providers", route, "keyPool"], value: { enabled: false, headerName, keys } });
          }
          const result = await bridgeMutate({ ns: NS, ops });
          if (result.ok) {
            setDirty(false);
            setFailed(false);
            await load();
          } else {
            setFailed(true);
          }
        } catch {
          setFailed(true);
        } finally {
          setSaving(false);
        }
      };

      const discard = () => {
        load();
        setDirty(false);
        setFailed(false);
      };

      const renderRows = (rows) =>
        rows.map((row) =>
          h("div", { className: "dshlph-row", key: row.id },
            h("input", {
              className: "dshlph-input",
              placeholder: isZh ? "请求头" : "Header",
              value: row.key,
              disabled: saving,
              onChange: (e) => updateRow(row.id, "key", e.target.value),
            }),
            h("input", {
              className: "dshlph-input",
              placeholder: isZh ? "值" : "Value",
              value: row.value,
              disabled: saving,
              onChange: (e) => updateRow(row.id, "value", e.target.value),
            }),
            h("button", {
              className: "dshlph-del",
              type: "button",
              disabled: saving,
              onClick: () => removeRow(row.id),
              children: "✕",
            })
          )
        );

      const renderRetryBlock = (retry) => {
        const isAlways = retry.mode === "always";
        const customCodes = retry.retryableCodes.filter((code) => !RETRY_CODE_OPTION_KEYS.has(code));
        const customText = customCodes.join(", ");
        const toggleCode = (code, checked) => {
          if (checked) {
            if (!retry.retryableCodes.includes(code)) patchRetry({ retryableCodes: [...retry.retryableCodes, code] });
          } else {
            patchRetry({ retryableCodes: retry.retryableCodes.filter((c) => c !== code) });
          }
        };
        return h("div", { className: "dshlph-card" },
          h("h3", { className: "dshlph-card-title", children: isZh ? "重试策略" : "Retry Policy" }),
          h("p", { className: "dshlph-card-hint", children: isZh
            ? "官方 dsh-llm-retry 按提供商生效；未配置时默认 normal 模式、重试 2 次、退避 500ms→10s、错误码为下方前五个。"
            : "Honored by dsh-llm-retry per provider. Default when unset: normal mode, 2 retries, backoff 500ms→10s, and the first five codes below." }),
          h("div", { className: "dshlph-field" },
            h("label", { className: "dshlph-label", htmlFor: "dshlph-retry-mode", children: isZh ? "模式" : "Mode" }),
            h("select", {
              id: "dshlph-retry-mode",
              className: "dshlph-select",
              value: retry.mode,
              disabled: saving,
              onChange: (e) => patchRetry({ mode: e.target.value }),
              children: [
                h("option", { key: "normal", value: "normal", children: isZh ? "限次数重试（默认）" : "Bounded retries (default)" }),
                h("option", { key: "always", value: "always", children: isZh ? "无限重试（慎用）" : "Unbounded retries (use with care)" }),
              ],
            })
          ),
          !isAlways &&
            h("div", { className: "dshlph-field" },
              h("label", { className: "dshlph-label", htmlFor: "dshlph-retry-max", children: isZh ? "最大重试次数" : "Max retries" }),
              h("input", {
                id: "dshlph-retry-max",
                className: "dshlph-input",
                type: "number",
                min: 0,
                step: 1,
                value: retry.maxRetries,
                disabled: saving,
                onChange: (e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n >= 0) patchRetry({ maxRetries: Math.trunc(n) });
                },
              })
            ),
          !isAlways &&
            h("div", { className: "dshlph-field" },
              h("span", { className: "dshlph-label", children: isZh ? "可重试错误码" : "Retryable codes" }),
              h("div", { className: "dshlph-codes" },
                RETRY_CODE_OPTIONS.map((option) =>
                  h("label", { key: option.code, className: "dshlph-code-label" },
                    h("input", {
                      type: "checkbox",
                      className: "dshlph-code-check",
                      checked: retry.retryableCodes.includes(option.code),
                      disabled: saving,
                      onChange: (e) => toggleCode(option.code, e.target.checked),
                    }),
                    h("span", { children: isZh ? option.zh : option.en }),
                    h("span", { className: "dshlph-code-badge", children: option.code })
                  )
                )
              ),
              h("div", { className: "dshlph-field", style: { marginTop: "8px" } },
                h("label", { className: "dshlph-label", htmlFor: "dshlph-retry-codes-custom", children: isZh ? "其他错误码（逗号分隔，可选）" : "Other codes (comma-separated, optional)" }),
                h("input", {
                  id: "dshlph-retry-codes-custom",
                  className: "dshlph-input",
                  placeholder: isZh ? "例如 CUSTOM_CODE, NO_ADAPTER" : "e.g. CUSTOM_CODE, NO_ADAPTER",
                  value: customText,
                  disabled: saving,
                  onChange: (e) => {
                    const text = e.target.value;
                    const parsed = text.split(",").map((code) => code.trim()).filter((code) => code.length > 0 && !RETRY_CODE_OPTION_KEYS.has(code));
                    patchRetry({ retryableCodes: [...retry.retryableCodes.filter((code) => RETRY_CODE_OPTION_KEYS.has(code)), ...parsed] });
                  },
                })
              )
            ),
          isAlways &&
            h("p", { className: "dshlph-card-hint", children: isZh
              ? "无限重试会一直重试直到成功或下游给出不可恢复决策，持续故障时可能长时间等待。"
              : "Unbounded mode retries forever until success or an unrecoverable downstream decision; a persistent failure may wait for a long time." }),
          h("div", { className: "dshlph-subtitle", children: isZh ? "退避参数" : "Backoff" }),
          h("div", { className: "dshlph-backoff" },
            h("div", { className: "dshlph-field" },
              h("label", { className: "dshlph-label", htmlFor: "dshlph-retry-initial", children: isZh ? "初始延迟（毫秒）" : "Initial delay (ms)" }),
              h("input", {
                id: "dshlph-retry-initial",
                className: "dshlph-input",
                type: "number",
                min: 1,
                step: 100,
                value: retry.backoff.initialDelayMs,
                disabled: saving,
                onChange: (e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n > 0) patchRetry({ backoff: { ...retry.backoff, initialDelayMs: n } });
                },
              })
            ),
            h("div", { className: "dshlph-field" },
              h("label", { className: "dshlph-label", htmlFor: "dshlph-retry-maxdelay", children: isZh ? "最大延迟（毫秒）" : "Max delay (ms)" }),
              h("input", {
                id: "dshlph-retry-maxdelay",
                className: "dshlph-input",
                type: "number",
                min: 1,
                step: 1000,
                value: retry.backoff.maxDelayMs,
                disabled: saving,
                onChange: (e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n > 0) patchRetry({ backoff: { ...retry.backoff, maxDelayMs: n } });
                },
              })
            ),
            h("div", { className: "dshlph-field" },
              h("label", { className: "dshlph-label", htmlFor: "dshlph-retry-jitter", children: isZh ? "抖动比例（0~1）" : "Jitter ratio (0~1)" }),
              h("input", {
                id: "dshlph-retry-jitter",
                className: "dshlph-input",
                type: "number",
                min: 0,
                max: 1,
                step: 0.05,
                value: retry.backoff.jitterRatio,
                disabled: saving,
                onChange: (e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n >= 0 && n <= 1) patchRetry({ backoff: { ...retry.backoff, jitterRatio: n } });
                },
              })
            )
          ),
          h("div", { className: "dshlph-footer" },
            h("button", {
              className: "dshlph-btn",
              type: "button",
              onClick: resetRetry,
              disabled: saving,
              children: isZh ? "恢复默认" : "Reset to default",
            })
          )
        );
      };

      const ready = status === "ready";
      const providerKeys = Object.keys(providers);
      const selectedProfile = providers[route] ?? providers[accessConfig?.provider];
      const signInBaseURL = selectedProfile?.baseURL || accessConfig?.loginUrl || authPrompt?.loginUrl || "";

      return h("div", { className: "dshlph-section" },
        h("h2", { className: "dshlph-title", children: title }),
        h("p", { className: "dshlph-intro", children: description }),
        status === "loading"
          ? null
          : !ready
            ? h("p", { className: "dshlph-empty", children: isZh ? "设置桥不可用，请确认插件已通过标准方式安装。" : "Settings bridge unavailable. Make sure the plugin is installed via the standard dsh plugin flow." })
            : providerKeys.length === 0
              ? [
                  h(FirstZtnaOnboarding, { key: "ztna-onboarding", isZh }),
                  h(LocalSignOutCard, {
                    key: "local-signout",
                    isZh,
                    snapshot: localSignOut,
                    onRefresh: refreshLocalSignOut,
                    baseURL: signInBaseURL,
                  }),
                ]
              : [
                  h("div", { className: "dshlph-card", key: "provider-settings" },
                  h("div", { className: "dshlph-field" },
                    h("label", { className: "dshlph-label", htmlFor: "dshlph-provider-select", children: isZh ? "提供商" : "Provider" }),
                    h("select", {
                      id: "dshlph-provider-select",
                      className: "dshlph-select",
                      value: route,
                      disabled: saving,
                      onChange: (e) => selectRoute(e.target.value),
                      children: providerKeys.map((key) => h("option", { key, value: key, children: providers[key]?.displayName || key })),
                    })
                  ),
                  authPrompt ? h(AuthPromptCard, {
                    key: "cloudflare-auth-prompt-" + (authPrompt.hostname || ""),
                    isZh,
                    prompt: authPrompt,
                    busy: authBusy,
                    error: authError,
                    onStart: startPromptSignIn,
                    onDismiss: dismissPrompt,
                  }) : null,
                  h(CloudflareTunnelCard, {
                    key: "cloudflare-tunnel-" + (route || ""),
                    isZh,
                    accessConfig,
                    tunnelProfile: providers[accessConfig?.provider],
                    provider: route,
                  }),
                  route
                    ? [
                        h("div", { className: "dshlph-field" },
                          h("h3", { className: "dshlph-card-title", children: isZh ? "自定义请求头（官方 headers 字段）" : "Custom request headers (official `headers` field)" }),
                          h("p", {
                            className: "dshlph-card-hint",
                            children: isZh
                              ? "User-Agent 写在这里即可——官方适配器会过滤它，本插件在请求层把它补回；其他头官方原样发送。"
                              : "Put User-Agent here — the official adapter filters it and this plugin re-injects it; other headers are sent as-is.",
                          }),
                          route === accessConfig?.provider && h("p", {
                            className: "dshlph-card-hint",
                            style: { marginTop: "4px" },
                            children: isZh
                              ? "Cloudflare 隧道内置请求头（Cookie: CF_Authorization、Accept-Encoding: identity）由插件按请求自动注入，不在此列表显示；这里只添加额外请求头。"
                              : "Built-in Cloudflare tunnel headers (Cookie: CF_Authorization and Accept-Encoding: identity) are injected automatically per request and are not listed here. Use this list only for extra headers.",
                          }),
                          ...renderRows(headers),
                          h("button", {
                            className: "dshlph-add",
                            type: "button",
                            disabled: saving,
                            onClick: addRow,
                            children: isZh ? "+ 添加请求头" : "+ Add header",
                          })
                        ),
                        h("hr", { className: "dshlph-divider" }),
                        // ── Key Pool 轮询 ──
                        h("div", { className: "dshlph-card" },
                          h("h3", { className: "dshlph-card-title", children: isZh ? "Key 轮询（多 Key Round-Robin）" : "Key Pool (Round-Robin)" }),
                          h("p", {
                            className: "dshlph-card-hint",
                            children: isZh
                              ? "每次请求从 Key 池中按顺序轮询选取下一个注入指定请求头。「模型」页为该提供商保存的主 Key 自动作为 1 号位（无需重复粘贴）；在下方追加的 Key 依次排队。额度耗尽的 Key 会自动暂停并在重置时间自动回池。"
                              : "Each request picks the next key round-robin and injects it into the specified header. The primary key saved on the Models page is automatically slot #1 (no need to paste it again); keys added below queue up behind it. Exhausted keys pause and rejoin the pool at their reset time.",
                          }),
                          h("div", { className: "dshlph-field" },
                            h("label", { className: "dshlph-label", children: isZh ? "启用 Key 轮询" : "Enable key pool" }),
                            h("label", { className: "dshlph-code-label", style: { display: "inline-flex", width: "fit-content" } },
                              h("input", {
                                type: "checkbox",
                                className: "dshlph-code-check",
                                checked: useKeyPool,
                                disabled: saving,
                                onChange: (e) => toggleKeyPool(e.target.checked),
                              }),
                              h("span", { children: useKeyPool ? (isZh ? "已启用" : "Enabled") : (isZh ? "未启用" : "Disabled") })
                            )
                          ),
                          useKeyPool && h("div", { className: "dshlph-field" },
                            h("label", { className: "dshlph-label", htmlFor: "dshlph-kp-header", children: isZh ? "请求头名称" : "Header name" }),
                            h("input", {
                              id: "dshlph-kp-header",
                              className: "dshlph-input",
                              placeholder: "Authorization",
                              value: keyPoolHeaderName,
                              disabled: saving,
                              onChange: (e) => { setKeyPoolHeaderName(e.target.value); setDirty(true); setFailed(false); },
                            })
                          ),
                          useKeyPool && h("div", { className: "dshlph-field" },
                            h("span", { className: "dshlph-label", children: isZh ? "Key 列表（按顺序轮询）" : "Key list (rotated in order)" }),
                            h("label", { className: "dshlph-code-label", style: { display: "inline-flex", width: "fit-content", marginTop: "4px" } },
                              h("input", {
                                type: "checkbox",
                                className: "dshlph-code-check",
                                checked: showKeys,
                                onChange: (e) => setShowKeys(e.target.checked),
                              }),
                              h("span", { children: isZh ? "显示明文" : "Show plaintext" })
                            ),
                            useKeyPool && hasPrimaryKey && h("div", { className: "dshlph-keyrow", key: "primary-models-key" },
                              h("input", {
                                className: "dshlph-input",
                                type: "text",
                                readOnly: true,
                                value: isZh ? "① 模型页主 Key（自动继承，无需填写）" : "① Models page primary key (inherited automatically)",
                                disabled: saving,
                                style: { opacity: 0.75, cursor: "default" },
                              }),
                              h("span", { className: "dshlph-del", style: { cursor: "default" }, children: "🔒" })
                            ),
                            ...keyPoolRows.map((row) =>
                              h("div", { className: "dshlph-keyrow", key: row.id },
                                h("input", {
                                  className: "dshlph-input",
                                  type: showKeys ? "text" : "password",
                                  autoComplete: "off",
                                  placeholder: isZh ? "完整头值，如 Bearer sk-xxx" : "Full header value, e.g. Bearer sk-xxx",
                                  value: row.value,
                                  disabled: saving,
                                  onChange: (e) => updateKeyRow(row.id, e.target.value),
                                }),
                                h("button", {
                                  className: "dshlph-del",
                                  type: "button",
                                  disabled: saving,
                                  onClick: () => removeKeyRow(row.id),
                                  children: "✕",
                                })
                              )
                            ),
                            h("button", {
                              className: "dshlph-add",
                              type: "button",
                              disabled: saving,
                              onClick: addKeyRow,
                              children: isZh ? "+ 添加 Key" : "+ Add key",
                            }),
                            h("p", {
                              className: "dshlph-card-hint",
                              style: { marginTop: "6px" },
                              children: isZh
                                ? "当前池共 " + ((hasPrimaryKey ? 1 : 0) + keyPoolRows.length) + " 个 Key" + (hasPrimaryKey ? "（模型页主 Key + 追加 Keys）" : "") + "，重复项保存时自动去重，的请求按 1→2→3→1→… 循环轮询。"
                                : (hasPrimaryKey ? 1 : 0) + keyPoolRows.length + " key(s) in the pool" + (hasPrimaryKey ? " (Models primary key + added keys)" : "") + " — duplicates deduplicated on save. Requests rotate 1→2→3→1→…",
                            }),
                            // ── Key 健康度（真实请求统计，非配置）──
                            keyHealth && keyHealth.keys && keyHealth.keys.length > 0 && h("div", {
                              className: "dshlph-field",
                              style: { marginTop: "10px" },
                            },
                              h("span", { className: "dshlph-label", children: isZh ? "Key 健康度（保存后刷新；页面不自动实时更新）" : "Key health (refreshed on save; not live)" }),
                              keyHealth.keys.every((k) => k.uses === 0)
                                ? h("p", {
                                    className: "dshlph-card-hint",
                                    style: { marginTop: "6px" },
                                    children: isZh
                                      ? "暂无调用——用该提供商发起一次对话后，此处会显示每个 Key 的调用/失败统计与失效告警。"
                                      : "No traffic yet — chat once with this provider and per-key call/failure stats appear here.",
                                  })
                                : h("div", { className: "dshlph-codes", style: { marginTop: "6px" } },
                                ...keyHealth.keys.map((k) =>
                                  h("div", {
                                    key: "kh-" + k.index,
                                    className: "dshlph-code-label" + (k.suspect ? " dshlph-code-bad" : ""),
                                    style: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "2px" },
                                  },
                                    h("span", { style: { fontFamily: "var(--dsw-alias-font-mono, monospace)", wordBreak: "break-all" },
                                      children: "#" + (k.index + 1) + "  " + k.masked }),
                                    h("span", { style: { fontSize: "12px", opacity: 0.85 },
                                      children: (isZh ? "调用 " : "uses ") + k.uses
                                        + (isZh ? " · 失败 " : " · failures ") + k.failures
                                        + (k.lastErrorCode ? " · " + k.lastErrorCode : "")
                                        + (k.suspect ? (isZh ? " · ⚠️ 疑似失效，建议检查替换" : " · ⚠️ suspect, replace soon") : ""),
                                    }),
                                  )
                                ),
                              ),
                              h("p", {
                                className: "dshlph-card-hint",
                                style: { marginTop: "6px" },
                                children: isZh
                                  ? "统计自插件启动起累计；标 ⚠️ 的 Key 最近一次失败为凭据无效/配额耗尽/限流。修复或删除该 Key 后保存即可，统计将重新开始。"
                                  : "Stats accumulate since plugin start; keys marked ⚠️ last failed with INVALID_CREDENTIAL/QUOTA/RATE_LIMIT. Fix or remove the key and save — counters reset on config change.",
                              }),
                            )
                          ),
                        ),
                        renderRetryBlock(retryState),
                        h("div", { className: "dshlph-footer" },
                          failed ? h("p", { className: "dshlph-failed", children: isZh ? "保存失败（配置被官方校验拒绝，请检查数值范围）" : "Save failed (official validation rejected the config; check numeric ranges)" }) : null,
                          h("button", {
                            className: "dshlph-btn",
                            type: "button",
                            onClick: discard,
                            disabled: saving || !dirty,
                            children: isZh ? "放弃修改" : "Discard",
                          }),
                          h("button", {
                            className: "dshlph-btn dshlph-save",
                            type: "button",
                            onClick: save,
                            disabled: saving || !dirty || !ready,
                            children: saving ? (isZh ? "保存中…" : "Saving…") : isZh ? "保存" : "Save",
                          })
                        ),
                      ]
                    : null
                  ),
                  h(LocalSignOutCard, {
                    key: "local-signout",
                    isZh,
                    snapshot: localSignOut,
                    onRefresh: refreshLocalSignOut,
                    baseURL: signInBaseURL,
                  }),
                ]
      );
    }

    const inject = ["slots"];

    function apply(ctx) {
      ctx.slots.inject("settings.section", () =>
        ctx.slots.register(
          {
            name: "settings.section",
            id: "model-headers",
            order: 11,
            label: () => title,
            inject: () => ({}),
          },
          HeadersSection
        )
      );
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
