import { avatarGlyph, avatarStyle } from "../utils/botAvatar";

export function BotAvatar({ name, emoji, className = "bot-avatar" }: { name: string; emoji?: string; className?: string }) {
  return <span className={className} style={avatarStyle(name)} aria-hidden="true">{avatarGlyph(name, emoji)}</span>;
}
