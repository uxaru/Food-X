import { Skeleton } from "@/components/Skeleton";

export default function OrdersLoading() {
  return (
    <main className="mx-auto max-w-md pb-24 sm:max-w-3xl md:max-w-4xl">
      <header className="px-5 pt-6 pb-3 sm:px-8 sm:pt-10">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="mt-2 h-4 w-56" />
      </header>
      <section className="px-5 pt-6 sm:px-8">
        <Skeleton className="h-3 w-28" />
        <ul className="mt-3 space-y-3">
          {[0, 1, 2].map((i) => (
            <li
              key={i}
              className="flex items-center justify-between rounded-2xl border border-border bg-white p-4"
            >
              <div className="space-y-2">
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-3 w-24" />
              </div>
              <Skeleton className="h-6 w-6" />
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
