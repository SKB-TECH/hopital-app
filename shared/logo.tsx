import Image from "next/image";
import { Link } from "@/i18n/navigation";
import { siteConfig } from "@/config/site";

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-3">
      <Image
        src={siteConfig.logo}
        alt={siteConfig.name}
        width={866}
        height={288}
        className="h-auto w-40 rounded-md dark:bg-white"
        priority
      />

    </Link>
  );
}
