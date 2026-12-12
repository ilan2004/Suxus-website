import { requireUser } from "@/lib/auth";
import { pendingCollection } from "@/lib/corporate-queries";
import { PageHeader } from "@/components/app/page-header";
import { NotYet } from "../not-yet";
import { PendingList } from "./pending-list";

export const metadata = { title: "Pending collection" };

export default async function PendingPage() {
  await requireUser();
  const rows = await pendingCollection();
  if (!rows) return <NotYet />;
  return (
    <>
      <PageHeader title="Pending collection" ml="കൊണ്ടുപോകാനുള്ളത്" description="Ready and not collected yet — all corporate orders." />
      <PendingList rows={rows} />
    </>
  );
}
