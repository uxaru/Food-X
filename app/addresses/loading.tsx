import { Skeleton } from "@/components/Skeleton";

export default function AddressesLoading() {
  return (
    <main className="mx-auto max-w-md pb-24 sm:max-w-2xl md:max-w-3xl">
      <header className="px-5 pt-6 pb-3 sm:px-8 sm:pt-10">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="mt-5 h-9 w-56" />
        <Skeleton className="mt-2 h-4 w-72" />
      </header>
      <section className="space-y-3 px-5 pt-2 sm:px-8">
        <Skeleton className="h-12 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </section>
    </main>
  );
}
