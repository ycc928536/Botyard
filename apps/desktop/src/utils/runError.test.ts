import { describe, expect, it } from "vitest";
import { describeRunError } from "./runError";

describe("describeRunError", () => {
  it("recognizes a 401/403 authentication failure", () => {
    expect(describeRunError("authentication_failed · 模型认证失败").title).toBe("模型认证失败");
    expect(describeRunError("HTTP 401 · 模型服务拒绝请求").title).toBe("模型认证失败");
    expect(describeRunError("HTTP 403 · 模型服务拒绝请求").title).toBe("模型认证失败");
  });

  it("recognizes a 429 rate limit failure", () => {
    expect(describeRunError("rate_limit · 服务限流或额度不足").title).toBe("请求过于频繁或额度不足");
    expect(describeRunError("HTTP 429 · 模型服务拒绝请求").title).toBe("请求过于频繁或额度不足");
  });

  it("recognizes a 529 overloaded failure", () => {
    expect(describeRunError("overloaded · 服务暂不可用").title).toBe("模型服务繁忙");
    expect(describeRunError("HTTP 529 · 模型服务拒绝请求").title).toBe("模型服务繁忙");
  });

  it("recognizes the sidecar's own timeout errors", () => {
    expect(describeRunError("Agent turn exceeded total timeout of 600s").title).toBe("运行超时");
    expect(describeRunError("Agent turn has been idle for 120s; terminating to prevent hang").title).toBe("运行超时");
    expect(describeRunError("connect ETIMEDOUT 1.2.3.4:443").title).toBe("运行超时");
  });

  it("recognizes network failures", () => {
    expect(describeRunError("connect ECONNREFUSED 127.0.0.1:443").title).toBe("无法连接模型服务");
    expect(describeRunError("getaddrinfo ENOTFOUND api.anthropic.com").title).toBe("无法连接模型服务");
    expect(describeRunError("TypeError: fetch failed").title).toBe("无法连接模型服务");
  });

  it("recognizes invalid JSON configuration errors", () => {
    expect(describeRunError("Expected property name or '}' in JSON at position 1").title).toBe("配置中的 JSON 无效");
    expect(describeRunError("Unexpected token } in JSON at position 5").title).toBe("配置中的 JSON 无效");
  });

  it("falls back to a generic failure with the first line as advice", () => {
    const result = describeRunError("sidecar unavailable\nmore detail on line 2");
    expect(result.title).toBe("运行失败");
    expect(result.advice).toBe("sidecar unavailable");
  });

  it("does not misread plain numbers or line references as status codes", () => {
    expect(describeRunError("error code 4290 occurred").title).toBe("运行失败");
    expect(describeRunError("SyntaxError at line 401").title).toBe("运行失败");
  });

  it("does not misread a number inside a stack trace or file reference as a status code", () => {
    expect(describeRunError("at run (app.js:401:12) boom").title).toBe("运行失败");
  });

  it("does not misread a plain count as a rate-limit status code", () => {
    expect(describeRunError("processed 429 files then crashed").title).toBe("运行失败");
  });

  it.each([
    ["401 Unauthorized", "模型认证失败"],
    ["Invalid API key · Please run /login", "模型认证失败"],
    ["429 Too Many Requests", "请求过于频繁或额度不足"],
    ["HTTP 500 · 模型服务拒绝请求", "模型服务暂时不可用"],
    ["HTTP 502 · 模型服务拒绝请求", "模型服务暂时不可用"],
    ["server_error · 模型服务连接失败", "模型服务暂时不可用"],
    ["HTTP 408 · 模型服务拒绝请求", "运行超时"],
    ["HTTP 402 · 模型服务拒绝请求", "余额不足"],
    ["billing_error · 余额不足或无可用额度", "余额不足"],
    ["model_not_found · 模型 ID 不可用", "模型不可用"]
  ])("recognizes %s", (raw, title) => {
    const result = describeRunError(raw);
    expect(result.title).toBe(title);
    expect(result.advice).not.toBe(raw);
  });
});
