import { useRouter } from "expo-router";
import { useEffect, useRef } from "react";

// Preserve existing /profile links. Reuse Home when it's already in the
// stack, or replace this route with Home on a cold launch.
export default function ProfileLink() {
  const router = useRouter();
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    router.dismissTo({ pathname: "/", params: { menu: "profile" } });
  }, [router]);
  return null;
}
