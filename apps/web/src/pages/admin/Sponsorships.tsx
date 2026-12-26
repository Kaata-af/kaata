import { ArrowUpRight } from "lucide-react";
import { SponsorPlacement } from "./SponsorPlacement";
import { Head } from "./kit/parts";

export function Sponsorships() {
  return (
    <div className="min-w-0 max-w-full space-y-4">
      <Head title="Banners">
        <a className="ka-btn" href="#sponsor-analytics">
          Banner results <ArrowUpRight aria-hidden="true" />
        </a>
      </Head>
      <div className="flex min-w-0 flex-col gap-4">
        <SponsorPlacement />
        <a href="#users" className="ka-link w-fit text-sm">
          Manage ads by user
        </a>
      </div>
    </div>
  );
}
