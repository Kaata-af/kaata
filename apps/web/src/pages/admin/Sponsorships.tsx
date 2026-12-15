import { Button } from "../../components/ui/button";
import { SponsorPlacement } from "./SponsorPlacement";
import { AdminIcon } from "./icons";
import { PageHeader } from "./ui";

export function Sponsorships() {
  return (
    <div className="min-w-0 max-w-full">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 pb-5 [&_header]:mb-0">
        <PageHeader
          title="Sponsorships"
          description="Manage banners and the promotion button on the mobile Home screen."
        />
        <Button asChild variant="outline" className="self-start">
          <a href="#sponsor-analytics">
            <AdminIcon name="sponsor-analytics" />
            View banner analytics
          </a>
        </Button>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <SponsorPlacement />
      </div>
    </div>
  );
}
