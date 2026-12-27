"use client";

import { userErrorMessage } from "@/shared/lib/http/user-error";

import { FormEvent, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";
import { toast } from "sonner";
import { useLogin } from "@/shared/hooks/auth.hooks";

export default function LoginPage() {
  const t = useTranslations("auth.login");
  const locale = useLocale();
  const router = useRouter();
  const overviewPath = `/${locale}/overview`;

  const [showPassword, setShowPassword] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const { mutate, isPending } = useLogin();

  const canSubmit = identifier.trim() && password.trim() && !isPending;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!identifier.trim()) {
      toast.warning("Champ obligatoire", { description: "Veuillez saisir votre email ou téléphone." });
      return;
    }
    if (!password.trim()) {
      toast.warning("Champ obligatoire", { description: "Veuillez saisir votre mot de passe." });
      return;
    }

    mutate(
      { email: identifier.trim(), password },
      {
        onSuccess: ({ user }) => {
          toast.success("Connexion réussie", { description: "Redirection vers votre espace..." });
          const roles = Array.isArray(user?.roles) ? user.roles.map((role: any) => String(role?.name ?? role).toUpperCase()) : [];
          router.replace(roles.includes("SUPER_ADMIN") && !roles.includes("HOSPITAL_ADMIN") ? `/${locale}/hospital/administration` : overviewPath);
        },
        onError: (error: any) => {
          const message = userErrorMessage(error, { login: true });
          toast.error("Connexion échouée", { description: message });
        },
      },
    );
  }

  return (
    <main className="grid min-h-dvh bg-card text-foreground min-[1051px]:grid-cols-2">
        <section className="flex min-w-0 items-center justify-center px-6 py-12 sm:px-12 min-[1051px]:px-[7vw]">
          <div className="w-full max-w-[560px]">
            <div className="mb-10 flex justify-center sm:mb-12">
              <Link href={`/${locale}`} className="block w-full max-w-[360px] rounded-lg dark:bg-white">
                <Image src="/images/doclyn-official.png" alt="Doclyn" width={866} height={288} className="h-auto w-full" priority />
              </Link>
            </div>

            <div className="mb-7">
              <h1 className="text-[2.625rem] font-bold leading-tight tracking-tight text-foreground">{t("title")}</h1>
              <p className="mt-3 text-base font-semibold leading-7 text-muted-foreground dark:text-slate-400">{t("description")}</p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              <label className="block">
                <span className="mb-2 block text-sm font-black text-slate-700 dark:text-slate-200">{t("email")}</span>
                <div className="flex h-[58px] items-center gap-3 rounded-lg border border-input bg-card px-4 transition focus-within:border-[#ff9f43] focus-within:ring-4 focus-within:ring-[#ff9f43]/20">
                  <Mail className="h-5 w-5 text-slate-300 dark:text-slate-500" />
                  <input
                    type="text"
                    value={identifier}
                    onChange={(event) => setIdentifier(event.target.value)}
                    placeholder={t("emailPlaceholder")}
                    className="h-full min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none"
                  />
                </div>
              </label>

              <label className="block">
                <span className="mb-2 block text-sm font-black text-slate-700 dark:text-slate-200">{t("password")}</span>
                <div className="flex h-[58px] items-center gap-3 rounded-lg border border-input bg-card px-4 transition focus-within:border-[#ff9f43] focus-within:ring-4 focus-within:ring-[#ff9f43]/20">
                  <LockKeyhole className="h-5 w-5 text-slate-300 dark:text-slate-500" />
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder={t("passwordPlaceholder")}
                    className="h-full min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none"
                  />
                  <button type="button" onClick={() => setShowPassword((value) => !value)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white" aria-label="Afficher ou masquer le mot de passe">
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
              </label>

              <button
                type="submit"
                disabled={!canSubmit}
                className="flex h-[58px] w-full items-center justify-center gap-3 rounded-lg bg-[#ff9f43] px-5 text-lg font-bold text-[#212b36] transition hover:bg-[#f28b2b] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isPending ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <ArrowRight className="h-5 w-5" />}
                {isPending ? "Connexion..." : t("submit")}
              </button>
            </form>

            <p className="mt-8 text-center text-xs font-semibold leading-5 text-slate-400">
              © 2026 Doclyn. Accès contrôlé, journalisation et traçabilité des données hospitalières.
            </p>
          </div>
        </section>
        <aside aria-hidden="true" className="hidden min-w-0 place-items-center bg-[#ffddbd] p-[5vw] dark:bg-secondary min-[1051px]:grid">
          <Image
            src="/images/login-hospital-team.png"
            alt=""
            width={1254}
            height={1254}
            sizes="(min-width: 1051px) 40vw, 1px"
            className="h-auto max-h-[80dvh] w-full max-w-[680px] object-contain motion-safe:animate-[login-team-enter_750ms_ease-out_both]"
          />
        </aside>
    </main>
  );
}
