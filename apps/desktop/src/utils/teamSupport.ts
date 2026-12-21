import type { Bot } from "./bots";

// Only a standalone request outside quoted/code material can start a consultation.
export function supportLines(answer:string,members:Bot[],author:string) {
  const requests:{bot:Bot;question:string}[]=[];
  const handoffs:string[]=[];
  let fence="";
  for (const line of answer.split(/\r?\n/)) {
    const marker=line.trimStart().match(/^(?:```|~~~)/)?.[0];
    if (marker) {
      if (!fence) fence=marker;
      else if (marker===fence) fence="";
      continue;
    }
    if (fence || /^\s*>/.test(line)) continue;
    const match=line.trim().match(/^求助\s*@(.+?)[：:]\s*(.*)$/u);
    if(!match) {
      if(!/^\s*求助\s*@/.test(line)) handoffs.push(line);
      continue;
    }
    const bot=members.find(member=>member.name===match[1].trim() && member.id!==author);
    const question=match[2].trim();
    if(bot && question && question.length<=600 && !requests.some(r=>r.bot.id===bot.id)) requests.push({bot,question});
  }
  return {requests,handoffs:handoffs.join("\n")};
}
