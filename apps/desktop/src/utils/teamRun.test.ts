import { expect, it, vi } from "vitest";
import { loadBots } from "./bots";
import { runTeam } from "./teamRun";
import type { AgentSubmitRequest } from "../services/agentClient";

const team = { name: "产品组", coordinatorId: "planner", memberIds: ["planner","requirements","deployment"],
  mode: "auto" as const, goal: "交付", memory: "测试环境", allowTemporary: true };
const request = { threadId: "thread", prompt: "分析需求并规划发布", sessionId: "old" };

it("executes temporary members without inheriting old sessions or storing new profiles", async () => {
  const progress = vi.fn();
  const calls: AgentSubmitRequest[] = [];
  const client = { async *submit(turn: AgentSubmitRequest) {
    calls.push(turn);
    const result = calls.length === 1 ? JSON.stringify({tasks:[
      {botId:"requirements",task:"验收标准"},
      {temporary:{name:"数据工程师",instructions:"检查数据"},task:"检查迁移"},
      {botId:"deployment",task:"编写回滚步骤"}
    ]}) : "回复" + calls.length;
    yield { type: "result" as const, subtype:"success", result };
  }};
  for await (const _ of runTeam({team, bots:loadBots(), request, client, progress, note:vi.fn(),
    history:"项目约定", cancelled:()=>false, defer:vi.fn()})) { /* drain */ }
  expect(calls).toHaveLength(5);
  expect(calls.every(turn => !turn.sessionId)).toBe(true);
  expect(calls[2].systemPrompt).toContain("数据工程师");
  expect(calls[3].prompt).toContain("回复3");
  expect(calls[4].tools).toEqual([]);
  expect(loadBots().some(bot => bot.name === "数据工程师")).toBe(false);
  expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({phase:"done"}));
});

it("does not start another member after a stop", async () => {
  let cancelled = false;
  const submit = vi.fn(async function* () {
    cancelled = true;
    yield {type:"result" as const, subtype:"success", result:"停止"};
  });
  const progress = vi.fn();
  for await (const _ of runTeam({team:{...team,mode:"free"}, bots:loadBots(),request,client:{submit},
    history:"", progress, cancelled:()=>cancelled, note:vi.fn(), defer:vi.fn()})) { /* drain */ }
  expect(submit).toHaveBeenCalledTimes(1);
  expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({phase:"stopped"}));
});

const ok = (result: string) => ({ type: "result" as const, subtype: "success", result });
const drain = async (stream: AsyncGenerator<unknown>) => { const events: unknown[] = []; for await (const e of stream) events.push(e); return events; };
const base = { bots: loadBots(), history: "", defer: vi.fn(), note: vi.fn(), cancelled: () => false };
const nameOf = (turn: AgentSubmitRequest) => /你的角色是「(.+?)」/.exec(turn.systemPrompt ?? "")?.[1] ?? "?";

it("retries the plan once after unparsable output and accepts fenced JSON", async () => {
  const prompts: string[] = [];
  const client = { async *submit(turn: AgentSubmitRequest) {
    prompts.push(turn.prompt);
    if (prompts.length === 1) yield ok("我来安排：先让需求分析师做。");
    else if (prompts.length === 2) yield ok("```json\n" + JSON.stringify({ tasks: [{ botId: "requirements", task: "验收标准" }] }) + "\n```");
    else yield ok("完成" + prompts.length);
  } };
  await drain(runTeam({ ...base, team, request, client, progress: vi.fn() }));
  expect(prompts).toHaveLength(4);
  expect(prompts[1]).toContain("无法解析");
  expect(prompts[1]).toContain("我来安排");
});

it("fails when the retried plan is still invalid", async () => {
  const client = { async *submit() { yield ok("不是 JSON"); } };
  await expect(drain(runTeam({ ...base, team, request, client, progress: vi.fn() }))).rejects.toThrow(/JSON/);
});

