import { useState } from "react";
import type { BotItem } from "@app/protocol";
import { relativeTime } from "../utils/relativeTime";
import { ChevronDownIcon } from "./Icons";
import "./botItemsTab.css";

export type BotItemsTabProps = {
  items: BotItem[];
  disabled: boolean;
  /** Sends `text` as the next message to this bot and moves the item back to active. */
  onReply: (item: BotItem, text: string) => void;
};

export function BotItemsTab({ items, disabled, onReply }: BotItemsTabProps) {
  const [all,setAll] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const needs = items.filter(item => item.status === "needs_you");
  const running = items.filter(item => item.status === "active" || item.status === "waiting");
  const finished = items.filter(item => item.status === "done" || item.status === "cancelled")
    .sort((a,b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  return (
    <div className="bot-home">
        {items.length === 0 && <p className="bot-home-empty">还没有待办。Bot 在需要你拍板时，会把问题放在这里。</p>}
        {needs.length > 0 && <section aria-label="需要你">
          <h3>需要你 <span>{needs.length}</span></h3>
          {needs.map(item => (
            <article key={item.id} className="bot-item needs">
              <strong>{item.title}</strong>
              <time className="bot-item-time" dateTime={item.updatedAt} title={new Date(item.updatedAt).toLocaleString("zh-CN")}>{relativeTime(item.updatedAt)}</time>
              <p>{item.ask}</p>
              <div className="bot-item-options">
                {item.options?.map(option => (
                  <button key={option} type="button" disabled={disabled} onClick={() => onReply(item, option)}>{option}</button>
                ))}
              </div>
              <form onSubmit={event => {
                event.preventDefault();
                const text = (drafts[item.id] ?? "").trim();
                if (!text || disabled) return;
                setDrafts({ ...drafts, [item.id]: "" });
                onReply(item, text);
              }}>
                <input aria-label={`回复：${item.title}`} placeholder="自己回复…" value={drafts[item.id] ?? ""}
                  onChange={event => setDrafts({ ...drafts, [item.id]: event.target.value })} />
                <button type="submit" disabled={disabled || !(drafts[item.id] ?? "").trim()}>发送</button>
              </form>
            </article>
          ))}
        </section>}
        {running.length > 0 && <section aria-label="进行中">
          <h3>进行中 <span>{running.length}</span></h3>
          {running.map(item => <article key={item.id} className="bot-item"><strong>{item.title}</strong>{item.doneMeans && <p>完成标准：{item.doneMeans}</p>}</article>)}
        </section>}
        {finished.length > 0 && <section aria-label="已完成">
          <h3>已完成 <span>{finished.length}</span></h3>
          {finished.slice(0, all ? finished.length : 10).map(item =>
            <details key={item.id} className="bot-item done">
              <summary><strong>{item.title}</strong><span className="bot-item-tag">{item.status === "done" ? "已完成" : "已取消"}</span><ChevronDownIcon size={14} /></summary>
              {item.result && <p>结果：{item.result}</p>}
              {item.doneMeans && <p>完成标准：{item.doneMeans}</p>}
              <small>{item.status === "done" ? "完成" : "取消"}时间：{new Date(item.updatedAt).toLocaleString("zh-CN")}</small>
            </details>)}
          {finished.length > 10 && <button onClick={() => setAll(!all)}>{all ? "收起" : "显示全部"}</button>}
        </section>}
    </div>
  );
}
