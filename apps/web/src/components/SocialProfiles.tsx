import { FACEBOOK_URL, INSTAGRAM_URL, LINKEDIN_URL, TIKTOK_URL, YOUTUBE_URL } from "../env";

/** Kaata's official profiles, in the footer and on /links. */
export const SOCIAL_PROFILES = [
  { name: "Facebook", href: FACEBOOK_URL, follow: "footer.followFacebook", Icon: FacebookIcon },
  { name: "Instagram", href: INSTAGRAM_URL, follow: "footer.followInstagram", Icon: InstagramIcon },
  { name: "TikTok", href: TIKTOK_URL, follow: "footer.followTiktok", Icon: TiktokIcon },
  { name: "YouTube", href: YOUTUBE_URL, follow: "footer.followYoutube", Icon: YoutubeIcon },
  { name: "LinkedIn", href: LINKEDIN_URL, follow: "footer.followLinkedIn", Icon: LinkedInIcon },
] as const;

/** The name in the address, for a profile that has one: "@kaata.af". */
export function profileHandle(href: string) {
  const [, name] =
    /^https:\/\/www\.(?:instagram|tiktok|youtube)\.com\/@?([\w.]+)$/.exec(href) ?? [];
  return name && "@" + name;
}

// Feather-style monoline glyphs — consistent stroke weight with the minimal
// footer, and they draw with currentColor so hover states just work.
function FacebookIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />
    </svg>
  );
}

function InstagramIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
    </svg>
  );
}

// TikTok's note glyph, drawn monoline to sit with the other two (the official
// mark is a filled multi-color logo — it would fight the neutral footer and
// couldn't inherit the hover color).
function TiktokIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5" />
    </svg>
  );
}

function LinkedInIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="20"
        height="20"
        rx="4"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
      <circle cx="7.3" cy="7" r="1.35" />
      <path d="M6.1 10h2.4v8H6.1zM10.6 10h2.3v1.1a2.9 2.9 0 0 1 2.6-1.3c2.2 0 3.1 1.3 3.1 3.7V18h-2.4v-4.2c0-1.3-.4-1.9-1.4-1.9-1.2 0-1.8.8-1.8 2.1v4h-2.4z" />
    </svg>
  );
}

function YoutubeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M22.54 6.42a2.78 2.78 0 0 0-1.94-2C18.88 4 12 4 12 4s-6.88 0-8.6.46a2.78 2.78 0 0 0-1.94 2A29 29 0 0 0 1 11.75a29 29 0 0 0 .46 5.33A2.78 2.78 0 0 0 3.4 19c1.72.46 8.6.46 8.6.46s6.88 0 8.6-.46a2.78 2.78 0 0 0 1.94-2 29 29 0 0 0 .46-5.25 29 29 0 0 0-.46-5.33z" />
      <polygon points="9.75 15.02 15.5 11.75 9.75 8.48 9.75 15.02" />
    </svg>
  );
}