it("runs independent tasks concurrently, replays their text in plan order and waits for dependants", async () => {
  const active = { now: 0, max: 0 };
  const order: string[] = [];
  const plan = { tasks: [
    { id: "a", botId: "requirements", task: "A", dependsOn: [] },
    { id: "b", botId: "deployment", task: "B", dependsOn: [] },
    { id: "c", botId: "planner", task: "C", dependsOn: ["a", "b"] }
  ] };
  const client = { async *submit(turn: AgentSubmitRequest) {
    if (turn.permissionMode === "plan") { yield ok(JSON.stringify(plan)); return; }
    const who = nameOf(turn);
    order.push("start:" + who);
    active.now++; active.max = Math.max(active.max, active.now);
    await new Promise(resolve => setTimeout(resolve, who === "需求分析工程师" ? 30 : 5));
    active.now--;
    order.push("end:" + who);
    yield { type: "text_delta" as const, text: "输出-" + who };
    yield ok("输出-" + who);
    if (who === "架构规划师") expect(turn.prompt).toMatch(/输出-需求分析工程师[\s\S]*输出-部署工程师/);
  } };
  const progress = vi.fn();
  const events = await drain(runTeam({ ...base, team: { ...team, mode: "auto" }, request, client, progress }));
  expect(active.max).toBe(2);
  expect(order.indexOf("start:架构规划师")).toBeGreaterThan(order.indexOf("end:需求分析工程师"));
  const texts = events.filter((e): e is { type: "text_delta"; text: string } => (e as { type: string }).type === "text_delta").map(e => e.text);
  expect(texts.slice(0, 3)).toEqual(["输出-需求分析工程师", "输出-部署工程师", "输出-架构规划师"]);
  expect(progress).toHaveBeenCalledWith(expect.objectContaining({ phase: "working", running: [0, 1] }));
  expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "done", done: [0, 1, 2] }));
});

it("passes tool and approval events of parallel members through immediately", async () => {
  const plan = { tasks: [{ id: "a", botId: "requirements", task: "A", dependsOn: [] }, { id: "b", botId: "deployment", task: "B", dependsOn: [] }] };
  const client = { async *submit(turn: AgentSubmitRequest) {
    if (turn.permissionMode === "plan") { yield ok(JSON.stringify(plan)); return; }
    yield { type: "approval_request" as const, approvalId: nameOf(turn), toolName: "Bash", message: "m" } as never;
    yield ok("好");
  } };
  const events = await drain(runTeam({ ...base, team: { ...team, mode: "free", memberIds: ["requirements", "deployment", "planner"] }, request: { ...request, prompt: "@需求分析工程师 @部署工程师 开始" }, client, progress: vi.fn() }));
  expect(events.filter(e => (e as { type: string }).type === "approval_request")).toHaveLength(2);
});

it("hands the summary the files each task really changed", async () => {
  const snapshots = [[], [{ path: "a.ts", plus: 3, minus: 1 }], [{ path: "a.ts", plus: 3, minus: 1 }, { path: "b.ts", plus: 5, minus: 0 }]];
  let call = 0;
  const prompts: string[] = [];
  const plan = { tasks: [{ botId: "requirements", task: "改 a" }, { botId: "deployment", task: "改 b" }] };
  const client = { async *submit(turn: AgentSubmitRequest) {
    prompts.push(turn.prompt);
    yield ok(turn.permissionMode === "plan" && prompts.length === 1 ? JSON.stringify(plan) : "回复");
  } };
  // before/after of task 1, then before/after of task 2
  const sequence = [snapshots[0], snapshots[1], snapshots[1], snapshots[2]];
  await drain(runTeam({ ...base, team, request: { ...request, cwd: "/w" }, client, progress: vi.fn(),
    changedFiles: async () => sequence[call++]! as never }));
  const last = prompts.at(-1)!;
  expect(last).toContain("改动文件（1）：a.ts（+3 -1）");
  expect(last).toContain("改动文件（1）：b.ts（+5 -0）");
});

it("follows @mentions into at most two handoffs", async () => {
  const calls: string[] = [];
  const plan = { tasks: [{ botId: "requirements", task: "分析" }] };
  const client = { async *submit(turn: AgentSubmitRequest) {
    const who = nameOf(turn);
    calls.push(who);
    if (turn.permissionMode === "plan") { yield ok(calls.length === 1 ? JSON.stringify(plan) : "汇总"); return; }
    // Everyone keeps handing the work back, which must stop after two handoffs.
    yield ok(who === "需求分析工程师" ? "分析完成 @部署工程师 请接手" : who === "部署工程师" ? "部署完成 @需求分析工程师 再看" : "继续 @部署工程师");
  } };
  await drain(runTeam({ ...base, team, request, client, progress: vi.fn() }));
  expect(calls.filter(name => name !== "架构规划师")).toEqual(["需求分析工程师", "部署工程师", "需求分析工程师"]);
});

it("tells members who is on the team and how to hand work over", async () => {
  const prompts: string[] = [];
  const client = { async *submit(turn: AgentSubmitRequest) {
    prompts.push(turn.prompt);
    yield ok(prompts.length === 1 ? JSON.stringify({ tasks: [{ botId: "requirements", task: "分析" }] }) : "好");
  } };
  await drain(runTeam({ ...base, team, request, client, progress: vi.fn() }));
  expect(prompts[1]).toMatch(/群聊规则：团队成员有.*需求分析工程师[\s\S]*@名字/);
});

