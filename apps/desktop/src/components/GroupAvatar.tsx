import { BotAvatar } from "./BotAvatar";

export type AvatarMember = { name: string; emoji?: string };

/** Cluster of member avatars (up to 3, triangle layout) used as a group chat's picture. */
export function GroupAvatar({ members, className = "group-avatar" }: { members: AvatarMember[]; className?: string }) {
  const shown = members.slice(0, 3);
  return (
    <span className={className} data-count={shown.length} aria-hidden="true">
      {shown.map((member, index) => <BotAvatar key={index} name={member.name} emoji={member.emoji} className="group-avatar-item" />)}
    </span>
  );
}

/** Overlapping row of member avatars with a "+N" tail. */
export function AvatarStack({ members, max = 5 }: { members: AvatarMember[]; max?: number }) {
  const shown = members.slice(0, max);
  const rest = members.length - shown.length;
  return (
    <span className="avatar-stack" aria-hidden="true">
      {shown.map((member, index) => <BotAvatar key={index} name={member.name} emoji={member.emoji} className="avatar-stack-item" />)}
      {rest > 0 && <span className="avatar-stack-item avatar-stack-more">+{rest}</span>}
    </span>
  );
}
