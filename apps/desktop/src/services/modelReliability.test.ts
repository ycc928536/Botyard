import {expect,it,vi} from "vitest";
import {defaultRunSettings} from "../constants";
import type {AgentSubmitRequest,AgentEvent} from "./agentClient";
import {modelFailure, probeModel, withBackup, retryConnection} from "./modelReliability";
import {deleteProfile, duplicateProfile, editProfile} from "../components/settings/shared";

const glm={id:"glm",name:"GLM",model:"glm-5.3",baseUrl:"https://open.bigmodel.cn/api/anthropic",apiKey:"key-one",fallbackModel:"",failoverId:"deep"};
const deep={id:"deep",name:"DeepSeek",model:"deepseek-flash",baseUrl:"https://api.deepseek.com/anthropic",apiKey:"key-two",fallbackModel:"",failoverId:"glm"};
const settings={...defaultRunSettings,activeModelProfileId:"glm",modelProfiles:[glm,deep]};
const input:AgentSubmitRequest={threadId:"chat",prompt:"分析",model:glm.model,apiKey:glm.apiKey,baseUrl:glm.baseUrl,sessionId:"old",permissionMode:"plan",tools:[],maxBudgetUsd:2};
const rejected:AgentEvent={type:"result",subtype:"error_api",result:"API Error: Request rejected (429) · [1113][余额不足或无可用资源包,请充值。]"};
const ok:AgentEvent={type:"result",subtype:"success",result:"OK"};
async function drain(stream:AsyncIterable<AgentEvent>){
  const events=[];
  for await (const event of stream) events.push(event);
  return events;
}
it("tries the selected profile once before work, without credentials, session or errors crossing providers",async()=>{
  const notify=vi.fn();
  const submit=vi.fn(async function*(r:AgentSubmitRequest){
    yield {type:"session_start",sessionId:r.model!} as const;
    yield r.model===glm.model?rejected:ok;
  });
  const client=withBackup({submit},settings,undefined,()=>false,notify,"有关背景");
  const events=await drain(client.submit(input));
  expect(submit).toHaveBeenCalledTimes(2);
  expect(submit.mock.calls[0][0]).toMatchObject({fastFail:true,apiKey:"key-one"});
  const retry=submit.mock.calls[1][0];
  expect(retry).toMatchObject({apiKey:"key-two",model:deep.model,baseUrl:deep.baseUrl,permissionMode:"plan",tools:[],maxBudgetUsd:2});
  expect(retry.prompt).toContain("有关背景");
  expect(JSON.stringify(retry)).not.toMatch(/key-one|old|余额不足/);
  expect(JSON.stringify(events)).not.toMatch(/1113|deepseek-flash/);
  expect(events.at(-1)).toEqual(ok);
  expect(notify).toHaveBeenCalledWith(deep,expect.stringContaining("余额不足"));
});
it.each<AgentEvent>([
  {type:"text_delta",text:"输出"},
  {type:"tool_start",name:"Edit",toolUseId:"t"},
  {type:"approval_request",toolName:"Bash",approvalId:"a",input:{}},
  {type:"sdk_message",messageType:"background_task",payload:{}}
])("does not replay after $type",async event=>{
  const submit=vi.fn(async function*(){yield event;yield rejected;});
  const client=withBackup({submit},settings,undefined,()=>false,vi.fn());
  expect(await drain(client.submit(input))).toEqual([event,rejected]);
  expect(submit).toHaveBeenCalledTimes(1);
});
it("does not chain, retry cancelled turns, or borrow a key",async()=>{
  const submit=vi.fn(async function*(){yield rejected;});
  for(const [cancel,profiles,n] of [[false,[glm,deep],2],[true,[glm,deep],1],[false,[glm,{...deep,apiKey:""}],1],[false,[{...glm,failoverId:undefined},deep],1]] as const){
    submit.mockClear();
    const client=withBackup({submit},{...settings,modelProfiles:[...profiles]},undefined,()=>cancel,vi.fn());
    await drain(client.submit(input));
    expect(submit).toHaveBeenCalledTimes(n);
  }
});
it("respects a member's own routing and surfaces the last failure",async()=>{
  const submit=vi.fn(async function*(r:AgentSubmitRequest){yield {type:"error",message:r.model===deep.model?"HTTP 503":"bad request"} as const;});
  const client=withBackup({submit},settings,"deep",()=>false,vi.fn());
  const events=await drain(client.submit({...input,model:deep.model,baseUrl:deep.baseUrl,apiKey:deep.apiKey}));
  expect(submit.mock.calls[1][0].model).toBe(glm.model);
  expect(events.at(-1)).toMatchObject({message:"bad request"});
});
it("never switches for local validation, permissions, context, TLS or ordinary text",()=>{
  for(const reason of ["Bash permission denied","context length exceeded","certificate error","command exited with status 1","执行了 429 次","SDK session not found"]) expect(modelFailure(reason)).toBeUndefined();
  expect(modelFailure("API Error: 400 模型配置不存在: glm-5.3")).toContain("模型");
  expect(modelFailure("Not logged in · Please run /login")).toContain("认证");
  expect(modelFailure("Claude Agent SDK sidecar 已启动，但 20 秒内没有收到任何事件。")).toContain("超时");
});
it("clears a backup when removed or retargeted, and does not opt copies in",()=>{
  expect(deleteProfile(settings,"deep").modelProfiles[0].failoverId).toBeUndefined();
  expect(duplicateProfile(settings,"glm","copy").modelProfiles.at(-1)?.failoverId).toBeUndefined();
  expect(editProfile(settings,{...deep,baseUrl:"https://other.test"},"deep").modelProfiles[0].failoverId).toBeUndefined();
});
it("tests only a fixed project-free request without falling back, and never echoes provider secrets",async()=>{
  const submit=vi.fn(async function*(r:AgentSubmitRequest){yield {type:"error",message:"HTTP 401 "+r.apiKey} as const;});
  const result=await probeModel({submit},glm,"probe");
  expect(result.ok).toBe(false);
  expect(result.text).toContain("认证");
  expect(result.text).not.toContain("key-one");
  expect(submit.mock.calls[0][0]).toMatchObject({threadId:"probe",tools:[],maxTurns:1,mcpServers:{},model:glm.model,apiKey:glm.apiKey});
  expect(submit.mock.calls[0][0].cwd).toBeUndefined();
  expect(submit.mock.calls[0][0].fallbackModel).toBeUndefined();
});
it("reports a successful probe only on the expected short reply and stops a timed-out probe",async()=>{
  expect((await probeModel({async *submit(){yield ok;}},glm,"probe")).ok).toBe(true);
  expect((await probeModel({async *submit(){yield {...ok,result:"Not logged in"};}},glm,"probe")).ok).toBe(false);
  const cancel=vi.fn(async()=>{});
  vi.useFakeTimers();
  try {
    const result=probeModel({cancel,async *submit(){await new Promise(()=>{});}},glm,"probe");
    await vi.advanceTimersByTimeAsync(20000);
    expect((await result).text).toContain("超时");
    expect(cancel).toHaveBeenCalledWith("probe");
  } finally {vi.useRealTimers();}
});
it("still switches to the backup after a notice the app raised itself",async()=>{
  const submit=vi.fn(async function*(r:AgentSubmitRequest){
    yield {type:"sdk_message",messageType:"skills_warning",payload:{message:"技能没有加载"}} as const;
    yield r.model===glm.model?rejected:ok;
  });
  const client=withBackup({submit},settings,undefined,()=>false,vi.fn());
  await drain(client.submit(input));
  expect(submit).toHaveBeenCalledTimes(2);
});

