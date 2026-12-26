import { UserRound } from "lucide-react";
import { useState } from "react";
import { initials } from "./workspace-navigation";

/** The photo somebody signed up with, or their initials. */
export function PersonPhoto({ name, url }: { name: string; url?: string }) {
  const [failed, setFailed] = useState("");
  return (
    <span className="directory-avatar" aria-hidden="true">
      {url && failed !== url ? (
        <img
          src={url}
          alt=""
          referrerPolicy="no-referrer"
          decoding="async"
          onError={() => setFailed(url)}
        />
      ) : (
        initials(name) || <UserRound />
      )}
    </span>
  );
}
