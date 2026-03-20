  // ==UserScript==
  // @name         GPT-Load 导出/导入
  // @namespace    local.gptload.exporter
  // @version      0.1.0
  // @description  导出/导入 GPT-Load 分组、密钥、分组配置、系统配置
  // @match        http://localhost:3001/*
  // @grant        GM_addStyle
  // ==/UserScript==

  (() => {
    "use strict";

    // ===== 可按需调整的候选路径 =====
  const BASE_CANDIDATES = ["/api", ""];
  const ENABLE_SYSTEM_SETTINGS = false;
  const SETTINGS_PATHS = [
    "/settings",
    "/settings/all",
    "/system/settings",
    "/system/setting",
    "/system-settings",
    "/system/config",
    "/system-config",
    "/config/system",
    "/config",
    "/system",
  ];
  const ENABLE_GROUP_DETAIL_FETCH = false;
  const ENABLE_GROUP_UPDATE = false;
  const GROUP_DETAIL_PATHS = (id) => [
    `/groups/${id}`,
    `/groups/detail?id=${id}`,
    `/groups/detail?groupId=${id}`,
    `/groups/detail?group_id=${id}`,
    `/groups/config?groupId=${id}`,
    `/groups/config?group_id=${id}`,
    `/group/config?groupId=${id}`,
    `/group/config?group_id=${id}`,
  ];
  const KEYS_PAGE_PATHS = (id, page, pageSize) => [
    `/keys?group_id=${id}&page=${page}&page_size=${pageSize}`,
    `/keys?groupId=${id}&page=${page}&page_size=${pageSize}`,
    `/keys?group_id=${id}&page=${page}&pageSize=${pageSize}`,
    `/keys?groupId=${id}&page=${page}&pageSize=${pageSize}`,
  ];

    // ===== UI =====
    GM_addStyle(`
      #gpl-panel {
        position: fixed;
        right: 16px;
        bottom: 16px;
        z-index: 99999;
        background: #111;
        color: #fff;
        border: 1px solid #333;
        border-radius: 10px;
        padding: 12px;
        width: 260px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
        box-shadow: 0 6px 20px rgba(0,0,0,0.25);
      }
      #gpl-panel button {
        width: 100%;
        margin: 4px 0;
        padding: 8px 10px;
        background: #2f6feb;
        color: #fff;
        border: 0;
        border-radius: 6px;
        cursor: pointer;
        font-size: 12px;
      }
      #gpl-panel button.secondary {
        background: #3b3b3b;
      }
      #gpl-log {
        margin-top: 8px;
        max-height: 160px;
        overflow: auto;
        font-size: 11px;
        white-space: pre-wrap;
        background: #0a0a0a;
        padding: 6px;
        border-radius: 6px;
        border: 1px solid #222;
      }
    `);

    const panel = document.createElement("div");
    panel.id = "gpl-panel";
    panel.innerHTML = `
      <div style="font-weight:bold;margin-bottom:6px;">GPT-Load 导出/导入</div>
      <button id="gpl-export">导出配置</button>
      <button id="gpl-import" class="secondary">导入配置</button>
      <input id="gpl-import-file" type="file" accept="application/json" style="display:none" />
      <div id="gpl-log"></div>
    `;
    document.documentElement.appendChild(panel);

    const logEl = panel.querySelector("#gpl-log");
    const log = (msg) => {
      const line = `[${new Date().toLocaleTimeString()}] ${msg}\n`;
      logEl.textContent += line;
      logEl.scrollTop = logEl.scrollHeight;
    };

    // ===== Auth =====
    function getAuthKey() {
      const candidates = ["authKey", "auth_key", "AUTH_KEY", "token", "authToken", "authorization"];
      for (const k of candidates) {
        const v = sessionStorage.getItem(k) || localStorage.getItem(k);
        if (v) return v;
      }
      const input = prompt("请输入 GPT-Load 管理密钥（AUTH_KEY）:");
      if (input) return input.trim();
      return "";
    }

    function normalizeAuth(authKey) {
      if (!authKey) return "";
      if (/^Bearer\s+/i.test(authKey)) return authKey;
      return `Bearer ${authKey}`;
    }

    // ===== API Helpers =====
    let resolvedBase = null;

    function buildUrl(base, path) {
      const origin = location.origin.replace(/\/$/, "");
      return `${origin}${base}${path}`;
    }

    async function tryJson(res) {
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    }

    function isProbablyHtml(x) {
      return typeof x === "string" && /<!doctype html|<html[\s>]/i.test(x);
    }

    function unwrapData(payload) {
      if (payload && typeof payload === "object" && "data" in payload) return payload.data;
      return payload;
    }

    function normalizeList(x) {
      if (Array.isArray(x)) return x;
      if (x && Array.isArray(x.list)) return x.list;
      if (x && Array.isArray(x.records)) return x.records;
      if (x && Array.isArray(x.items)) return x.items;
      return [];
    }

    function getGroupId(g) {
      return g?.id ?? g?.groupId ?? g?.group_id ?? g?.gid ?? g?.groupID ?? null;
    }

    function getGroupName(g) {
      return g?.name ?? g?.groupName ?? g?.group_name ?? g?.title ?? g?.alias ?? String(getGroupId(g) ?? "");
    }

    async function resolveBase(authKey) {
      if (resolvedBase !== null) return resolvedBase;
      for (const base of BASE_CANDIDATES) {
        try {
          const res = await fetch(buildUrl(base, "/groups"), {
            headers: authKey ? { Authorization: normalizeAuth(authKey) } : {},
          });
          if (!res.ok && res.status !== 401) continue;
          const payload = await tryJson(res);
          if (isProbablyHtml(payload)) continue;
          const data = unwrapData(payload);
          const list = normalizeList(data);
          if (Array.isArray(list) || (data && typeof data === "object")) {
            resolvedBase = base;
            log(`API base 选用: ${base || "/"}`);
            return resolvedBase;
          }
        } catch {
          // ignore
        }
      }
      resolvedBase = "";
      return resolvedBase;
    }

    async function apiGet(path, authKey) {
      const base = await resolveBase(authKey);
      const res = await fetch(buildUrl(base, path), {
        headers: authKey ? { Authorization: normalizeAuth(authKey) } : {},
      });
      if (!res.ok) throw new Error(`GET ${path} ${res.status}`);
      const payload = await tryJson(res);
      if (isProbablyHtml(payload)) throw new Error(`GET ${path} 非JSON响应`);
      return unwrapData(payload);
    }

    async function apiTryGet(paths, authKey, optional = false) {
      for (const path of paths) {
        try {
          return await apiGet(path, authKey);
        } catch {
          // try next
        }
      }
      if (!optional) throw new Error(`所有 GET 路径都失败: ${paths.join(", ")}`);
      return null;
    }

    async function apiSend(method, path, body, authKey) {
      const base = await resolveBase(authKey);
      const res = await fetch(buildUrl(base, path), {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(authKey ? { Authorization: normalizeAuth(authKey) } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) {
        const msg = await tryJson(res);
        throw new Error(`${method} ${path} ${res.status} ${JSON.stringify(msg)}`);
      }
      return unwrapData(await tryJson(res));
    }

    async function apiTrySend(candidates, authKey) {
      for (const c of candidates) {
        try {
          return await apiSend(c.method, c.path, c.body, authKey);
        } catch (e) {
          // try next
        }
      }
      throw new Error(`所有写入请求都失败: ${candidates.map(c => `${c.method} ${c.path}`).join(", ")}`);
    }

    function normalizeGroupPayload(group) {
      const source = group?.group || group?.group_config
        ? { ...(group.group || {}), ...(group.group_config || {}) }
        : group;
      const allowed = new Set([
        "name",
        "endpoint",
        "display_name",
        "description",
        "group_type",
        "upstreams",
        "channel_type",
        "sort",
        "test_model",
        "validation_endpoint",
        "param_overrides",
        "model_redirect_rules",
        "model_redirect_strict",
        "config",
        "header_rules",
        "proxy_keys",
      ]);
      const out = {};
      for (const k of allowed) {
        if (k in (source || {})) out[k] = source[k];
      }
      return out;
    }

    function extractKeyValues(keys) {
      if (!Array.isArray(keys)) return [];
      const out = [];
      for (const k of keys) {
        if (typeof k === "string") out.push(k);
        else if (k && typeof k === "object") {
          if (k.key_value) out.push(k.key_value);
          else if (k.key) out.push(k.key);
          else if (k.value) out.push(k.value);
        }
      }
      return out.filter(Boolean);
    }

    async function fetchAllKeys(groupId, authKey) {
      let pageSize = 200;
      const all = [];
      let page = 1;
      let safety = 200;
      while (safety-- > 0) {
        const keysRaw = await apiTryGet(KEYS_PAGE_PATHS(groupId, page, pageSize), authKey, true);
        if (!keysRaw) break;
        const list = normalizeList(keysRaw);
        if (!list.length) break;
        all.push(...list);
        const pagination = keysRaw?.pagination || keysRaw?.page || keysRaw?.page_info;
        if (pagination?.page_size) pageSize = pagination.page_size;
        const total =
          pagination?.total_items ??
          pagination?.totalItems ??
          keysRaw?.total_items ??
          keysRaw?.totalItems ??
          keysRaw?.total ??
          keysRaw?.total_count ??
          keysRaw?.totalCount ??
          keysRaw?.count ??
          keysRaw?.data?.total_items ??
          keysRaw?.data?.totalItems ??
          keysRaw?.data?.total ??
          keysRaw?.data?.total_count ??
          keysRaw?.data?.totalCount ??
          keysRaw?.data?.count;
        if (typeof total === "number" && all.length >= total) break;
        const totalPages = pagination?.total_pages ?? pagination?.totalPages;
        if (typeof totalPages === "number" && page >= totalPages) break;
        if (list.length < pageSize) break;
        page += 1;
      }
      return all;
    }

    // ===== Export =====
    async function handleExport() {
      try {
        log("开始导出...");
        const authKey = getAuthKey();
        if (!authKey) {
          log("未提供管理密钥，终止。");
          return;
        }

        const groupsRaw = await apiGet("/groups", authKey);
        const groups = normalizeList(groupsRaw);
        log(`获取分组: ${groups.length}`);

        let settings = await apiTryGet(SETTINGS_PATHS, authKey, true);
        if (isProbablyHtml(settings)) settings = null;
        log(`获取系统配置: ${settings ? "成功" : "未找到"}`);

        const fullGroups = [];
        for (const g of groups) {
          const id = getGroupId(g);
          const name = getGroupName(g) || "未命名分组";
          if (!id) {
            log(`跳过分组 ${name}，未找到 id`);
            continue;
          }
          const keys = await fetchAllKeys(id, authKey);
          let detail = null;
          if (ENABLE_GROUP_DETAIL_FETCH) {
            detail = await apiTryGet(GROUP_DETAIL_PATHS(id), authKey, true);
          }
          const merged = {
            ...g,
            ...(detail && typeof detail === "object" ? detail : {}),
          };
          fullGroups.push({
            group: merged,
            group_config: pickGroupConfig(merged),
            keys,
          });
          log(`分组 ${name}: keys=${keys.length}`);
        }

        const payload = {
          exported_at: new Date().toISOString(),
          system_settings: settings || null,
          groups: fullGroups,
        };

        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        const ts = new Date().toISOString().replace(/[:.]/g, "-");
        a.href = URL.createObjectURL(blob);
        a.download = `gpt-load-backup-${ts}.json`;
        a.click();
        URL.revokeObjectURL(a.href);

        log("导出完成。");
      } catch (e) {
        log(`导出失败: ${e.message}`);
      }
    }

    // ===== Import =====
    async function handleImport(file) {
      try {
        log("开始导入...");
        const text = await file.text();
        const payload = JSON.parse(text);

        const authKey = getAuthKey();
        if (!authKey) {
          log("未提供管理密钥，终止。");
          return;
        }

        if (ENABLE_SYSTEM_SETTINGS && payload.system_settings) {
          log("更新系统配置...");
          await apiTrySend([
            { method: "PUT", path: "/settings", body: payload.system_settings },
            { method: "POST", path: "/settings", body: payload.system_settings },
            { method: "PATCH", path: "/settings", body: payload.system_settings },
            { method: "PUT", path: "/system/settings", body: payload.system_settings },
            { method: "POST", path: "/system/settings", body: payload.system_settings },
          ], authKey);
          log("系统配置更新完成。");
        } else {
          log("系统配置未启用或为空，跳过。");
        }

        const currentGroupsRaw = await apiGet("/groups", authKey);
        const currentGroups = normalizeList(currentGroupsRaw);
        const byName = new Map(
          currentGroups.map(g => [getGroupName(g) || String(getGroupId(g)), g])
        );

        for (const entry of (payload.groups || [])) {
          const payloadGroup = normalizeGroupPayload(entry);
          let groupId = null;

          const entryName =
            entry?.group?.name ??
            entry?.group?.groupName ??
            entry?.group?.group_name ??
            entry?.name ??
            entry?.groupName ??
            entry?.group_name ??
            "";
          const existing = byName.get(entryName || String(payloadGroup.name || payloadGroup.group_name || ""));
          if (existing) {
            groupId = existing.id;
            if (ENABLE_GROUP_UPDATE) {
              log(`更新分组: ${entryName || existing.name} (id=${groupId})`);
              await apiTrySend([
                { method: "PUT", path: `/groups/${groupId}`, body: payloadGroup },
                { method: "PATCH", path: `/groups/${groupId}`, body: payloadGroup },
                { method: "POST", path: `/groups/${groupId}`, body: payloadGroup },
              ], authKey);
            } else {
              log(`分组已存在，跳过更新: ${entryName || existing.name} (id=${groupId})`);
            }
          } else {
            log(`创建分组: ${entryName || payloadGroup.name || payloadGroup.group_name || "未命名分组"}`);
            const created = await apiTrySend([
              { method: "POST", path: "/groups", body: payloadGroup },
            ], authKey);
            groupId = created?.id || created?.data?.id;
          }

          const keyValues = extractKeyValues(entry.keys);
          if (groupId && keyValues.length) {
            log(`导入密钥: ${entryName || groupId} (${keyValues.length})`);
            await apiTrySend([
              { method: "POST", path: "/keys/add-async", body: { group_id: groupId, keys_text: keyValues.join("\n") } },
              { method: "POST", path: "/keys", body: { groupId, keys: keyValues } },
              { method: "POST", path: "/keys", body: { group_id: groupId, keys: keyValues } },
              { method: "POST", path: "/keys", body: { groupId, keys: keyValues.join("\n") } },
              { method: "POST", path: "/keys", body: { group_id: groupId, keys: keyValues.join("\n") } },
              { method: "POST", path: "/keys", body: { groupId, key_values: keyValues } },
              { method: "POST", path: "/keys", body: { group_id: groupId, key_values: keyValues } },
            ], authKey);
          } else {
            log(`分组 ${entryName || groupId} 无密钥或创建失败，跳过密钥导入。`);
          }
        }

        log("导入完成。");
      } catch (e) {
        log(`导入失败: ${e.message}`);
      }
    }

    // ===== Wire =====
    panel.querySelector("#gpl-export").addEventListener("click", handleExport);
    const fileInput = panel.querySelector("#gpl-import-file");
    panel.querySelector("#gpl-import").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleImport(file);
    });
  })();
    function pickGroupConfig(g) {
      const keys = [
        "endpoint",
        "display_name",
        "description",
        "group_type",
        "upstreams",
        "channel_type",
        "sort",
        "test_model",
        "validation_endpoint",
        "param_overrides",
        "model_redirect_rules",
        "model_redirect_strict",
        "config",
        "header_rules",
        "proxy_keys",
      ];
      const cfg = {};
      for (const k of keys) {
        if (k in (g || {})) cfg[k] = g[k];
      }
      return cfg;
    }
