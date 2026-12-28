import { Skeleton } from "@/components/Skeleton";

export default function CartLoading() {
  return (
    <main className="mx-auto max-w-md pb-24 sm:max-w-2xl lg:max-w-4xl">
      <header className="px-5 pt-6 pb-3 sm:px-8 sm:pt-10">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="mt-2 h-4 w-64" />
      </header>
      <div className="space-y-4 px-5 pt-2 sm:px-8">
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </div>
    </main>
  );
}
