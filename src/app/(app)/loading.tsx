export default function Loading() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="mx-auto mt-10 grid max-w-6xl gap-4 sm:grid-cols-3"
    >
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-24 animate-pulse rounded-xl bg-white" />
      ))}
    </div>
  );
}