it("keeps certificate failures out of summaries and isolates coordinator tools", async () => {
  const calls: AgentSubmitRequest[] = [];
  const client = { async *submit(turn: AgentSubmitRequest) {
    calls.push(turn);
    yield ok(calls.length === 1 ? JSON.stringify({tasks:[{botId:"requirements",task:"分析"}]})
      : "API Error: Unable to connect to API (UNKNOWN_CERTIFICATE_VERIFICATION_ERROR)");
  }};
  await expect(drain(runTeam({ ...base, team, request: {...request, cwd: "/repo"}, client, progress: vi.fn() })))
    .rejects.toThrow(/需求分析工程师.*UNKNOWN_CERTIFICATE/);
  expect(calls).toHaveLength(2);
  expect(calls[0]).toMatchObject({ cwd: "/repo", tools: [], mcpServers: {}, allowedTools: [] });
  expect(calls[1].cwd).toBe("/repo");
});

it("denies coordinator tool requests and keeps member work when the summary fails", async () => {
  const approve = vi.fn(async () => undefined);
  let calls = 0;
  const client = { approve, async *submit(turn: AgentSubmitRequest) {
    calls++;
    if (calls === 1) yield ok(JSON.stringify({ tasks: [{ botId: "requirements", task: "分析" }] }));
    else if (calls === 2) yield ok("成员结论");
    else yield { type: "approval_request" as const, approvalId: "a1", toolName: "Read", input: {} };
    if (calls === 3) yield { type: "text_delta" as const, text: "文字总结" };
    if (calls === 3) yield ok("文字总结");
    void turn;
  } };
  const events = await drain(runTeam({ ...base, team, request, client, progress: vi.fn() }));
  expect(approve).toHaveBeenCalledWith({ type: "approval_decision", approvalId: "a1", behavior: "deny" });
  expect(JSON.stringify(events)).toContain("文字总结");
});

it("applies the member's own model and chat-only scope in a project team", async () => {
  const calls:AgentSubmitRequest[]=[];
  const client={async *submit(turn:AgentSubmitRequest){
    calls.push(turn);
    yield {type:"result" as const,subtype:"success",result:"已整理"};
  }};
  const bots=loadBots().map(bot=>bot.id==="requirements"?{...bot,noTools:true,sdkModel:"member-model",home:"/bot"}:bot);
  for await (const _ of runTeam({team:{...team,mode:"free"},bots,client,
    request:{...request,prompt:"@需求分析工程师 整理材料",cwd:"/project",model:"global"},
    changedFiles:async()=>[],progress:vi.fn(),note:vi.fn(),history:"",cancelled:()=>false,defer:vi.fn()})) { /* drain */ }
  expect(calls[0]).toMatchObject({model:"member-model",cwd:undefined,botHome:undefined,tools:[],mcpServers:{}});
});

it("tags the task breakdown note as team-notice, unlike short status updates", async () => {
  const note = vi.fn();
  const client = { async *submit() {
    yield { type: "result" as const, subtype: "success", result: JSON.stringify({tasks:[{botId:"requirements",task:"验收标准"}]}) };
  }};
  await drain(runTeam({ ...base, team, request, client, note, progress: vi.fn() }));
  const breakdown = note.mock.calls.find(call => call[0].startsWith("任务分工"));
  expect(breakdown?.[3]).toBe("team-notice");
  const status = note.mock.calls.find(call => call[0].includes("正在制定协作计划"));
  expect(status?.[3]).toBeUndefined();
});

it("routes retries and independent reviews before coordinator acceptance",async()=>{
  const names:string[]=[];
  const client={async *submit() {
    if(names.length===1) throw new Error("503 unavailable");
    yield ok(names.length===4 ? "未通过\n缺少证据" : "交付");
  }};
  const stream=runTeam({...base,team:{...team,mode:"free",review:true,retry:true},request:{...request,prompt:"@需求分析工程师 验收"},
    client,progress:vi.fn(),route:(bot,turn)=>{names.push(bot.id);return {client,request:turn};}});
  await expect(drain(stream)).rejects.toThrow("验收未通过");
  expect(names).toEqual(["requirements","requirements","deployment","planner"]);
});
it("does not retry a transient error after work has started",async()=>{
  const submit=vi.fn(async function*(){
    yield {type:"text_delta" as const,text:"已开始"};
    throw new Error("503");
  });
  await expect(drain(runTeam({...base,team:{...team,mode:"free",retry:true},request:{...request,prompt:"@需求分析工程师 验收"},client:{submit},progress:vi.fn()}))).rejects.toThrow("503");
  expect(submit).toHaveBeenCalledTimes(1);
});

