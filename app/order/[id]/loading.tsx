import { Skeleton } from "@/components/Skeleton";

export default function OrderLoading() {
  return (
    <main className="mx-auto max-w-md pb-24 sm:max-w-2xl lg:max-w-4xl">
      <header className="px-5 pt-6 pb-4 sm:px-8 sm:pt-10">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="mt-5 h-3 w-44" />
        <Skeleton className="mt-2 h-9 w-2/3" />
        <Skeleton className="mt-2 h-3 w-24" />
      </header>
      <div className="space-y-4 px-5 pt-2 lg:px-8">
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-48 rounded-2xl" />
        <Skeleton className="h-20 rounded-2xl" />
      </div>
    </main>
  );
}
