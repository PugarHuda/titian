import { EscrowView } from "@/components/EscrowView";

export default async function EscrowPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const { seller } = await searchParams;
  return (
    <div className="page">
      <div className="page-head">
        <p className="kicker">Trustless Work escrow, released by Titian</p>
        <h1>Large order</h1>
        <p className="lede">
          The seller locked USDC in a Trustless Work escrow with you as receiver. Pay the bank transfer below, prove it,
          and the Titian contract checks the proof before the anchor may release the escrow.
        </p>
      </div>
      <EscrowView escrow={id} seller={typeof seller === "string" ? seller : ""} />
    </div>
  );
}

// read params at request time, like the other per-id pages
export const instant = false;
