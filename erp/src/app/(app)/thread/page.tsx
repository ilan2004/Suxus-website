import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getSettings } from "@/lib/settings";
import { threadStock } from "@/lib/thread";
import { PageHeader } from "@/components/app/page-header";
import { ThreadView } from "./thread-view";

export const metadata = { title: "Thread stock" };

export default async function ThreadPage() {
  const session = await requireUser();
  const [stock, settings] = await Promise.all([threadStock(), getSettings()]);
  // every garment name the shop uses, plus any sewn that is not in the list (e.g. "Driver uniform")
  const items = [...new Set([...settings.lists.item.filter((i) => !/^Alteration|^Embroidered logo$/.test(i)), ...stock.used.map((u) => u.item)])];
  return (
    <>
      <PageHeader
        title="Thread stock"
        ml="നൂൽ സ്റ്റോക്ക്"
        description="Cones of thread: opening count, cones bought and corrections, less what the garments sewn have used (from the cones per piece below)."
      />
      <ThreadView stock={stock} items={items} canDelete={can(session.role, "delete")} canSettings={can(session.role, "settings")} />
    </>
  );
}
