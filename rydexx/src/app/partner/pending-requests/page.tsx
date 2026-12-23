import { RequestList } from "@/components/partner/DriverOffers";

export default function Requests() {
  return <div className="space-y-5">
    <h1 className="text-2xl font-bold">Ride requests</h1>
    <RequestList/>
  </div>;
}
