  // ==UserScript==
  // @name         GPT-Load 导出/导入
  // @namespace    local.gptload.exporter
  // @version      0.1.0
  // @description  导出/导入 GPT-Load 分组、密钥、分组配置、系统配置
  // @match        *://*/*
  // @grant        GM_addStyle
  // ==/UserScript==

  (() => {
    "use strict";

    // ===== 可按需调整的候选路径 =====
  const BASE_CANDIDATES = ["/api", ""];
  const FORCE_API_BASE = "/api"; // 例如 "/api"；非空时将强制使用该值，跳过自动探测
  const ENABLE_SYSTEM_SETTINGS = true;
  const SETTINGS_WRITE_PATHS = ["/settings"]; // 留空则使用 SETTINGS_PATHS；如果你的后端写入路径不同，在这里填，例如 ["/system/settings/save"]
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
  const ENABLE_GROUP_UPDATE = true;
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
  const GROUP_SUB_GROUPS_PATHS = (id) => [
    `/groups/${id}/sub-groups`,
    `/groups/${id}/sub_groups`,
    `/groups/${id}/subgroups`,
    `/groups/sub-groups?group_id=${id}`,
    `/groups/sub-groups?groupId=${id}`,
    `/groups/subgroups?group_id=${id}`,
    `/groups/subgroups?groupId=${id}`,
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
      if (x && Array.isArray(x.data)) return x.data;
      if (x && x.data && typeof x.data === "object") {
        if (Array.isArray(x.data.list)) return x.data.list;
        if (Array.isArray(x.data.records)) return x.data.records;
        if (Array.isArray(x.data.items)) return x.data.items;
      }
      return [];
    }

    function getGroupId(g) {
      if (!g || typeof g !== "object") return null;
      return (
        g.id ??
        g.groupId ??
        g.group_id ??
        g.gid ??
        g.groupID ??
        g.group?.id ??
        g.group?.groupId ??
        g.group?.group_id ??
        g.data?.id ??
        g.data?.groupId ??
        g.data?.group_id ??
        null
      );
    }

    function getGroupName(g) {
      return g?.name ?? g?.groupName ?? g?.group_name ?? g?.title ?? g?.alias ?? String(getGroupId(g) ?? "");
    }

    function normalizeGroupName(name) {
      return String(name ?? "").trim();
    }

    async function resolveBase(authKey) {
      if (FORCE_API_BASE) {
        resolvedBase = FORCE_API_BASE;
        return resolvedBase;
      }
      if (resolvedBase !== null) return resolvedBase;
      for (const base of BASE_CANDIDATES) {
        try {
          const res = await fetch(buildUrl(base, "/groups"), {
            credentials: "include",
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
        credentials: "include",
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
        credentials: "include",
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
      const aliases = {
        display_name: ["displayName"],
        group_type: ["groupType", "type"],
        channel_type: ["channelType"],
        test_model: ["testModel"],
        validation_endpoint: ["validationEndpoint"],
        param_overrides: ["paramOverrides"],
        model_redirect_rules: ["modelRedirectRules"],
        model_redirect_strict: ["modelRedirectStrict"],
        header_rules: ["headerRules"],
        proxy_keys: ["proxyKeys"],
        upstreams: ["upStreams"],
      };
      for (const [target, fromKeys] of Object.entries(aliases)) {
        if (out[target] !== undefined) continue;
        for (const from of fromKeys) {
          if (source && source[from] !== undefined) {
            out[target] = source[from];
            break;
          }
        }
      }
      const configObj = source?.config && typeof source.config === "object" ? source.config : null;
      if (configObj) {
        if (out.group_type === undefined) {
          out.group_type = configObj.group_type ?? configObj.groupType ?? configObj.type;
        }
        if (out.channel_type === undefined) {
          out.channel_type = configObj.channel_type ?? configObj.channelType;
        }
        if (out.upstreams === undefined) {
          out.upstreams = configObj.upstreams ?? configObj.upStreams;
        }
      }
      if (typeof out.upstreams === "string") {
        try {
          out.upstreams = JSON.parse(out.upstreams);
        } catch {
          // keep original
        }
      }
      if (!out.name) {
        out.name = source?.name ?? source?.group_name ?? source?.groupName ?? "";
      }
    return out;
  }

  function hasUpstreams(u) {
    if (!u) return false;
    if (Array.isArray(u)) return u.length > 0;
    if (typeof u === "string") {
      const s = u.trim();
      if (!s) return false;
      try {
        const parsed = JSON.parse(s);
        return hasUpstreams(parsed);
      } catch {
        return false;
      }
    }
    if (typeof u === "object") return Object.keys(u).length > 0;
    return false;
  }

  function parseMaybeJson(value) {
    if (typeof value !== "string") return value;
    const s = value.trim();
    if (!s) return value;
    try {
      return JSON.parse(s);
    } catch {
      return value;
    }
  }

  function extractUpstreamsValue(candidate) {
    const v = parseMaybeJson(candidate);
    if (Array.isArray(v)) return v.length ? v : null;
    if (!v || typeof v !== "object") return null;
    if (hasUpstreams(v)) return v;
    if (hasUpstreams(v.upstreams)) return v.upstreams;
    if (hasUpstreams(v.upStreams)) return v.upStreams;
    if (hasUpstreams(v.data?.upstreams)) return v.data.upstreams;
    if (hasUpstreams(v.data?.upStreams)) return v.data.upStreams;
    return null;
  }

  function findUpstreamsInObjectDeep(root, maxDepth = 8) {
    const seen = new WeakSet();
    const walk = (node, depth) => {
      if (!node || typeof node !== "object") return null;
      if (seen.has(node)) return null;
      seen.add(node);
      if (depth > maxDepth) return null;

      if (Array.isArray(node)) {
        for (const item of node) {
          const found = walk(item, depth + 1);
          if (hasUpstreams(found)) return found;
        }
        return null;
      }

      for (const [k, v] of Object.entries(node)) {
        if (/upstream/i.test(k)) {
          const found = extractUpstreamsValue(v);
          if (hasUpstreams(found)) return found;
        }
      }
      for (const value of Object.values(node)) {
        const found = walk(value, depth + 1);
        if (hasUpstreams(found)) return found;
      }
      return null;
    };
    return walk(root, 0);
  }

  function findEntryUpstreams(entry, payloadGroup, baseGroup) {
    const candidates = [
      payloadGroup?.upstreams,
      payloadGroup?.upStreams,
      entry?.upstreams,
      entry?.upStreams,
      entry?.group?.upstreams,
      entry?.group?.upStreams,
      entry?.group_config?.upstreams,
      entry?.group_config?.upStreams,
      entry?.group?.config?.upstreams,
      entry?.group?.config?.upStreams,
      entry?.group_config?.config?.upstreams,
      entry?.group_config?.config?.upStreams,
      baseGroup?.upstreams,
      baseGroup?.upStreams,
      baseGroup?.config?.upstreams,
      baseGroup?.config?.upStreams,
    ];
    for (const c of candidates) {
      const found = extractUpstreamsValue(c);
      if (hasUpstreams(found)) return found;
    }
    const deepFoundFromEntry = findUpstreamsInObjectDeep(entry);
    if (hasUpstreams(deepFoundFromEntry)) return deepFoundFromEntry;
    const deepFoundFromBase = findUpstreamsInObjectDeep(baseGroup);
    if (hasUpstreams(deepFoundFromBase)) return deepFoundFromBase;
    return null;
  }

  function isAggregateGroup(group) {
    const t = String(group?.group_type ?? group?.groupType ?? group?.type ?? "")
      .trim()
      .toLowerCase();
    const c = String(group?.channel_type ?? group?.channelType ?? "")
      .trim()
      .toLowerCase();
    if (t.includes("aggregate") || t.includes("aggregation") || t.includes("agg") || t.includes("聚合")) {
      return true;
    }
    if (c.includes("aggregate") || c.includes("aggregation") || c.includes("agg") || c.includes("聚合")) {
      return true;
    }
    return false;
  }

  function buildSettingsBodies(raw) {
    const bodies = [];
    const seen = new Set();
    const push = (b) => {
      if (b === undefined || b === null) return;
      try {
        const key = JSON.stringify(b);
        if (!seen.has(key)) {
          seen.add(key);
          bodies.push(b);
        }
      } catch {
        bodies.push(b);
      }
    };

    if (Array.isArray(raw)) {
      const flat = {};
      for (const item of raw) {
        if (item && Array.isArray(item.settings)) {
          for (const s of item.settings) {
            if (!s || s.key === undefined) continue;
            flat[s.key] = s.value;
          }
        } else if (item && item.key !== undefined) {
          flat[item.key] = item.value;
        }
      }
      push(flat);
      push({ settings: flat });
      push({ data: flat });
      push({ settings: raw });
      push({ data: raw });
      push(raw);
      return bodies;
    }

    if (raw && typeof raw === "object") {
      push(raw);
      push({ settings: raw });
      push({ data: raw });
      return bodies;
    }

    return bodies;
  }

  function extractKeyValues(keys) {
      if (typeof keys === "string") {
        return [...new Set(
          keys
            .split(/\r?\n|,/)
            .map(v => String(v || "").trim())
            .filter(Boolean)
        )];
      }

      let list = [];
      if (Array.isArray(keys)) {
        list = keys;
      } else if (keys && typeof keys === "object") {
        list = normalizeList(keys);
        if (!list.length && Array.isArray(keys.keys)) list = keys.keys;
        if (!list.length && Array.isArray(keys.key_values)) list = keys.key_values;
        if (!list.length && Array.isArray(keys.keyValues)) list = keys.keyValues;
        if (!list.length && Array.isArray(keys.values)) list = keys.values;
        if (!list.length && typeof keys.keys_text === "string") return extractKeyValues(keys.keys_text);
        if (!list.length && typeof keys.keysText === "string") return extractKeyValues(keys.keysText);
      }
      if (!Array.isArray(list)) return [];

      const out = [];
      for (const k of list) {
        if (typeof k === "string") out.push(k);
        else if (k && typeof k === "object") {
          if (k.key_value) out.push(k.key_value);
          else if (k.keyValue) out.push(k.keyValue);
          else if (k.key) out.push(k.key);
          else if (k.value) out.push(k.value);
          else if (k.token) out.push(k.token);
        }
      }
      return [...new Set(out.map(v => String(v || "").trim()).filter(Boolean))];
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
          const subGroupsRaw = await apiTryGet(GROUP_SUB_GROUPS_PATHS(id), authKey, true);
          const subGroups =
            (Array.isArray(subGroupsRaw) && subGroupsRaw) ||
            (Array.isArray(subGroupsRaw?.sub_groups) && subGroupsRaw.sub_groups) ||
            (Array.isArray(subGroupsRaw?.subGroups) && subGroupsRaw.subGroups) ||
            (Array.isArray(subGroupsRaw?.data?.sub_groups) && subGroupsRaw.data.sub_groups) ||
            (Array.isArray(subGroupsRaw?.data?.subGroups) && subGroupsRaw.data.subGroups) ||
            normalizeList(subGroupsRaw);
          const merged = {
            ...g,
            ...(detail && typeof detail === "object" ? detail : {}),
            ...(Array.isArray(subGroups) && subGroups.length ? { sub_groups: subGroups } : {}),
          };
          fullGroups.push({
            group: merged,
            group_config: pickGroupConfig(merged),
            keys,
            sub_groups: Array.isArray(subGroups) ? subGroups : [],
          });
          log(`分组 ${name}: keys=${keys.length}, sub_groups=${Array.isArray(subGroups) ? subGroups.length : 0}`);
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
          const settingsPayloads = buildSettingsBodies(payload.system_settings);
          const writePaths = SETTINGS_WRITE_PATHS.length ? SETTINGS_WRITE_PATHS : SETTINGS_PATHS;
          const methods = ["PUT", "POST", "PATCH"];
          const candidates = [];
          for (const p of writePaths) {
            for (const m of methods) {
              for (const body of settingsPayloads) {
                candidates.push({ method: m, path: p, body });
              }
            }
          }
          await apiTrySend(candidates, authKey);
          log("系统配置更新完成。");
        } else {
          log("系统配置未启用或为空，跳过。");
        }

        const byName = new Map();
        const rebuildGroupMap = async () => {
          const currentGroupsRaw = await apiGet("/groups", authKey);
          const currentGroups = normalizeList(currentGroupsRaw);
          byName.clear();
          for (const g of currentGroups) {
            const nameKey = normalizeGroupName(getGroupName(g));
            if (nameKey) byName.set(nameKey, g);
          }
          return currentGroups;
        };
        await rebuildGroupMap();

        const getEntryName = (entry, payloadGroup) => (
          entry?.group?.name ??
          entry?.group?.groupName ??
          entry?.group?.group_name ??
          entry?.name ??
          entry?.groupName ??
          entry?.group_name ??
          payloadGroup?.name ??
          payloadGroup?.group_name ??
          ""
        );

        const importEntries = Array.isArray(payload.groups) ? payload.groups : [];
        const sourceGroupIdToName = new Map();
        for (const srcEntry of importEntries) {
          const srcPayloadGroup = normalizeGroupPayload(srcEntry);
          const srcName = normalizeGroupName(getEntryName(srcEntry, srcPayloadGroup));
          const srcId =
            getGroupId(srcEntry?.group) ??
            getGroupId(srcEntry?.group_config) ??
            getGroupId(srcEntry);
          if (srcId !== null && srcId !== undefined && srcName) {
            sourceGroupIdToName.set(String(srcId), srcName);
          }
        }

        const resolveTargetGroupIdByName = (name) => {
          const key = normalizeGroupName(name);
          if (!key) return null;
          const matched = byName.get(key);
          return matched ? getGroupId(matched) : null;
        };

        const normalizeIdValue = (value) => {
          if (value === null || value === undefined) return null;
          if (typeof value === "number" && Number.isFinite(value)) return value;
          const s = String(value).trim();
          if (!s) return null;
          if (/^-?\d+$/.test(s)) return Number(s);
          return s;
        };

        const normalizeSubGroupWeight = (value) => {
          const n = Number(value);
          return Number.isFinite(n) && n > 0 ? n : 1;
        };

        const remapUpstreamGroupRefs = (upstreams) => {
          if (!upstreams || typeof upstreams !== "object") return upstreams;
          let cloned = upstreams;
          try {
            cloned = JSON.parse(JSON.stringify(upstreams));
          } catch {
            return upstreams;
          }

          const visit = (node) => {
            if (!node || typeof node !== "object") return;
            if (Array.isArray(node)) {
              for (const item of node) visit(item);
              return;
            }

            let refName = normalizeGroupName(
              node.group_name ??
              node.groupName ??
              node.target_group_name ??
              node.targetGroupName ??
              node.ref_group_name ??
              node.refGroupName ??
              ""
            );
            const sourceId =
              node.group_id ??
              node.groupId ??
              node.target_group_id ??
              node.targetGroupId ??
              node.ref_group_id ??
              node.refGroupId;
            if (!refName && sourceId !== null && sourceId !== undefined) {
              refName = sourceGroupIdToName.get(String(sourceId)) || "";
            }
            if (refName) {
              const mappedId = resolveTargetGroupIdByName(refName);
              if (mappedId !== null && mappedId !== undefined) {
                if ("group_id" in node || "groupId" in node || sourceId !== undefined) {
                  node.group_id = mappedId;
                  node.groupId = mappedId;
                }
                if ("target_group_id" in node || "targetGroupId" in node) {
                  node.target_group_id = mappedId;
                  node.targetGroupId = mappedId;
                }
                if ("ref_group_id" in node || "refGroupId" in node) {
                  node.ref_group_id = mappedId;
                  node.refGroupId = mappedId;
                }
              }
            }
            for (const value of Object.values(node)) {
              if (value && typeof value === "object") visit(value);
            }
          };

          visit(cloned);
          return cloned;
        };

        const normalizeSubGroupArray = (arr) => {
          if (!Array.isArray(arr)) return [];
          const out = [];
          for (const item of arr) {
            if (item === null || item === undefined) continue;
            if (typeof item === "number" || typeof item === "string") {
              const groupId = normalizeIdValue(item);
              if (groupId !== null) out.push({ group_id: groupId, weight: 1 });
              continue;
            }
            if (typeof item !== "object") continue;
            const groupId = normalizeIdValue(
              item.group_id ??
              item.groupId ??
              item.sub_group_id ??
              item.subGroupId ??
              item.subgroup_id ??
              item.subgroupId ??
              item.sub_id ??
              item.subId ??
              item.id ??
              item.gid ??
              item.target_group_id ??
              item.targetGroupId ??
              item.ref_group_id ??
              item.refGroupId
            );
            const groupName = normalizeGroupName(
              item.group_name ??
              item.groupName ??
              item.name ??
              item.sub_group_name ??
              item.subGroupName ??
              item.subgroup_name ??
              item.subgroupName ??
              item.group?.name ??
              item.group?.group_name ??
              item.group?.groupName ??
              item.target_group_name ??
              item.targetGroupName ??
              item.ref_group_name ??
              item.refGroupName ??
              ""
            );
            const weight = normalizeSubGroupWeight(
              item.weight ??
              item.ratio ??
              item.rate ??
              item.score ??
              item.priority ??
              item.group_weight ??
              item.groupWeight ??
              1
            );
            if (groupId !== null || groupName) {
              out.push({ group_id: groupId, group_name: groupName, weight });
            }
          }
          return out;
        };

        const normalizeSubGroupsCandidate = (candidate) => {
          const v = parseMaybeJson(candidate);
          if (!v) return [];
          if (Array.isArray(v)) return normalizeSubGroupArray(v);
          if (typeof v !== "object") return [];

          const direct =
            (Array.isArray(v.sub_groups) && v.sub_groups) ||
            (Array.isArray(v.subGroups) && v.subGroups) ||
            (Array.isArray(v.groups) && v.groups) ||
            (Array.isArray(v.items) && v.items) ||
            (Array.isArray(v.list) && v.list) ||
            (Array.isArray(v.records) && v.records) ||
            (Array.isArray(v.upstreams) && v.upstreams) ||
            (Array.isArray(v.upStreams) && v.upStreams);
          if (direct) return normalizeSubGroupArray(direct);

          if (v.data && typeof v.data === "object") {
            const nested = normalizeSubGroupsCandidate(v.data);
            if (nested.length) return nested;
          }

          const out = [];
          for (const [k, val] of Object.entries(v)) {
            if (!/^-?\d+$/.test(k)) continue;
            if (val && typeof val === "object") {
              out.push(...normalizeSubGroupArray([{
                ...val,
                group_id:
                  val.group_id ??
                  val.groupId ??
                  val.sub_group_id ??
                  val.subGroupId ??
                  val.subgroup_id ??
                  val.subgroupId ??
                  k,
              }]));
            } else {
              out.push({
                group_id: Number(k),
                weight: normalizeSubGroupWeight(val),
              });
            }
          }
          return out;
        };

        const findSubGroupsInObjectDeep = (root, maxDepth = 8) => {
          const seen = new WeakSet();
          const walk = (node, depth) => {
            if (!node || typeof node !== "object") return [];
            if (seen.has(node)) return [];
            seen.add(node);
            if (depth > maxDepth) return [];

            let out = [];
            if (Array.isArray(node)) {
              out = out.concat(normalizeSubGroupArray(node));
              for (const item of node) {
                out = out.concat(walk(item, depth + 1));
              }
              return out;
            }

            for (const [k, v] of Object.entries(node)) {
              if (/sub[_-]?groups?/i.test(k)) {
                out = out.concat(normalizeSubGroupsCandidate(v));
              }
            }
            for (const value of Object.values(node)) {
              out = out.concat(walk(value, depth + 1));
            }
            return out;
          };

          const deduped = [];
          const dedupeSet = new Set();
          for (const item of walk(root, 0)) {
            const key = `${String(item.group_id ?? "")}|${normalizeGroupName(item.group_name ?? "")}`;
            if (dedupeSet.has(key)) continue;
            dedupeSet.add(key);
            deduped.push(item);
          }
          return deduped;
        };

        const collectSubGroupsFromEntry = (entry, payloadGroup, baseGroup) => {
          const candidates = [
            entry?.sub_groups,
            entry?.subGroups,
            entry?.group?.sub_groups,
            entry?.group?.subGroups,
            entry?.group_config?.sub_groups,
            entry?.group_config?.subGroups,
            entry?.group?.config?.sub_groups,
            entry?.group?.config?.subGroups,
            entry?.group_config?.config?.sub_groups,
            entry?.group_config?.config?.subGroups,
            entry?.group?.aggregate?.sub_groups,
            entry?.group?.aggregate?.subGroups,
            entry?.group_config?.aggregate?.sub_groups,
            entry?.group_config?.aggregate?.subGroups,
            entry?.group?.upstreams,
            entry?.group?.upStreams,
            entry?.group_config?.upstreams,
            entry?.group_config?.upStreams,
            payloadGroup?.upstreams,
            payloadGroup?.upStreams,
            baseGroup?.sub_groups,
            baseGroup?.subGroups,
            baseGroup?.upstreams,
            baseGroup?.upStreams,
            findEntryUpstreams(entry, payloadGroup, baseGroup),
          ];
          const out = [];
          const seen = new Set();
          for (const c of candidates) {
            for (const item of normalizeSubGroupsCandidate(c)) {
              const key = `${String(item.group_id ?? "")}|${normalizeGroupName(item.group_name ?? "")}`;
              if (seen.has(key)) continue;
              seen.add(key);
              out.push(item);
            }
          }
          for (const deepNode of [entry, payloadGroup, baseGroup]) {
            for (const item of findSubGroupsInObjectDeep(deepNode)) {
              const key = `${String(item.group_id ?? "")}|${normalizeGroupName(item.group_name ?? "")}`;
              if (seen.has(key)) continue;
              seen.add(key);
              out.push(item);
            }
          }
          return out;
        };

        const mapSubGroupsToTarget = (subGroups, selfGroupId) => {
          const mapped = [];
          const unresolved = [];
          const seen = new Set();
          for (const sg of subGroups || []) {
            const sourceId = normalizeIdValue(sg?.group_id);
            let refName = normalizeGroupName(sg?.group_name);
            if (!refName && sourceId !== null) {
              refName = sourceGroupIdToName.get(String(sourceId)) || "";
            }

            let targetId = null;
            if (refName) {
              targetId = resolveTargetGroupIdByName(refName);
            }
            if ((targetId === null || targetId === undefined) && sourceId !== null) {
              const sourceName = sourceGroupIdToName.get(String(sourceId));
              if (sourceName) targetId = resolveTargetGroupIdByName(sourceName);
              if (targetId === null || targetId === undefined) targetId = sourceId;
            }
            targetId = normalizeIdValue(targetId);

            if (targetId === null) {
              unresolved.push(refName || String(sourceId ?? ""));
              continue;
            }
            if (selfGroupId !== null && selfGroupId !== undefined && String(targetId) === String(selfGroupId)) {
              continue;
            }

            const dedupeKey = String(targetId);
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);

            mapped.push({
              group_id: targetId,
              weight: normalizeSubGroupWeight(sg?.weight),
            });
          }
          return {
            mapped,
            unresolved: [...new Set(unresolved.filter(Boolean))],
          };
        };

        const applyAggregateSubGroups = async ({ groupId, entry, payloadGroup, baseGroup, entryName, roundLabel }) => {
          const rawSubGroups = collectSubGroupsFromEntry(entry, payloadGroup, baseGroup);
          if (!rawSubGroups.length) {
            log(`聚合分组 ${entryName || groupId} 未发现子分组配置，跳过子分组导入`);
            return;
          }

          const { mapped, unresolved } = mapSubGroupsToTarget(rawSubGroups, groupId);
          if (unresolved.length) {
            throw new Error(`子分组未解析: ${unresolved.slice(0, 5).join(", ")}`);
          }
          if (!mapped.length) {
            log(`聚合分组 ${entryName || groupId} 子分组为空，跳过子分组导入`);
            return;
          }

          const paths = [
            `/groups/${groupId}/sub-groups`,
            `/groups/${groupId}/sub_groups`,
            `/groups/${groupId}/subgroups`,
            `/groups/sub-groups?group_id=${groupId}`,
            `/groups/sub-groups?groupId=${groupId}`,
            `/groups/subgroups?group_id=${groupId}`,
            `/groups/subgroups?groupId=${groupId}`,
          ];
          const methods = ["POST", "PUT", "PATCH"];
          const bodies = [
            { sub_groups: mapped },
            { subGroups: mapped },
            mapped,
          ];
          const candidates = [];
          for (const path of paths) {
            for (const method of methods) {
              for (const body of bodies) {
                candidates.push({ method, path, body });
              }
            }
          }

          log(`${roundLabel}导入聚合子分组: ${entryName || groupId} (${mapped.length})`);
          await apiTrySend(candidates, authKey);
        };

        const isAggregateEntry = (entry) => {
          const payloadGroup = normalizeGroupPayload(entry);
          return (
            isAggregateGroup(payloadGroup) ||
            isAggregateGroup(entry?.group) ||
            isAggregateGroup(entry?.group_config) ||
            collectSubGroupsFromEntry(entry, payloadGroup, null).length > 0 ||
            hasUpstreams(findEntryUpstreams(entry, payloadGroup, null))
          );
        };

        const importOneEntry = async (entry, roundLabel) => {
          const payloadGroup = normalizeGroupPayload(entry);
          let groupId = null;
          let baseGroup = null;
          const entryName = getEntryName(entry, payloadGroup);
          const groupNameKey = normalizeGroupName(entryName || payloadGroup.name || payloadGroup.group_name || "");
          let aggregate = isAggregateEntry(entry);
          const recoveredUpstreams = findEntryUpstreams(entry, payloadGroup, null);
          if (!hasUpstreams(payloadGroup?.upstreams) && hasUpstreams(recoveredUpstreams)) {
            payloadGroup.upstreams = recoveredUpstreams;
          }
          if (aggregate && hasUpstreams(payloadGroup?.upstreams)) {
            payloadGroup.upstreams = remapUpstreamGroupRefs(payloadGroup.upstreams);
          }

          const existing = byName.get(groupNameKey);
          if (existing) {
            groupId = getGroupId(existing);
            if (groupId && ENABLE_GROUP_UPDATE) {
              baseGroup = existing;
              if (!hasUpstreams(payloadGroup?.upstreams)) {
                const detail = await apiTryGet(GROUP_DETAIL_PATHS(groupId), authKey, true);
                if (detail && typeof detail === "object") {
                  baseGroup = { ...existing, ...detail };
                }
              }
              const basePayload = normalizeGroupPayload(baseGroup);
              const mergedPayload = { ...basePayload, ...payloadGroup };
              aggregate = aggregate ||
                isAggregateGroup(basePayload) ||
                isAggregateGroup(existing) ||
                isAggregateGroup(baseGroup) ||
                isAggregateGroup(mergedPayload) ||
                collectSubGroupsFromEntry(entry, mergedPayload, baseGroup).length > 0 ||
                hasUpstreams(findEntryUpstreams(entry, mergedPayload, baseGroup));
              if (aggregate && hasUpstreams(mergedPayload?.upstreams)) {
                mergedPayload.upstreams = remapUpstreamGroupRefs(mergedPayload.upstreams);
              }
              log(`${roundLabel}更新分组: ${entryName || existing.name} (id=${groupId})`);
              await apiTrySend([
                { method: "PATCH", path: `/groups/${groupId}`, body: mergedPayload },
                { method: "PUT", path: `/groups/${groupId}`, body: mergedPayload },
                { method: "POST", path: `/groups/${groupId}`, body: mergedPayload },
              ], authKey);
            } else if (groupId) {
              log(`分组已存在，跳过更新: ${entryName || existing.name} (id=${groupId})`);
            } else {
              log(`分组已存在但未拿到 id: ${entryName || existing.name}，稍后尝试回查`);
            }
          } else {
            log(`${roundLabel}创建分组: ${entryName || payloadGroup.name || payloadGroup.group_name || "未命名分组"}`);
            if (!payloadGroup.name && groupNameKey) payloadGroup.name = groupNameKey;
            if (aggregate && hasUpstreams(payloadGroup?.upstreams)) {
              payloadGroup.upstreams = remapUpstreamGroupRefs(payloadGroup.upstreams);
            }
            const created = await apiTrySend([
              { method: "POST", path: "/groups", body: payloadGroup },
            ], authKey);
            groupId = getGroupId(created) || getGroupId(created?.group) || getGroupId(created?.data) || created?.id || created?.data?.id;
          }

          if (!groupId && groupNameKey) {
            await rebuildGroupMap();
            const matched = byName.get(groupNameKey);
            if (matched) {
              groupId = getGroupId(matched);
              if (groupId) {
                log(`分组 ${groupNameKey} 回查到 id=${groupId}`);
              }
            }
          }

          if (!groupId) {
            throw new Error(`分组 ${entryName || groupNameKey || "未命名分组"} 未获取到 groupId`);
          }

          if (groupNameKey) {
            byName.set(groupNameKey, { ...(byName.get(groupNameKey) || {}), id: groupId, name: groupNameKey });
          }

          if (aggregate) {
            await applyAggregateSubGroups({
              groupId,
              entry,
              payloadGroup,
              baseGroup,
              entryName,
              roundLabel,
            });
          }

          const keyValues = extractKeyValues(
            entry?.keys ??
            entry?.key_values ??
            entry?.keyValues ??
            entry?.keys_text ??
            entry?.keysText
          );
          if (!keyValues.length) {
            if (!aggregate) log(`分组 ${entryName || groupNameKey || groupId} 无可导入密钥，跳过。`);
            return;
          }

          log(`导入密钥: ${entryName || groupId} (${keyValues.length})`);
          const keysText = keyValues.join("\n");
          await apiTrySend([
            { method: "POST", path: "/keys/add-async", body: { group_id: groupId, keys_text: keysText } },
            { method: "POST", path: "/keys/add-async", body: { groupId, keys_text: keysText } },
            { method: "POST", path: "/keys/add-async", body: { group_id: groupId, keysText } },
            { method: "POST", path: "/keys/add-async", body: { groupId, keysText } },
            { method: "POST", path: "/keys/add-async", body: { group_id: groupId, keys: keyValues } },
            { method: "POST", path: "/keys/add-async", body: { groupId, keys: keyValues } },
            { method: "POST", path: "/keys/add-async", body: { group_id: groupId, keys: keysText } },
            { method: "POST", path: "/keys/add-async", body: { groupId, keys: keysText } },
            { method: "POST", path: "/keys", body: { groupId, keys: keyValues } },
            { method: "POST", path: "/keys", body: { group_id: groupId, keys: keyValues } },
            { method: "POST", path: "/keys", body: { groupId, keys: keysText } },
            { method: "POST", path: "/keys", body: { group_id: groupId, keys: keysText } },
            { method: "POST", path: "/keys", body: { groupId, key_values: keyValues } },
            { method: "POST", path: "/keys", body: { group_id: groupId, key_values: keyValues } },
          ], authKey);
        };

        const orderedEntries = [...importEntries].sort((a, b) => {
          const agA = isAggregateEntry(a);
          const agB = isAggregateEntry(b);
          if (agA === agB) return 0;
          return agA ? 1 : -1;
        });

        const deferred = [];
        for (const entry of orderedEntries) {
          try {
            await importOneEntry(entry, "");
          } catch (e) {
            const entryName = getEntryName(entry, normalizeGroupPayload(entry)) || "未命名分组";
            const aggregate = isAggregateEntry(entry);
            if (aggregate) {
              deferred.push(entry);
              log(`聚合分组 ${entryName} 首轮导入失败，延后重试: ${e.message}`);
            } else {
              log(`分组 ${entryName} 导入失败，跳过: ${e.message}`);
            }
          }
        }

        if (deferred.length) {
          log(`开始重试聚合分组: ${deferred.length}`);
          await rebuildGroupMap();
          for (const entry of deferred) {
            try {
              await importOneEntry(entry, "[重试] ");
            } catch (e) {
              const entryName = getEntryName(entry, normalizeGroupPayload(entry)) || "未命名分组";
              log(`聚合分组 ${entryName} 重试失败: ${e.message}`);
            }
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
