const text = {
  fr: {
    fallback: "L’action n’a pas pu aboutir. Veuillez réessayer.",
    unavailable: "Le service est momentanément indisponible. Réessayez dans quelques instants.",
    network: "La connexion a été interrompue. Vérifiez votre connexion, puis réessayez.",
    timeout: "La réponse prend trop de temps. Veuillez réessayer.",
    session: "Votre session a expiré. Reconnectez-vous pour continuer.",
    credentials: "Vérifiez votre adresse email et votre mot de passe.",
    permission: "Vous n’avez pas l’autorisation d’effectuer cette action.",
    missing: "L’élément demandé est introuvable.",
    conflict: "Les données ont changé. Actualisez la page et réessayez.",
    invalid: "Vérifiez les informations saisies et réessayez.",
    rate: "Trop de tentatives. Patientez un instant avant de réessayer.",
  },
  en: {
    fallback: "This action could not be completed. Please try again.",
    unavailable: "The service is temporarily unavailable. Please try again shortly.",
    network: "The connection was interrupted. Check your connection and try again.",
    timeout: "The response is taking too long. Please try again.",
    session: "Your session has expired. Sign in again to continue.",
    credentials: "Check your email address and password.",
    permission: "You do not have permission to perform this action.",
    missing: "The requested item could not be found.",
    conflict: "The data has changed. Refresh the page and try again.",
    invalid: "Check the information you entered and try again.",
    rate: "Too many attempts. Wait a moment before trying again.",
  },
} as const;

type Options = { locale?: string; fallback?: string; login?: boolean };
type Failure = {
  response?: { status?: number; data?: unknown };
  code?: string;
  isAxiosError?: boolean;
  message?: unknown;
};

function readableMessage(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const message = value.trim();
  if (!message || message.length > 350) return undefined;
  if (/<|https?:\/\/|(?:^|\s)\/(?:api|auth|var|app)\/|\b(?:HTTP\s*[45]\d\d|[A-Z]{2,}_[A-Z_]+|localhost|Railway|Coolify|backend|API|endpoint|SQLSTATE|ECONN\w+|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|TypeError|AxiosError|QueryFailedError|Internal Server Error|Bad Request|Forbidden|Unauthorized|Not Found|Application not found|Network Error|Failed to fetch|Load failed|Unexpected token|JSON Parse error|Cannot (?:GET|POST|PATCH|PUT|DELETE)|status code|relation .+ does not exist|duplicate key|invalid input syntax|stack trace)\b/i.test(message)) {
    return undefined;
  }
  return message;
}

export function userErrorMessage(error: unknown, options: Options = {}): string {
  const messages = options.locale === "en" ? text.en : text.fr;
  const failure = error && typeof error === "object" ? error as Failure : undefined;
  const status = failure?.response?.status;
  if (status && status >= 500) return messages.unavailable;
  if (status === 429) return messages.rate;
  if (status === 408 || failure?.code === "ECONNABORTED" || failure?.code === "ETIMEDOUT") return messages.timeout;
  const data = failure?.response?.data;
  const body = data && typeof data === "object" ? data as { message?: unknown; detail?: unknown } : undefined;
  const value = body?.message ?? body?.detail;
  const businessMessage = Array.isArray(value)
    ? value.map(readableMessage).filter(Boolean).slice(0, 3).join(" • ")
    : readableMessage(value);
  if (status === 401) {
    if (!options.login) return messages.session;
    if (options.locale !== "en" && businessMessage === "Votre hôpital est désactivé. Contactez l’administrateur plateforme.") return businessMessage;
    return messages.credentials;
  }
  if (status === 403) return messages.permission;
  if (status === 404) return businessMessage || options.fallback || messages.missing;
  if (status === 409) return businessMessage || messages.conflict;
  if (status === 400 || status === 422) return businessMessage || messages.invalid;
  if (failure?.code === "ERR_NETWORK" || (failure?.isAxiosError && !failure.response && failure.code !== "ERR_CANCELED")) {
    return messages.network;
  }
  if (!failure?.response && !failure?.isAxiosError) {
    return readableMessage(failure?.message ?? error) || options.fallback || messages.fallback;
  }
  return options.fallback || messages.fallback;
}
