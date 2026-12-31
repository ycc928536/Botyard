import { isHostNotice } from "@app/protocol";
import type { AgentClient, AgentEvent, AgentSubmitRequest } from "./agentClient";
import type { ModelProfile, RunSettings } from "../types/app";
import { activeModelProfile } from "../utils/misc";

type Connection = Pick<ModelProfile,"model"|"baseUrl"|"apiKey">;

export function endpointProblem(profile:Connection) {
  const base=profile.baseUrl.trim();
  if (!base) return;
  try {
    const url=new URL(base);
    if (url.username || url.password || url.search || url.hash) return "地址中不能包含凭据、查询参数或片段";
    if (url.protocol!=="https:" && !(url.protocol==="http:" && ["localhost","127.0.0.1","[::1]"].includes(url.hostname))) return "请使用 HTTPS 或本机地址";
  } catch { return "请填写有效的 API 地址"; }
  if (!profile.apiKey.trim()) return "请先填写 API Key";
  if (!profile.model.trim()) return "请先填写模型 ID";
}

export function canBackUp(profile:Connection) {
  return !!profile.baseUrl.trim() && !endpointProblem(profile);
}

// Only classify provider failures. Never pass server payloads or raw errors into a status notice.
export function modelFailure(message:string):string|undefined {
  if (/certificate|CERT_|TLS|SSL|cancelled|aborted|context (?:length|window)|permission denied|用户取消|超出.{0,8}预算/i.test(message)) return;
  if (/\[1113\]|余额不足|无可用资源包|insufficient[_ ]quota|billing_error|credit balance|payment required/i.test(message)) return "余额不足或无可用额度";
  if (/模型配置不存在|model_not_found|unknown model|model .{0,100}not found|模型不存在/i.test(message)) return "模型 ID 不可用";
  if (/认证失败|authentication_failed|invalid[_ ](?:api[_ ]?)?key|not logged in|unauthorized/i.test(message)) return "模型认证失败";
  const code=/(?:^|\bHTTP(?:\/\d(?:\.\d)?)?|API Error:|status(?: code)?|request (?:failed|rejected))\s*[:=(]?\s*(401|402|403|408|429|500|502|503|504|529)\b/i.exec(message.trim())?.[1];
  if (code==="401" || code==="403") return "模型认证或访问授权失败";
  if (code==="402") return "余额不足或无可用额度";
  if (code==="429" || /rate[_ ]limit|too many requests|请求频率/i.test(message)) return "服务限流或额度不足";
  if (code==="408" || /ETIMEDOUT|connection timed out|request timed out|连接超时|网络超时|没有收到任何事件/i.test(message)) return "模型请求超时";
  if (code || /overloaded|server_error|ECONNRESET|ENOTFOUND|ECONNREFUSED|fetch failed|unable to connect to api/i.test(message)) return "模型服务暂不可用";
}

function failure(event:AgentEvent) {
  if (event.type==="error") return modelFailure([event.message,event.code].filter(Boolean).join(" "));
  if (event.type==="result" && event.subtype.startsWith("error") && !(event.totalCostUsd && event.totalCostUsd>0))
    return modelFailure([event.result,...event.errors??[]].filter(Boolean).join(" "));
}

function backupRequest(input:AgentSubmitRequest, backup:ModelProfile, history:string):AgentSubmitRequest {
  const sdkOptions={...input.sdkOptions};
  for (const key of ["sessionId","resume","resumeSessionAt","continue","forkSession","model","fallbackModel","env"]) delete sdkOptions[key];
  return {...input, apiKey:backup.apiKey.trim(), baseUrl:backup.baseUrl.trim(), model:backup.model.trim(),
    fallbackModel:undefined,fastFail:true,sessionId:undefined,persistSession:false,continue:false,resumeSessionAt:undefined,forkSession:false,
    sdkOptions, prompt:history ? "最近会话记录（供参考）\n"+history+"\n当前任务："+input.prompt : input.prompt};
}

export function withBackup(client:AgentClient,settings:RunSettings,profileId:string|undefined,
  cancelled:()=>boolean,onSwitch:(backup:ModelProfile,reason:string)=>void,history=""):AgentClient {
  const primary=profileId ? settings.modelProfiles.find(p=>p.id===profileId) : activeModelProfile(settings);
  if (!primary?.failoverId || primary.failoverId===primary.id) return client;
  const target=settings.modelProfiles.find(p=>p.id===primary.failoverId);
  if (!target || !canBackUp(target)) return client;
  const backup=target;
  return {...client,async *submit(input) {
    let started=false;
    let reason:string|undefined;
    try {
      for await (const event of client.submit({...input,fastFail:true})) {
        if (!started && !cancelled() && (reason=failure(event))) break;
        if (event.type!=="session_start" && !(event.type==="sdk_message" && event.messageType==="rate_limit_event") && !isHostNotice(event)) started=true;
        yield event;
      }
    } catch(error) {
      if (started || cancelled() || !(reason=modelFailure(String(error)))) throw error;
    }
    if (!reason || cancelled()) return;
    onSwitch(backup,reason);
    // Never transfer a session ID between providers or follow another backup recursively.
    for await (const event of client.submit(backupRequest(input,backup,history))) {
      if (event.type!=="session_start") yield event;
    }
  }};
}

export type ProbeResult={ok:boolean;text:string};
export async function probeModel(client:AgentClient,profile:Connection,threadId:string):Promise<ProbeResult> {
  const problem=endpointProblem(profile);
  if (problem) return {ok:false,text:problem};
  const started=Date.now();
  let timer:ReturnType<typeof setTimeout>|undefined;
  const failed=(reason:string)=>({ok:false,text:modelFailure(reason) ?? "未能验证模型，请检查地址、模型 ID 和凭据"});
  async function check() {
    let text="";
    try {
      for await (const event of client.submit({
        threadId,prompt:"Reply only with OK.",maxTurns:1,tools:[],allowedTools:[],mcpServers:{},
        settingSources:[],persistSession:false,permissionMode:"plan",fastFail:true,
        apiKey:profile.apiKey.trim()||undefined,baseUrl:profile.baseUrl.trim()||undefined,model:profile.model.trim()||undefined
      })) {
        if (event.type==="text_delta") text=(text+event.text).slice(0,256);
        if (event.type==="error") return failed(event.message);
        if (event.type==="result") {
          const reply=(event.result || text).trim();
          if (event.subtype!=="success" || !reply || /^(?:API Error:|Not logged in)/i.test(reply))
            return failed([reply,...event.errors??[]].join(" "));
          if (!/^ok[.!。！]?$/i.test(reply)) return {ok:false,text:"已收到响应，但测试内容不匹配，请核对模型配置"};
          return {ok:true,text:`连接成功 · ${Date.now()-started} ms`};
        }
      }
      return failed("");
    } catch (error) {return failed(String(error));}
  }
  try {
    return await Promise.race([check(),new Promise<ProbeResult>(resolve=>{
      timer=setTimeout(()=>{
        resolve({ok:false,text:"检测超时，请检查网络和地址"});
        void client.cancel?.(threadId).catch(()=>undefined);
      },20000);
    })]);
  } finally {clearTimeout(timer);}
}

// Retry one transient failure before the SDK has produced work. Never replay a tool or partial reply.
export function retryConnection(client: AgentClient, cancelled: () => boolean,
  countdown: (until?: number) => void): AgentClient {
  const transient = (reason?: string) => reason === "模型服务暂不可用" || reason === "模型请求超时";
  return { ...client, async *submit(input) {
    let started = false;
    let retry = false;
    try {
      for await (const event of client.submit(input)) {
        if (!started && transient(failure(event))) { retry = true; break; }
        if (event.type !== "session_start" && !isHostNotice(event)) started = true;
        yield event;
      }
    } catch (error) {
      if (started || !transient(modelFailure(String(error)))) throw error;
      retry = true;
    }
    if (!retry || cancelled()) return;
    countdown(Date.now() + 3000);
    try {
      for (let n = 0; n < 12 && !cancelled(); n++) await new Promise(resolve => setTimeout(resolve,250));
      // An offline machine cannot use the single safe retry yet.
      for(let n=0;n<240 && !cancelled() && typeof navigator!=="undefined" && navigator.onLine===false;n++){
        await new Promise(resolve=>setTimeout(resolve,250));
      }
    } finally { countdown(); }
    if (!cancelled()) yield* client.submit(input);
  }};
}
