export type NotificationPreferences = {
  sound: boolean;
  inApp: boolean;
  browser: boolean;
};

export const defaultNotificationPreferences: NotificationPreferences = {
  sound: true,
  inApp: true,
  browser: true,
};

const storageKey = "doclyn-notification-preferences";

export function readNotificationPreferences(): NotificationPreferences {
  if (typeof window === "undefined") return defaultNotificationPreferences;
  try {
    return { ...defaultNotificationPreferences, ...JSON.parse(window.localStorage.getItem(storageKey) || "{}") };
  } catch {
    return defaultNotificationPreferences;
  }
}

export function saveNotificationPreferences(preferences: NotificationPreferences) {
  window.localStorage.setItem(storageKey, JSON.stringify(preferences));
  window.dispatchEvent(new CustomEvent("doclyn-notification-preferences", { detail: preferences }));
}