it("retains explicitly named members omitted by the proposed plan",async()=>{
  const defer = vi.fn();
  const submit = vi.fn(async function*(){yield ok(JSON.stringify({tasks:[{botId:"requirements",task:"分析"}]}));});
  await drain(runTeam({...base,team:{...team,mode:"confirm"},request:{...request,prompt:"@部署工程师 评估"},defer,client:{submit},progress:vi.fn()}));
  expect(submit).toHaveBeenCalledOnce();
  expect(defer).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({bot:expect.objectContaining({id:"deployment"})})]));
});

it("returns work to its author once and stores decisions only after acceptance",async()=>{
  const remember=vi.fn();
  const calls:AgentSubmitRequest[]=[];
  const answers=["初稿","退回\n缺少边界测试","已补空值用例","通过\n已核对","通过\n团队决策：接口增加空值测试\n团队决策：token=secret"];
  const client={async *submit(turn:AgentSubmitRequest){
    calls.push(turn);
    expect(remember).not.toHaveBeenCalled();
    yield ok(answers.shift()!);
  }};
  await drain(runTeam({...base,team:{...team,mode:"free",review:true,rework:true,learnDecisions:true},
    request:{...request,prompt:"@需求分析工程师 检查接口"},client,progress:vi.fn(),remember}));
  expect(calls.map(nameOf)).toEqual(["需求分析工程师","部署工程师","需求分析工程师","部署工程师","架构规划师"]);
  expect(calls[2].prompt).toContain("缺少边界测试");
  expect(calls[3].prompt).toContain("已补空值用例");
  expect(remember).toHaveBeenCalledWith(["团队决策：接口增加空值测试"]);
});

it("stops on a second rejection before publication and learning",async()=>{
  const remember=vi.fn();
  const publish=vi.fn();
  const open=vi.fn().mockResolvedValueOnce("/task").mockResolvedValueOnce("/fix");
  const isolation=await import("../services/teamWorktrees");
  const spy=vi.spyOn(isolation,"startIsolation").mockResolvedValue({checkpoint:vi.fn(),open,diff:vi.fn(),check:vi.fn(),gather:async()=>new Map(),publish});
  const answers=["初稿","退回\n补证据","新稿","退回\n仍缺证据"];
  const client={async *submit(){yield ok(answers.shift()!);}};
  try {
    await expect(drain(runTeam({...base,team:{...team,mode:"free",review:true,rework:true,learnDecisions:true,isolate:true},
      request:{...request,cwd:"/repo",prompt:"@需求分析工程师 检查接口"},client,progress:vi.fn(),remember}))).rejects.toThrow("审查未通过");
    expect(open).toHaveBeenCalledTimes(2);
    expect(publish).not.toHaveBeenCalled();
    expect(remember).not.toHaveBeenCalled();
  } finally { spy.mockRestore(); }
});

it.each([true,false])("rechecks every repair and only publishes a passing tree (pass=%s)",async(pass)=>{
  const worktrees=await import("../services/teamWorktrees");
  const publish=vi.fn();
  let version=0;
  const diff=vi.fn(async()=>"diff --git a/code.ts b/code.ts\n@@ -1 +1 @@\n-old\n+revision"+version);
  const check=vi.fn(async()=>[{command:"npm test",ok:pass && version===2,output:"token=hidden\nmissing boundary"}]);
  const spy=vi.spyOn(worktrees,"startIsolation").mockResolvedValue({
    checkpoint:vi.fn(),open:async()=>"/tmp/work"+(++version),gather:async workers=>new Map([[workers[0].path,["code.ts"]]]),publish,diff,check
  });
  const calls:AgentSubmitRequest[]=[];
  const client={async *submit(turn:AgentSubmitRequest){
    calls.push(turn);
    yield ok(Array.isArray(turn.tools) && turn.tools.length===0 ? "通过\n检查完成" : "完成修复");
  }};
  try {
    const run=drain(runTeam({...base,team:{...team,mode:"free",review:true,isolate:true,rework:true,inspectDiff:true,verify:true},
      request:{...request,cwd:"/repo",prompt:"@需求分析工程师 修改接口"},client,progress:vi.fn()}));
    if(pass) await run;
    else await expect(run).rejects.toThrow("最终验收失败");
    expect(check).toHaveBeenCalledTimes(pass?2:3);
    expect(diff).toHaveBeenCalledTimes(pass?2:3);
    expect(publish).toHaveBeenCalledTimes(pass?1:0);
    const review=calls.find(call=>call.prompt.includes("+revision2"))!;
    expect(review.tools).toEqual([]);
    expect(nameOf(review)).not.toBe("需求分析工程师");
    const repair=calls.find(call=>call.prompt.includes("missing boundary"))!;
    expect(repair.cwd).toBe("/tmp/work2");
    expect(repair.prompt).not.toContain("token=hidden");
  } finally {spy.mockRestore();}
});

