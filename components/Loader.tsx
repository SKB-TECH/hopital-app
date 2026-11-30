import Image from "next/image";
import { siteConfig } from "@/config/site";

type LoaderProps = {
  label?: string;
  fullScreen?: boolean;
};

export function Loader({ label = "Préparation de votre espace hospitalier…", fullScreen = false }: LoaderProps) {
  return (
    <div role="status" className={`relative isolate grid place-items-center overflow-hidden bg-background px-5 text-foreground ${fullScreen ? "min-h-dvh py-12" : "min-h-72 py-8"}`}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,var(--navigation-active),transparent_68%)]" />
      <div className="flex w-full max-w-sm flex-col items-center text-center">
        <div className="relative grid size-40 place-items-center">
          <div aria-hidden="true" className="absolute inset-0 rounded-full border border-border" />
          <div aria-hidden="true" className="absolute inset-2 rounded-full border-2 border-transparent border-t-primary border-r-primary/40 motion-safe:animate-[spin_2s_linear_infinite]" />
          <div aria-hidden="true" className="absolute inset-4 rounded-full border border-dashed border-border" />
          <div className="z-10 grid h-14 w-28 place-items-center rounded-xl bg-[#fffdfa] px-1 shadow-sm">
            <Image src={siteConfig.logo} alt={siteConfig.name} width={866} height={288} className="h-auto w-full" priority />
          </div>
        </div>
        <p className="mt-6 text-sm font-semibold text-muted-foreground">{label}</p>
        <div aria-hidden="true" className="mt-4 h-1 w-36 overflow-hidden rounded-full bg-border">
          <div className="h-full w-1/2 rounded-full bg-primary motion-safe:animate-[loader-slide_1.6s_ease-in-out_infinite]" />
        </div>
      </div>
    </div>
  );
}
