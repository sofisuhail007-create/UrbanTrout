import {
  AdminSkeletonBox,
  AdminSkeletonList,
  AdminSkeletonStatGrid,
} from "@/components/ui/MotionPrimitives";

export default function DashboardLoading() {
  return (
    <div className="min-h-screen bg-black flex">
      {/* Desktop Sidebar Skeleton */}
      <aside className="hidden md:flex w-[224px] shrink-0 border-r border-white/[0.06] bg-[#060606] flex-col p-3 gap-4">
        <div className="flex items-center gap-2.5 px-2 py-2">
          <AdminSkeletonBox className="w-7 h-7 rounded-lg shrink-0" />
          <div className="space-y-1.5 flex-1">
            <AdminSkeletonBox className="h-3 w-24 rounded" />
            <AdminSkeletonBox className="h-2 w-16 rounded" />
          </div>
        </div>
        <div className="space-y-2 px-1">
          {Array.from({ length: 7 }).map((_, i) => (
            <AdminSkeletonBox key={i} className="h-8 w-full rounded-lg" />
          ))}
        </div>
        <div className="mt-auto p-2.5 rounded-lg border border-white/[0.05] space-y-2">
          <AdminSkeletonBox className="h-2.5 w-20 rounded" />
          <AdminSkeletonBox className="h-3 w-28 rounded" />
        </div>
      </aside>

      {/* Main Content Skeleton */}
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-2">
            <AdminSkeletonBox className="h-6 w-48 rounded-lg" />
            <AdminSkeletonBox className="h-3 w-64 rounded" />
          </div>
          <AdminSkeletonBox className="h-9 w-32 rounded-xl" />
        </div>
        <AdminSkeletonStatGrid count={4} />
        <AdminSkeletonList rows={5} />
      </main>
    </div>
  );
}