it("returns read-only advice to its requester without starting a writable handoff",async()=>{
  const progress=vi.fn();
  const calls:AgentSubmitRequest[]=[];
  const results=["求助 @部署工程师：回滚风险？","回滚前需要备份","结论：先备份再回滚"];
  const client={async *submit(input:AgentSubmitRequest){calls.push(input);yield ok(results.shift()!);}};
  await drain(runTeam({...base,team:{...team,mode:"free",consult:true},client,progress,
    request:{...request,prompt:"@需求分析工程师 评估方案"}}));
  expect(calls.map(nameOf)).toEqual(["需求分析工程师","部署工程师","需求分析工程师"]);
  expect(calls.slice(1).every(turn=>Array.isArray(turn.tools) && !turn.tools.length && turn.permissionMode==="plan")).toBe(true);
  expect(calls[2].prompt).toContain("回滚前需要备份");
  const final=progress.mock.calls.at(-1)![0];
  expect(final.steps[1]).toMatchObject({from:"需求分析工程师",name:"部署工程师",result:"回滚前需要备份"});
  expect(final.steps[2].result).toContain("先备份再回滚");
  expect(final.done).toEqual([0,1,2]);
});

it("does not forward examples or execute a disabled consultation",async()=>{
  const submit=vi.fn(async function*(){yield ok(["求助 @部署工程师：风险？","~~~","@架构规划师 接手","~~~","> @部署工程师 检查"].join("\n"));});
  await drain(runTeam({...base,team:{...team,mode:"free"},client:{submit},progress:vi.fn(),
    request:{...request,prompt:"@需求分析工程师 检查"}}));
  expect(submit).toHaveBeenCalledTimes(1);
});

it("stops a consultation before the return call when cancelled",async()=>{
  let count=0;
  const client={async *submit(){count++;yield ok("求助 @部署工程师：风险？");}};
  await drain(runTeam({...base,team:{...team,mode:"free",consult:true},client,progress:vi.fn(),cancelled:()=>count===2,
    request:{...request,prompt:"@需求分析工程师 检查"}}));
  expect(count).toBe(2);
});

it("resumes a partial parallel wave without repeating planning or completed work",async()=>{
  const save=vi.fn();
  const client={async *submit(input:AgentSubmitRequest) {
    if(input.permissionMode==="plan") yield ok(JSON.stringify({tasks:[
      {botId:"requirements",task:"分析",id:"a",dependsOn:[]},
      {botId:"deployment",task:"部署",id:"b",dependsOn:[]},
      {botId:"planner",task:"检查",id:"c",dependsOn:["a","b"]}
    ]}));
    else if(nameOf(input)==="需求分析工程师") yield ok("需求已核对");
    else throw Error("断线");
  }};
  const options={...base,team,request,client,progress:vi.fn(),save};
  await expect(drain(runTeam(options))).rejects.toThrow("断线");
  const recovery=JSON.parse(JSON.stringify(save.mock.calls.at(-1)![0]));
  const calls:AgentSubmitRequest[]=[];
  await drain(runTeam({...options,recovery,client:{async *submit(input:AgentSubmitRequest){
    calls.push(input); yield ok("已完成部署");
  }}}));
  expect(calls.map(nameOf)).toEqual(["部署工程师","架构规划师","架构规划师"]);
  expect(calls[1].prompt).toContain("需求已核对");
  expect(calls[1].prompt).toContain("已完成部署");
  await expect(drain(runTeam({...options,recovery,team:{...team,goal:"全新目标"}}))).rejects.toThrow(/群聊配置/);
});

it("restores an unapproved plan without silently running or planning again",async()=>{
  const save=vi.fn(),defer=vi.fn();
  const submit=vi.fn(async function*(){ yield ok(JSON.stringify({tasks:[{botId:"deployment",task:"检查环境"}]})); });
  const options={...base,team:{...team,mode:"confirm" as const},request,client:{submit},progress:vi.fn(),save,defer};
  await drain(runTeam(options));
  const recovery=JSON.parse(JSON.stringify(save.mock.calls.at(-1)![0]));
  await drain(runTeam({...options,recovery}));
  expect(submit).toHaveBeenCalledTimes(1);
  expect(defer).toHaveBeenCalledTimes(2);
  expect(defer.mock.calls[1][0][0].task).toBe("检查环境");
});

