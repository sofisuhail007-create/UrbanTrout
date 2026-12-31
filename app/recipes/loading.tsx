export default function RecipesLoading() {
  return (
    <div
      className="min-h-screen pt-28 pb-20 px-4 sm:px-6"
      style={{ background: "#031018" }}
      aria-busy="true"
      aria-label="Loading Kashmiri trout recipes"
    >
      <div className="max-w-6xl mx-auto space-y-8">
        <div className="text-center max-w-2xl mx-auto space-y-3">
          <div className="ut-store-shimmer h-6 w-40 rounded-full mx-auto" />
          <div className="ut-store-shimmer h-10 w-3/4 rounded-xl mx-auto" />
          <div className="ut-store-shimmer h-4 w-5/6 rounded-lg mx-auto" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="rounded-2xl overflow-hidden border border-cyan-500/15 bg-[#081722]"
            >
              <div className="ut-store-shimmer w-full aspect-[16/10]" />
              <div className="p-5 space-y-3">
                <div className="ut-store-shimmer h-5 w-4/5 rounded-lg" />
                <div className="ut-store-shimmer h-3.5 w-full rounded" />
                <div className="ut-store-shimmer h-3.5 w-2/3 rounded" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
