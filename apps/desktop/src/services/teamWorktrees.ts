import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import { createTaskWorktree } from "./gitDiff";

export type CheckResult = {command:string;ok:boolean;output:string};

export type StageCheckpoint = {path:string; head:string; base:string};
export async function startIsolation(cwd:string, log:(text:string)=>void, cancelled:()=>boolean,
  saved?: StageCheckpoint, previous: {name:string; files?:string[]}[] = []) {
  const head = await invoke<string>("team_base",{cwd});
  const snapshot = (path:string) => invoke<string>("team_snapshot",{cwd:path});
  const patch = (path:string,base:string,trees:string[],publish=false,preview=false) =>
    invoke<string[]>("team_patch",{cwd:path,base,trees,publish,preview});
  async function create(name:string) {
    if (cancelled()) throw new Error("任务已取消");
    const item = await createTaskWorktree(cwd,crypto.randomUUID());
    log(name+" · "+item.branch+"\n"+item.cwd);
    return item.cwd;
  }
  if (saved && (head !== saved.head || await snapshot(saved.path) !== saved.base)) {
    throw Error("项目基线或协作合并区已变化，已停止恢复。请检查原工作树。");
  }
  const stage = saved?.path ?? await create("协作合并区");
  let base = saved?.base ?? head;
  const owners = new Map<string,Set<string>>();
  for (const worker of previous) for (const file of worker.files ?? []) {
    const names=owners.get(file) ?? new Set<string>();
    names.add(worker.name);
    owners.set(file,names);
  }
  async function open(name:string) {
      const path = await create(name);
      if (base !== head) await patch(path,head,[base]);
      else if (await snapshot(path) !== head) throw new Error("创建工作树期间项目基线变化");
      return path;
  }
  return {
    open,
    checkpoint: ():StageCheckpoint => ({path:stage,head,base}),
    async diff() {
      return invoke<string>("team_diff",{cwd:stage,base:head,expected:base});
    },
    async check() {
      const path=await open("编译测试区");
      if (cancelled()) throw new Error("验收已取消");
      const id=crypto.randomUUID();
      const timer=setInterval(()=>{
        if(cancelled()) void invoke("cancel_team_check",{id}).catch(()=>undefined);
      },300);
      try {
        return await invoke<CheckResult[]>("team_check",{cwd:path,id,expected:base});
      } finally { clearInterval(timer); }
    },
    async gather(workers:{name:string;path:string}[]) {
      const byPath = new Map<string,string[]>();
      if (!workers.length || cancelled()) return byPath;
      const trees = await Promise.all(workers.map(worker=>snapshot(worker.path)));
      const batch = new Map<string,string>();
      for (const [i,worker] of workers.entries()) {
        if (cancelled()) return byPath;
        const files = await patch(stage,base,[trees[i]],false,true);
        byPath.set(worker.path,files);
        if (files.length) log(worker.name+" · 修改 "+files.length+" 个文件\n"+files.join("\n"));
        for (const file of files) {
          const other = batch.get(file);
          if (other) throw new Error("并行修改冲突："+file+"（"+other+"、"+worker.name+"）。工作树已保留，本批未合并。");
          batch.set(file,worker.name);
        }
      }
      if (!batch.size || cancelled()) return byPath;
      await patch(stage,base,trees);
      base = await snapshot(stage);
      for (const [file,name] of batch) {
        const names = owners.get(file) ?? new Set<string>();
        names.add(name);
        owners.set(file,names);
      }
      return byPath;
    },
    async publish() {
      if (base === head || cancelled()) return;
      const paths = await patch(cwd,head,[base],true,true);
      if (cancelled()) return;
      const ok = await confirm("将以下修改应用到 "+cwd+"，不提交。\n"+paths.slice(0,24).map(file=>file+" · "+[...owners.get(file) ?? []].join("、")).join("\n")+
        (paths.length > 24 ? "\n共 "+paths.length+" 个文件" : "")+"\n拒绝后保留独立工作树。", {title:"确认合并协作成果",kind:"warning"});
      if (cancelled()) return;
      if (!ok) throw new Error("未合并，修改保留在 "+stage);
      await patch(cwd,head,[base],true);
      log("已合并 "+paths.length+" 个文件，尚未提交。");
    }
  };
}