it("keeps gathered isolated changes on resume and rechecks acceptance without rerunning the author",async()=>{
  const worktrees=await import("../services/teamWorktrees");
  const stage={head:"original",base:"patched",path:"merge"};
  const publish=vi.fn(),open=vi.fn(async()=>"/task"),save=vi.fn();
  const spy=vi.spyOn(worktrees,"startIsolation").mockResolvedValue({
    open,diff:vi.fn(),check:vi.fn(),checkpoint:()=>stage,publish,gather:async()=>new Map([["/task",["a.ts"]]])
  });
  const options={...base,team:{...team,mode:"free" as const,review:true,isolate:true},
    request:{...request,cwd:"/repo",prompt:"@需求分析工程师 写测试"},progress:vi.fn(),save};
  const client={async *submit(turn:AgentSubmitRequest){
    if(turn.permissionMode==="plan") throw Error("审查断线");
    yield ok("已写测试");
  }};
  try {
    await expect(drain(runTeam({...options,client}))).rejects.toThrow("审查断线");
    expect(publish).not.toHaveBeenCalled();
    const recovery=JSON.parse(JSON.stringify(save.mock.calls.at(-1)![0]));
    const submit=vi.fn(async function*(turn:AgentSubmitRequest){
      expect(turn.tools).toEqual([]);
      expect(turn.prompt).toContain("a.ts");
      yield ok("通过");
    });
    await drain(runTeam({...options,recovery,client:{submit}}));
    expect(spy.mock.calls[1][3]).toEqual(stage);
    expect(open).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(1);
  } finally {spy.mockRestore();}
});

it("retries a transient error when only a notice the app raised came first",async()=>{
  let calls=0;
  const client={async *submit() {
    calls++;
    if(calls===1){
      yield { type: "sdk_message" as const, messageType: "skills_warning", payload: { message: "技能没有加载" } };
      throw new Error("ECONNRESET");
    }
    yield ok("交付");
  }};
  await drain(runTeam({...base,team:{...team,mode:"free",retry:true},request:{...request,prompt:"@需求分析工程师 验收"},client,progress:vi.fn()}));
  expect(calls).toBe(2);
});

it("gives each writing member its own bundled skills and leaves read-only turns without any", async () => {
  const members = loadBots().map(bot => ({ ...bot, ...(bot.id === "requirements" ? { bundledSkills: ["debugging"] } : {}) }));
  const calls: AgentSubmitRequest[] = [];
  const client = { async *submit(turn: AgentSubmitRequest) {
    calls.push(turn);
    yield ok(calls.length === 1 ? JSON.stringify({ tasks: [{ botId: "requirements", task: "验收标准" }] }) : "完成");
  } };
  const bundled = vi.fn(async (member: { bundledSkills?: string[] }, _turn: unknown) => ({
    bundledSkills: member.bundledSkills, inline: member.bundledSkills ?? [],
  }));
  await drain(runTeam({ ...base, bots: members, team, request: { ...request, cwd: "/p", bundledSkills: ["frontend-design"] }, client, progress: vi.fn(), bundled }));
  const member = calls.find(turn => turn.permissionMode !== "plan")!;
  expect(member.bundledSkills).toEqual(["debugging"]);
  expect(member.systemPrompt).toContain("方法：系统化排错");
  for (const turn of calls.filter(turn => turn.permissionMode === "plan")) {
    expect(turn.bundledSkills).toBeUndefined();
    expect(turn.systemPrompt).not.toContain("方法：");
  }
  expect(bundled).toHaveBeenCalledTimes(1);
  expect(bundled.mock.calls[0][1]).toEqual({ tools: undefined, cwd: "/p" });
});

