// Live campaign funding state pushed from the brand app via the
// /api/public/directory-collab webhook. Realtime keeps the creator's screen
// in sync the moment a brand funds, releases or refunds an escrow.
import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

export type EscrowStateRow = {
  booking_id: string;
  contract_ref: string | null;
  escrow_status: string;
  can_upload_deliverables: boolean;
  funded_at: string | null;
  released_at: string | null;
  refunded_at: string | null;
  updated_at: string;
  amount: number | null;
  booking_status: string | null;
  deliverable_state: string | null;
  payout_status: string | null;
  payout_receipt: string | null;
  payout_amount: number | null;
  payout_failure_reason: string | null;
  campaign_title: string | null;
  currency: string | null;
  rail: string | null;
  brand_name: string | null;
  raw: unknown;
};

export function useEscrowState(enabled: boolean) {
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: ["collab", "escrow-state"],
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 30_000,
    queryFn: async (): Promise<EscrowStateRow[]> => {
      const { data, error } = await supabase
        .from("collab_escrow_state")
        .select(
          "booking_id,contract_ref,escrow_status,can_upload_deliverables,funded_at,released_at,refunded_at,updated_at,amount,booking_status,deliverable_state,payout_status,payout_receipt,payout_amount,payout_failure_reason,campaign_title,currency,rail,brand_name,raw",
        );
      if (error) {
        console.error("[collab] escrow state read failed", error);
        throw new Error("escrow state read failed");
      }
      return (data ?? []) as EscrowStateRow[];
    },
  });


  useEffect(() => {
    if (!enabled) return;
    const channel = supabase
      .channel("collab-escrow-state")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "collab_escrow_state" },
        () => {
          qc.invalidateQueries({ queryKey: ["collab", "escrow-state"] });
          qc.invalidateQueries({ queryKey: ["collab", "bookings"] });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [enabled, qc]);

  const byBooking = new Map<string, EscrowStateRow>();
  for (const row of query.data ?? []) {
    byBooking.set(row.booking_id, row);
    if (row.contract_ref) byBooking.set(row.contract_ref.toUpperCase(), row);
  }
  return byBooking;
}
