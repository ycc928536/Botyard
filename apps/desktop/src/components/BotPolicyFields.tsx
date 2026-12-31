import type { Bot } from "../utils/bots";
import type { BotPolicy } from "../utils/botPolicy";
import type { RunSettings } from "../types/app";
import { activeModelProfile } from "../utils/misc";
import { profileModels } from "./settings/shared";

export function BotPolicyFields({bot,settings,update}: {bot:Bot;settings:RunSettings;update:(bot:Bot)=>void}) {
  const p = bot.policy ?? {};
  const patch = (delta:Partial<BotPolicy>) => update({...bot,policy:{...p,...delta}});
  const cli = p.runtime === "codex" && !bot.noTools;
  const servers = settings.mcpServers.filter(s=>s.enabled);
  return <div className="bot-policy">
    <label>运行方式<select disabled={bot.noTools} value={bot.noTools?"sdk":p.runtime || ""}
      onChange={e => patch({runtime:e.target.value as BotPolicy["runtime"] || undefined, effort:undefined,
        profileId:undefined, usd:undefined, servers:undefined, access:undefined})}>
      <option value="">跟随会话</option><option value="sdk">Claude SDK</option><option value="codex">Codex CLI</option>
    </select></label>
    {cli ? <><label>Codex 模型<input value={p.codexModel ?? ""} placeholder="跟随 CLI" onChange={e=>patch({codexModel:e.target.value})}/></label>
      <small>需要关联项目。使用 CLI 登录凭证，不加载 SDK 的 MCP 和美元预算。</small></> : <>
      <label>供应商与密钥<select value={p.profileId || ""} onChange={e=>patch({profileId:e.target.value || undefined,runtime:"sdk"})}>
        <option value="">跟随当前模型配置</option>
        {settings.modelProfiles.map(item=><option key={item.id} value={item.id}>{item.name} · {item.model || "默认"} · {item.apiKey?"已填密钥":"未填密钥"}</option>)}
      </select></label>
      <small>在模型管理中为不同密钥新建配置。绑定配置后使用 Claude SDK。</small>
      <label>SDK 模型 ID<input list={"bot-models-" + bot.id} placeholder="沿用配置中的模型" value={bot.sdkModel ?? ""} onChange={e=>update({...bot,sdkModel:e.target.value})}/>
        <datalist id={"bot-models-" + bot.id}>
          {profileModels(settings.modelProfiles.find(item=>item.id===p.profileId) ?? activeModelProfile(settings)).map(id=><option key={id} value={id}/>)}
        </datalist></label>
      <label>每次 SDK 调用预算（美元）<input type="number" min="0.001" step="any" placeholder="沿用工作台" value={p.usd ?? ""}
        onChange={e=>patch({usd:e.target.valueAsNumber || undefined, runtime:"sdk"})}/></label>
      {!bot.noTools && <><label className="bot-check"><input type="checkbox" checked={!!p.servers}
        onChange={e=>patch({servers:e.target.checked ? [] : undefined, runtime:"sdk"})}/>仅启用选中的外部 MCP</label>
        {p.servers && (servers.length ? servers.map(server=><label className="bot-check" key={server.id}>
          <input type="checkbox" checked={p.servers!.includes(server.id)} onChange={e=>patch({servers:e.target.checked ? [...p.servers!,server.id] : p.servers!.filter(id=>id!==server.id)})}/>{server.name}
        </label>) : <small>暂无已启用的外部 MCP。</small>)}</>}
    </>}
    <label>推理强度<select value={p.effort || ""} onChange={e=>patch({effort:e.target.value as BotPolicy["effort"] || undefined})}>
      <option value="">跟随会话</option>{["low","medium","high",...(cli?["xhigh"]:p.runtime==="sdk"?["max"]:[])].map(x=><option key={x}>{x}</option>)}
    </select></label>
    {!bot.noTools && <label>操作权限<select value={p.access || ""} onChange={e=>patch({access:e.target.value as BotPolicy["access"] || undefined})}>
      <option value="">跟随会话</option><option value="plan">只读</option>
      {p.runtime==="sdk" && <><option value="default">标准审批</option><option value="acceptEdits">自动接受编辑</option></>}
    </select></label>}
    <label>每次输入上限（字符）<input type="number" min="1" placeholder="不限" value={p.inputLimit ?? ""} onChange={e=>patch({inputLimit:e.target.valueAsNumber || undefined})}/></label>
    <small>统计应用发送的提示词与历史，超限停止。工具输出和模型内部上下文不计入。</small>
    <label className="bot-check"><input type="checkbox" checked={!!p.learn} onChange={e=>patch({learn:e.target.checked})}/>自动记录偏好、项目约定及排错经验</label>
    {p.learn && <small>每轮最多三条。偏好跨项目复用，自动提取的项目经验仅在同路径下加入提示。可在长期记忆中删除或撤销。</small>}
    <label className="bot-check"><input type="checkbox" checked={!!bot.noTools} onChange={e=>update({...bot,noTools:e.target.checked,policy:{...p,runtime:"sdk",effort:undefined,publicWeb:undefined}})}/>{p.publicWeb ? "隔离对话" : "仅对话"}（Claude SDK，禁用项目工具和 MCP）</label>
    {bot.noTools && <label className="bot-check"><input type="checkbox" checked={!!p.publicWeb}
      onChange={e => patch({publicWeb: e.target.checked})}/>允许搜索和读取公开网页（查询词会发送至外部服务）</label>}
  </div>;
}
