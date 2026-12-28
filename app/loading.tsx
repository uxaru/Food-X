import { Skeleton } from "@/components/Skeleton";

export default function HomeLoading() {
  return (
    <main className="mx-auto max-w-md pb-32 sm:max-w-2xl md:max-w-3xl">
      <section className="bg-foreground text-white">
        <div className="px-5 pt-6 sm:px-8 sm:pt-10">
          <Skeleton className="h-6 w-32 bg-white/10" />
          <Skeleton className="mt-2 h-3.5 w-56 bg-white/10" />
        </div>
        <div className="mt-8 px-5 pb-5 sm:px-8">
          <Skeleton className="h-9 w-2/3 bg-white/10" />
          <Skeleton className="mt-2 h-9 w-1/2 bg-white/10" />
        </div>
        <div className="flex items-end gap-1.5 px-5 sm:px-8">
          <Skeleton
            className="h-[68px] w-[120px] rounded-b-none bg-white/10"
            // override the default rounded-md so the tab silhouette shows
          />
          <Skeleton className="h-[68px] w-[120px] rounded-b-none bg-white/10" />
        </div>
      </section>
      <section className="bg-white px-5 pt-5 sm:px-8">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-1 h-4 w-32" />
        <ul className="mt-4 space-y-3">
          {[0, 1, 2].map((i) => (
            <li key={i} className="flex items-start justify-between gap-3 px-1 py-3">
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-3.5 w-3.5" />
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/4" />
              </div>
              <Skeleton className="h-9 w-20" />
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
