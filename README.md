# GPT-Load 导出/导入油猴脚本

这是一个 Tampermonkey（油猴）脚本，用于在 GPT-Load 管理界面导出/导入分组与密钥。
脚本会在页面右下角显示一个操作面板。

## 功能

- 导出：
  - 分组信息（来自 `/api/groups`）
  - 分组配置（从分组字段中提取）
  - 分组密钥（分页拉取 `/api/keys?group_id=...`）
- 导入：
  - 创建分组（`POST /api/groups`）
  - 导入密钥（`POST /api/keys/add-async`，`keys_text`）
  - 已存在分组默认跳过更新（可通过开关开启）

## 安装

1. 打开 Tampermonkey → 新建脚本
2. 将脚本文件内容粘贴进去保存：
   - `gpt-load-export-import.user.js`
3. 打开页面：`http://localhost:3001/` 或 `http://localhost:3001/keys?groupId=...`
4. 右下角会出现 “GPT-Load 导出/导入” 面板

## 使用

- 导出配置：
  1. 点击“导出配置”
  2. 输入管理密钥（AUTH_KEY）
  3. 浏览器会下载 `.json` 备份文件

- 导入配置：
  1. 点击“导入配置”
  2. 选择之前导出的 `.json` 文件
  3. 输入管理密钥（AUTH_KEY）

## 配置开关

脚本顶部有三个开关：

- `ENABLE_SYSTEM_SETTINGS = false`
  - 是否导入系统配置（默认关闭，避免调用 `/api/settings` 404）

- `ENABLE_GROUP_DETAIL_FETCH = false`
  - 是否额外请求分组详情接口（默认关闭，避免 404）

- `ENABLE_GROUP_UPDATE = false`
  - 是否在导入时更新已存在分组（默认关闭，避免 `/api/groups/{id}` 404）

如果你的 GPT-Load 版本提供相应接口，可以手动改为 `true` 并调整路径列表。

## 注意

- 导出的 JSON 包含明文密钥，请妥善保存
- 脚本默认使用 `Authorization: Bearer <AUTH_KEY>`
- 如果页面不显示面板，请确认 Tampermonkey 站点权限允许 `http://localhost:3001/*`
