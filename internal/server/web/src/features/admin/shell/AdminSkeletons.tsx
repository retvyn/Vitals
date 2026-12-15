import { Skeleton } from "@/components/ui/skeleton";

export type AdminSkeletonVariant = "dashboard" | "list" | "settings";

export function AdminPageSkeleton({
  variant = "list",
  label,
}: {
  variant?: AdminSkeletonVariant;
  label?: string;
}) {
  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-6" aria-busy="true" aria-label={label}>
      {label ? <span className="sr-only">{label}</span> : null}

      {variant !== "settings" ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-2">
            <Skeleton className="h-7 w-44 rounded-[6px]" />
            <Skeleton className="h-4 w-72 max-w-full rounded-[6px]" />
          </div>
          <Skeleton className="h-8 w-28 rounded-[6px]" />
        </div>
      ) : null}

      {variant === "dashboard" ? (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="geist-card grid grid-cols-1 divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0 lg:col-span-8">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="space-y-3 p-5">
                  <Skeleton className="h-3.5 w-24 rounded-[2px]" />
                  <Skeleton className="h-8 w-28 rounded-[6px]" />
                  <Skeleton className="h-5 w-full rounded-[2px]" />
                  <Skeleton className="h-3.5 w-32 rounded-[2px]" />
                </div>
              ))}
            </div>
            <div className="geist-card space-y-4 p-5 lg:col-span-4">
              <Skeleton className="h-4 w-36 rounded-[2px]" />
              <div className="grid grid-cols-3 gap-3">
                <Skeleton className="h-9 w-full rounded-[4px]" />
                <Skeleton className="h-9 w-full rounded-[4px]" />
                <Skeleton className="h-9 w-full rounded-[4px]" />
              </div>
              <Skeleton className="h-8 w-full rounded-[4px]" />
              <Skeleton className="h-8 w-full rounded-[4px]" />
            </div>
          </div>

          <div className="geist-card space-y-3 p-5">
            <Skeleton className="h-4 w-44 rounded-[2px]" />
            <Skeleton className="h-44 w-full rounded-[6px]" />
          </div>
        </>
      ) : variant === "settings" ? (
        <div className="space-y-8">
          {Array.from({ length: 2 }).map((_, idx) => (
            <div key={idx} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-2 lg:col-span-4">
                <Skeleton className="h-5 w-36 rounded-[6px]" />
                <Skeleton className="h-4 w-56 rounded-[6px]" />
              </div>
              <div className="geist-card space-y-4 p-5 lg:col-span-8">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <Skeleton className="h-10 w-full rounded-[6px]" />
                  <Skeleton className="h-10 w-full rounded-[6px]" />
                </div>
                <Skeleton className="h-10 w-full rounded-[6px]" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="geist-card space-y-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-8 w-64 max-w-full rounded-[6px]" />
            <Skeleton className="h-8 w-24 rounded-[6px]" />
          </div>
          <div className="space-y-2.5 pt-2">
            {Array.from({ length: 6 }).map((_, idx) => (
              <Skeleton key={idx} className="h-10 w-full rounded-[6px]" />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
