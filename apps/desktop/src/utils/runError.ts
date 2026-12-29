export type RunErrorDescription = { title: string; advice: string };

const HTTP_CONTEXT = /(\bhttp\b|\bstatus\s*code\b|\bstatus\b|\bapi\s*error\b|\berror_status\b)[:\s]*$/i;

/** Detects a status code only in genuine HTTP context, excluding incidental numbers like a line reference, file:line position, or unrelated count. */
function hasStatusCode(text: string, codes: number[]): boolean {
  const pattern = new RegExp(`\\b(${codes.join("|")})\\b`, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const before = text.slice(Math.max(0, match.index - 30), match.index);
    if (HTTP_CONTEXT.test(before)) return true;
  }
  return false;
}

/** Turns a raw sidecar/SDK error string into a short Chinese reason plus a next step, for display in the transcript. */
export function describeRunError(raw: string): RunErrorDescription {
  const firstLine = raw.split("\n")[0] ?? raw;

  if (hasStatusCode(raw, [401, 403]) || /authentication_failed|\b401 Unauthorized\b|\b403 Forbidden\b|invalid api key|please run \/login/i.test(raw)) {
    return { title: "模型认证失败", advice: "请在模型设置里核对 API Key 与服务地址，必要时重新登录。" };
  }
  if (hasStatusCode(raw, [402]) || /billing_error/i.test(raw)) {
    return { title: "余额不足", advice: "请为账户充值或检查套餐额度，也可以切换到其他模型配置。" };
  }
  if (/model_not_found/i.test(raw)) {
    return { title: "模型不可用", advice: "请在模型设置里核对模型 ID，确认当前账户可以使用它。" };
  }
  if (hasStatusCode(raw, [429]) || /rate_limit|\b429 Too Many Requests\b/i.test(raw)) {
    return { title: "请求过于频繁或额度不足", advice: "请稍后重试，或检查账户的速率限制与额度。" };
  }
  if (hasStatusCode(raw, [529]) || /overloaded/i.test(raw)) {
    return { title: "模型服务繁忙", advice: "模型服务当前负载较高，请稍后重试。" };
  }
  if (hasStatusCode(raw, [500, 502, 503, 504]) || /\bserver_error\b/i.test(raw)) {
    return { title: "模型服务暂时不可用", advice: "服务端出错或连接中断，请稍后重试；持续失败时检查服务地址。" };
  }
  if (hasStatusCode(raw, [408]) || /exceeded total timeout|has been idle for|ETIMEDOUT/i.test(raw)) {
    return { title: "运行超时", advice: "任务运行时间过长或长时间无响应，请检查网络状况或拆分任务后重试。" };
  }
  if (/ECONNREFUSED|ENOTFOUND|fetch failed/i.test(raw)) {
    return { title: "无法连接模型服务", advice: "请检查网络连接，以及模型服务地址是否可达。" };
  }
  if (/not a git repository/i.test(raw)) {
    return {
      title: "当前目录不是 Git 仓库",
      advice: "该目录缺少 .git，不影响继续对话；如需追踪文件改动或使用隔离工作树，可先在终端执行 git init。"
    };
  }
  if (/配置的 JSON 无效/.test(raw)) {
    return { title: "配置中的 JSON 无效", advice: firstLine };
  }
  if (/Expected property name|Unexpected token[\s\S]*?JSON/i.test(raw)) {
    return { title: "配置中的 JSON 无效", advice: "请检查相关设置里的 JSON 格式是否正确。" };
  }
  return { title: "运行失败", advice: firstLine };
}
