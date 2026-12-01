import { queryOptions } from "@tanstack/react-query";
import { CanceledError } from "axios";
import { authService } from "@/shared/services/auth.service";
import { sessionKey } from "./session";

export function profileQueryKey(identity: string) {
  return ["auth", "me", identity] as const;
}

export function profileQueryOptions(identity: string) {
  return queryOptions({
    queryKey: profileQueryKey(identity),
    queryFn: ({ signal }) => {
      if (identity !== sessionKey()) throw new CanceledError("Session modifiée");
      return authService.me(signal);
    },
    retry: false,
    staleTime: 5 * 60_000,
    gcTime: 15 * 60_000,
    refetchOnWindowFocus: true,
  });
}

export function tenantQueryKey(hostname: string, identity: string, userId: string | null, organizationId: string | null) {
  return ["tenant", hostname, identity, userId, organizationId] as const;
}
