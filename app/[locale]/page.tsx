import { ArrowRight, ClipboardList, HeartPulse, ReceiptText } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { getLocale } from "next-intl/server";
import { siteConfig } from "@/config/site";

const copy = {
  fr: {
    title: "La gestion hospitalière au quotidien",
    description: "Retrouvez les dossiers patients, les activités de soins et la facturation dans un espace de travail commun à vos équipes.",
    signIn: "Se connecter",
    language: "View in English",
    areas: [
      { title: "Accueil et dossiers patients", detail: "Admissions, rendez-vous et accès au dossier patient." },
      { title: "Soins et services cliniques", detail: "Consultations, hospitalisation, laboratoire et pharmacie." },
      { title: "Facturation et caisse", detail: "Factures, encaissements et suivi des paiements." },
    ],
  },
  en: {
    title: "Day-to-day hospital management",
    description: "Bring patient records, clinical care and billing together in a shared workspace for your teams.",
    signIn: "Sign in",
    language: "Voir en français",
    areas: [
      { title: "Reception and patient records", detail: "Admissions, appointments and access to patient records." },
      { title: "Care and clinical services", detail: "Consultations, inpatient care, laboratory and pharmacy." },
      { title: "Billing and payments", detail: "Invoices, collections and payment tracking." },
    ],
  },
};

const areaIcons = [ClipboardList, HeartPulse, ReceiptText];

export default async function HomePage() {
  const locale = await getLocale();
  const isEnglish = locale === "en";
  const content = isEnglish ? copy.en : copy.fr;
  const otherLocale = isEnglish ? "fr" : "en";

  return (
    <div className="flex min-h-dvh flex-col bg-card text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-3 sm:px-8 lg:px-12">
          <Link href={`/${locale}`} className="block shrink-0 rounded-md dark:bg-white">
            <Image src={siteConfig.logo} alt={siteConfig.name} width={866} height={288} className="h-auto w-32 sm:w-40" priority />
          </Link>
          <Link
            href={`/${otherLocale}`}
            hrefLang={otherLocale}
            aria-label={content.language}
            className="rounded-md border border-border px-3 py-2 text-sm font-semibold transition-colors hover:bg-muted"
          >
            {otherLocale.toUpperCase()}
          </Link>
        </div>
      </header>

      <section className="mx-auto grid w-full max-w-7xl flex-1 items-center gap-8 px-5 py-10 sm:px-8 sm:py-14 lg:grid-cols-[1.06fr_0.94fr] lg:gap-16 lg:px-12 lg:py-16">
        <div className="max-w-xl">
          <h1 className="text-balance text-4xl font-bold leading-[1.06] tracking-tight sm:text-5xl xl:text-6xl">
            {content.title}
          </h1>
          <p className="mt-5 max-w-lg text-base leading-relaxed text-muted-foreground sm:text-lg">
            {content.description}
          </p>
          <Link
            href={`/${locale}/login`}
            prefetch={false}
            className="mt-7 inline-flex min-h-12 items-center gap-3 rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {content.signIn}
            <ArrowRight aria-hidden="true" className="size-5" />
          </Link>
        </div>
        <div aria-hidden="true" className="relative isolate hidden min-h-[380px] overflow-hidden rounded-2xl border border-border bg-[#ffddbd] dark:bg-[#3d291e] sm:grid sm:place-items-end sm:justify-items-center lg:min-h-[420px]">
          <div className="absolute bottom-[-30%] left-1/2 -z-10 size-[85%] -translate-x-1/2 rounded-full bg-white/25 dark:bg-white/5" />
          <Image
            src="/images/login-hospital-team.png"
            alt=""
            width={1254}
            height={1254}
            sizes="(min-width: 1024px) 420px, (min-width: 640px) 400px, 1px"
            className="h-[360px] w-full object-contain object-bottom lg:h-[400px]"
          />
        </div>
      </section>

      <section aria-label={isEnglish ? "Areas of work" : "Domaines de travail"} className="border-t border-border bg-background">
        <ul className="mx-auto grid max-w-7xl gap-5 px-5 py-7 sm:px-8 md:grid-cols-3 lg:gap-8 lg:px-12">
          {content.areas.map(({ title, detail }, index) => {
            const Icon = areaIcons[index];
            return (
              <li key={title} className="flex gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[var(--navigation-active)] text-[var(--navigation-active-ink)]">
                  <Icon aria-hidden="true" className="size-5" />
                </span>
                <div>
                  <h2 className="font-semibold">{title}</h2>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{detail}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
