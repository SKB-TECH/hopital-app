"use client";

import { useState } from "react";
import { Eye, EyeOff, UserRound } from "lucide-react";
import { useTranslations } from "next-intl";
import AuthShell from "@/components/auth/AuthShell";

export default function RegisterFilledPage() {
    const t = useTranslations("auth.register");
    const [showPassword, setShowPassword] = useState(false);

    return (
        <AuthShell>
            <div className="w-full max-w-[430px] rounded bg-card p-7 shadow-[0_18px_60px_rgba(15,23,42,0.08)]">
                <div className="mx-auto mb-5 flex size-14 items-center justify-center rounded bg-blue-50">
                    <div className="flex size-9 items-center justify-center rounded border border-blue-100 bg-card text-blue-600 shadow-sm">
                        <UserRound className="size-4" />
                    </div>
                </div>

                <div className="text-center">
                    <h1 className="text-[22px] font-extrabold text-slate-900">
                        {t("title")}
                    </h1>
                    <p className="mt-2 text-sm text-muted-foreground">{t("description")}</p>
                </div>

                <form className="mt-7 space-y-4">
                    <Field label={t("fullName")} value="John Doe" />
                    <Field label={t("email")} value="johndoe@example.com" />

                    <div>
                        <label className="mb-2 block text-xs font-semibold text-slate-700">
                            {t("password")} <span className="text-red-500">*</span>
                        </label>

                        <div className="relative">
                            <input
                                type={showPassword ? "text" : "password"}
                                defaultValue="123456789"
                                className="h-10 w-full rounded border border-border bg-card px-3 pr-10 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
                            />
                            <button
                                type="button"
                                onClick={() => setShowPassword(!showPassword)}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
                            >
                                {showPassword ? (
                                    <EyeOff className="size-4" />
                                ) : (
                                    <Eye className="size-4" />
                                )}
                            </button>
                        </div>
                    </div>

                    <button
                        type="button"
                        className="h-11 w-full rounded bg-blue-600 text-sm font-semibold text-white"
                    >
                        {t("submit")}
                    </button>
                </form>

                <p className="mt-7 text-center text-sm text-muted-foreground">
                    {t("hasAccount")}{" "}
                    <a href="../login" className="font-semibold text-blue-600">
                        {t("login")}
                    </a>
                </p>
            </div>
        </AuthShell>
    );
}

function Field({ label, value }: { label: string; value: string }) {
    return (
        <div>
            <label className="mb-2 block text-xs font-semibold text-slate-700">
                {label} <span className="text-red-500">*</span>
            </label>
            <input
                defaultValue={value}
                className="h-10 w-full rounded border border-border bg-card px-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
            />
        </div>
    );
}