it("sends each group member the rules that match its turn", async () => {
  const members = loadBots().map(bot => ({ ...bot,
    ...(bot.id === "requirements" ? { home: "/h/req", firstRunDone: false, memory: "- 2026-12-18 记忆甲" } : {}),
    ...(bot.id === "planner" ? { memory: "- 2026-12-18 协调员记忆" } : {}),
  }));
  const calls: AgentSubmitRequest[] = [];
  const client = { async *submit(turn: AgentSubmitRequest) {
    calls.push(turn);
    yield ok(calls.length === 1 ? JSON.stringify({ tasks: [{ botId: "requirements", task: "验收标准" }] }) : "完成");
  } };
  await drain(runTeam({ ...base, bots: members, team, client, progress: vi.fn(),
    request: { ...request, cwd: "/p", systemPrompt: "先给风险" } }));
  const soul = members.find(bot => bot.id === "requirements")!.instructions;
  const work = calls.find(turn => turn.permissionMode !== "plan")!.systemPrompt!;
  expect(work).toContain("工作底线");
  expect(work).toContain(soul);
  expect(work.split("先给风险")).toHaveLength(2);
  expect(work).toContain("bot_memory");
  expect(work).not.toContain("soul_append");
  const lead = calls[0]!.systemPrompt!;
  expect(lead).toContain("人设（SOUL）\n" + members.find(bot => bot.id === "planner")!.instructions.trim().slice(0, 20));
  expect(lead).toContain("不能调用工具");
  expect(lead).not.toContain("先给风险");
  expect(lead).not.toContain("协调员记忆");
});

it.each([
  ["a plan-only member", { policy: { access: "plan" as const } }, "本轮只读", false],
  ["a chat-only member", { noTools: true }, "仅对话模式", false],
  ["a Codex member", { policy: { runtime: "codex" as const } }, "工作底线", false],
])("gives %s its own baseline", async (_name, patch, baseline, memoryTools) => {
  const members = loadBots().map(bot => ({ ...bot, ...(bot.id === "requirements" ? { home: "/h/req", ...patch } : {}) }));
  const calls: AgentSubmitRequest[] = [];
  const client = { async *submit(turn: AgentSubmitRequest) { calls.push(turn); yield ok("完成"); } };
  await drain(runTeam({ ...base, bots: members, team: { ...team, mode: "free" }, client, progress: vi.fn(),
    request: { ...request, cwd: "/p", prompt: "@需求分析工程师 验收" } }));
  expect(calls[0]!.systemPrompt).toContain(baseline);
  expect(calls[0]!.systemPrompt!.includes("bot_memory")).toBe(memoryTools);
});

it("sums every member's own usage into one aggregated result at the end of a group run", async () => {
  const client = { async *submit() {
    yield { type: "result" as const, subtype: "success", result: "好",
      modelUsage: { "claude-opus": { inputTokens: 100, outputTokens: 50 } } };
  } };
  const events = await drain(runTeam({ ...base, team: { ...team, mode: "free" }, client, progress: vi.fn(),
    request: { ...request, prompt: "@需求分析工程师 @部署工程师 开始" } }));
  const final = events.at(-1) as { type: string; subtype: string; turnTokens?: number };
  expect(final).toEqual({ type: "result", subtype: "success", turnTokens: 300, silent: true });
});

it("still reports whatever usage members already incurred when a later member fails", async () => {
  let call = 0;
  const client = { async *submit() {
    call++;
    if (call === 1) {
      yield { type: "result" as const, subtype: "success", result: "好",
        modelUsage: { "claude-opus": { inputTokens: 100, outputTokens: 50 } } };
      return;
    }
    yield { type: "result" as const, subtype: "success",
      modelUsage: { "claude-opus": { inputTokens: 20, outputTokens: 10 } } };
    yield { type: "error" as const, message: "连接失败" };
  } };
  const events: unknown[] = [];
  await expect((async () => {
    for await (const event of runTeam({ ...base, team: { ...team, mode: "free" }, client, progress: vi.fn(),
      request: { ...request, prompt: "@需求分析工程师 @部署工程师 开始" } })) events.push(event);
  })()).rejects.toThrow();
  const usageEvent = events.find(event => (event as { silent?: boolean }).silent) as { turnTokens?: number } | undefined;
  expect(usageEvent?.turnTokens).toBe(180);
});

it("reports usage already incurred during planning when the group pauses for the user's confirmation", async () => {
  let call = 0;
  const client = { async *submit(turn: AgentSubmitRequest) {
    call++;
    if (turn.permissionMode === "plan") {
      yield { type: "result" as const, subtype: "success",
        result: JSON.stringify({ tasks: [{ botId: "requirements", task: "验收标准" }] }),
        modelUsage: { "claude-opus": { inputTokens: 40, outputTokens: 20 } } };
      return;
    }
    yield ok("不应该执行到这里 " + call);
  } };
  const defer = vi.fn();
  const events = await drain(runTeam({ ...base, defer, team: { ...team, mode: "confirm" }, client, progress: vi.fn(), request }));
  expect(defer).toHaveBeenCalled();
  const usageEvent = events.find(event => (event as { silent?: boolean }).silent) as { turnTokens?: number } | undefined;
  expect(usageEvent?.turnTokens).toBe(60);
});

