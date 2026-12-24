import { useCallback, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api, TodayList, TodayProgress } from "../api/client";
import { describeError } from "../utils/errorMessage";
import { todayBounds } from "../utils/leads";

// Roles that can switch Today between their own leads and the whole school.
export const SCHOOL_WIDE_ROLES = ["front_desk", "admin", "principal", "leadership", "platform_admin"];

/** Today's calls, visits and progress for the admissions home screen. */
export function useTodayWork(enabled: boolean) {
  const { accessToken, user } = useAuth();
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [list, setList] = useState<TodayList | null>(null);
  const [progress, setProgress] = useState<TodayProgress | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accessToken || !enabled) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await api.getTodayList(accessToken, { ...todayBounds(), scope });
      setList(res.data);
      setProgress((res.meta?.progress as TodayProgress) ?? null);
    } catch (err) {
      setError(describeError(err, "Couldn't load today's list"));
    } finally {
      setIsLoading(false);
    }
  }, [accessToken, enabled, scope]);

  const counts = {
    late: list?.late.length ?? 0,
    today: list?.today.length ?? 0,
    visits: list?.visits.length ?? 0,
  };

  return {
    list,
    progress,
    counts,
    isLoading,
    error,
    load,
    scope,
    setScope,
    canSeeAll: !!user && SCHOOL_WIDE_ROLES.includes(user.role),
  };
}
