import type { SVGProps } from "react";

export type AdminIconName =
  | "overview"
  | "acquisition"
  | "campaigns"
  | "sponsorships"
  | "sponsor-analytics"
  | "sponsor-proposals"
  | "retention"
  | "users"
  | "gold-sales"
  | "outreach"
  | "logout";

const paths: Record<AdminIconName, React.ReactNode> = {
  overview: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  acquisition: (
    <>
      <path d="M4 19h16M6 15V9m6 6V5m6 10V3" />
    </>
  ),
  campaigns: (
    <>
      <path d="m3 10 17-6v16L3 14v-4ZM7 15l2 6h4l-2-5M20 9l2-1m-2 7 2 1" />
    </>
  ),
  sponsorships: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M7 10h5m-5 4h10" />
    </>
  ),
  "sponsor-analytics": (
    <>
      <path d="M3 3v18h18M7 14l4-5 4 2 6-7" />
      <path d="M16 4h5v5" />
    </>
  ),
  "sponsor-proposals": (
    <>
      <path d="M8 4H5v17h14V4h-3" />
      <rect x="8" y="2" width="8" height="5" rx="1" />
      <path d="M8 11h8m-8 4h8" />
    </>
  ),
  retention: (
    <>
      <path d="M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 5" />
    </>
  ),
  "gold-sales": <path d="m3 9 4-5h10l4 5-9 11L3 9Zm0 0h18M7 4l5 16 5-16" />,
  // Paper plane — the section is the operator's WhatsApp desk.
  outreach: (
    <>
      <path d="M21 3 3 10.5l8 2.5 2.5 8L21 3Zm0 0L11 13" />
    </>
  ),
  logout: (
    <>
      <path d="M9 4H4v16h5m5-12 4 4-4 4m-6-4h10" />
    </>
  ),
};

export function AdminIcon({ name, ...props }: SVGProps<SVGSVGElement> & { name: AdminIconName }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {paths[name]}
    </svg>
  );
}
