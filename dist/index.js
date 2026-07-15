#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import express from "express";
import cors from "cors";
import { z } from "zod";
import { SwaggerParser } from "./parser.js";
function hasFlag(flag) {
    return process.argv.includes(flag);
}
// 支持环境变量、--url、以及末尾裸地址
function getDefaultUrl() {
    if (process.env.DEFAULT_SWAGGER_URL) {
        return process.env.DEFAULT_SWAGGER_URL;
    }
    const args = process.argv.slice(2);
    const urlIdx = args.indexOf("--url");
    if (urlIdx !== -1 && urlIdx + 1 < args.length) {
        return args[urlIdx + 1];
    }
    // 跳过 --sse 等开关，避免被当成 Swagger 地址
    if (args.length > 0) {
        const lastArg = args[args.length - 1];
        if (!lastArg.startsWith("-")) {
            return lastArg;
        }
    }
    return undefined;
}
// 每连接独立 Parser，避免多会话互相覆盖文档缓存
function createMcpSession(overrideUrl) {
    const server = new McpServer({
        name: "swagger-mcp-server",
        version: "1.0.0",
    });
    const connectionParser = new SwaggerParser();
    const defaultUrl = overrideUrl || getDefaultUrl();
    if (defaultUrl) {
        connectionParser.load(defaultUrl).catch((e) => {
            console.error(`[Preload Failed] Unable to load default swagger: ${e.message}`);
        });
    }
    server.tool("load_swagger", "读取并解析 Swagger/OpenAPI 文档（支持本地文件路径和 HTTP/HTTPS URL）", {
        pathOrUrl: z.string().describe("本地 JSON/YAML 文件绝对路径或 Swagger JSON 的网络接口 URL"),
    }, async ({ pathOrUrl }) => {
        try {
            const info = await connectionParser.load(pathOrUrl);
            return {
                content: [
                    {
                        type: "text",
                        text: `✅ 加载成功！\n- API 标题: ${info.title}\n- 版本: ${info.version}\n- 接口数量: ${info.count} 个`,
                    },
                ],
            };
        }
        catch (error) {
            return {
                isError: true,
                content: [
                    {
                        type: "text",
                        text: `❌ 加载失败: ${error?.message || "未知错误"}`,
                    },
                ],
            };
        }
    });
    server.tool("search_apis", "通过路径关键字或标签检索 API 列表", {
        query: z.string().optional().describe("路径、描述或概要的模糊检索关键字"),
        tag: z.string().optional().describe("API 标签过滤条件"),
    }, async ({ query, tag }) => {
        try {
            const results = connectionParser.searchEndpoints(query, tag);
            if (results.length === 0) {
                return {
                    content: [
                        {
                            type: "text",
                            text: "⚠️ 未找到匹配的接口。请检查搜索条件或确认是否已加载 Swagger 文档。",
                        },
                    ],
                };
            }
            const formattedList = results
                .map((item, idx) => `${idx + 1}. [${item.method}] ${item.path}\n   - 概要: ${item.summary || "无"}\n   - 标签: [${item.tags?.join(", ") || ""}]`)
                .join("\n\n");
            return {
                content: [
                    {
                        type: "text",
                        text: `🔍 检索到 ${results.length} 个接口:\n\n${formattedList}`,
                    },
                ],
            };
        }
        catch (error) {
            return {
                isError: true,
                content: [
                    {
                        type: "text",
                        text: `❌ 检索接口出错: ${error?.message || "未知错误"}`,
                    },
                ],
            };
        }
    });
    server.tool("get_api_detail", "获取指定路径和 HTTP 方法的 API 详细入参与出参 Schema 定义", {
        path: z.string().describe("接口请求路径 (如: /api/v1/user)"),
        method: z.string().describe("HTTP 请求方法 (如: GET, POST, PUT, DELETE)"),
    }, async ({ path, method }) => {
        try {
            const detail = connectionParser.getEndpointDetails(path, method);
            return {
                content: [
                    {
                        type: "text",
                        text: JSON.stringify(detail, null, 2),
                    },
                ],
            };
        }
        catch (error) {
            return {
                isError: true,
                content: [
                    {
                        type: "text",
                        text: `❌ 获取接口详情失败: ${error?.message || "未知错误"}`,
                    },
                ],
            };
        }
    });
    return server;
}
async function startStdio() {
    const server = createMcpSession();
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("Swagger MCP server running on stdio");
}
function startSse() {
    const app = express();
    app.use(cors());
    const sessions = {};
    app.get("/sse", async (req, res) => {
        const transport = new SSEServerTransport("/messages", res);
        const clientDefaultUrl = req.query.defaultUrl;
        console.error(`[SSE Connection] New request. SessionId: ${transport.sessionId}, defaultUrl: ${clientDefaultUrl}`);
        const serverInstance = createMcpSession(clientDefaultUrl);
        sessions[transport.sessionId] = { transport, server: serverInstance };
        res.on("close", () => {
            console.error(`[SSE Connection Closed] SessionId: ${transport.sessionId}`);
            delete sessions[transport.sessionId];
        });
        await serverInstance.connect(transport);
    });
    app.post("/messages", express.json(), async (req, res) => {
        const sessionId = req.query.sessionId;
        console.error(`[POST Message] Received. SessionId query: ${sessionId}`);
        const session = sessions[sessionId];
        if (session) {
            console.error(`[POST Message] Session found. Routing message...`);
            await session.transport.handlePostMessage(req, res, req.body);
        }
        else {
            console.error(`[POST Message] Session NOT found! SessionId query: ${sessionId}. Active sessions: ${Object.keys(sessions).join(", ")}`);
            res.status(400).send("No transport found for sessionId");
        }
    });
    const PORT = 3000;
    app.listen(PORT, "0.0.0.0", () => {
        console.error(`Swagger MCP server is running on http://0.0.0.0:${PORT}`);
    });
}
async function main() {
    if (hasFlag("--sse")) {
        startSse();
        return;
    }
    await startStdio();
}
main().catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
});
