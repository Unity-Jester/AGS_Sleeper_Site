export default function ChatLoading() {
  return (
    <div className="space-y-6">
      <div>
        <div className="h-4 w-24 bg-gray-800 rounded animate-pulse mb-2" />
        <div className="h-8 w-56 bg-gray-700 rounded animate-pulse" />
        <div className="h-5 w-80 max-w-full bg-gray-800 rounded animate-pulse mt-2" />
      </div>
      <div className="panel p-4 space-y-3">
        <div className="h-10 bg-gray-800/60 rounded-lg animate-pulse" />
        <div className="h-7 w-2/3 bg-gray-800/40 rounded animate-pulse" />
      </div>
      <div className="panel py-1 divide-y divide-white/[0.04]">
        {[1, 2, 3, 4, 5, 6].map(i => (
          <div key={i} className="flex gap-3 px-4 py-3">
            <div className="w-9 h-9 rounded-full bg-gray-800 animate-pulse shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-3 w-32 bg-gray-700 rounded animate-pulse" />
              <div className="h-4 w-3/4 bg-gray-800/60 rounded animate-pulse" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
