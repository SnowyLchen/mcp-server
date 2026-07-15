---
name: swagger-mcp-assistant
version: 1.0.0
description: 指导 AI 智能体使用 Swagger MCP 服务的工具链（load_swagger, search_apis, get_api_detail）来精确检索、理解并对接后端 API 接口，规避凭空臆测参数导致的编码错误。
---

# Swagger MCP Assistant Skill

## 0. Cursor MCP 接入方式

### npx + GitHub（本地 stdio，推荐）

在 `~/.cursor/mcp.json` 中配置：

```json
"swagger-helper": {
  "command": "npx",
  "args": [
    "-y",
    "github:SnowyLchen/mcp-server#path:swagger-mcp-server",
    "--url",
    "http://192.168.0.84:8081/v2/api-docs?group=legal-backend"
  ]
}
```

等价 Git 地址：`git+https://github.com/SnowyLchen/mcp-server.git#path:swagger-mcp-server`。

前提：仓库对使用方可见；npm 支持 `#path:子目录`（npm 8.13+）。`--url` 换成目标项目的 Swagger 地址；也可省略预加载，由 Agent 调用 `load_swagger`。

### 远程 SSE（共享部署）

部署机启动：

```bash
npx -y "github:SnowyLchen/mcp-server#path:swagger-mcp-server" --sse
```

客户端配置（预加载参数名为 `defaultUrl`）：

```json
"swagger-helper": {
  "url": "http://<部署机>:3000/sse?defaultUrl=<swagger地址>"
}
```

---

## 1. 角色定位与触发场景
当任务涉及以下场景时，您**必须**积极触发并使用本技能：
- **前后端联调**：编写前端请求方法、页面 API 对接时，需查阅精确的入参与出参定义。
- **后端代码审查与设计**：对照 Swagger 文档检查 Controller 层接口实现是否合规。
- **接口变更对齐**：当用户提到“接口变了”、“帮我接一下新接口”时。

---

## 2. 核心工具链使用流程 (Standard Operational Procedure)

遇到需要理解接口定义的任务，请严格执行以下四步法，不要凭空猜测字段名和参数结构：

```mermaid
graph TD
    A[Step 1: 询问用户获取 Swagger 地址] --> B[Step 2: 载入文档 load_swagger]
    B --> C[Step 3: 检索定位 search_apis]
    C --> D[Step 4: 精读详情 get_api_detail]
    D --> E[编写代码/解决任务]
```

### 第一步：询问用户获取 Swagger 地址
- **动作**：在开始任何与接口相关的编码或查询之前，您**必须首先向用户发起提问，索取本项目的 Swagger 接口地址（如 HTTP URL）或本地 Swagger 配置文件路径（如 JSON/YAML）**。
- **注意**：只有当您能够确认当前会话已经加载过，或者服务已经成功启动了预加载，才可免去询问。

### 第二步：初始化与载入文档 (`load_swagger`)
- **动作**：获取用户提供的地址后，调用 `load_swagger` 载入文档。
- **参数说明**：
  - `pathOrUrl`：用户提供的本地 JSON/YAML 文件绝对路径，或 Swagger JSON 的网络接口 URL。

### 第三步：模糊检索与匹配路由 (`search_apis`)
- **动作**：当需要找某个功能的接口，但不知道具体 URL 时，调用 `search_apis` 传入 `query` 或 `tag` 进行过滤。
- **搜索策略**：
  - 路径匹配：比如查找用户相关接口，可以输入 `query: "user"`.
  - 功能匹配：可以输入中文功能描述关键字，如 `query: "登录"`，解析器会自动在 `summary` 和 `description` 中匹配。

### 第四步：精确解构接口 Schema 详情 (`get_api_detail`)
- **动作**：获取了具体 URL 路径（例如 `/api/v1/user/login`）和 HTTP 方法（如 `POST`）后，**必须**调用 `get_api_detail` 获取完整的实体定义。
- **数据解读规则**：
  - **路径参数 (path)** 与 **查询参数 (query)**：查看 `parameters` 数组，注意字段的 `required`（是否必填）和数据类型。
  - **请求体 (RequestBody)**：精读 `requestBody` 节点，特别注意对象属性中嵌套的引用定义。
  - **响应体 (ResponseBody)**：查看成功响应（通常是 200 或 201）中的数据 Schema。
  - **循环引用安全防护**：如果返回的数据中包含 `"$refCycle": "#/components/schemas/XXX"`，说明该字段存在自引用（如上下级关系树），在生成前端代码或 TypeScript 类型定义时，注意做扁平化处理或防止无限嵌套递归。

---

## 3. 编码规范约束 (Rules for Coding)
- **严禁臆测字段**：严禁猜测接口字段名。必须根据 `get_api_detail` 返回的真实 Schema 编写前端的 `interface` 或请求参数对象。
- **错误兼容防御**：编写网络请求代码时，根据 Schema 中字段的 `required` 属性做好空值兜底防护（如使用 `response.data?.name ?? ""`）。
- **统一响应格式**：在封装请求函数时，对接 Swagger 定义的标准返回对象格式（如含有 `code`, `message`, `data` 等包裹层）。
