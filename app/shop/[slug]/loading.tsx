export default function ProductDetailLoading() {
  return (
    <div
      className="min-h-screen pt-28 pb-20 px-4 sm:px-6"
      style={{ background: "#031018" }}
      aria-busy="true"
      aria-label="Loading fresh trout details"
    >
      <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Product Gallery Skeleton */}
        <div className="lg:col-span-7 space-y-3.5">
          <div className="ut-store-shimmer w-full aspect-[4/3] rounded-2xl border border-cyan-500/15" />
          <div className="grid grid-cols-4 gap-2.5">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="ut-store-shimmer aspect-square rounded-xl border border-cyan-500/10"
              />
            ))}
          </div>
        </div>

        {/* Right: Product Copy & CTA Skeleton */}
        <div className="lg:col-span-5 space-y-5">
          <div className="ut-store-shimmer h-5 w-36 rounded-full" />
          <div className="space-y-2.5">
            <div className="ut-store-shimmer h-9 w-4/5 rounded-xl" />
            <div className="ut-store-shimmer h-9 w-2/3 rounded-xl" />
          </div>
          <div className="ut-store-shimmer h-28 w-full rounded-2xl border border-cyan-500/10" />
          <div className="ut-store-shimmer h-14 w-44 rounded-xl" />
          <div className="ut-store-shimmer h-14 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}
