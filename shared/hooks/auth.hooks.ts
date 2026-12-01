import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { authService } from "../services/auth.service";
import { sessionKey } from "@/shared/lib/auth/session";
import { useSessionKey } from "./session.hooks";
import { profileQueryKey, profileQueryOptions } from "@/shared/lib/auth/session-query";
import type {
    ForgotPasswordPayload,
    HospitalLoginPayload,
    RegisterPayload,
    ResendSmsPayload,
    ResetPasswordPayload,
    SendOtpPayload,
    VerifyOtpPayload,
} from "../types/auth.types";

export function useRegister() {
    return useMutation({
        mutationFn: (payload: RegisterPayload) => authService.register(payload),
    });
}

export function useLogin() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (payload: HospitalLoginPayload) => authService.login(payload),
        onSuccess: ({ user }) => { queryClient.setQueryData(profileQueryKey(sessionKey()), user); },
    });
}

export function useRefreshToken() {
    return useMutation({
        mutationFn: () => authService.refreshToken(),
    });
}

export function useLogout() {
    return useMutation({
        mutationFn: () => authService.logout(),
    });
}

export function useMe(enabled = true) {
    const identity = useSessionKey();
    return useQuery({
        ...profileQueryOptions(identity),
        enabled,
    });
}

export function useForgotPassword() {
    return useMutation({
        mutationFn: (payload: ForgotPasswordPayload) => authService.forgotPassword(payload),
    });
}

export function useSendOtp() {
    return useMutation({
        mutationFn: (payload: SendOtpPayload) => authService.sendOtp(payload),
    });
}

export function useVerifyOtp() {
    return useMutation({
        mutationFn: (payload: VerifyOtpPayload) => authService.verifyOtp(payload),
    });
}

export function useResetPassword() {
    return useMutation({
        mutationFn: (payload: ResetPasswordPayload) => authService.resetPassword(payload),
    });
}

export function useResendSms() {
    return useMutation({
        mutationFn: (payload: ResendSmsPayload) => authService.resendSms(payload),
    });
}
