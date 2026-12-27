"use client";

import { hospitalValueLabel } from "@/shared/config/hospital-i18n";

import { useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, ChevronDown, CircleUserRound, LogOut, Menu, Moon, Settings, SlidersHorizontal, Sun, Trash2, X } from "lucide-react";
import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import LanguageSwitcher from "@/shared/language-switcher";
import { useLogout, useMe } from "@/shared/hooks/auth.hooks";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { notificationsService } from "@/shared/services/notifications.service";
import { useSidebar } from "@/contexts/SidebarContext";
import { useTheme } from "@/contexts/ThemeContext";
import { toast } from "sonner";
import { defaultNotificationPreferences, readNotificationPreferences, type NotificationPreferences } from "@/shared/lib/notification-preferences";

export default function DashboardNavbar() {
    const locale = useLocale();
    const isEn = locale === "en";
    const router = useRouter();
    const [notificationsOpen, setNotificationsOpen] = useState(false);
    const [notificationFilter, setNotificationFilter] = useState<"unread" | "all">("unread");
    const [notificationPreferences, setNotificationPreferences] = useState<NotificationPreferences>(defaultNotificationPreferences);
    const [profileOpen, setProfileOpen] = useState(false);
    const knownNotificationIds = useRef<Set<string> | null>(null);
    const queryClient = useQueryClient();
    const { isCollapsed, isMobileOpen, toggleSidebar, openMobileSidebar, closeMobileSidebar } = useSidebar();
    const { isDark, toggleTheme } = useTheme();

    const { data: user, isLoading, isSuccess } = useMe();
    const logout = useLogout();
    const { data: notifications = [] } = useQuery({ queryKey: ["notifications", "list", user?.organizationId, user?.id], queryFn: notificationsService.list, enabled: Boolean(user), refetchInterval: 10_000, refetchIntervalInBackground: true });
    const { data: unreadCount = 0 } = useQuery({ queryKey: ["notifications", "unread-count", user?.organizationId, user?.id], queryFn: notificationsService.unreadCount, enabled: Boolean(user), refetchInterval: 10_000, refetchIntervalInBackground: true });
    const markAllRead = useMutation({ mutationFn: notificationsService.markAllRead, onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["notifications"] }); } });
    const removeNotification = useMutation({ mutationFn: notificationsService.remove, onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["notifications"] }); } });

    useEffect(() => {
        if (!user?.organizationId || !user?.id) return;
        const stream = new EventSource("/api/proxy/api/v1/notifications/stream");
        stream.addEventListener("notifications-changed", () => {
            void queryClient.invalidateQueries({ queryKey: ["notifications"] });
        });
        return () => stream.close();
    }, [queryClient, user?.organizationId, user?.id]);

    useEffect(() => {
        setNotificationPreferences(readNotificationPreferences());
        const update = (event: Event) => setNotificationPreferences((event as CustomEvent<NotificationPreferences>).detail ?? readNotificationPreferences());
        window.addEventListener("doclyn-notification-preferences", update);
        return () => window.removeEventListener("doclyn-notification-preferences", update);
    }, []);

    useEffect(() => {
        if (isSuccess && !user) {
            router.replace(`/${locale}`);
        }
    }, [isSuccess, locale, router, user]);

    useEffect(() => {
        const currentIds = new Set<string>((notifications as any[]).map((item: any) => String(item.id)));
        if (knownNotificationIds.current === null) {
            knownNotificationIds.current = currentIds;
            return;
        }
        const fresh = notifications.filter((item: any) => !knownNotificationIds.current?.has(String(item.id)) && !["READ", "ARCHIVED"].includes(String(item.status).toUpperCase()));
        knownNotificationIds.current = currentIds;
        if (!fresh.length) return;
        const latest = fresh[0];
        if (notificationPreferences.sound) playNotificationSound();
        if (notificationPreferences.inApp) toast.info(latest.subject || "Nouvelle notification", { description: stripHtml(latest.body || "Une nouvelle information est disponible.") });
        if (notificationPreferences.browser && typeof window !== "undefined" && "Notification" in window && window.Notification.permission === "granted") {
            new window.Notification(latest.subject || "Doclyn — Nouvelle notification", {
                body: hasPaymentDetails(latest.body)
                    ? "Consultez Doclyn pour voir les détails de l’encaissement."
                    : stripHtml(latest.body || "Une nouvelle information est disponible."),
                icon: "/icons/icon-192x192.png",
                tag: String(latest.id),
            });
        }
    }, [notificationPreferences, notifications]);

    const fullName = user?.fullName || [user?.firstName, user?.lastName].filter(Boolean).join(" ") || user?.email || (isEn ? "User" : "Utilisateur");
    const roleLabels = Array.isArray(user?.roles)
        ? user.roles.map((item: any) => hospitalValueLabel(String(item?.name || item?.label || item), locale))
        : [];
    const role = roleLabels[0] ?? (isEn ? "Hospital role" : "Rôle hospitalier");
    const roles = roleLabels.join(" · ");
    const visibleNotifications = notificationFilter === "unread"
        ? notifications.filter((item: any) => !["READ", "ARCHIVED"].includes(String(item.status).toUpperCase()))
        : notifications;

    const handleLogout = () => {
        setProfileOpen(false);
        logout.mutate(undefined, {
            onSettled: () => {
                queryClient.clear();
                router.replace(`/${locale}`);
            },
        });
    };

    return (
        <>
            <header className="print:hidden sticky top-0 z-40 bg-card border-b border-border">
                <div className="flex items-center justify-between h-[var(--workspace-header-height)] px-4 sm:px-6 lg:px-8">
                    <button
                        onClick={() => isMobileOpen ? closeMobileSidebar() : openMobileSidebar()}
                        className="lg:hidden p-3 hover:bg-slate-100"
                    >
                        {isMobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
                    </button>

                    <button
                        type="button"
                        onClick={toggleSidebar}
                        aria-label={isEn ? "Open navigation" : "Ouvrir la navigation"}
                        title={isEn ? "Open navigation" : "Ouvrir la navigation"}
                        className={`hidden size-10 items-center justify-center border border-border bg-card text-slate-700 shadow-sm transition-all duration-300 hover:bg-muted lg:inline-flex ${isCollapsed ? "translate-x-0 scale-100 opacity-100" : "pointer-events-none -translate-x-3 scale-90 opacity-0"}`}
                    >
                        <Menu className="size-5" />
                    </button>

                    <h1 className="text-base font-semibold text-slate-900 sm:text-xl lg:hidden">Doclyn</h1>

                    <div className="flex items-center gap-4 ml-auto">
                        <button
                            onClick={toggleTheme}
                            className="inline-flex size-10 items-center justify-center border border-transparent text-slate-600 hover:border-slate-200 hover:bg-slate-100 dark:text-slate-200 dark:hover:border-slate-700 dark:hover:bg-slate-800"
                            title={isDark ? (isEn ? "Light mode" : "Mode clair") : (isEn ? "Dark mode" : "Mode sombre")}
                        >
                            {isDark ? <Sun className="size-5" /> : <Moon className="size-5" />}
                        </button>

                        <button onClick={() => {
                            setProfileOpen(false);
                            setNotificationsOpen((value) => !value);
                            if (notificationPreferences.browser && typeof window !== "undefined" && "Notification" in window && window.Notification.permission === "default") void window.Notification.requestPermission();
                        }} className="relative inline-flex size-10 items-center justify-center rounded-lg border border-transparent hover:border-border hover:bg-muted">
                            <Bell className="size-5 text-slate-600" />
                            {Number(unreadCount) > 0 && <span className="absolute -right-1 -top-1 flex min-w-5 items-center justify-center bg-red-600 px-1.5 py-0.5 text-[10px] font-black text-white">{Number(unreadCount) > 99 ? "99+" : unreadCount}</span>}
                        </button>

                        {notificationsOpen && (
                            <div className="absolute right-4 top-[calc(100%+8px)] z-50 w-[min(440px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
                                <div className="flex items-start justify-between gap-4 px-5 pb-3 pt-4">
                                    <div><p className="text-base font-semibold text-foreground">Notifications</p><p className="mt-0.5 text-xs text-muted-foreground">{Number(unreadCount)} {isEn ? "unread" : "non lue(s)"}</p></div>
                                    <button disabled={markAllRead.isPending || Number(unreadCount) === 0} onClick={() => markAllRead.mutate()} className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline disabled:text-muted-foreground/50 disabled:no-underline"><CheckCheck className="size-4" />{isEn ? "Mark all as read" : "Tout marquer comme lu"}</button>
                                </div>
                                <div className="flex items-center justify-between border-b border-border px-5">
                                    <div className="flex gap-5">
                                        <button onClick={() => setNotificationFilter("unread")} className={`border-b-2 py-3 text-sm font-semibold ${notificationFilter === "unread" ? "border-primary text-foreground" : "border-transparent text-muted-foreground"}`}>Non lues <span className="ml-1 rounded-full bg-foreground px-1.5 py-0.5 text-[10px] text-background">{unreadCount}</span></button>
                                        <button onClick={() => setNotificationFilter("all")} className={`border-b-2 py-3 text-sm font-semibold ${notificationFilter === "all" ? "border-primary text-foreground" : "border-transparent text-muted-foreground"}`}>Toutes <span className="ml-1 text-xs text-muted-foreground">{notifications.length}</span></button>
                                    </div>
                                    <button type="button" onClick={() => { setNotificationsOpen(false); router.push(`/${locale}/settings?section=notifications`); }} title="Réglages des notifications" className="inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><SlidersHorizontal className="size-4" /></button>
                                </div>
                                <div className="max-h-[480px] overflow-y-auto">
                                    {visibleNotifications.length ? visibleNotifications.map((item: any) => (
                                        <div key={item.id} className={`border-b border-border px-5 py-4 last:border-b-0 ${!["READ", "ARCHIVED"].includes(String(item.status).toUpperCase()) ? "bg-primary/[0.035]" : ""}`}>
                                            <div className="flex items-start gap-3">
                                                <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-orange-100 text-orange-800"><Bell className="size-4" /></span>
                                                <button
                                                    type="button"
                                                    onClick={() => item.status !== "READ" && notificationsService.markRead(item.id).then(() => queryClient.invalidateQueries({ queryKey: ["notifications"] }))}
                                                    className="min-w-0 flex-1 text-left"
                                                >
                                                    <p className="text-sm font-semibold text-foreground">{item.subject || "Notification"}</p>
                                                    {hasPaymentDetails(item.body) ? (
                                                        <div className="mt-1 space-y-0.5 break-words text-xs leading-5 text-muted-foreground">
                                                            {String(item.body).split("\n").map((line, index) => (
                                                                <p key={index}>{stripHtml(line)}</p>
                                                            ))}
                                                        </div>
                                                    ) : <p className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">{stripHtml(item.body)}</p>}
                                                    <p className="mt-1.5 text-[11px] font-medium text-muted-foreground">{formatDate(item.createdAt, locale)} · {notificationChannelLabel(item.channel)}</p>
                                                </button>
                                                <div className="flex shrink-0 items-center gap-1.5">
                                                    {item.status !== "READ" && <span className="size-2 rounded-full bg-primary" />}
                                                    <button
                                                        type="button"
                                                        disabled={removeNotification.isPending}
                                                        onClick={() => removeNotification.mutate(item.id)}
                                                        className="rounded-md p-1.5 text-muted-foreground hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                                                        title={isEn ? "Delete" : "Supprimer"}
                                                    >
                                                        <Trash2 className="size-4" />
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    )) : <div className="p-8 text-center"><Bell className="mx-auto size-7 text-muted-foreground/50" /><p className="mt-3 text-sm font-semibold text-foreground">{notificationFilter === "unread" ? "Vous êtes à jour" : "Aucune notification"}</p><p className="mt-1 text-xs text-muted-foreground">{notificationFilter === "unread" ? "Aucune notification non lue." : "Les nouvelles informations apparaîtront ici."}</p></div>}
                                </div>
                            </div>
                        )}

                        <button onClick={() => { setNotificationsOpen(false); setProfileOpen((value) => !value); }} className="relative flex items-center gap-3 border border-transparent px-2 py-1.5 hover:border-slate-200 hover:bg-slate-50">
                            <div className="w-8 h-8 rounded bg-blue-100 flex items-center justify-center overflow-hidden">
                                {user?.avatarUrl ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                        src={user.avatarUrl}
                                        alt={fullName}
                                        className="h-full w-full object-cover"
                                    />
                                ) : (
                                    <CircleUserRound className="size-4 text-blue-600" />
                                )}
                            </div>

                            <div className="hidden sm:block">
                                <p className="text-left text-sm font-semibold text-slate-900">
                                    {isLoading ? (isEn ? "Loading..." : "Chargement...") : fullName}
                                </p>
                                <p className="text-left text-xs text-muted-foreground">
                                    {isLoading ? "" : role}
                                </p>
                            </div>
                            <ChevronDown className="hidden size-4 text-slate-400 sm:block" />
                        </button>

                        {profileOpen && (
                            <div className="absolute right-4 top-full z-50 w-[min(300px,calc(100vw-2rem))] rounded-lg border border-border bg-card shadow-lg">
                                <div className="border-b border-border px-4 py-4">
                                    <p className="text-sm font-semibold text-slate-950">{fullName}</p>
                                    <p className="mt-1 break-all text-xs text-muted-foreground">{user?.email}</p>
                                    {roles && <p className="mt-2 text-[11px] font-medium uppercase tracking-wide text-blue-700">{roles}</p>}
                                </div>
                                <button
                                    onClick={() => { setProfileOpen(false); router.push(`/${locale}/settings`); }}
                                    className="flex w-full items-center gap-3 border-b border-border px-4 py-3 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
                                >
                                    <Settings className="size-4" />
                                    {isEn ? "My account" : "Mon compte"}
                                </button>
                                <button
                                    onClick={handleLogout}
                                    disabled={logout.isPending}
                                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                                >
                                    <LogOut className="size-4" />
                                    {logout.isPending ? (isEn ? "Signing out..." : "Déconnexion...") : (isEn ? "Sign out" : "Déconnexion")}
                                </button>
                            </div>
                        )}

                        <LanguageSwitcher />
                    </div>
                </div>
            </header>
        </>
    );
}

