import { useEffect } from "react";
import { useLocation } from "wouter";
import { trackStartupFunnel } from "@/lib/startup-funnel";
import { startupFunnelEventsForRoute } from "@/lib/startup-failure-classification";

/**
 * Emits route-coverage milestones once per session.
 * login_screen_visible stays on the real sign-in routes.
 * /begin is first_experience_visible. Visiting /sign-up is not signup_started.
 */
export function StartupFunnelScreenTracker(): null {
  const [location] = useLocation();

  useEffect(() => {
    for (const eventName of startupFunnelEventsForRoute(location)) {
      trackStartupFunnel(eventName);
    }
  }, [location]);

  return null;
}
