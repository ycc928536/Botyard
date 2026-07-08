/**
 * Curated MCP server catalog (offline, built-in).
 *
 * These are real, commonly-used Model Context Protocol servers. The "添加"
 * action fills the MCP draft with the command/args template and leaves the
 * secret env vars blank for the user to fill in.
 */

export type McpCatalogEnvVar = {
  key: string;
  label: string;
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
};

export type McpCatalogEntry = {
  id: string;
  name: string;
  description: string;
  category: string;
  command: string;
  args: string[];
  envSchema: McpCatalogEnvVar[];
  homepage?: string;
  tags?: string[];
  /** True when this server is remote-only (streamable-http/sse) and the stdio-only app can't run it yet. */
  remote?: boolean;
};

export type McpTemplate = {
  name: string;
  command: string;
  args: string;
  env: string;
};

export const mcpCatalog: McpCatalogEntry[] = [
  {
    id: "filesystem",
    name: "Filesystem",
    description: "读写本地文件系统，可指定允许访问的目录范围。",
    category: "文件系统",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/allow"],
    envSchema: [],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
    tags: ["file", "read", "write"]
  },
  {
    id: "github",
    name: "GitHub",
    description: "操作仓库、Issue、PR、代码搜索等 GitHub API 能力。",
    category: "开发工具",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-github"],
    envSchema: [
      { key: "GITHUB_PERSONAL_ACCESS_TOKEN", label: "GitHub Token", secret: true, required: true, placeholder: "ghp_xxx" }
    ],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/github",
    tags: ["git", "repo", "issue"]
  },
  {
    id: "gitlab",
    name: "GitLab",
    description: "访问 GitLab 项目、Issue、合并请求与流水线。",
    category: "开发工具",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-gitlab"],
    envSchema: [
      { key: "GITLAB_PERSONAL_ACCESS_TOKEN", label: "GitLab Token", secret: true, required: true, placeholder: "glpat-xxx" }
    ],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/gitlab",
    tags: ["git", "repo"]
  },
  {
    id: "postgres",
    name: "PostgreSQL",
    description: "连接 Postgres 数据库，执行只读查询与 schema 探查。",
    category: "数据库",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-postgres", "postgresql://user:pass@localhost:5432/db"],
    envSchema: [],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/postgres",
    tags: ["sql", "database"]
  },
  {
    id: "sqlite",
    name: "SQLite",
    description: "查询本地 SQLite 数据库文件。",
    category: "数据库",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-sqlite", "--db-path", "/path/to/db.sqlite"],
    envSchema: [],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/sqlite",
    tags: ["sql", "database"]
  },
  {
    id: "puppeteer",
    name: "Puppeteer",
    description: "通过无头浏览器自动化网页操作与截图。",
    category: "浏览器",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-puppeteer"],
    envSchema: [],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/puppeteer",
    tags: ["browser", "scrape"]
  },
  {
    id: "playwright",
    name: "Playwright",
    description: "使用 Playwright 驱动 Chromium 进行网页交互与测试。",
    category: "浏览器",
    command: "npx",
    args: ["-y", "@playwright/mcp@latest", "--headed"],
    envSchema: [],
    homepage: "https://github.com/microsoft/playwright-mcp",
    tags: ["browser", "test"]
  },
  {
    id: "brave-search",
    name: "Brave Search",
    description: "通过 Brave 搜索 API 进行网页与本地搜索。",
    category: "搜索",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-brave-search"],
    envSchema: [
      { key: "BRAVE_API_KEY", label: "Brave API Key", secret: true, required: true, placeholder: "BSAxxxx" }
    ],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/brave-search",
    tags: ["search", "web"]
  },
  {
    id: "fetch",
    name: "Fetch",
    description: "抓取网页/URL 内容并转换为大模型易读的格式。",
    category: "网络",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-fetch"],
    envSchema: [],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/fetch",
    tags: ["web", "http"]
  },
  {
    id: "slack",
    name: "Slack",
    description: "读取频道消息、发送消息、管理 Slack 工作区。",
    category: "通讯",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-slack"],
    envSchema: [
      { key: "SLACK_BOT_TOKEN", label: "Bot Token", secret: true, required: true, placeholder: "xoxb-xxx" },
      { key: "SLACK_TEAM_ID", label: "Team ID", secret: false, required: true, placeholder: "T0xxx" }
    ],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/slack",
    tags: ["chat", "team"]
  },
  {
    id: "notion",
    name: "Notion",
    description: "读写 Notion 页面与数据库（需配置 OpenAPI 头）。",
    category: "生产力",
    command: "npx",
    args: ["-y", "@notionhq/notion-mcp-server"],
    envSchema: [
      { key: "OPENAPI_MCP_HEADERS", label: "OpenAPI Headers (JSON)", secret: true, required: true, placeholder: '{"Authorization":"Bearer ntn_xxx","Notion-Version":"2022-06-28"}' }
    ],
    homepage: "https://github.com/makenotion/notion-mcp-server",
    tags: ["docs", "notes"]
  },
  {
    id: "google-drive",
    name: "Google Drive",
    description: "访问 Google Drive 文件与目录（需 OAuth 凭据）。",
    category: "云存储",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-gdrive"],
    envSchema: [
      { key: "GDRIVE_CREDENTIALS_PATH", label: "Credentials 路径", secret: false, required: true, placeholder: "/path/to/credentials.json" }
    ],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/gdrive",
    tags: ["cloud", "docs"]
  },
  {
    id: "google-maps",
    name: "Google Maps",
    description: "地理编码、路线规划、地点搜索等地图能力。",
    category: "地图",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-google-maps"],
    envSchema: [
      { key: "GOOGLE_MAPS_API_KEY", label: "Maps API Key", secret: true, required: true, placeholder: "AIzaxxx" }
    ],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/google-maps",
    tags: ["map", "geo"]
  },
  {
    id: "memory",
    name: "Memory",
    description: "基于知识图谱的持久化记忆存储，跨会话保留上下文。",
    category: "推理",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-memory"],
    envSchema: [],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/memory",
    tags: ["memory", "context"]
  },
  {
    id: "sequential-thinking",
    name: "Sequential Thinking",
    description: "提供结构化、分步的推理框架辅助复杂问题拆解。",
    category: "推理",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-sequential-thinking"],
    envSchema: [],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking",
    tags: ["reasoning", "plan"]
  },
  {
    id: "time",
    name: "Time",
    description: "获取当前时间、时区转换与时间计算。",
    category: "工具",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-time"],
    envSchema: [],
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/time",
    tags: ["time", "tz"]
  }
];

export const mcpCategories: string[] = Array.from(
  new Set(mcpCatalog.map((entry) => entry.category))
).sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));

export function buildMcpTemplate(entry: McpCatalogEntry): McpTemplate {
  const env = entry.envSchema
    .map((variable) => `${variable.key}=${variable.placeholder ?? ""}`)
    .join("\n");

  return {
    name: entry.name,
    command: entry.command,
    args: entry.args.join("\n"),
    env
  };
}
