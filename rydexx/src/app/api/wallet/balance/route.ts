import { NextRequest, NextResponse } from "next/server";
import type { IWalletTransaction } from "@/models/wallet.model";
import { auth } from "@/lib/auth";
import { getOrCreateWallet } from "@/lib/wallet";

export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const wallet = await getOrCreateWallet(session.user.id);
    
    const headers={"Cache-Control":"private, no-store"};
    if(req.nextUrl.searchParams.get("format")==="csv"){
      const rows=wallet.transactions.map((tx:IWalletTransaction)=>{
        const reason=tx.reason.replace(/[\r\n]/g," ").replace(/^\s*[=+@-]/,"'$&").replaceAll('"','""');
        return [tx.createdAt.toISOString(),tx.type,tx.amount.toFixed(2),tx.bookingId??"",'"'+reason+'"'].join(",");
      });
      return new Response(["Time UTC,Type,Amount INR,Booking,Description",...rows].join("\r\n"),{
        headers:{...headers,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="wallet.csv"'}
      });
    }
    return NextResponse.json({
      success: true,
      balance: wallet.balance,
      transactions: wallet.transactions,
    },{headers});
  } catch (error) {
    console.error("Failed to fetch wallet balance:", error);
    return NextResponse.json(
      { message: "Wallet unavailable" },
      { status: 500 }
    );
  }
}
