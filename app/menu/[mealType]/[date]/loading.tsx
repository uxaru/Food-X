import { Skeleton } from "@/components/Skeleton";

export default function MenuLoading() {
  return (
    <main className="mx-auto max-w-md pb-32 sm:max-w-2xl md:max-w-3xl md:pb-12">
      <div className="px-5 pt-4 sm:px-8">
        <Skeleton className="h-4 w-32" />
      </div>
      <section className="px-5 pt-3 sm:px-8">
        <Skeleton className="h-44 rounded-3xl" />
      </section>
      <section className="px-5 pt-7 sm:px-8">
        <Skeleton className="h-6 w-32" />
        <ul className="mt-3 space-y-1">
          {[0, 1, 2, 3].map((i) => (
            <li
              key={i}
              className="flex items-start justify-between gap-3 px-1 py-4"
            >
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-3.5 w-3.5" />
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/4" />
              </div>
              <Skeleton className="h-10 w-24" />
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
