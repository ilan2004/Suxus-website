"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { CloudDownload, Database } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { movePhotosBatch } from "@/lib/actions/photo-move";

/** Settings → Fabric photos: where photos are stored, and moving the old ones from Supabase to our own storage (VPS). */
export function PhotoMoveCard({ left, stored, canMove }: { left: { fabrics: number; logs: number }; stored: { files: number; mb: number }; canMove: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<{ moved: number; left: number; failed: string[] } | null>(null);
  const total = left.fabrics + left.logs;

  const run = async () => {
    setBusy(true);
    const skip = { fabrics: [] as number[], logs: [] as number[] };
    let moved = 0;
    const failed: string[] = [];
    try {
      for (;;) {
        const r = await movePhotosBatch(skip);
        if (!r.ok) {
          toast.error(r.error);
          break;
        }
        moved += r.data.moved;
        skip.fabrics.push(...r.data.failedFabrics);
        skip.logs.push(...r.data.failedLogs);
        failed.push(...r.data.failed);
        const leftNow = r.data.left.fabrics + r.data.left.logs;
        setProgress({ moved, left: leftNow, failed: [...new Set(failed)] });
        // finished, or only the ones that failed are left
        if (leftNow <= skip.fabrics.length + skip.logs.length || (r.data.moved === 0 && !r.data.failedFabrics.length && !r.data.failedLogs.length)) break;
      }
      if (failed.length) toast.warning(`${failed.length} photo file(s) could not be copied — they stay on Supabase`);
      else toast.success("All photos are now on our own storage");
    } finally {
      setBusy(false);
      router.refresh();
    }
  };

  return (
    <div className="flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-5" data-testid="photo-move">
      <div className="text-sm">
        <p className="flex items-center gap-2 font-medium">
          <Database className="size-4" /> Photo storage · ഫോട്ടോ സൂക്ഷിക്കുന്നത്
        </p>
        <p className="max-w-lg text-muted-foreground">
          New photos are saved on our own server (VPS database) — {stored.files} files, {stored.mb} MB.
          {total > 0
            ? ` ${left.fabrics} fabric(s) still show photos from the old Supabase storage${left.logs ? ` (and ${left.logs} photo-log rows)` : ""}. Move them once; Supabase keeps its copy until you delete it there.`
            : " Nothing is left on the old Supabase storage."}
        </p>
        {progress && (
          <p className="mt-1 font-medium">
            Moved {progress.moved} · left {progress.left}
            {progress.failed.length ? ` · ${progress.failed.length} file(s) could not be copied` : ""}
          </p>
        )}
      </div>
      {total > 0 && canMove && (
        <Button onClick={run} disabled={busy}>
          <CloudDownload /> {busy ? "Moving…" : `Move photos to our server`}
        </Button>
      )}
    </div>
  );
}
