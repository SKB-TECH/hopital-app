"use client";

import { userErrorMessage } from "@/shared/lib/http/user-error";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Loader2, LockKeyhole, Moon, Save, Sun, UserRound } from "lucide-react";
import { toast } from "sonner";
import DashboardNavbar from "@/components/dashboard/DashboardNavbar";
import DashboardSidebar from "@/components/dashboard/DashboardSidebar";
import { useTheme } from "@/contexts/ThemeContext";
import { useSidebar } from "@/contexts/SidebarContext";
import { useMe } from "@/shared/hooks/auth.hooks";
import { authService } from "@/shared/services/auth.service";

export default function SettingsPage() {
  const params = useParams<{ locale: string }>();
  const locale = params?.locale ?? "fr";
  const router = useRouter();
  const { isDark, toggleTheme } = useTheme();
  const [section, setSection] = useState<"profile" | "password" | "appearance">("profile");
  const { isCollapsed } = useSidebar();
  const { data: user, isLoading, refetch } = useMe();
  const [profile, setProfile] = useState({ firstName: "", lastName: "", email: "", phone: "", department: "" });
  const [passwords, setPasswords] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [saving, setSaving] = useState<"" | "profile" | "password">("");

  useEffect(() => {
    if (!user) return;
    setProfile({
      firstName: user.firstName ?? "",
      lastName: user.lastName ?? "",
      email: user.email ?? "",
      phone: user.phone ?? "",
      department: user.department ?? "",
    });
  }, [user]);

  const saveProfile = async () => {
    if (saving || !user) return;
    setSaving("profile");
    try {
      const { department: _department, ...payload } = profile;
      await authService.updateProfile(payload);
      await refetch();
      toast.success("Profil mis à jour.");
    } catch (error: any) {
      toast.error(userErrorMessage(error, { fallback: "Impossible de modifier le profil." }));
    } finally {
      setSaving("");
    }
  };

  const changePassword = async () => {
    if (saving || !user) return;
    if (passwords.newPassword.length < 10) return toast.warning("Le nouveau mot de passe doit contenir au moins 10 caractères.");
    if (passwords.newPassword !== passwords.confirmPassword) return toast.warning("La confirmation ne correspond pas.");
    setSaving("password");
    try {
      await authService.changePassword({ currentPassword: passwords.currentPassword, newPassword: passwords.newPassword });
      toast.success("Mot de passe modifié. Reconnectez-vous.");
      router.replace(`/${locale}`);
    } catch (error: any) {
      toast.error(userErrorMessage(error, { fallback: "Impossible de modifier le mot de passe." }));
    } finally {
      setSaving("");
    }
  };

  const sections = [
    { key: "profile", label: "Mon profil", icon: UserRound },
    { key: "password", label: "Sécurité", icon: LockKeyhole },
    { key: "appearance", label: "Apparence", icon: Sun },
  ] as const;
  const fullName = [profile.firstName, profile.lastName].filter(Boolean).join(" ").trim();
  const initials = fullName.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");

  return (
    <div className="min-h-screen bg-muted/55 dark:bg-slate-950">
      <DashboardSidebar />
      <div className={`transition-[margin] duration-300 ${isCollapsed ? "lg:ml-[var(--workspace-sidebar-collapsed)]" : "lg:ml-[var(--workspace-sidebar-width)]"}`}>
        <DashboardNavbar />
        <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-8">
          <div className="rounded-xl border border-border bg-card px-4 py-5 sm:px-7 sm:py-7">
            <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">Paramètres</h1>
              {section === "profile" && (
                <button type="submit" form="settings-profile" disabled={Boolean(saving) || !user || isLoading}
                  className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 disabled:opacity-50">
                  {saving === "profile" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                  Enregistrer les modifications
                </button>
              )}
            </header>

            <nav aria-label="Sections des paramètres" className="mb-6 flex gap-4 overflow-x-auto border-b border-border sm:gap-6">
              {sections.map(({ key, label, icon: Icon }) => (
                <button key={key} type="button" aria-pressed={section === key} onClick={() => setSection(key)}
                  className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-1 py-3 text-sm focus-visible:outline-2 focus-visible:outline-orange-600 ${section === key ? "border-orange-600 font-semibold text-orange-800 dark:text-orange-300" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
                  <Icon className="size-4" />
                  {label}
                </button>
              ))}
            </nav>

            {isLoading ? (
              <div role="status" className="flex min-h-48 items-center gap-2 text-muted-foreground">
                <Loader2 className="size-5 animate-spin" /> Chargement du compte…
              </div>
            ) : !user ? (
              <p role="alert" className="text-sm text-muted-foreground">Impossible de charger le compte.</p>
            ) : section === "profile" ? (
              <form id="settings-profile" onSubmit={(event) => { event.preventDefault(); void saveProfile(); }}>
                <h2 className="text-base font-semibold text-foreground">Informations personnelles</h2>
                <div className="mb-3 mt-5 grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center">
                  <span className="text-sm text-muted-foreground">Profil</span>
                  <div className="flex items-center gap-3">
                    <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-orange-100 text-sm font-semibold text-orange-900 dark:bg-orange-950 dark:text-orange-200">{initials || <UserRound className="size-5" />}</span>
                    <span className="min-w-0 break-words text-sm font-medium text-foreground">{fullName || user.email}</span>
                  </div>
                </div>
                <Field label="Prénom" autoComplete="given-name" value={profile.firstName} onChange={(firstName) => setProfile((current) => ({ ...current, firstName }))} />
                <Field label="Nom" autoComplete="family-name" value={profile.lastName} onChange={(lastName) => setProfile((current) => ({ ...current, lastName }))} />
                <Field label="E-mail de connexion" type="email" autoComplete="email" value={profile.email} onChange={(email) => setProfile((current) => ({ ...current, email }))} />
                <Field label="Téléphone" type="tel" autoComplete="tel" value={profile.phone} onChange={(phone) => setProfile((current) => ({ ...current, phone }))} />

                <section className="mt-5 border-t border-border pt-5">
                  <h2 className="text-base font-semibold text-foreground">Affectation</h2>
                  <div className="mt-4 grid gap-2 text-sm sm:grid-cols-[12rem_minmax(0,1fr)]">
                    <span className="text-muted-foreground">Département / service</span>
                    <div>
                      <p className="font-medium text-foreground">{profile.department || "Non renseigné"}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Modification réservée à l’administrateur.</p>
                    </div>
                  </div>
                </section>
              </form>
            ) : section === "password" ? (
              <form onSubmit={(event) => { event.preventDefault(); void changePassword(); }}>
                <h2 className="text-base font-semibold text-foreground">Changer le mot de passe</h2>
                <p className="mb-4 mt-1 text-sm text-muted-foreground">Une nouvelle connexion sera demandée après la modification.</p>
                <Field label="Mot de passe actuel" type="password" autoComplete="current-password" value={passwords.currentPassword} onChange={(currentPassword) => setPasswords((current) => ({ ...current, currentPassword }))} />
                <Field label="Nouveau mot de passe" type="password" autoComplete="new-password" value={passwords.newPassword} onChange={(newPassword) => setPasswords((current) => ({ ...current, newPassword }))} />
                <Field label="Confirmer le mot de passe" type="password" autoComplete="new-password" value={passwords.confirmPassword} onChange={(confirmPassword) => setPasswords((current) => ({ ...current, confirmPassword }))} />
                <button type="submit" disabled={Boolean(saving) || !passwords.currentPassword || !passwords.newPassword || !passwords.confirmPassword}
                  className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-800 disabled:opacity-50 sm:ml-48">
                  {saving === "password" ? <Loader2 className="size-4 animate-spin" /> : <LockKeyhole className="size-4" />}
                  Changer le mot de passe
                </button>
              </form>
            ) : (
              <section className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center">
                <h2 className="text-base font-semibold text-foreground">Thème</h2>
                <button type="button" onClick={toggleTheme}
                  className="inline-flex min-h-10 w-fit items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted">
                  {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
                  {isDark ? "Passer au mode clair" : "Passer au mode sombre"}
                </button>
              </section>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

function Field({ label, value, onChange, type = "text", autoComplete }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  autoComplete: string;
}) {
  return (
    <label className="grid gap-2 border-b border-border/60 py-3 text-sm sm:grid-cols-[12rem_minmax(0,28rem)] sm:items-center">
      <span className="font-medium text-foreground">{label}</span>
      <input type={type} autoComplete={autoComplete} value={value} onChange={(event) => onChange(event.target.value)}
        className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-orange-600" />
    </label>
  );
}
