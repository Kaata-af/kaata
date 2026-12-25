import type { MouseEvent } from "react";
import { Link, useNavigate, type LinkProps } from "react-router-dom";
import { openPage } from "./back-stack";

export function opensElsewhere(event: MouseEvent) {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}

// A link that may sit in a menu or in the drawer of a phone. The page it opens
// takes their place in the history, so Back skips straight past them.
export function PageLink({ to, onClick, ...props }: LinkProps & { to: string }) {
  const navigate = useNavigate();
  return (
    <Link
      to={to}
      {...props}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || opensElsewhere(event)) return;
        event.preventDefault();
        openPage(navigate, to);
      }}
    />
  );
}
