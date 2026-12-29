import { expect,it } from "vitest";
import { defaultRunSettings } from "../constants";
import { botRuntime,configureBotTurn,cleanPolicy } from "./botPolicy";
import { saveBot,loadBots } from "./bots";
import { lessons,learnOnSuccess } from "./botLearning";
import { loadMemoryView } from "./botMemoryOps";

const profile = {id:"special",name:"Test",model:"test-model",apiKey:"test-secret",baseUrl:"https://example.test",fallbackModel:""};
const settings = {...defaultRunSettings,modelProfiles:[...defaultRunSettings.modelProfiles,profile],
  mcpServers:["a","b"].map(id=>({id,name:id,enabled:true,command:"node server.js",env:""}))};
const input = {prompt:"hello",threadId:"one",cwd:"/repo",apiKey:"old",sessionId:"stale"};
const bot = {id:"custom-test",name:"Test",instructions:"review",memory:"",policy:{profileId:profile.id,servers:["b"],usd:1,inputLimit:10,effort:"high" as const}};
it("resolves a bot profile and budgets without storing credentials",async()=>{
  await saveBot(bot);
  const saved = loadBots().find(b=>b.id===bot.id)!;
  expect(saved.policy).toEqual(bot.policy);
  expect(botRuntime(saved,"codex")).toBe("sdk");
  expect(cleanPolicy({...bot.policy,apiKey:"secret"})).toEqual(bot.policy);
  const result=configureBotTurn(saved,input,settings,"sdk",{});
  expect(result).toMatchObject({apiKey:profile.apiKey,baseUrl:profile.baseUrl,model:profile.model,sessionId:undefined,maxBudgetUsd:1,effort:"high"});
  expect(Object.keys(result.mcpServers!)).toEqual(["b"]);
  expect(()=>configureBotTurn(saved,{...input,prompt:"more than ten"},settings,"sdk",{})).toThrow("超出");
  expect(()=>configureBotTurn(saved,input,defaultRunSettings,"sdk",{})).toThrow("已移除");
});
it("never forwards SDK credentials to CLI or enables write access for a reader",()=>{
  const configured=configureBotTurn({...bot,policy:{runtime:"codex",access:"plan",codexModel:"cli"}},input,settings,"codex",{});
  expect(configured).toMatchObject({apiKey:undefined,model:"cli",permissionMode:"plan",mcpServers:{}});
  expect(()=>configureBotTurn(bot,input,settings,"codex",{})).toThrow("预算");
});
it("keeps a bot's own sdk/codex runtime unaffected by the thread defaulting to agy",()=>{
  expect(botRuntime({...bot,policy:{runtime:"codex"}},"agy")).toBe("codex");
  expect(botRuntime({...bot,policy:{runtime:"sdk"}},"agy")).toBe("sdk");
  expect(botRuntime({...bot,policy:{}},"agy")).toBe("agy");
});
it("configures an agy turn like codex but without effort, using the agy model default",()=>{
  const agyBot = {...bot,policy:{...bot.policy,usd:undefined}};
  const configured=configureBotTurn(agyBot,input,settings,"agy",{agyModel:"example-model-high"});
  expect(configured).toMatchObject({apiKey:undefined,baseUrl:undefined,fallbackModel:undefined,
    model:"example-model-high",effort:undefined,mcpServers:{},botHome:undefined});
  expect(()=>configureBotTurn(agyBot,{...input,cwd:undefined},settings,"agy",{})).toThrow("关联项目");
  expect(()=>configureBotTurn(bot,input,settings,"agy",{})).toThrow("预算");
});
it("deduplicates successful bot lessons and skips secrets",async()=>{
  const b = {...bot,id:"learning-test",policy:{learn:true}};
  await saveBot(b);
  expect(lessons("我偏好中文回答","项目约定：api_key=secret")).toEqual(["用户偏好：中文回答"]);
  async function* reply(){yield {type:"result" as const,subtype:"success",result:"排错经验：端口占用 → 修改端口"};}
  for(let i=0;i<2;i++) for await(const _ of learnOnSuccess(b,"我偏好中文回答","/repo",reply(),()=>false)) { /* drain */ }
  const memory = await loadMemoryView(b.id);
  expect(memory.rows).toHaveLength(2);
  expect(memory.rows.every(r=>r.source==="bot")).toBe(true);
});

it("preserves project-free scope even with a read-only bot policy",()=>{
  const configured=configureBotTurn({...bot,policy:{access:"plan"}},{...input,cwd:undefined,tools:[]},settings,"sdk",{});
  expect(configured.tools).toEqual([]);
  expect(configured.mcpServers).toEqual({});
});

it("selects learned project facts by exact path and keeps user preferences", async()=>{
  const {buildBotPreamble}=await import("./botPreamble");
  const {mergeDecisions}=await import("./botLearning");
  const facts=lessons("以后请用中文","- **项目约定：** 使用 pnpm\n排错经验：未验证的猜测","/one/api");
  expect(facts).toHaveLength(2);
  const b={...bot,memory:facts.map(f=>"- 2026-12-20 "+f).join("\n")};
  expect(buildBotPreamble(b,{project:"/one/api"})).toContain("使用 pnpm");
  expect(buildBotPreamble(b,{project:"/two/api"})).not.toContain("使用 pnpm");
  expect(buildBotPreamble(b)).toContain("用中文");
  expect(mergeDecisions("手动记录\n团队决策：先测试",["团队决策：先测试"])).toBe("手动记录\n团队决策：先测试");
});
