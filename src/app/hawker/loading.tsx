import { Spinner } from "@/components/Spinner";

export default function HawkerLoading() {
  return (
    <div className="kb-app-shell min-h-screen">
      <main className="mx-auto max-w-md px-4 py-5 sm:px-6">
        <div role="status" className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-slate-500">
          <Spinner size={28} />
          <span className="text-sm font-semibold">Finding hawker food…</span>
        </div>
      </main>
    </div>
  );
}