it("retries a transient failure once before any work",async()=>{
  vi.useFakeTimers();
  try {
    let attempts=0;
    const submit=async function*(){ if (++attempts===1) throw Error("ECONNRESET"); yield ok; };
    const timer=vi.fn();
    const result=drain(retryConnection({submit},()=>false,timer).submit(input));
    await vi.advanceTimersByTimeAsync(3000);
    expect(await result).toEqual([ok]);
    expect(attempts).toBe(2);
    expect(timer).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});
it("never replays a started edit",async()=>{
  const submit=vi.fn(async function*(){
    yield {type:"tool_start",name:"Edit",toolUseId:"edit"} as const;
    throw Error("ECONNRESET");
  });
  await expect(drain(retryConnection({submit},()=>false,vi.fn()).submit(input))).rejects.toThrow("ECONNRESET");
  expect(submit).toHaveBeenCalledTimes(1);
});

it("only reports web calls verified by a matching tool result",async()=>{
  const {checkCapabilities}=await import("./capabilityProbe");
  const bot={id:"b",name:"研究员",instructions:"私有指令",memory:"私有记忆"};
  const submit=vi.fn(async function*(request:AgentSubmitRequest){
    yield {type:"tool_start",name:"WebFetch",toolUseId:"f"} as const;
    yield {type:"tool_stop",toolUseId:"f",content:"Example Domain"} as const;
    yield ok;
  });
  const result=await checkCapabilities({submit},bot,settings,"probe",["WebSearch","WebFetch"]);
  expect(result).toContain("搜索 未验证");
  expect(result).toContain("网页读取 调用成功");
  const request=submit.mock.calls[0][0];
  expect(request).toMatchObject({tools:[],settingSources:[],mcpServers:{},persistSession:false});
  expect(request.prompt).not.toContain("私有");
});
