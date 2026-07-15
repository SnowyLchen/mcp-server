import * as fs from "fs/promises";
import * as path from "path";
import yaml from "js-yaml";
export class SwaggerParser {
    // 缓存解析后的原始 Spec 对象
    spec = null;
    /**
     * 加载并解析 Swagger/OpenAPI 文档（支持本地文件路径与远程 HTTP URL）
     */
    async load(pathOrUrl) {
        let content = "";
        // 区分远程接口与本地文件
        if (pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")) {
            const response = await fetch(pathOrUrl);
            if (!response.ok) {
                throw new Error(`拉取远程 Swagger 文档失败，HTTP 状态码: ${response.status}`);
            }
            content = await response.text();
        }
        else {
            const resolvedPath = path.resolve(pathOrUrl);
            content = await fs.readFile(resolvedPath, "utf-8");
        }
        // 兼容 JSON 和 YAML 格式解析
        try {
            if (content.trim().startsWith("{")) {
                this.spec = JSON.parse(content);
            }
            else {
                this.spec = yaml.load(content);
            }
        }
        catch (parseError) {
            throw new Error(`解析文档内容格式失败: ${parseError?.message}`);
        }
        if (!this.spec || typeof this.spec !== "object") {
            throw new Error("无效的 Swagger 文档：解析结构为空");
        }
        const title = this.spec.info?.title || "未命名 API";
        const version = this.spec.info?.version || "1.0.0";
        const count = this.getEndpointCount();
        return { title, version, count };
    }
    /**
     * 统计端点方法总数
     */
    getEndpointCount() {
        if (!this.spec?.paths)
            return 0;
        let count = 0;
        const httpMethods = ["get", "post", "put", "delete", "patch", "options", "head"];
        for (const pathKey of Object.keys(this.spec.paths)) {
            const pathItem = this.spec.paths[pathKey];
            if (pathItem && typeof pathItem === "object") {
                for (const method of httpMethods) {
                    if (pathItem[method])
                        count++;
                }
            }
        }
        return count;
    }
    /**
     * 按关键字与标签过滤检索接口
     */
    searchEndpoints(query, tag) {
        if (!this.spec?.paths)
            return [];
        const results = [];
        const normalizedQuery = query?.toLowerCase().trim();
        const normalizedTag = tag?.toLowerCase().trim();
        const httpMethods = ["get", "post", "put", "delete", "patch", "options", "head"];
        for (const pathKey of Object.keys(this.spec.paths)) {
            const pathItem = this.spec.paths[pathKey];
            if (!pathItem || typeof pathItem !== "object")
                continue;
            for (const method of httpMethods) {
                const operation = pathItem[method];
                if (!operation || typeof operation !== "object")
                    continue;
                const summary = operation.summary || "";
                const description = operation.description || "";
                const tags = operation.tags || [];
                // 标签过滤条件拦截
                if (normalizedTag && !tags.some((t) => t.toLowerCase() === normalizedTag)) {
                    continue;
                }
                // 模糊搜索条件过滤
                if (normalizedQuery) {
                    const matchPath = pathKey.toLowerCase().includes(normalizedQuery);
                    const matchSummary = summary.toLowerCase().includes(normalizedQuery);
                    const matchDesc = description.toLowerCase().includes(normalizedQuery);
                    if (!matchPath && !matchSummary && !matchDesc) {
                        continue;
                    }
                }
                results.push({
                    method: method.toUpperCase(),
                    path: pathKey,
                    summary,
                    description,
                    tags,
                });
            }
        }
        return results;
    }
    /**
     * 获取特定接口的详细 Schema 定义
     */
    getEndpointDetails(pathKey, method) {
        if (!this.spec) {
            throw new Error("请先调用 load_swagger 加载 Swagger 文档");
        }
        if (!this.spec.paths) {
            throw new Error("Swagger 文档结构中缺失 paths 节点");
        }
        const pathItem = this.spec.paths[pathKey];
        if (!pathItem) {
            throw new Error(`找不到接口路径: ${pathKey}`);
        }
        const normalizedMethod = method.toLowerCase().trim();
        const operation = pathItem[normalizedMethod];
        if (!operation) {
            throw new Error(`接口路径 ${pathKey} 不支持 ${method} 方法`);
        }
        // 拼装并递归解构 $ref 引用
        return this.resolveRefs({
            path: pathKey,
            method: method.toUpperCase(),
            summary: operation.summary,
            description: operation.description,
            tags: operation.tags,
            parameters: operation.parameters || [],
            requestBody: operation.requestBody,
            responses: operation.responses,
        });
    }
    /**
     * 递归解构 $ref 引用关系，带有循环引用环保护
     */
    resolveRefs(obj, visited = new Set()) {
        if (obj === null || typeof obj !== "object") {
            return obj;
        }
        if (Array.isArray(obj)) {
            return obj.map((item) => this.resolveRefs(item, visited));
        }
        // 处理引用的解构
        if (obj.$ref && typeof obj.$ref === "string") {
            const ref = obj.$ref;
            if (visited.has(ref)) {
                // 发现循环引用环，中断递归以防栈溢出
                return { $refCycle: ref };
            }
            const newVisited = new Set(visited);
            newVisited.add(ref);
            const resolved = this.resolveRefString(ref);
            const { $ref, ...rest } = obj;
            return this.resolveRefs({ ...resolved, ...rest }, newVisited);
        }
        const result = {};
        for (const key of Object.keys(obj)) {
            result[key] = this.resolveRefs(obj[key], visited);
        }
        return result;
    }
    /**
     * 从当前 Spec 文档中检索内部引用地址路径
     */
    resolveRefString(ref) {
        if (!ref.startsWith("#/")) {
            return { $unresolvedRef: ref };
        }
        const parts = ref.substring(2).split("/");
        let current = this.spec;
        for (const part of parts) {
            if (current && typeof current === "object" && part in current) {
                current = current[part];
            }
            else {
                return { $error: `无法解析的内部引用路径: ${ref}` };
            }
        }
        return current;
    }
}
