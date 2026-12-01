const publicPaths = new Set([
  "", "login", "forgot-password", "login-error", "otp-verification",
  "register", "register-filled",
]);

export function isPublicLocalePath(path: string) {
  return publicPaths.has(path) || path.startsWith("auth/");
}
