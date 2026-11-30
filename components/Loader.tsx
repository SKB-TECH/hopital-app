import Image from "next/image";

type LoaderProps = {
  label?: string;
  fullScreen?: boolean;
};

export function Loader({ label = "Préparation de votre espace hospitalier...", fullScreen = false }: LoaderProps) {
  return (
    <div role="status" className={`relative flex items-center justify-center overflow-hidden bg-background text-foreground ${fullScreen ? "min-h-screen" : "min-h-64 py-10"}`}>
      <div className="absolute inset-0 opacity-70 [background-image:linear-gradient(rgba(30,64,175,.06)_1px,transparent_1px),linear-gradient(90deg,rgba(30,64,175,.06)_1px,transparent_1px)] [background-size:42px_42px]" />
      <div className="relative z-10 flex w-[min(92vw,420px)] flex-col items-center rounded-lg border border-border bg-card px-8 py-10 text-center shadow-sm">
        <div className="relative mb-6 flex h-24 w-40 items-center justify-center">
          <div className="absolute inset-0 motion-safe:animate-ping rounded-xl bg-secondary/15" />
          <div className="absolute inset-2 border border-blue-100" />
          <div className="relative flex h-16 w-36 items-center justify-center bg-card shadow-lg">
            <Image src="/images/doclyn-official.png" alt="Doclyn" width={866} height={288} className="h-auto w-36 max-w-none rounded-md bg-white" priority />
          </div>
        </div>
        <p className="mt-3 max-w-sm text-base font-semibold text-slate-600">{label}</p>
        <div className="mt-6 h-1.5 w-64 overflow-hidden bg-slate-100">
          <div className="h-full w-1/2 motion-safe:animate-[loader-slide_1.25s_ease-in-out_infinite] bg-secondary" />
        </div>
      </div>
    </div>
  );
}
