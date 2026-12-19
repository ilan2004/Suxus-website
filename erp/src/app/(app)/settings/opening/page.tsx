import { requireUser } from "@/lib/auth";
import { getSetting } from "@/lib/settings";
import { PageHeader } from "@/components/app/page-header";
import { OpeningForm } from "./opening-form";

export const metadata = { title: "Opening date" };

export default async function OpeningPage() {
  await requireUser({ can: "money" });
  const opening = await getSetting("opening");
  return (
    <>
      <PageHeader
        title="Opening date"
        ml="തുടങ്ങിയ തീയതി"
        description="The day SUXUS opened. Summary, Dashboard and Reports start from this date by default; older entries stay, under the “Before opening” filter. Nothing is deleted, and you can change the date later."
      />
      <OpeningForm current={opening.date ?? null} setAt={opening.setAt ?? null} setBy={opening.setBy ?? null} />
    </>
  );
}
