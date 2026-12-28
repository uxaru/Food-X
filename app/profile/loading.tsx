import { Skeleton } from "@/components/Skeleton";

export default function ProfileLoading() {
  return (
    <main className="mx-auto max-w-md pb-24 sm:max-w-2xl">
      <header className="px-5 pt-6 pb-3 sm:px-8 sm:pt-10">
        <Skeleton className="h-9 w-32" />
        <Skeleton className="mt-2 h-4 w-72" />
      </header>
      <section className="space-y-4 px-5 pt-2 sm:px-8">
        <Skeleton className="h-24 rounded-2xl" />
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-14 rounded-2xl" />
      </section>
    </main>
  );
}