function playNotificationSound() {
    if (typeof window === "undefined") return;
    try {
        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioContextClass) return;
        const context = new AudioContextClass();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(740, context.currentTime);
        oscillator.frequency.exponentialRampToValueAtTime(980, context.currentTime + 0.16);
        gain.gain.setValueAtTime(0.0001, context.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.14, context.currentTime + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.28);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start();
        oscillator.stop(context.currentTime + 0.3);
        oscillator.onended = () => void context.close();
    } catch {
        // Le navigateur peut bloquer l'audio avant la première interaction utilisateur.
    }
}

function notificationChannelLabel(channel: unknown) {
    const value = String(channel ?? "IN_APP").toUpperCase();
    if (value === "EMAIL") return "E-mail";
    if (value === "SMS") return "SMS";
    return "Application";
}

function hasPaymentDetails(body?: string) {
    return typeof body === "string" && body.startsWith("Patient — ") && body.includes("\nMontant encaissé — ");
}

function stripHtml(value?: string) {
    return String(value || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function formatDate(value?: string, locale = "fr") {
    if (!value) return "";
    const date = new Date(value);
    const seconds = Math.round((date.getTime() - Date.now()) / 1000);
    const relative = new Intl.RelativeTimeFormat(locale === "en" ? "en" : "fr", { numeric: "auto" });
    if (Math.abs(seconds) < 60) return relative.format(seconds, "second");
    const minutes = Math.round(seconds / 60);
    if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 24) return relative.format(hours, "hour");
    const days = Math.round(hours / 24);
    if (Math.abs(days) < 7) return relative.format(days, "day");
    return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(date);
}
