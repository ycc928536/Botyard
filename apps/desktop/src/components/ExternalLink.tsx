import { useState, type AnchorHTMLAttributes } from "react";
import { openExternal } from "../utils/openExternal";

/** A link that leaves the app; if the system refuses, the address is copied instead. */
export function ExternalLink({ href, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <a title={href} {...props} href={href} target="_blank" rel="noopener noreferrer"
        onClick={(event) => {
          event.preventDefault();
          void openExternal(href).then(async (opened) => {
            if (opened) return setFailed(false);
            await navigator.clipboard?.writeText(href).catch(() => {});
            setFailed(true);
          });
        }}>
        {children}
      </a>
      {failed && <small role="status"> 无法打开链接，已复制地址</small>}
    </>
  );
}
