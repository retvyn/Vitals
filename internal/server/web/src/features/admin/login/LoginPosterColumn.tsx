import monolithRackSrc from "@/assets/art/monolith-rack.svg";
import { useI18n } from "@/lib/i18n";

export function LoginPosterColumn() {
  const { locale } = useI18n();
  const isEn = locale === "en-US";

  return (
    <section className="flex flex-col items-center justify-center p-6 sm:p-10 lg:col-span-7 lg:border-r lg:border-border">
      <figure className="flex flex-col items-center">
        <img
          src={monolithRackSrc}
          alt={isEn ? "Monolith telemetry rack engraving" : "分布式节点机架线稿"}
          width={640}
          height={640}
          className="h-[220px] w-auto max-w-full object-contain select-none sm:h-[268px] dark:invert"
        />
      </figure>
    </section>
  );
}