it("reports the group's usage as unknown, not a partial sum, when one member's usage is unmeasurable", async () => {
  let call = 0;
  const client = { async *submit() {
    call++;
    if (call === 1) {
      yield { type: "result" as const, subtype: "success", result: "好",
        modelUsage: { "claude-opus": { inputTokens: 100, outputTokens: 50 } } };
      return;
    }
    // Second member's own usage could not be measured (no modelUsage reported at all).
    yield { type: "result" as const, subtype: "success", result: "完成" };
  } };
  const events = await drain(runTeam({ ...base, team: { ...team, mode: "free" }, client, progress: vi.fn(),
    request: { ...request, prompt: "@需求分析工程师 @部署工程师 开始" } }));
  const usageEvent = events.find(event => (event as { silent?: boolean }).silent);
  expect(usageEvent).toBeUndefined();
});

it("reports the group's usage as unknown, not a partial sum, when a member starts work but its turn ends without a result", async () => {
  let call = 0;
  const client = { async *submit() {
    call++;
    if (call === 1) {
      yield { type: "result" as const, subtype: "success", result: "好",
        modelUsage: { "claude-opus": { inputTokens: 100, outputTokens: 50 } } };
      return;
    }
    // Second member starts real work (streamed text), then its turn fails before any result.
    yield { type: "text_delta" as const, text: "已开始" };
    throw new Error("连接中断");
  } };
  const events: unknown[] = [];
  await expect((async () => {
    for await (const event of runTeam({ ...base, team: { ...team, mode: "free" }, client, progress: vi.fn(),
      request: { ...request, prompt: "@需求分析工程师 @部署工程师 开始" } })) events.push(event);
  })()).rejects.toThrow();
  const usageEvent = events.find(event => (event as { silent?: boolean }).silent);
  expect(usageEvent).toBeUndefined();
});

it("still reports the group's known usage when a member fails and retries before starting any work", async () => {
  let call = 0;
  const client = { async *submit() {
    call++;
    if (call === 1) throw new Error("ECONNRESET");
    yield { type: "result" as const, subtype: "success", result: "好",
      modelUsage: { "claude-opus": { inputTokens: 100, outputTokens: 50 } } };
  } };
  const events = await drain(runTeam({ ...base, team: { ...team, mode: "free", retry: true }, client, progress: vi.fn(),
    request: { ...request, prompt: "@需求分析工程师 开始" } }));
  const usageEvent = events.find(event => (event as { silent?: boolean }).silent) as { turnTokens?: number } | undefined;
  expect(usageEvent?.turnTokens).toBe(150);
});

it("still counts a member's usage when its turn ends via an error result that itself carries usage", async () => {
  let call = 0;
  const client = { async *submit() {
    call++;
    if (call === 1) {
      yield { type: "result" as const, subtype: "success", result: "好",
        modelUsage: { "claude-opus": { inputTokens: 100, outputTokens: 50 } } };
      return;
    }
    // Second member starts real work, then ends via a failing result that still carries its own
    // usage (e.g. error_max_turns) — the result branch already decided this usage is known, and
    // the retry catch above must not override that back to "unknown" just because `started` was
    // true.
    yield { type: "text_delta" as const, text: "已开始" };
    yield { type: "result" as const, subtype: "error_max_turns", errors: ["达到上限"],
      modelUsage: { "claude-opus": { inputTokens: 20, outputTokens: 10 } } };
  } };
  const events: unknown[] = [];
  await expect((async () => {
    for await (const event of runTeam({ ...base, team: { ...team, mode: "free" }, client, progress: vi.fn(),
      request: { ...request, prompt: "@需求分析工程师 @部署工程师 开始" } })) events.push(event);
  })()).rejects.toThrow();
  const usageEvent = events.find(event => (event as { silent?: boolean }).silent) as { turnTokens?: number } | undefined;
  expect(usageEvent?.turnTokens).toBe(180);
});

it("a silent usage result never adds a 运行完成 message to the group's own reply text", async () => {
  const client = { async *submit() {
    yield { type: "result" as const, subtype: "success", result: "好",
      modelUsage: { "claude-opus": { inputTokens: 100, outputTokens: 50 } } };
  } };
  const events = await drain(runTeam({ ...base, team: { ...team, mode: "free" }, client, progress: vi.fn(),
    request: { ...request, prompt: "@需求分析工程师 开始" } }));
  expect(events.some(event => (event as { type: string; text?: string }).type === "text_delta" && (event as { text?: string }).text === "运行完成。")).toBe(false);
});
